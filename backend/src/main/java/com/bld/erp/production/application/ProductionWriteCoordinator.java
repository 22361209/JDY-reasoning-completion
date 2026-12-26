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
        var results=new ArrayList<Map<String,Object>>();
        sorted.forEach((number,target)->{
            ObjectNode item=body.deepCopy();
            item.remove("targets");
            item.set("expectedVersion",target.path("expectedVersion"));
            results.add(execute(type,number,action,item,()->command.apply(number)));
        });
        return Map.of("results",results,"count",results.size());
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
        if (direct || action.equals("REPLENISH") || confirmation || create || Set.of("RED_REVERSE","PUSH_DOWN","TASKS","ISSUE","COMPLETE","PUSH_PRODUCT_IN","PUSH_MATERIAL_SCRAP").contains(action)) {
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
        // Like purchase, take the shared master-data mutex before the policy and document graph.
        if (type.equals("productIn") || action.equals("COMPLETE") || action.equals("PUSH_PRODUCT_IN"))
            com.bld.erp.shared.application.QuantityTolerance.lockPolicy(db);
        if (request!=null) db.queryForList("SELECT pg_advisory_xact_lock(hashtextextended(?,0))","production-request:"+request);
        var cmd=audit.command(table,action,request,number,body,reason);
        var prior=audit.replay(cmd);
        if (prior!=null) return prior;
        if (Set.of("TASKS","PUSH_DOWN").contains(action) || create && type.equals("productionTask"))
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
        db.queryForList("SELECT singleton_key FROM tenant_runtime_state WHERE singleton_key FOR UPDATE");
        if (action.equals("REPLENISH")) ProductionGraph.lockReplenishmentMasters(db,number);
        if (direct) db.queryForList("SELECT id FROM production_completion WHERE bill_no=? FOR UPDATE",number);
        if (confirmation) ProductionGraph.lockQueue(db,body);
        else ProductionGraph.lockParents(db,table,number,body);
        if (save && type.equals("productionTask") && !Boolean.TRUE.equals(db.queryForObject("""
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
        if (!create && (rows.isEmpty() || !expected.equals(rows.getFirst().get("version")))) throw new VersionConflict();
        if (action.equals("AUDIT") && !"DRAFT".equals(rows.getFirst().get("status")))
            throw new ResponseStatusException(HttpStatus.CONFLICT,"只有草稿可以审核");
        UUID id=create ? null : (UUID)rows.getFirst().get("id");
        if (type.equals("productIn") && action.equals("RED_REVERSE") && db.queryForObject("""
            SELECT EXISTS(SELECT FROM production_completion_line WHERE completion_id=? AND (scrap_qty>0 OR rework_pending_qty>0))
            """,Boolean.class,id))
            throw new ResponseStatusException(HttpStatus.CONFLICT,"含报废或待判的完工单请使用反审");
        if (type.equals("productionTask") && Set.of("CLOSE","LINE_CLOSE").contains(action)) {
            if (reason.isBlank()) throw invalid();
            checkClose(id);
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
        var snapshots=ProductionSnapshots.freeze(db,table,save && !historical ? id : null);
        var result=new LinkedHashMap<>(historical ? ProductionHistory.remarks(db,table,id,number,body) : write.get());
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
            for (var task:tasks) if (task instanceof Map<?,?> row)
                captureGenerated("production_task",UUID.fromString(String.valueOf(row.get("id"))));
        }
        if (save && type.equals("productionTask")) result.putAll(plans.taskDetail(number));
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
