package com.bld.erp.production.application;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.bld.erp.shared.application.DocumentLockService;
import com.bld.erp.shared.application.OperationReason;
import com.bld.erp.system.tenant.*;
import java.util.*;
import java.util.function.*;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

@Service
public class ProductionWriteCoordinator {
    private static final Map<String,String> TABLES=Map.of(
        "productionPlan","production_plan","productionTask","production_task",
        "materialIssue","production_material_issue","materialReturn","production_material_return",
        "materialScrap","production_material_scrap","productIn","production_completion");
    private final TenantJdbc db;
    private final ProductionAudit audit;
    private final DocumentLockService locks;
    private final ProductionTaskAppService plans;

    public ProductionWriteCoordinator(TenantJdbc db,ProductionAudit audit,DocumentLockService locks,ProductionTaskAppService plans) {
        this.plans=plans;
        this.db=db;
        this.audit=audit;
        this.locks=locks;
    }

    public static boolean supports(String type) { return TABLES.containsKey(type); }

    public static final class QueueBusy extends ResponseStatusException {
        QueueBusy() { super(HttpStatus.CONFLICT,"供需正在更新，请重新试算"); }
    }

    public static final class VersionConflict extends ResponseStatusException {
        VersionConflict() { super(HttpStatus.CONFLICT,"生产单据已变化，请对照当前内容后重新加载"); }
    }

    private static ResponseStatusException invalid() {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST,"请提供有效的版本或请求编号");
    }

    public <T> T parse(JsonNode body,Class<T> type) {
        try { return audit.json().treeToValue(body,type); }
        catch (java.io.IOException e) { throw invalid(); }
    }

    public static void checkMaterialFields(JsonNode body) {
        if (body.isArray()) { body.forEach(ProductionWriteCoordinator::checkMaterialFields); return; }
        if (!body.isObject()) return;
        body.fields().forEachRemaining(entry -> {
            String key=entry.getKey().replaceAll("[^a-zA-Z]","").toLowerCase(java.util.Locale.ROOT);
            var v=entry.getValue();
            if (v instanceof com.fasterxml.jackson.databind.node.NumericNode numeric && numeric.isFloatingPointNumber()
                    && (numeric.isNaN() || numeric.isBigDecimal() && numeric.decimalValue().abs()
                        .compareTo(java.math.BigDecimal.valueOf(Double.MAX_VALUE)) > 0)) throw invalid();
            if ("reworkpendingqty".equals(key) && !v.isNull() && !v.asText().matches("0+([.]0+)?"))
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"不支持待判数量");
            if (key.contains("backflush") || "BACKFLUSH".equalsIgnoreCase(v.asText("").strip()) && key.contains("issue") || (key.equals("issuestrategy") && !"ISSUE".equals(v.asText())))
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"不支持该领料方式");
            if (key.equals("issuetype") && !v.isNull()) MaterialIssueAppService.issueType(v.asText());
            if (Set.of("supplementreason","approvedsupplementlimit","heatlotno","moldno").contains(key)
                    && !v.isNull() && !v.isTextual())
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"补料信息和批号、模具号必须使用文本");
            if (v.isContainerNode()) checkMaterialFields(v);
        });
    }

    public static String reason(JsonNode body) {
        if (body==null || !body.isObject()) throw invalid();
        for (String k:List.of("reason","voidReason"))
            if (body.hasNonNull(k) && !body.path(k).isTextual()) throw invalid();
        return OperationReason.clean(body.path("reason").asText(body.path("voidReason").asText("")));
    }

    private static Long version(JsonNode body) {
        var node=body.path("expectedVersion");
        if (node.isMissingNode() || node.isNull()) return null;
        if (!node.asText().matches("0|[1-9][0-9]{0,18}")) throw invalid();
        try { return Long.valueOf(node.asText()); }
        catch (NumberFormatException ex) { throw invalid(); }
    }

    private void validateBom(JsonNode input) {
        String id=input.path("expectedBomId").asText("");
        String revision=input.path("expectedBomRevision").asText("");
        String version=input.path("expectedBomVersion").asText("");
        if (id.isBlank() || revision.isBlank() || version.isBlank()) throw invalid();
        if (!Boolean.TRUE.equals(db.queryForObject("""
            SELECT EXISTS(SELECT FROM prod_bom b WHERE b.id::text=? AND b.version_no::text=?
                AND b.code=? AND b.enabled AND b.is_current AND b.audit_status='AUDITED' AND %s=?)
            """.formatted(BomIntegrity.REVISION),Boolean.class,id,version,input.path("bomCode").asText(""),revision)))
            throw new ResponseStatusException(HttpStatus.CONFLICT,"BOM 已换版，请重新选择母件");
    }

    @TenantTransactional
    public Map<String,Object> batch(String type,String action,JsonNode body,Function<String,Map<String,Object>> command) {
        checkMaterialFields(body);
        var targets=body.path("targets");
        if (!targets.isArray() || targets.isEmpty() || targets.size()>100) throw invalid();
        var sorted=new TreeMap<String,JsonNode>();
        for (var target:targets) {
            String number=target.path("billNo").asText("").strip();
            if (number.isEmpty() || sorted.put(number,target)!=null) throw invalid();
        }
        ProductionAudit.Command batchCommand=null;
        if (body.hasNonNull("requestId")) {
            UUID key;
            try { key=UUID.fromString(body.path("requestId").asText()); }
            catch (IllegalArgumentException ex) { throw invalid(); }
            BomIntegrity.beginReference(db);
            db.lockInventoryState();
            db.queryForList("SELECT pg_advisory_xact_lock(hashtextextended(?,0))","production-request:"+key);
            batchCommand=audit.command(TABLES.get(type),"BATCH_"+action,key,sorted.firstKey(),body,reason(body));
            var replay=audit.replay(batchCommand);
            if (replay!=null) return replay;
        }
        var results=new ArrayList<Map<String,Object>>();
        sorted.forEach((number,target)->{
            ObjectNode item=body.deepCopy();
            item.remove(List.of("targets","requestId"));
            item.set("expectedVersion",target.path("expectedVersion"));
            results.add(execute(type,number,action,item,()->command.apply(number)));
        });
        var receipt=Map.<String,Object>of("results",results,"count",results.size());
        if (batchCommand!=null) audit.record(batchCommand,null,sorted.firstKey(),receipt);
        return receipt;
    }

    static String outputReason(String raw) {
        String clean=OperationReason.clean(raw);
        if (clean.codePoints().anyMatch(c->Character.isISOControl(c) || Character.getType(c)==Character.FORMAT))
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"原因不能包含控制符或格式字符");
        return clean;
    }

    @TenantTransactional
    public Map<String,Object> replenish(String number,UUID line,JsonNode body) {
        if (!(body instanceof ObjectNode input) || input.size()!=4 || !input.hasNonNull("expectedVersion")
            || !input.hasNonNull("requestId") || outputReason(reason(input)).isBlank()
            || !input.path("qty").isTextual() || !input.path("qty").asText().matches("[0-9]{1,14}([.][0-9]{1,4})?"))
            throw invalid();
        var qty=new java.math.BigDecimal(input.path("qty").asText());
        if (qty.signum()<=0 || !input.has("reason")) throw invalid();
        var bound=input.deepCopy().put("completionLine",line.toString());
        return execute("productIn",number,"REPLENISH",bound,()->plans.replenish(number,line,qty,reason(input)));
    }

    private List<ProductionParents.Draft> drafts(JsonNode body) {
        var input=body.has("parentLines")?body.get("parentLines"):audit.json().createArrayNode().add(body);
        if (!input.isArray() || input.isEmpty() || input.size()>100) throw ProductionParents.bad();
        int count=0;
        var lines=new ArrayList<ProductionParents.Draft>();
        for (var item:input) {
            count+=item.path("materials").size();
            if (!(item instanceof ObjectNode node) || count>5000 || item.hasNonNull("planNo") || item.hasNonNull("planLineId")
                    || item.hasNonNull("sourceLineId") || item.path("materials").size()>500) throw ProductionParents.bad();
            var row=node.deepCopy();
            if (!row.has("plannedQty")) row.set("plannedQty",row.get("qty"));
            if (!row.has("departmentCode")) row.set("departmentCode",body.get("departmentCode"));
            if (!row.has("remark")) row.set("remark",row.get("productLineRemark"));
            lines.add(parse(row,ProductionParents.Draft.class));
        }
        return lines;
    }

    public static ObjectNode singleParent(JsonNode body) {
        if (!(body instanceof ObjectNode object)) throw invalid();
        var request=object.deepCopy();
        if (body.has("parentLines") && (body.has("parentLineId") || body.has("lines") || body.has("materials")))
            throw ProductionParents.bad();
        if (body.has("parentLines")) {
            var items=body.get("parentLines");
            if (!items.isArray() || items.size()!=1 || !(items.get(0) instanceof ObjectNode line))
                throw ProductionParents.bad();
            for (var field:List.of("billNo","requestId","expectedVersion","parentLines"))
                if (line.has(field)) throw ProductionParents.bad();
            request.remove("parentLines");
            request.setAll(line);
        }
        if (request.has("materials") && request.has("lines")) throw ProductionParents.bad();
        if (request.has("materials")) request.set("lines",request.remove("materials"));
        return request;
    }

    /** The request and CAS belong to the document. Each generated draft owns one source parent. */
    @TenantTransactional
    public Map<String,Object> pushParents(String number,String action,JsonNode body,
            BiFunction<String,JsonNode,Map<String,Object>> actionForRow) {
        return execute("productionTask",number,action,body,()->{
            var input=body.has("parentLines")?body.get("parentLines"):audit.json().createArrayNode().add(body);
            if (!input.isArray() || input.isEmpty() || input.size()>100) throw ProductionParents.bad();
            if (body.has("parentLines") && (body.has("parentLineId") || body.has("lines") || body.has("materials")))
                throw ProductionParents.bad();
            var shared=((ObjectNode)body).deepCopy();
            shared.remove("parentLines");
            int count=0;
            var seen=new HashSet<UUID>();
            var results=new ArrayList<Map<String,Object>>();
            for (var node:input) {
                if (!(node instanceof ObjectNode line) || line.hasNonNull("billNo") && !line.path("billNo").asText().isBlank())
                    throw ProductionParents.bad();
                if (line.has("materials") && line.has("lines") || line.has("parentLines")
                        || body.has("parentLines") && (line.has("requestId") || line.has("expectedVersion"))) throw ProductionParents.bad();
                int size=Math.max(line.path("materials").size(),line.path("lines").size());
                count+=size;
                if (size>500 || count>5000) throw ProductionParents.bad();
                var data=shared.deepCopy();
                data.setAll(line);
                if (action.equals("ISSUE") && data.has("materials")) data.set("lines",data.remove("materials"));
                var row=ProductionParents.select(db,number,data);
                if (!seen.add(row.id())) throw ProductionParents.bad();
                if (db.queryForObject("SELECT closed OR frozen FROM production_task_parent_line WHERE id=?",Boolean.class,row.id()))
                    throw ProductionParents.conflict();
                ProductionParents.verifyParent(row,data);
                if (action.equals("ISSUE")) ProductionParents.verifyMaterialKeys(db,row,data);
                var result=new LinkedHashMap<>(actionForRow.apply(row.number(),data));
                result.put("parentLineId",row.id());
                if (!results.isEmpty()) {
                    var table=action.equals("ISSUE")?"production_material_issue":"production_completion";
                    captureGenerated(table,db.queryForObject("SELECT id FROM "+table+" WHERE bill_no=?",UUID.class,result.get("billNo")));
                }
                results.add(result);
            }
            var result=new LinkedHashMap<>(results.getFirst());
            result.put("parentLines",results);
            return result;
        });
    }

    /** Each return draft has one immutable source issue. The envelope commits or rolls back together. */
    @TenantTransactional
    public Map<String,Object> returnParents(JsonNode body,Function<JsonNode,Map<String,Object>> save) {
        if (body.path("parentLines").size()<=1) {
            var input=singleParent(body);
            return execute("materialReturn",null,"SAVE",input,()->save.apply(input));
        }
        if (!(body instanceof ObjectNode object) || !body.path("parentLines").isArray()
                || body.path("parentLines").size()>100 || body.has("expectedVersion") || body.has("billNo")
                || body.has("sourceOrderNo") || body.has("parentLineId") || body.has("lines") || body.has("materials"))
            throw ProductionParents.bad();
        return execute("materialReturn",null,"SAVE",body,()->{
            var shared=object.deepCopy();
            shared.remove("parentLines");
            var inputs=new ArrayList<ObjectNode>();
            var seen=new HashSet<String>();
            UUID document=null;
            int count=0;
            for (var line:body.path("parentLines")) {
                var envelope=shared.deepCopy();
                envelope.putArray("parentLines").add(line);
                var input=singleParent(envelope);
                count+=input.path("lines").size();
                if (!seen.add(input.path("parentLineId").asText()) || !input.hasNonNull("parentLineId")
                        || input.path("lines").size()>500 || count>5000) throw ProductionParents.bad();
                var source=ProductionParents.verifySource(db,input,input.path("sourceOrderNo").asText().strip());
                if (source==null || document!=null && !document.equals(source)) throw ProductionParents.conflict();
                document=source;
                inputs.add(input);
            }
            var drafts=new ArrayList<Map<String,Object>>();
            for (var input:inputs) {
                var saved=save.apply(input);
                if (!drafts.isEmpty()) captureGenerated("production_material_return",UUID.fromString(saved.get("id").toString()));
                drafts.add(saved);
            }
            var result=new LinkedHashMap<>(drafts.getFirst());
            result.put("parentLines",drafts);
            return result;
        });
    }

    public String executionNo(JsonNode input,boolean material) {
        var row=ProductionParents.select(db,input.path("sourceOrderNo").asText().strip(),input);
        if (db.queryForObject("SELECT closed OR frozen FROM production_task_parent_line WHERE id=?",Boolean.class,row.id()))
            throw ProductionParents.conflict();
        ProductionParents.verifyParent(row,input);
        if (material) ProductionParents.verifyMaterialKeys(db,row,input);
        return row.number();
    }

    public static ObjectNode lineCommand(JsonNode body,int lineNo) {
        if (!(body instanceof ObjectNode object) || lineNo<1) throw invalid();
        return object.deepCopy().put("targetLineNo",lineNo);
    }

    private Map<String,Object> changeParent(UUID document,String number,String action,JsonNode body,String reason) {
        var row=ProductionParents.select(db,number,body);
        var state=db.queryForMap("""
            SELECT l.line_no,l.closed,l.frozen,h.status,h.frozen_status
            FROM production_task_parent_line l JOIN production_task h ON h.id=l.task_id
            WHERE l.id=? AND l.task_id=? AND l.managed
            """,row.id(),document);
        boolean closing=action.equals("LINE_CLOSE") || action.equals("LINE_UNCLOSE");
        boolean set=action.equals("LINE_CLOSE") || action.equals("LINE_FREEZE");
        if (!"AUDITED".equals(state.get("status")) || !"NORMAL".equals(state.get("frozen_status"))
                || !Objects.equals(state.get("line_no"),body.path("targetLineNo").asInt())
                || Boolean.TRUE.equals(state.get(closing?"frozen":"closed"))
                || Objects.equals(set,state.get(closing?"closed":"frozen"))) throw ProductionParents.conflict();
        if (closing && set) checkClose(row.id());
        db.update(closing ? "UPDATE production_task_parent_line SET closed=? WHERE id=?"
                          : "UPDATE production_task_parent_line SET frozen=? WHERE id=?",set,row.id());
        db.update(closing
            ? "UPDATE production_task_material_snapshot SET line_close_status=?,line_close_reason=? WHERE task_id=?"
            : "UPDATE production_task_material_snapshot SET line_frozen_status=?,line_frozen_reason=? WHERE task_id=?",
            closing?(set?"CLOSED":"OPEN"):(set?"FROZEN":"NORMAL"),reason,row.id());
        // The first execution also owns document state. Its independent flags live on the
        // parent link. Other executions additionally project state for legacy selectors.
        if (!row.id().equals(document)) {
            db.update(closing ? """
                UPDATE production_task SET close_status=?,close_reason=?,closed_by=?::uuid,
                    closed_at=CASE WHEN ? THEN now() END WHERE id=?
                """ : """
                UPDATE production_task SET frozen_status=?,frozen_reason=?,frozen_by=?::uuid,
                    frozen_at=CASE WHEN ? THEN now() END WHERE id=?
                """,closing?(set?"CLOSED":"OPEN"):(set?"FROZEN":"NORMAL"),
                set?reason:null,set?audit.session().currentUserId():null,set,row.id());
        }
        if (closing) {
            boolean complete=set && db.queryForObject("""
                SELECT NOT EXISTS(SELECT FROM production_task_parent_balance
                    WHERE task_id=? AND (frozen OR NOT closed AND completed_qty+scrap_qty<planned_qty))
                """,Boolean.class,document);
            db.update("""
                UPDATE production_task SET close_status=?,close_reason=?,closed_by=?::uuid,closed_at=CASE WHEN ? THEN now() END
                WHERE id=?
                """,complete?"CLOSED":"OPEN",complete?reason:null,complete?audit.session().currentUserId():null,complete,document);
        }
        return Map.of("billNo",number,"parentLineId",row.id(),"action",action);
    }

    private void checkClose(UUID task) {
        if (db.queryForObject("""
            WITH own AS (SELECT id FROM production_material_issue WHERE task_id=?),
                 output AS (SELECT id,status FROM production_completion WHERE task_id=?)
            SELECT EXISTS(
              SELECT FROM production_material_issue WHERE id IN (SELECT id FROM own) AND status='DRAFT'
              UNION ALL SELECT FROM production_material_return WHERE source_issue_id IN (SELECT id FROM own) AND status='DRAFT'
              UNION ALL SELECT FROM production_material_scrap h LEFT JOIN production_material_scrap_line l ON l.scrap_id=h.id
                WHERE h.source_issue_id IN (SELECT id FROM own) AND (h.status='DRAFT' OR
                    h.status='AUDITED' AND l.is_stock_in AND l.stock_in_status<>'STOCKED_IN')
              UNION ALL SELECT FROM output h LEFT JOIN production_completion_line l ON l.completion_id=h.id
                WHERE h.status='DRAFT' OR h.status='AUDITED' AND l.rework_pending_qty>0
              UNION ALL SELECT FROM production_task WHERE (parent_task_id=? AND status<>'VOID' AND close_status<>'CLOSED')
                OR (source_scrap_completion_id IN (SELECT id FROM output) AND status='DRAFT'))
            """,Boolean.class,task,task,task)) throw new ResponseStatusException(HttpStatus.CONFLICT,"请先处理未决单据、待入废仓材料或子任务");
        ProductionMaterialQuantityService.checkBalance(db,task,true);
    }

    @TenantTransactional
    public Map<String,Object> execute(String type,String source,String action,JsonNode body,
                                      Supplier<Map<String,Object>> write) {
        TenantContext.requireTenant();
        if (body==null || !body.isObject()) throw invalid();
        checkMaterialFields(body);
        String table=Objects.requireNonNull(TABLES.get(type));
        boolean save=action.equals("SAVE");
        String number=save ? body.path("billNo").asText("").strip() : source.strip();
        Long expected=version(body);
        boolean create=save && expected==null;
        boolean task=type.equals("productionTask");
        boolean parentSave=save && task && (body.has("parentLines") ||
            create && number.isEmpty() && !body.hasNonNull("draftId") && !body.hasNonNull("planNo")
                && body.hasNonNull("bomCode") && body.hasNonNull("qty"));
        if (parentSave && (create && !number.isEmpty() || body.hasNonNull("planNo"))) throw ProductionParents.bad();
        if ((Set.of("TASKS","PUSH_DOWN").contains(action) || create && type.equals("productionTask"))
                && (!body.hasNonNull("requestId") || !save && expected==null))
            throw ProductionConfirmationService.retired();
        if (!create && (expected==null || number.isBlank())) throw invalid();
        String reason=reason(body);
        if (reason.isEmpty() && (action.startsWith("LINE_") || action.contains("REVERSE") || Set.of("DELETE","VOID","CLOSE","FREEZE",
            "UNCLOSE","UNFREEZE").contains(action))) throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"请填写操作原因");
        UUID request=null;
        boolean confirmation=Set.of("GENERATE_TASKS","GENERATE_REQUISITION").contains(action);
        if (confirmation) com.bld.erp.shared.application.PurchaseWriteCoordinator.enter(db);
        boolean direct=type.equals("productIn") && action.equals("AUDIT") && body.has("directLines");
        if (body.hasNonNull("requestId") || direct || action.equals("REPLENISH") || confirmation || create || Set.of("RED_REVERSE","PUSH_DOWN","TASKS","ISSUE","COMPLETE","PUSH_PRODUCT_IN","PUSH_MATERIAL_SCRAP").contains(action)) {
            try {
                String raw=body.path("requestId").asText();
                request=UUID.fromString(raw);
                if (!request.toString().equalsIgnoreCase(raw)) throw new IllegalArgumentException();
            }
            catch (IllegalArgumentException e) {
                if (Set.of("PUSH_DOWN","TASKS").contains(action) || create && type.equals("productionTask"))
                    throw ProductionConfirmationService.retired();
                throw invalid();
            }
        }
        BomIntegrity.beginReference(db);
        db.lockInventoryState();
        // Like purchase, take the shared master-data mutex before the policy and document graph.
        if (type.equals("productIn") || action.equals("COMPLETE") || action.equals("PUSH_PRODUCT_IN"))
            com.bld.erp.shared.application.QuantityTolerance.lockPolicy(db);
        if (request!=null) db.queryForList("SELECT pg_advisory_xact_lock(hashtextextended(?,0))","production-request:"+request);
        var cmd=audit.command(table,action,request,number,body,reason);
        var prior=audit.replay(cmd);
        if (prior!=null) return prior;
        if (Set.of("TASKS","PUSH_DOWN").contains(action) || create && task && !parentSave)
            throw ProductionConfirmationService.retired();
        if (!number.isEmpty()) locks.assertWritable(type,number);

        if (save && type.equals("productionPlan")) {
            if (body.has("planMode") && !"STANDARD".equals(body.path("planMode").textValue())) throw invalid();
            if (!body.path("lines").isArray()) throw invalid();
            for (var line:body.path("lines")) validateBom(line);
        }
        if (save && type.equals("productionTask") && body.hasNonNull("draftId")
                && Boolean.TRUE.equals(db.queryForObject(
                    "SELECT EXISTS(SELECT FROM production_task WHERE id::text=lower(trim(?)) AND bill_no<>?)",
                    Boolean.class,body.get("draftId").asText(),number))) throw new VersionConflict();
        if (action.equals("REPLENISH")) ProductionGraph.lockReplenishmentMasters(db,number);
        if (confirmation) ProductionGraph.lockQueue(db,body);
        else ProductionGraph.lockParents(db,table,number,body);
        if (save && task && !parentSave && !Boolean.TRUE.equals(db.queryForObject("""
            SELECT EXISTS(SELECT FROM production_task WHERE bill_no=? AND bom_id::text=lower(trim(?))
              AND bom_version_no::text=? AND bom_revision IS NOT DISTINCT FROM ?::text)
            """,Boolean.class,number,body.path("expectedBomId").asText(""),body.path("expectedBomVersion").asText(""),
                body.path("expectedBomRevision").asText(null)))) throw new VersionConflict();
        if (table.equals("production_material_issue") || table.equals("production_completion")) {
            db.queryForList("SELECT h.id FROM "+table+" h JOIN "+table+" r ON r.red_source_bill_id=h.id WHERE r.bill_no=? FOR UPDATE OF h",number);
        }
        var rows=db.queryForList("SELECT id,version::bigint AS version,status,close_status,frozen_status FROM "
            +table+" WHERE bill_no=? FOR UPDATE",number);
        if (create && !rows.isEmpty()) throw new ResponseStatusException(HttpStatus.CONFLICT,"生产单号已存在");
        if (!create && rows.isEmpty()) throw new ResponseStatusException(HttpStatus.NOT_FOUND,"生产单据不存在");
        if (!create && !expected.equals(rows.getFirst().get("version"))) throw new VersionConflict();
        if (action.equals("AUDIT") && !"DRAFT".equals(rows.getFirst().get("status")))
            throw new ResponseStatusException(HttpStatus.CONFLICT,"只有草稿可以审核");
        UUID id=create ? null : (UUID)rows.getFirst().get("id");
        var parents=task && !create ? ProductionParents.rows(db,number) : List.<ProductionParents.Row>of();
        if (task && !create && (parents.isEmpty() || parents.size()>1 && save && !parentSave))
            throw ProductionParents.conflict();
        boolean parentAction=task && action.startsWith("LINE_") && body.hasNonNull("parentLineId");
        if (task && action.startsWith("LINE_") && !parentAction && parents.size()>1) throw ProductionParents.conflict();
        if (parentAction && !db.queryForObject("""
            SELECT EXISTS(SELECT FROM production_task_parent_line WHERE task_id=? AND managed)
            """,Boolean.class,id)) throw ProductionParents.conflict();
        if (task && Set.of("REVERSE","VOID","DELETE","SAVE").contains(action) && !create && db.queryForObject("""
            SELECT EXISTS(SELECT FROM production_task_parent_line WHERE task_id=? AND (closed OR frozen))
            """,Boolean.class,id)) throw ProductionParents.conflict();
        if (task && (action.equals("CLOSE") || action.equals("FREEZE")) &&
            db.queryForObject("SELECT EXISTS(SELECT FROM production_task_parent_line WHERE task_id=? AND "+
                (action.equals("CLOSE")?"frozen":"closed")+")",Boolean.class,id)) throw ProductionParents.conflict();
        if (task && !save && !Set.of("ISSUE","COMPLETE").contains(action) && body.has("parentLines")) {
            var lines=body.path("parentLines");
            if (!lines.isArray() || lines.size()!=parents.size()) throw ProductionParents.conflict();
            for (int i=0;i<parents.size();i++)
                if (!parents.get(i).id().toString().equals(lines.get(i).path("parentLineId").asText())) throw ProductionParents.conflict();
        }
        if (save && (type.equals("materialReturn") || type.equals("materialScrap")))
            ProductionParents.verifySource(db,body,body.path(type.equals("materialReturn")?"sourceOrderNo":"sourceIssueNo").asText().strip());
        if (action.equals("PUSH_PRODUCT_IN") || action.equals("PUSH_MATERIAL_SCRAP"))
            ProductionParents.verifySource(db,body,number);
        if (type.equals("productIn") && action.equals("RED_REVERSE") && db.queryForObject("""
            SELECT EXISTS(SELECT FROM production_completion_line WHERE completion_id=? AND (scrap_qty>0 OR rework_pending_qty>0))
            """,Boolean.class,id))
            throw new ResponseStatusException(HttpStatus.CONFLICT,"含报废或待判的完工单请使用反审");
        if (task && !parentAction && Set.of("CLOSE","LINE_CLOSE").contains(action)) {
            if (reason.isBlank()) throw invalid();
            for (var row:parents) checkClose(row.id());
        }
        if (!create && Set.of("SAVE","REVERSE","RED_REVERSE","VOID","DELETE").contains(action)) {
            if (!"OPEN".equals(rows.getFirst().get("close_status")) || !"NORMAL".equals(rows.getFirst().get("frozen_status")))
                throw new ResponseStatusException(HttpStatus.CONFLICT,"请先解除关闭或冻结");
            if (!(save && type.equals("productionTask"))) ProductionLinks.check(db,table,number);
            if (action.equals("VOID") && table.equals("production_material_issue")) {
                for (var row:db.queryForList("""
                    SELECT h.bill_no FROM production_material_issue h JOIN production_material_issue r
                        ON r.red_source_bill_id=h.id WHERE r.id=? AND (EXISTS(SELECT FROM production_completion WHERE source_issue_id=h.id AND status<>'VOID')
                        OR EXISTS(SELECT FROM production_material_return WHERE source_issue_id=h.id AND status<>'VOID')
                        OR EXISTS(SELECT FROM production_material_scrap WHERE source_issue_id=h.id AND status<>'VOID'))
                    """,id)) throw new ResponseStatusException(HttpStatus.CONFLICT,"存在未作废的下游单据，请先处理下游单据");
            }
        }
        if (id!=null && (confirmation || action.equals("AUDIT"))
                && (type.equals("productionPlan") || type.equals("productionTask"))) {
            String target=type.equals("productionPlan") ? "production_plan_line" : "production_task";
            String key=type.equals("productionPlan") ? "plan_id" : "id";
            if (Boolean.TRUE.equals(db.queryForObject("""
                SELECT EXISTS (SELECT FROM %s h JOIN prod_bom b ON b.id=h.bom_id WHERE h.%s=?
                    AND h.bom_revision IS NOT NULL AND (h.bom_revision IS DISTINCT FROM %s
                        OR h.bom_version_no IS DISTINCT FROM b.version_no OR NOT b.enabled OR b.audit_status<>'AUDITED'))
                """.formatted(target,key,BomIntegrity.REVISION),Boolean.class,id)))
                throw new ResponseStatusException(HttpStatus.CONFLICT,"BOM 已变化，请重新核对生产单据");
        }
        if (save && !create && !"DRAFT".equals(rows.getFirst().get("status"))) throw new VersionConflict();
        boolean historical=save && !create && Boolean.TRUE.equals(db.queryForObject(
            "SELECT EXISTS(SELECT FROM inv_stock_txn WHERE source_bill_id=?)",Boolean.class,id));
        if (save && !create && type.equals("productIn")) historical |= db.queryForObject(
            "SELECT EXISTS(SELECT FROM production_completion_line WHERE completion_id=? AND consumption_detail IS NOT NULL)",Boolean.class,id);
        if (!save && body.hasNonNull("billNo") && !body.get("billNo").asText().isBlank()
            && Set.of("TASKS","ISSUE","COMPLETE","PUSH_PRODUCT_IN","PUSH_MATERIAL_SCRAP").contains(action))
            throw new ResponseStatusException(HttpStatus.CONFLICT,"新单号由系统生成");
        if (task && action.equals("AUDIT") && db.queryForObject("""
            SELECT EXISTS(SELECT FROM production_task_parent_line l JOIN production_task e ON e.id=l.id
                JOIN prod_bom b ON b.id=e.bom_id WHERE l.task_id=? AND l.managed AND
                (e.bom_revision IS DISTINCT FROM %s OR NOT b.enabled OR NOT b.is_current
                    OR b.audit_status<>'AUDITED' OR b.product_id<>e.product_id OR b.version_no<>e.bom_version_no))
            """.formatted(BomIntegrity.REVISION),Boolean.class,id)) throw ProductionParents.conflict();
        for (var row:parents) {
            if (row.id().equals(id)) continue;
            if (action.equals("AUDIT")) plans.auditTask(row.number());
            if (action.equals("REVERSE")) plans.reverseTask(row.number());
            if (action.equals("VOID")) ProductionLinks.check(db,table,row.number());
        }
        var snapshots=ProductionSnapshots.freeze(db,table,save && !historical && !parentSave ? id : null);
        var result=new LinkedHashMap<>(parentAction ? changeParent(id,number,action,body,reason) : historical ? ProductionHistory.remarks(db,table,id,number,body) : parentSave ? plans.saveParents(number,drafts(body)) : write.get());
        if (parentSave && !create) id=(UUID)result.get("id");
        if (action.equals("VOID") && type.equals("productionTask")) {
            ProductionConfirmationService.cancel(db,id);
            db.update("UPDATE production_completion SET version=version+1 WHERE id=(SELECT source_scrap_completion_id FROM production_task WHERE id=?)",id);
        }
        if (create) {
            number=String.valueOf(result.get("billNo"));
            id=db.queryForObject("SELECT id FROM "+table+" WHERE bill_no=?",UUID.class,number);
        }
        if (Boolean.TRUE.equals(result.get("idempotent"))) {
            result.put("version",expected);
            return result;
        }
        if (action.equals("REVERSE")) db.update("UPDATE "+table+
            " SET auditor_name_snapshot=NULL,auditor_snapshot_origin='NOT_APPLICABLE' WHERE id=?",id);
        if (!action.equals("DELETE")) {
            if (!create) db.update("UPDATE "+table+" SET version=version+1 WHERE id=? AND version=?",id,expected);
            long current=db.queryForObject("SELECT version FROM "+table+" WHERE id=?",Long.class,id);
            if (!create && current<=expected) throw new VersionConflict();
            result.put("version",current);
            if (create || action.equals("AUDIT")) {
                String field=create ? "operator" : "auditor";
                db.update("UPDATE "+table+" SET "+field+"_name_snapshot=?,"+field+"_snapshot_origin='CAPTURED' WHERE id=?",
                    audit.session().currentDisplayName(),id);
            }
        }
        if (task && !parentAction && Set.of("CLOSE","UNCLOSE","FREEZE","UNFREEZE").contains(action)) {
            boolean close=action.endsWith("CLOSE");
            db.update(close?"UPDATE production_task_parent_line SET closed=? WHERE task_id=? AND managed"
                           :"UPDATE production_task_parent_line SET frozen=? WHERE task_id=? AND managed",
                action.equals("CLOSE") || action.equals("FREEZE"),id);
        }
        if (task && !parentAction && (parentSave || parents.size()>1 &&
                Set.of("AUDIT","REVERSE","CLOSE","UNCLOSE","FREEZE","UNFREEZE","VOID").contains(action))) {
            db.update("""
                UPDATE production_task e SET status=h.status, close_status=h.close_status, frozen_status=h.frozen_status,
                    close_reason=h.close_reason,closed_by=h.closed_by,closed_at=h.closed_at,
                    frozen_reason=h.frozen_reason,frozen_by=h.frozen_by,frozen_at=h.frozen_at,
                    voided_at=h.voided_at,void_reason=h.void_reason,void_verified_username=h.void_verified_username,
                    void_verified_at=h.void_verified_at,operator_name_snapshot=h.operator_name_snapshot,
                    operator_snapshot_origin=h.operator_snapshot_origin,auditor_name_snapshot=h.auditor_name_snapshot,
                    auditor_snapshot_origin=h.auditor_snapshot_origin
                FROM production_task_parent_line l JOIN production_task h ON h.id=l.task_id
                WHERE h.id=? AND e.id=l.id AND l.id<>l.task_id
                """,id);
        }
        if (save && !historical && !type.equals("productionTask")) ProductionSnapshots.capture(db,table,id,create);
        for (var frozen:snapshots) frozen.restore(db,id);
        String generated=switch(action) {
            case "TASKS","REPLENISH" -> "production_task";
            case "ISSUE" -> "production_material_issue";
            case "COMPLETE","PUSH_PRODUCT_IN" -> "production_completion";
            case "PUSH_MATERIAL_SCRAP" -> "production_material_scrap";
            case "RED_REVERSE" -> table;
            default -> null;
        };
        if (generated!=null) {
            var child=db.queryForMap("SELECT id,version FROM "+generated+" WHERE bill_no=?",result.get("billNo"));
            captureGenerated(generated,(UUID)child.get("id"));
            if (action.equals("RED_REVERSE")) ProductionSnapshots.mirror(db,table,id,(UUID)child.get("id"));
            result.put("sourceVersion",result.get("version"));
            result.put("version",child.get("version"));
        }
        if (action.equals("GENERATE_TASKS") && result.get("productionTasks") instanceof List<?> tasks) {
            for (var generatedTask:tasks) if (generatedTask instanceof Map<?,?> row)
                captureGenerated("production_task",UUID.fromString(String.valueOf(row.get("id"))));
        }
        if (save && task) result.putAll(plans.taskDetail(number));
        else if (task && generated==null && !action.equals("DELETE")) result.put("parentLines",ProductionParents.detail(db,id));
        if (save && type.equals("productionPlan")) result.putAll(plans.planDetail(number));
        if (!action.equals("DELETE")) {
            String receiptTable=generated==null ? table : generated;
            Object receiptNo=generated==null ? number : result.get("billNo");
            var signers=db.queryForMap(ProductionSnapshotSql.read("""
                SELECT {display:h.operator_name_snapshot} AS "ownerName",
                    {display:h.auditor_name_snapshot} AS "auditorName"
                FROM %s h WHERE h.bill_no=?
                """).formatted(receiptTable),receiptNo);
            result.putAll(signers);
            if ("production_material_return".equals(receiptTable)) {
                var department=db.queryForObject(ProductionSnapshotSql.read(
                    "SELECT {display:r.workshop_name_snapshot} FROM production_material_return r WHERE r.bill_no=?"),
                    String.class,receiptNo);
                result.put("department",department);
                result.put("customer",department);
                if (result.get("parentLines") instanceof List<?> drafts) {
                    var refreshed=new ArrayList<Map<String,Object>>();
                    for (var draft:drafts) if (draft instanceof Map<?,?> row) {
                        var receipt=new LinkedHashMap<String,Object>();
                        row.forEach((key,value)->receipt.put(key.toString(),value));
                        receipt.putAll(db.queryForMap(ProductionSnapshotSql.read("""
                            SELECT {display:r.operator_name_snapshot} AS "ownerName",
                                   {display:r.workshop_name_snapshot} AS department
                            FROM production_material_return r WHERE r.bill_no=?
                            """),row.get("billNo")));
                        receipt.put("customer",receipt.get("department"));
                        refreshed.add(receipt);
                    }
                    result.put("parentLines",refreshed);
                }
            }
        }
        audit.record(cmd,id,number,result);
        return result;
    }

    private void captureGenerated(String table,UUID id) {
        db.update("UPDATE "+table+" SET operator_name_snapshot=?,operator_snapshot_origin='CAPTURED' WHERE id=?",
            audit.session().currentDisplayName(),id);
        ProductionSnapshots.capture(db,table,id,true);
    }
}
