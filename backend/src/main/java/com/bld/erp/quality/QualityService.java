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

    private record Request(UUID actor,UUID key,String hash,UUID draftOwner,UUID inspection,String action) {}

    @TenantTransactional(propagation=org.springframework.transaction.annotation.Propagation.NEVER)
    public ObjectNode write(String action,UUID owner,ObjectNode input,UUID actor,UUID draftOwner) {
        check(!input.has("path") && !input.has("filePath") && !input.has("privateRoot"));
        UUID key=uuid(input,"requestId");
        int revision=number(input,"expectedRevision",0,Integer.MAX_VALUE);
        String hash=PrivateImages.digest((action+"/"+owner+"/"+input).getBytes(java.nio.charset.StandardCharsets.UTF_8));
        var request=new Request(actor,key,hash,draftOwner,owner,action);
        boolean photo=action.equals("photo");
        if(action.equals("submit") && input.has("photos")) {
            var photos=input.get("photos");
            check(photos.isArray() && photos.size()<=6);
            if(!photos.isEmpty()) {
                var previous=transaction.execute(tx->{
                    var prior=replay(request);
                    if(prior==null) checkDraft(owner,revision);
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

        ObjectNode describe(ObjectNode inspection) {
            String status=inspection.path("status").asText();
            String creator=inspection.path("snapshot").path("openedBy").asText();
            if("DRAFT".equals(status)) inspection.put("ownDraft",actor.toString().equals(creator));
            boolean allowed=allowed(status,creator);
            return inspection.put("canDelete",allowed).put("deleteRequiresReason",allowed && !"DRAFT".equals(status));
        }

        void describe(Map<String,Object> row) {
            String status=(String)row.get("status");
            boolean allowed=allowed(status,(String)row.remove("creator"));
            row.put("canDelete",allowed);
            row.put("deleteRequiresReason",allowed && !"DRAFT".equals(status));
        }
    }

    private static int deletionVersion(ObjectNode body) {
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
        int revision=deletionVersion(body);
        var rows=db.queryForList("""
            SELECT h.status,h.revision,h.snapshot->>'openedBy' creator
            FROM quality_inspection h CROSS JOIN tenant_runtime_state r
            WHERE h.id=? AND r.account_set_id=?::uuid AND r.database_id=?::uuid FOR UPDATE OF h
            """,id,tenant.accountSetId(),tenant.databaseId());
        found(!rows.isEmpty());
        requireActive(id);
        var row=rows.getFirst();
        String status=(String)row.get("status");
        boolean draft="DRAFT".equals(status);
        if(!access.allowed(status,(String)row.get("creator")))
            throw new ResponseStatusException(HttpStatus.FORBIDDEN,
                draft?"仅开单本人或管理员可以删除检验草稿":"仅管理员可以删除已提交的检验记录");
        current(revision==(long)row.get("revision"));
        String reason=deletionReason(body.path("reason"),draft);
        db.update("""
            INSERT INTO quality_receipt(actor,request_id,payload,result)
            VALUES(?,?,jsonb_build_object('discardedDraft',?::text,'revision',?,'originalStatus',?::text,
                'reason',?::text,'deletedAt',clock_timestamp()),'{"deleted":true}'::jsonb)
            """,access.actor(),UUID.randomUUID(),id,revision,status,reason);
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
        if (request.action.equals("open")) requireActive(uuid(result,"id"));
        if(request.draftOwner!=null) {
            if(request.action.equals("submit")) {
                current(request.inspection.equals(uuid(result,"id")));
                return confirmation(request.inspection,request.actor);
            }
            requireDraftOwner(request.inspection==null?uuid(result,"id"):request.inspection,request.actor);
        }
        // Previously stored full responses remain replayable. New pointers only reference immutable data.
        return switch(result.path("lookup").asText()) {
            case "drawing" -> drawing(uuid(result,"id"));
            case "spec" -> one("SELECT definition::text FROM quality_spec WHERE id=?",uuid(result,"id"));
            case "open" -> opened(uuid(result,"id"));
            case "submit" -> inspection(uuid(result,"id"),request.draftOwner);
            default -> result;
        };
    }

    private ObjectNode apply(Request request,String action,UUID owner,ObjectNode input,int revision,
                             List<PrivateImages.Staged> files) {
        // Recheck the key after rendering: an identical request may already have won publication.
        var prior=replay(request);
        if(prior!=null) return prior;
        ObjectNode result=switch(action) {
            case "drawing","spec","open" -> publish(action,input,revision,files,request.actor);
            case "measure","photo","submit" -> record(action,owner,input,revision,files,request.draftOwner);
            default -> throw bad();
        };
        String pointer=switch(action) {
            case "drawing" -> result.has("drawingId")?"drawingId":null;
            case "spec" -> "specId";
            case "open","submit" -> "id";
            default -> null;
        };
        var receipt=pointer==null?result:JSON.createObjectNode().put("lookup",action).put("id",text(result,pointer));
        db.update("""
            INSERT INTO quality_receipt(actor,request_id,payload,result) VALUES(?,?,jsonb_build_object('hash',?::text),?::jsonb)
            """,request.actor,request.key,request.hash,receipt.toString());
        return result;
    }

    private ObjectNode publish(String action,ObjectNode in,int revision,List<PrivateImages.Staged> files,UUID actor) {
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
        snapshot.put("openedBy",actor.toString());
        var productInfo=db.queryForMap("SELECT code,name,spec FROM md_product WHERE id=?",product);
        snapshot.set("product",JSON.valueToTree(productInfo));
        snapshot.put("purpose",inspectionPurpose(in)).put("openedAt",java.time.Instant.now().toString());
        for(String field:List.of("mold","heat","location","task")) {
            var value=in.path(field);
            check(!in.hasNonNull(field) || value.isTextual() && value.asText().length()<=100);
            snapshot.put(field,value.asText("").strip());
        }
        db.update("INSERT INTO quality_inspection(id,spec_id,snapshot) VALUES(?,?,?::jsonb)",id,spec,snapshot.toString());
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
            SELECT jsonb_build_object('id',id,'spec_id',spec_id,'snapshot',snapshot,'revision',0,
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

    private ObjectNode record(String action,UUID id,ObjectNode in,int revision,List<PrivateImages.Staged> files,UUID draftOwner) {
        var heads=db.queryForList("""
            SELECT snapshot::text snapshot,revision,status FROM quality_inspection WHERE id=? FOR UPDATE
            """,id);
        found(!heads.isEmpty());
        requireActive(id);
        var head=heads.getFirst();
        current("DRAFT".equals(head.get("status")) && revision==(long)head.get("revision"));
        var items=parse((String)head.get("snapshot")).get("items");
        check(selection(in,items).size()==items.size());
        var delta=JSON.createObjectNode().put("inspectionId",id.toString()).put("revision",revision+1);
        if(action.equals("photo")) {
            int index=db.queryForObject("SELECT count(*) FROM quality_file WHERE inspection_id=?",Integer.class,id)+1;
            check(index<=6);
            delta.put("photoId",images.save(id,1,"PHOTO",index,files.getFirst()).toString());
        } else if(action.equals("measure")) {
            String key=text(in,"id"),value=text(in,"value");
            JsonNode item=null;
            for(var candidate:items) if(key.equals(text(candidate,"id"))) item=candidate;
            check(item!=null);
            int sample=number(in,"sample",1,item.get("samples").intValue()),round=number(in,"round",0,3);
            var history=db.queryForList("""
                SELECT passed FROM quality_measurement WHERE inspection_id=? AND item_id=? AND sample_no=? ORDER BY round_no
                """,Boolean.class,id,key,sample);
            current(history.size()==round && (round==0 || !history.getLast()));
            boolean pass=passed(item,value);
            db.update("INSERT INTO quality_measurement VALUES(?,?,?,?,?,?)",id,key,sample,round,value,pass);
            delta.put("itemId",key).put("sample",sample).put("round",round).put("passed",pass);
        } else {
            if(in.has("readings")) appendReadings(id,items,in.get("readings"));
            if(!files.isEmpty()) {
                int index=db.queryForObject("SELECT count(*) FROM quality_file WHERE inspection_id=?",Integer.class,id);
                check(index+files.size()<=6);
                for(var file:files) images.save(id,1,"PHOTO",++index,file);
            }
            int required=0;
            for(var item:items) required+=item.path("samples").intValue();
            var results=db.queryForList("""
                SELECT DISTINCT ON(item_id,sample_no) passed FROM quality_measurement WHERE inspection_id=?
                ORDER BY item_id,sample_no,round_no DESC
                """,Boolean.class,id);
            check(required==results.size());
            db.update("UPDATE quality_inspection SET status='SUBMITTED',revision=revision+1 WHERE id=?",id);
            boolean failed=results.contains(false);
            db.update("UPDATE quality_inspection SET status=?,revision=revision+1 WHERE id=?",failed?"FAILED":"PASSED",id);
            if(failed) {
                db.update("""
                    INSERT INTO collab_event(kind,source_type,source_id,event_key)
                    VALUES('QUALITY_FAILED','qualityInspection',?,?)
                    """,id,"quality/"+id);
                db.queryForList("SELECT set_config('erp.collaboration','pending',true)");
            }
            return draftOwner==null?inspection(id,null):confirmation(id,draftOwner);
        }
        db.update("UPDATE quality_inspection SET revision=revision+1 WHERE id=?",id);
        return delta;
    }

    // The sheet appends only new rounds. Reuse the same tolerances and enforce the persisted
    // prefix while holding the inspection row lock, so failed validation rolls back the entire sheet.
    private void appendReadings(UUID id,JsonNode items,JsonNode readings) {
        check(readings.isArray() && readings.size()<=4000);
        record Sample(String key,int number) {}
        record Last(int round,boolean pass) {}
        var definitions=new HashMap<String,JsonNode>();
        for(var item:items) definitions.put(text(item,"id"),item);
        var last=new HashMap<Sample,Last>();
        for(var row:db.queryForList("""
            SELECT DISTINCT ON(item_id,sample_no) item_id,sample_no,round_no,passed FROM quality_measurement
            WHERE inspection_id=? ORDER BY item_id,sample_no,round_no DESC
            """,id))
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
            rows.add(new Object[]{id,key,sample.number(),round,value,pass});
            last.put(sample,new Last(round,pass));
        }
        if(!rows.isEmpty()) db.batchUpdate("INSERT INTO quality_measurement VALUES(?,?,?,?,?,?)",rows);
    }

    List<Map<String,Object>> products(String query) {
        check(query.length()<=100);
        return db.queryForList("""
            SELECT id,code,name,spec FROM md_product
            WHERE strpos(lower(concat_ws(' ',code,name,spec)),lower(?))>0
            ORDER BY enabled DESC,code,id LIMIT 100
            """,query.strip());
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

    List<Map<String,Object>> history(UUID product,int page,UUID draftOwner,DeletionAccess access) {
        check(page>=0 && page<=1000000);
        var rows=db.queryForList("""
            SELECT h.id,h.status,h.revision,h.snapshot->>'openedBy' creator,p.code,p.name,s.version,h.snapshot->>'purpose' purpose,
              h.snapshot->>'openedAt' AS "openedAt",h.snapshot->>'mold' mold,h.snapshot->>'heat' heat
            FROM quality_inspection h JOIN quality_spec s ON s.id=h.spec_id
            JOIN md_product p ON p.id=s.product_id WHERE (?::uuid IS NULL OR s.product_id=?)
              AND NOT EXISTS(SELECT FROM quality_receipt WHERE payload->>'discardedDraft'=h.id::text)
              AND (?::uuid IS NULL OR (h.status='DRAFT' AND h.snapshot->>'openedBy'=?::text))
            ORDER BY h.snapshot->>'openedAt' DESC NULLS LAST,h.id LIMIT 31 OFFSET ?
            """,product,product,draftOwner,draftOwner,page*30);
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
            SELECT (to_jsonb(h)||jsonb_build_object('readings',coalesce((SELECT jsonb_agg(jsonb_build_object(
              'id',item_id,'sample',sample_no,'round',round_no,'value',reading,'passed',passed)
              ORDER BY item_id,sample_no,round_no) FROM quality_measurement WHERE inspection_id=h.id),'[]'),
              'photos',coalesce((SELECT jsonb_agg(id ORDER BY ordinal) FROM quality_file WHERE inspection_id=h.id),'[]')))::text
            FROM quality_inspection h WHERE id=?
              AND NOT EXISTS(SELECT FROM quality_receipt WHERE payload->>'discardedDraft'=h.id::text)
              AND (?::uuid IS NULL OR (h.status='DRAFT' AND h.snapshot->>'openedBy'=?::text))
            """,id,draftOwner,draftOwner);
    }
}
