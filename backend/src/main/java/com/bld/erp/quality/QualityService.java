package com.bld.erp.quality;

import com.bld.erp.collaboration.TaskService;
import com.bld.erp.system.tenant.*;
import com.bld.erp.shared.application.OperationLogCommand;
import com.bld.erp.shared.application.OperationLogService;
import com.bld.erp.shared.application.OperationReason;
import static com.bld.erp.shared.application.OperationLogCommand.StateField.*;
import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.math.BigDecimal;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

@Service
public class QualityService {
    private final TenantJdbc db;
    private final PrivateImages images;
    private final OperationLogService logs;
    private final TaskService tasks;
    private static final ObjectMapper JSON=new ObjectMapper();

    private final TransactionTemplate transaction;

    QualityService(TenantJdbc db,PrivateImages images,OperationLogService logs,TaskService tasks,
                   @Qualifier("tenantTransactionManager") PlatformTransactionManager manager) {
        this.db=db;
        this.images=images;
        this.logs=logs;
        this.tasks=tasks;
        transaction=new TransactionTemplate(manager);
    }

    static ResponseStatusException bad() { return new ResponseStatusException(HttpStatus.BAD_REQUEST,"请检查检验参数与文件"); }
    static void check(boolean ok) { if(!ok) throw bad(); }
    static void current(boolean ok) {
        if(!ok) throw new ResponseStatusException(HttpStatus.CONFLICT,"版本或状态已变更");
    }
    static void found(boolean ok) { if(!ok) throw new ResponseStatusException(HttpStatus.NOT_FOUND); }
    static String text(JsonNode n,String key) {
        check(n.path(key).isTextual() && !n.get(key).asText().isBlank());
        return n.get(key).asText();
    }
    static UUID uuid(JsonNode n,String key) {
        try { return UUID.fromString(text(n,key)); } catch(IllegalArgumentException e) { throw bad(); }
    }
    static int number(JsonNode n,String key,int low,int high) {
        check(n.path(key).isInt());
        int value=n.get(key).intValue();
        check(value>=low && value<=high);
        return value;
    }
    static ObjectNode parse(String json) {
        try { return (ObjectNode)JSON.readTree(json); }
        catch(java.io.IOException e) { throw new IllegalStateException(e); }
    }
    private void lock(String key) {
        db.queryForList("SELECT pg_advisory_xact_lock(hashtextextended(?,232))",key);
    }

    private record Request(UUID actor,UUID key,String hash,UUID draftOwner,UUID inspection,String action,String name) {}

    @TenantTransactional(propagation=org.springframework.transaction.annotation.Propagation.NEVER)
    public ObjectNode write(String action,UUID owner,ObjectNode input,UUID actor,UUID draftOwner,String name) {
        check(!input.has("path") && !input.has("filePath") && !input.has("privateRoot"));
        UUID key=uuid(input,"requestId");
        int revision=expectedVersion(input);
        check(revision<=Integer.MAX_VALUE-2);
        String hash=PrivateImages.digest((action+"/"+owner+"/"+input).getBytes(java.nio.charset.StandardCharsets.UTF_8));
        var request=new Request(actor,key,hash,draftOwner,owner,action,name);
        boolean photo=action.equals("photo");
        if(photo)check(!input.has("keepPhotos") && !input.has("photos") && !input.has("remark"));
        if((action.equals("submit") || action.equals("save")) && input.has("photos")) {
            var photos=input.get("photos");
            check(photos.isArray() && photos.size()<=6);
            if(!photos.isEmpty()) {
                var previous=transaction.execute(tx->{
                    var prior=replay(request);
                    if(prior==null && owner!=null) checkDraft(owner,revision);
                    return prior;
                });
                if(previous!=null) return previous;
                try(var batch=new PrivateImages.Batch()) {
                    for(var file:photos) batch.addPhoto(upload(file,true));
                    return transaction.execute(tx->apply(request,action,owner,input,revision,batch.files));
                } catch(PrivateImages.RenderBusy busy) { throw busy(); }
            }
        }
        if(!photo && !action.equals("drawing"))
            return transaction.execute(tx->apply(request,action,owner,input,revision,List.of()));

        // Check cheap preconditions first. Never keep a transaction open while staging or rendering.
        var previous=transaction.execute(tx->{
            var prior=replay(request);
            if(prior!=null) return prior;
            if(photo) {
                checkDraft(owner,revision);
            } else {
                var versions=db.queryForList("""
                    SELECT coalesce(max(d.version),0) FROM md_product p LEFT JOIN quality_drawing d
                    ON d.product_id=p.id AND d.status='PUBLISHED' WHERE p.id=? GROUP BY p.id
                    """,Integer.class,uuid(input,"productId"));
                found(!versions.isEmpty());
                current(versions.getFirst()==revision);
            }
            return null;
        });
        if(previous!=null) return previous;
        var original=upload(input,photo);
        try(var batch=new PrivateImages.Batch()) {
            try { PrivateImages.render(batch,original,photo); }
            catch(PrivateImages.RenderBusy busy) {
                // Do not race an in-flight request to a terminal receipt for this key.
                throw busy();
            }
            catch(PrivateImages.InvalidMedia failure) {
                if(photo) throw failure;
                // Never publish a partial batch. Allocate a FAILED attempt under the same product lock.
                batch.files.clear();
            }
            return transaction.execute(tx->apply(request,action,owner,input,revision,batch.files));
        }
    }

    // Only fixed public messages may pass the global 5xx redaction boundary.
    public static final class RenderFailure extends ResponseStatusException {
        private RenderFailure(HttpStatus status, String message) { super(status, message); }
        static RenderFailure timeout() { return new RenderFailure(HttpStatus.GATEWAY_TIMEOUT,"转图超时，请稍后重试"); }
        static RenderFailure decoder() { return new RenderFailure(HttpStatus.INTERNAL_SERVER_ERROR,"转图进程异常，请联系管理员"); }
        static RenderFailure interrupted() { return new RenderFailure(HttpStatus.SERVICE_UNAVAILABLE,"转图已中断，请重试"); }
    }

    private static ResponseStatusException busy() {
        return new RenderFailure(HttpStatus.SERVICE_UNAVAILABLE,"转图繁忙，请稍后重试");
    }

    // The MVC guard and the read-side flags both require the inspection write grant.
    record DeletionAccess(UUID actor,boolean record,boolean admin) {
        boolean allowed(String status,String creator) {
            return record && (admin || "DRAFT".equals(status) && actor.toString().equals(creator));
        }

        void requireAllowed(String status,String creator) {
            if(!allowed(status,creator))
                throw new ResponseStatusException(HttpStatus.FORBIDDEN,
                    "DRAFT".equals(status)?"仅开单本人或管理员可以删除检验草稿":"仅管理员可以删除已提交的检验记录");
        }

        ObjectNode describe(ObjectNode inspection) {
            String status=inspection.path("status").asText();
            String creator=inspection.path("snapshot").path("openedBy").asText();
            if("DRAFT".equals(status)) inspection.put("ownDraft",actor.toString().equals(creator));
            boolean allowed=allowed(status,creator);
            return inspection.put("canManageReport",record && admin).put("canDelete",allowed).put("deleteRequiresReason",allowed && !"DRAFT".equals(status));
        }

        void describe(Map<String,Object> row) {
            String status=(String)row.get("status");
            boolean allowed=allowed(status,(String)row.remove("creator"));
            row.put("canDelete",allowed);
            row.put("deleteRequiresReason",allowed && !"DRAFT".equals(status));
        }
    }

    private static int expectedVersion(ObjectNode body) {
        // Preserve older draft clients. Never choose between conflicting preconditions.
        var version=body.path(body.has("expectedVersion")?"expectedVersion":"expectedRevision");
        check(version.isIntegralNumber() && version.canConvertToInt() && version.intValue()>=0);
        if(body.has("expectedRevision")) check(version.equals(body.get("expectedRevision")));
        return version.intValue();
    }

    private static String deletionReason(JsonNode input,boolean draft) {
        if(draft && (input.isMissingNode() || input.isNull())) return "删除草稿";
        String reason=input.isTextual()?OperationReason.clean(input.textValue()):"";
        int size=reason.codePointCount(0,reason.length());
        if(size<2 || size>200 || reason.indexOf(0)>=0)
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"请填写删除原因（2 至 200 字）");
        return reason;
    }

    // Keep the historical discardedDraft key so every existing reader also hides completed records.
    @TenantTransactional
    public Map<String,Boolean> discard(UUID id,ObjectNode body,DeletionAccess access) {
        var tenant=TenantContext.requireTenant();
        int revision=expectedVersion(body);
        UUID key=body.has("requestId")?uuid(body,"requestId"):UUID.randomUUID();
        String hash=PrivateImages.digest(("discard/"+id+"/"+body).getBytes(java.nio.charset.StandardCharsets.UTF_8));
        if(body.has("requestId")) {
            lock(access.actor()+"/"+key);
            var prior=db.queryForList("""
                SELECT q.payload->>'hash' hash,q.payload->>'discardedDraft' target,
                       q.payload->>'originalStatus' AS "originalStatus",h.snapshot->>'openedBy' creator
                FROM quality_receipt q
                LEFT JOIN quality_inspection h ON h.id::text=q.payload->>'discardedDraft'
                CROSS JOIN tenant_runtime_state r
                WHERE q.actor=? AND q.request_id=? AND r.account_set_id=?::uuid AND r.database_id=?::uuid
                """,access.actor(),key,tenant.accountSetId(),tenant.databaseId());
            if(!prior.isEmpty()) {
                var receipt=prior.getFirst();
                current(id.toString().equals(receipt.get("target")) && hash.equals(receipt.get("hash")));
                access.requireAllowed((String)receipt.get("originalStatus"),(String)receipt.get("creator"));
                return Map.of("deleted",true);
            }
        }
        var rows=db.queryForList("""
            SELECT h.status,h.revision,h.snapshot->>'openedBy' creator
            FROM quality_inspection h CROSS JOIN tenant_runtime_state r
            WHERE h.id=? AND r.account_set_id=?::uuid AND r.database_id=?::uuid FOR UPDATE OF h
            """,id,tenant.accountSetId(),tenant.databaseId());
        found(!rows.isEmpty());
        var row=rows.getFirst();
        String status=(String)row.get("status");
        access.requireAllowed(status,(String)row.get("creator"));
        requireActive(id);
        boolean draft="DRAFT".equals(status);
        current(revision==(long)row.get("revision"));
        String reason=deletionReason(body.path("reason"),draft);
        db.update("""
            INSERT INTO quality_receipt(actor,request_id,payload,result)
            VALUES(?,?,jsonb_build_object('discardedDraft',?::text,'revision',?,'originalStatus',?::text,
                'reason',?::text,'hash',?::text,'deletedAt',clock_timestamp()),'{"deleted":true}'::jsonb)
            """,access.actor(),key,id,revision,status,reason,hash);
        if("FAILED".equals(status)) tasks.cancelFailedInspection(id);
        logs.logCurrent(OperationLogCommand.success("QUALITY","DELETE","qualityInspection",id,null,
            OperationLogCommand.state(STATUS,status,VERSION,revision),
            OperationLogCommand.state(STATUS,"DELETED",VOID_REASON,reason)));
        return Map.of("deleted",true);
    }

    private void requireActive(UUID id) {
        found(db.queryForList("SELECT FROM quality_receipt WHERE payload->>'discardedDraft'=?::text",id).isEmpty());
    }

    private void checkDraft(UUID owner,int revision) {
        requireActive(owner);
        var draft=db.queryForList("SELECT revision,status FROM quality_inspection WHERE id=?",owner);
        found(!draft.isEmpty());
        current("DRAFT".equals(draft.getFirst().get("status")) && revision==(long)draft.getFirst().get("revision"));
    }

    private ObjectNode replay(Request request) {
        lock(request.actor+"/"+request.key);
        var prior=db.queryForList("""
            SELECT payload->>'hash' hash,result::text result FROM quality_receipt WHERE actor=? AND request_id=?
            """,request.actor,request.key);
        if(prior.isEmpty()) {
            if(request.draftOwner!=null && request.inspection!=null)
                requireDraftOwner(request.inspection,request.draftOwner);
            return null;
        }
        current(request.hash.equals(prior.getFirst().get("hash")));
        var result=parse((String)prior.getFirst().get("result"));
        if (request.inspection!=null) requireActive(request.inspection);
        if (request.inspection==null && Set.of("open","save","submit").contains(request.action)) requireActive(uuid(result,"id"));
        if(request.draftOwner!=null) {
            if(request.action.equals("submit")) {
                current(request.inspection==null || request.inspection.equals(uuid(result,"id")));
                return replayVersion(request.action,result,confirmation(uuid(result,"id"),request.actor));
            }
            requireDraftOwner(request.inspection==null?uuid(result,"id"):request.inspection,request.actor);
        }
        // Old submit receipts can predate revision pointers. Never replay an overturned verdict.
        if(request.action.equals("submit") && !result.has("lookup"))
            return replayVersion(request.action,result,inspection(uuid(result,"id"),null));
        return switch(result.path("lookup").asText()) {
            case "drawing" -> drawing(uuid(result,"id"));
            case "spec" -> one("SELECT definition::text FROM quality_spec WHERE id=?",uuid(result,"id"));
            case "open" -> opened(uuid(result,"id"));
            case "submit","save","unaudit","void" -> replayVersion(request.action,result,inspection(uuid(result,"id"),request.draftOwner));
            default -> result;
        };
    }

    private ObjectNode replayVersion(String action,ObjectNode receipt,ObjectNode currentReport) {
        if(action.equals("submit"))current(Set.of("PASSED","FAILED").contains(currentReport.path("status").asText()));
        current(!receipt.has("revision") || receipt.path("revision").asInt()==currentReport.path("revision").asInt());
        return currentReport;
    }

    private ObjectNode apply(Request request,String action,UUID owner,ObjectNode input,int revision,
                             List<PrivateImages.Staged> files) {
        // Recheck the key after rendering: an identical request may already have won publication.
        var prior=replay(request);
        if(prior!=null) return prior;
        ObjectNode result=switch(action) {
            case "drawing","spec","open" -> publish(action,input,revision,files,request);
            case "save","submit" -> {
                // Opening and writing the first edition share one transaction and one request key.
                UUID id=owner==null?uuid(publish("open",input,revision,List.of(),request),"id"):owner;
                yield record(request,id,input,owner==null?0:revision,files);
            }
            case "measure","photo","unaudit","void" -> record(request,owner,input,revision,files);
            default -> throw bad();
        };
        String pointer=switch(action) {
            case "drawing" -> result.has("drawingId")?"drawingId":null;
            case "spec" -> "specId";
            case "open","submit","save","unaudit","void" -> "id";
            default -> null;
        };
        var receipt=pointer==null?result:JSON.createObjectNode().put("lookup",action).put("id",text(result,pointer));
        if(Set.of("save","submit","unaudit","void").contains(action)) {
            receipt.put("revision",result.path("revision").asInt());
            // Retain the edition and photo references even after the next edit or reversal.
            receipt.set("report",one("SELECT report::text FROM quality_inspection WHERE id=?",uuid(result,"id")));
        }
        db.update("""
            INSERT INTO quality_receipt(actor,request_id,payload,result) VALUES(?,?,jsonb_build_object('hash',?::text),?::jsonb)
            """,request.actor,request.key,request.hash,receipt.toString());
        return result;
    }

    private ObjectNode publish(String action,ObjectNode in,int revision,List<PrivateImages.Staged> files,Request request) {
        UUID product=uuid(in,"productId"), id=UUID.randomUUID();
        lock("quality/"+product);
        found(!db.queryForList("SELECT id FROM md_product WHERE id=?",product).isEmpty());
        var drawings=db.queryForList("""
            SELECT id,version FROM quality_drawing WHERE product_id=? AND status='PUBLISHED'
            ORDER BY version DESC LIMIT 1 FOR UPDATE
            """,product);
        ObjectNode out=JSON.createObjectNode().put("id",id.toString());
        if(action.equals("drawing")) {
            current(revision==(drawings.isEmpty()?0:(int)drawings.getFirst().get("version")));
            int version=db.queryForObject("""
                INSERT INTO quality_drawing(id,product_id,version)
                SELECT ?,?,coalesce(max(version),0)+1 FROM quality_drawing WHERE product_id=? RETURNING version
                """,Integer.class,id,product,product);
            db.update("UPDATE quality_drawing SET status='RENDERING' WHERE id=?",id);
            if(files.isEmpty()) {
                db.update("UPDATE quality_drawing SET status='FAILED' WHERE id=?",id);
                return out.put("status","FAILED").put("version",version);
            }
            for(int i=0;i<files.size();i++)
                images.save(id,version,i==0?"ORIGINAL":"PAGE",i,files.get(i));
            db.update("UPDATE quality_drawing SET status='PUBLISHED' WHERE id=?",id);
            return drawing(id);
        }
        check("DAILY".equals(text(in,"stage")));
        UUID drawing=uuid(in,"drawingId");
        var specs=db.queryForList("""
            SELECT id,version,drawing_id,definition::text definition FROM quality_spec
            WHERE product_id=? AND stage='DAILY' AND status='PUBLISHED' ORDER BY version DESC LIMIT 1
            """,product);
        current(revision==(specs.isEmpty()?0:(int)specs.getFirst().get("version")));
        if(action.equals("spec")) {
            current(!drawings.isEmpty() && drawing.equals(drawings.getFirst().get("id")));
            var definition=drawing(drawing);
            validate(in,definition.path("pages").size());
            definition.set("items",in.get("items"));
            definition.put("stage","DAILY").put("specId",id.toString()).put("specVersion",revision+1);
            db.update("""
                INSERT INTO quality_spec(id,product_id,drawing_id,stage,version,definition) VALUES(?,?,?,'DAILY',?,?::jsonb)
                """,id,product,drawing,revision+1,definition.toString());
            return definition;
        }
        UUID spec=uuid(in,"specId");
        current(!specs.isEmpty() && specs.getFirst().get("id").equals(spec) && specs.getFirst().get("drawing_id").equals(drawing));
        var snapshot=parse((String)specs.getFirst().get("definition"));
        var selected=selection(in,snapshot.get("items"));
        var chosen=JSON.createArrayNode();
        for(var item:snapshot.get("items")) if(selected.contains(text(item,"id"))) chosen.add(item);
        snapshot.set("items",chosen);
        snapshot.put("openedBy",request.actor.toString()).put("inspector",request.name);
        var productInfo=db.queryForMap("SELECT code,name,spec FROM md_product WHERE id=?",product);
        snapshot.set("product",JSON.valueToTree(productInfo));
        snapshot.put("purpose",inspectionPurpose(in)).put("openedAt",java.time.Instant.now().toString());
        for(String field:List.of("mold","heat","location","task")) {
            var value=in.path(field);
            check(!in.hasNonNull(field) || value.isTextual() && value.asText().length()<=100);
            snapshot.put(field,value.asText("").strip());
        }
        db.update("INSERT INTO quality_inspection(id,spec_id,snapshot) VALUES(?,?,?::jsonb)",id,spec,snapshot.toString());
        logs.logCurrent(OperationLogCommand.success("QUALITY","CREATE","qualityInspection",id,null,Map.of(),
            OperationLogCommand.state(STATUS,"DRAFT",VERSION,0)));
        return opened(id);
    }

    static String inspectionPurpose(ObjectNode input) {
        if(!input.hasNonNull("purpose")) return "首件";
        var value=input.path("purpose");
        check(value.isTextual());
        String purpose=value.asText().strip();
        if(purpose.isEmpty()) return "首件";
        check(Set.of("首件","巡检","换模","复检","专项排查").contains(purpose));
        return purpose;
    }

    // The opening snapshot is immutable, even after later readings and submission.
    private ObjectNode opened(UUID id) {
        return one("""
            SELECT jsonb_build_object('id',id,'reportNo','JY-'||report_no,'report','{}'::jsonb,'spec_id',spec_id,'snapshot',snapshot,'revision',0,
                'status','DRAFT','readings','[]'::jsonb,'photos','[]'::jsonb)::text FROM quality_inspection WHERE id=?
            """,id);
    }

    // Sampling scope is fixed at opening. A submit cannot hide a failed measurement.
    private static Set<String> selection(JsonNode in,JsonNode items) {
        Set<String> valid=new HashSet<>();
        for(var item:items) valid.add(text(item,"id"));
        if(!in.has("selected")) return valid;
        var selected=in.get("selected");
        check(selected.isArray() && !selected.isEmpty());
        Set<String> result=new HashSet<>();
        for(var key:selected) check(key.isTextual() && valid.contains(key.asText()) && result.add(key.asText()));
        return result;
    }

    private static PrivateImages.Image upload(JsonNode in,boolean photo) {
        return PrivateImages.upload(text(in,"name"),text(in,"mime"),text(in,"data"),photo);
    }
    static BigDecimal decimal(String value) {
        check(value.length()<=100 && value.matches("[+-]?(?:[0-9]+(?:\\.[0-9]+)?|\\.[0-9]+)"));
        return new BigDecimal(value);
    }
    static boolean passed(JsonNode item,String value) {
        if(text(item,"kind").equals("QUALITATIVE")) {
            check(value.equals("PASS") || value.equals("FAIL"));
            return value.equals("PASS");
        }
        check(text(item,"kind").equals("QUANTITATIVE"));
        BigDecimal low=null,high=null;
        if(item.has("nominal")) {
            check(!item.has("minVal") && !item.has("maxVal"));
            var center=decimal(text(item,"nominal"));
            low=center.add(decimal(text(item,"lower")));
            high=center.add(decimal(text(item,"upper")));
        } else {
            if(item.hasNonNull("minVal")) low=decimal(text(item,"minVal"));
            if(item.hasNonNull("maxVal")) high=decimal(text(item,"maxVal"));
            check(low!=null || high!=null);
        }
        check(low==null || high==null || low.compareTo(high)<=0);
        var actual=decimal(value);
        return (low==null || actual.compareTo(low)>=0) && (high==null || actual.compareTo(high)<=0);
    }
    static void validate(JsonNode in,int pages) {
        var items=in.path("items");
        check(items.isArray() && !items.isEmpty() && items.size()<=100);
        var ids=new HashSet<String>();
        var bubbles=new HashSet<Integer>();
        for(var i:items) {
            check(text(i,"id").length()<=100 && ids.add(text(i,"id")) && bubbles.add(number(i,"bubble",1,100)));
            text(i,"name");
            number(i,"samples",1,10);
            number(i,"page",1,pages);
            check(number(i,"rotation",0,270)%90==0);
            for(String key:List.of("x","y")) {
                var v=i.path(key);
                check(v.isNumber() && v.doubleValue()>=0 && v.doubleValue()<=1);
            }
            passed(i,text(i,"kind").equals("QUALITATIVE")?"PASS":"0");
        }
    }

    private ObjectNode confirmation(UUID id,UUID actor) {
        return one("""
            SELECT jsonb_build_object('id',id,'status',status,'revision',revision,'verdict',status)::text
            FROM quality_inspection WHERE id=? AND snapshot->>'openedBy'=? AND status IN ('PASSED','FAILED')
            """,id,actor.toString());
    }

    private ObjectNode record(Request request,UUID id,ObjectNode in,int revision,List<PrivateImages.Staged> files) {
        var tenant=TenantContext.requireTenant();
        var heads=db.queryForList("""
            SELECT h.snapshot::text snapshot,h.revision,h.status,h.report::text report FROM quality_inspection h
            CROSS JOIN tenant_runtime_state r WHERE h.id=? AND r.account_set_id=?::uuid AND r.database_id=?::uuid FOR UPDATE OF h
            """,id,tenant.accountSetId(),tenant.databaseId());
        found(!heads.isEmpty());
        requireActive(id);
        var head=heads.getFirst();
        String action=request.action,status=(String)head.get("status");
        current(revision==(long)head.get("revision"));
        var report=parse((String)head.get("report"));
        var items=parse((String)head.get("snapshot")).get("items");
        int edition=report.path("edition").asInt();
        if(action.equals("void") || action.equals("unaudit")) {
            boolean cancel=action.equals("void");
            current(status.equals("PASSED") || status.equals("FAILED") || cancel && status.equals("DRAFT"));
            if(cancel) {
                check(!in.hasNonNull("reason") || in.path("reason").isTextual());
                String reason=OperationReason.clean(in.path("reason").asText(""));
                check(reason.codePointCount(0,reason.length())<=200 && reason.indexOf(0)<0);
                report.put("voidReason",reason).put("voidedAt",java.time.Instant.now().toString());
                if(!status.equals("DRAFT")) report.put("verdict",status);
            } else report.remove(List.of("auditedBy","auditedAt","auditor"));
            String next=cancel?"VOIDED":"DRAFT";
            transition(id,revision,next,report);
            tasks.cancelFailedInspection(id);
            log(id,cancel?"VOID":"REVERSE_AUDIT",status,revision,next,revision+1,report);
            return inspection(id,null);
        }
        current("DRAFT".equals(status));
        check(selection(in,items).size()==items.size());
        var delta=JSON.createObjectNode().put("inspectionId",id.toString()).put("revision",revision+1);
        if(action.equals("measure")) {
            String key=text(in,"id"),value=text(in,"value");
            JsonNode item=null;
            for(var candidate:items) if(key.equals(text(candidate,"id"))) item=candidate;
            check(item!=null);
            int sample=number(in,"sample",1,item.get("samples").intValue()),round=number(in,"round",0,3);
            var history=db.queryForList("""
                SELECT passed FROM quality_measurement WHERE inspection_id=? AND edition=? AND item_id=? AND sample_no=? ORDER BY round_no
                """,Boolean.class,id,edition,key,sample);
            current(history.size()==round && (round==0 || !history.getLast()));
            boolean pass=passed(item,value);
            db.update("INSERT INTO quality_measurement VALUES(?,?,?,?,?,?,?)",id,key,sample,round,value,pass,edition);
            delta.put("itemId",key).put("sample",sample).put("round",round).put("passed",pass);
        } else {
            if(in.has("remark")) {
                check(in.path("remark").isTextual() && in.path("remark").asText().length()<=500 && in.path("remark").asText().indexOf(0)<0);
                report.put("remark",in.path("remark").asText().strip());
            }
            if(!files.isEmpty() || in.has("keepPhotos")) {
                savePhotos(id,revision,items,report,in,files);
                if(action.equals("photo"))delta.put("photoId",report.path("photos").get(report.path("photos").size()-1).asText());
            }
            if(in.has("readings") && !action.equals("photo")) {
                // The standard editor submits a complete replacement. Legacy mobile clients append rounds.
                if(in.path("replaceReadings").asBoolean(false)) {
                    edition=revision+1;
                    report.put("edition",edition);
                }
                appendReadings(id,items,in.get("readings"),edition);
            }
        }
        if(!action.equals("submit")) {
            transition(id,revision,"DRAFT",report);
            log(id,"SAVE_DRAFT",status,revision,"DRAFT",revision+1,report);
            return action.equals("save")?inspection(id,request.draftOwner):delta;
        }
        int required=0;
        for(var item:items) required+=item.path("samples").intValue();
        var results=db.queryForList("""
            SELECT DISTINCT ON(item_id,sample_no) passed FROM quality_measurement WHERE inspection_id=? AND edition=?
            ORDER BY item_id,sample_no,round_no DESC
            """,Boolean.class,id,edition);
        check(required==results.size());
        report.put("auditedBy",request.actor.toString()).put("auditor",request.name).put("auditedAt",java.time.Instant.now().toString());
        transition(id,revision,"SUBMITTED",report);
        String verdict=results.contains(false)?"FAILED":"PASSED";
        transition(id,revision+1,verdict,report);
        if(verdict.equals("FAILED")) {
            db.update("""
                INSERT INTO collab_event(kind,source_type,source_id,event_key)
                VALUES('QUALITY_FAILED','qualityInspection',?,?)
                """,id,"quality/"+id+"/"+(revision+2));
            db.queryForList("SELECT set_config('erp.collaboration','pending',true)");
        }
        log(id,"AUDIT",status,revision,verdict,revision+2,report);
        return request.draftOwner==null?inspection(id,null):confirmation(id,request.draftOwner);
    }

    private void transition(UUID id,int revision,String status,ObjectNode report) {
        current(db.update("""
            UPDATE quality_inspection SET revision=revision+1,status=?,report=?::jsonb WHERE id=? AND revision=?
            """,status,report.toString(),id,revision)==1);
    }

    private void log(UUID id,String action,String before,int oldVersion,String after,int version,ObjectNode report) {
        var state=action.equals("VOID")
            ?OperationLogCommand.state(STATUS,after,VERSION,version,VOID_REASON,report.path("voidReason").asText())
            :OperationLogCommand.state(STATUS,after,VERSION,version);
        logs.logCurrent(OperationLogCommand.success("QUALITY",action,"qualityInspection",id,null,
            OperationLogCommand.state(STATUS,before,VERSION,oldVersion),state));
    }

    private void savePhotos(UUID id,int revision,JsonNode items,ObjectNode report,ObjectNode in,List<PrivateImages.Staged> files) {
        List<String> existing=new ArrayList<>();
        if(report.has("photos"))report.path("photos").forEach(photo->existing.add(photo.asText()));
        else existing.addAll(db.queryForList("SELECT id::text FROM quality_file WHERE inspection_id=? ORDER BY ordinal",String.class,id));
        var keep=new LinkedHashSet<String>();
        if(in.has("keepPhotos")) {
            check(in.path("keepPhotos").isArray());
            for(var photo:in.path("keepPhotos"))check(existing.contains(photo.asText()) && keep.add(photo.asText()));
        } else keep.addAll(existing);
        check(keep.size()+files.size()<=6);
        var links=report.withObject("/photoItems");
        links.retain(keep);
        int ordinal=0;
        for(var file:files) {
            String photo=images.save(id,revision+2,"PHOTO",++ordinal,file).toString();
            keep.add(photo);
            String item=in.path("photos").path(ordinal-1).path("itemId").asText("");
            if(!item.isEmpty()) {
                check(selection(JSON.createObjectNode(),items).contains(item));
                links.put(photo,item);
            }
        }
        report.set("photos",JSON.valueToTree(keep));
    }

    // The sheet appends only new rounds. Reuse the same tolerances and enforce the persisted
    // prefix while holding the inspection row lock, so failed validation rolls back the entire sheet.
    private void appendReadings(UUID id,JsonNode items,JsonNode readings,int edition) {
        check(readings.isArray() && readings.size()<=4000);
        record Sample(String key,int number) {}
        record Last(int round,boolean pass) {}
        var definitions=new HashMap<String,JsonNode>();
        for(var item:items) definitions.put(text(item,"id"),item);
        var last=new HashMap<Sample,Last>();
        for(var row:db.queryForList("""
            SELECT DISTINCT ON(item_id,sample_no) item_id,sample_no,round_no,passed FROM quality_measurement
            WHERE inspection_id=? AND edition=? ORDER BY item_id,sample_no,round_no DESC
            """,id,edition))
            last.put(new Sample((String)row.get("item_id"),(int)row.get("sample_no")),
                new Last((int)row.get("round_no"),(boolean)row.get("passed")));
        var rows=new ArrayList<Object[]>();
        for(var r:readings) {
            var key=text(r,"id");
            var item=definitions.get(key);
            check(item!=null);
            var sample=new Sample(key,number(r,"sample",1,item.get("samples").intValue()));
            int round=number(r,"round",0,3);
            var previous=last.get(sample);
            current(previous==null ? round==0 : round==previous.round()+1 && !previous.pass());
            var value=text(r,"value");
            boolean pass=passed(item,value);
            rows.add(new Object[]{id,key,sample.number(),round,value,pass,edition});
            last.put(sample,new Last(round,pass));
        }
        if(!rows.isEmpty()) db.batchUpdate("INSERT INTO quality_measurement VALUES(?,?,?,?,?,?,?)",rows);
    }

    List<Map<String,Object>> products(String[] terms) {
        check(Arrays.stream(terms).allMatch(term -> term.length() <= 100));
        return db.queryForList("""
            SELECT id,code,name,spec FROM md_product
            WHERE NOT EXISTS (SELECT FROM unnest(?::text[]) AS search(term)
                WHERE strpos(lower(concat_ws(' ',code,name,spec)),lower(search.term))=0)
            ORDER BY enabled DESC,code,id LIMIT 100
            """,(Object) terms);
    }

    List<ObjectNode> archive(UUID product) {
        return db.queryForList("""
            SELECT definition::text FROM quality_spec WHERE product_id=? AND stage='DAILY'
              AND status='PUBLISHED' ORDER BY version DESC
            """,String.class,product).stream().map(QualityService::parse).toList();
    }

    private void requireDraftOwner(UUID id,UUID actor) {
        found(!db.queryForList("""
            SELECT id FROM quality_inspection WHERE id=? AND status='DRAFT' AND snapshot->>'openedBy'=? FOR UPDATE
            """,id,actor.toString()).isEmpty());
    }

    List<Map<String,Object>> history(UUID product,int page,UUID draftOwner,DeletionAccess access,String[] terms,String status) {
        check(page>=0 && page<=1000000 && Arrays.stream(terms).allMatch(term -> term.length() <= 100) && Set.of("","DRAFT","PASSED","FAILED","VOIDED").contains(status));
        var rows=db.queryForList("""
            SELECT h.id,h.status,h.revision,h.snapshot->>'openedBy' creator,'JY-'||h.report_no AS "reportNo",
              coalesce(h.snapshot#>>'{product,code}',p.code) code,coalesce(h.snapshot#>>'{product,name}',p.name) name,s.version,h.snapshot->>'purpose' purpose,
              h.snapshot->>'openedAt' AS "openedAt",h.snapshot->>'mold' mold,h.snapshot->>'heat' heat
            FROM quality_inspection h JOIN quality_spec s ON s.id=h.spec_id
            JOIN md_product p ON p.id=s.product_id WHERE (?::uuid IS NULL OR s.product_id=?)
              AND NOT EXISTS(SELECT FROM quality_receipt WHERE payload->>'discardedDraft'=h.id::text)
              AND (?::uuid IS NULL OR (h.status='DRAFT' AND h.snapshot->>'openedBy'=?::text))
              AND (?='' OR h.status=?)
              AND NOT EXISTS (SELECT FROM unnest(?::text[]) AS search(term)
                WHERE strpos(lower(concat_ws(' ','JY-'||h.report_no,p.code,p.name,p.spec,h.snapshot#>>'{product,code}',
                    h.snapshot#>>'{product,name}',h.snapshot#>>'{product,spec}')),lower(search.term))=0)
            ORDER BY h.snapshot->>'openedAt' DESC NULLS LAST,h.id LIMIT 31 OFFSET ?
            """,product,product,draftOwner,draftOwner,status,status,terms,page*30);
        rows.forEach(access::describe);
        return rows;
    }

    // One statement keeps the engineering and inspection views on the same committed baseline.
    ObjectNode versions(UUID product) {
        return one("""
            SELECT jsonb_build_object('activeInspection',(
              SELECT definition FROM quality_spec WHERE product_id=d.product_id
                AND stage='DAILY' AND status='PUBLISHED' ORDER BY version DESC LIMIT 1),
              'latestDrawing',CASE WHEN d.id IS NOT NULL THEN jsonb_build_object('drawingId',d.id,'productId',d.product_id,'version',d.version,'status',d.status,
                'original',(SELECT id FROM quality_file WHERE drawing_id=d.id AND kind='ORIGINAL'),
                'pages',(SELECT jsonb_agg(jsonb_build_object('id',id,'width',width,'height',height) ORDER BY ordinal)
                         FROM quality_file WHERE drawing_id=d.id AND kind='PAGE')) END)::text
            FROM md_product p LEFT JOIN LATERAL (
              SELECT * FROM quality_drawing WHERE product_id=p.id AND status='PUBLISHED' ORDER BY version DESC LIMIT 1
            ) d ON true WHERE p.id=?
            """,product);
    }

    private ObjectNode one(String sql,Object... args) {
        var rows=db.queryForList(sql,String.class,args);
        found(!rows.isEmpty());
        return parse(rows.getFirst());
    }
    ObjectNode drawing(UUID id) {
        return one("""
            SELECT jsonb_build_object('drawingId',d.id,'productId',product_id,'version',d.version,'status',status,
              'original',(SELECT id FROM quality_file WHERE drawing_id=d.id AND kind='ORIGINAL'),
              'pages',(SELECT jsonb_agg(jsonb_build_object('id',id,'width',width,'height',height) ORDER BY ordinal)
                       FROM quality_file WHERE drawing_id=d.id AND kind='PAGE'))::text
            FROM quality_drawing d WHERE id=? AND status='PUBLISHED'
            """,id);
    }
    ObjectNode inspection(UUID id,UUID draftOwner) {
        return one("""
            SELECT ((to_jsonb(h)-'report_no')||jsonb_build_object('reportNo','JY-'||h.report_no,'readings',coalesce((SELECT jsonb_agg(jsonb_build_object(
              'id',item_id,'sample',sample_no,'round',round_no,'value',reading,'passed',passed)
              ORDER BY item_id,sample_no,round_no) FROM quality_measurement WHERE inspection_id=h.id AND edition=coalesce((h.report->>'edition')::bigint,0)),'[]'),
              'photos',coalesce(h.report->'photos',(SELECT jsonb_agg(id ORDER BY ordinal) FROM quality_file WHERE inspection_id=h.id),'[]')))::text
            FROM quality_inspection h WHERE id=?
              AND NOT EXISTS(SELECT FROM quality_receipt WHERE payload->>'discardedDraft'=h.id::text)
              AND (?::uuid IS NULL OR (h.status='DRAFT' AND h.snapshot->>'openedBy'=?::text))
            """,id,draftOwner,draftOwner);
    }
}
