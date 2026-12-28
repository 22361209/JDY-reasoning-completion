package com.bld.erp.shared.application;

import java.security.MessageDigest;
import java.util.*;
import java.util.function.Supplier;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.bld.erp.masterdata.application.FitmentWriteLock;
import com.bld.erp.system.tenant.*;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

@Service
public class PurchaseWriteCoordinator {
    private final TenantJdbc db;
    private final ObjectMapper json;
    private final DocumentPermissionPolicy permissions;
    private final PurchaseAudit audit;
    private final DocumentLockService lockService;
    public PurchaseWriteCoordinator(TenantJdbc db, ObjectMapper json, PurchaseAudit audit, DocumentPermissionPolicy permissions, DocumentLockService lockService) {
        this.lockService=lockService;
        this.permissions=permissions;
        this.db=db;
        this.json=json;
        this.audit=audit;
    }

    public static void enter(TenantJdbc db) {
        TenantContext.requireTenant();
        if (!PurchaseAudit.graphLocked()) {
            FitmentWriteLock.acquire(db);
            db.lockInventoryState();
            QuantityTolerance.lockPolicy(db);
        }
    }

    public static ResponseStatusException conflict(String message) {
        return new ResponseStatusException(HttpStatus.CONFLICT,message);
    }

    public static final class VersionConflict extends ResponseStatusException {
        VersionConflict(String message) { super(HttpStatus.CONFLICT,message); }
    }

    private static ResponseStatusException invalid() {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST,"请提供正确的单据标识和版本");
    }

    public JsonNode body(String raw) {
        try {
            if (raw == null) throw invalid();
            return json.reader().with(com.fasterxml.jackson.databind.DeserializationFeature.USE_BIG_DECIMAL_FOR_FLOATS).with(com.fasterxml.jackson.core.JsonParser.Feature.STRICT_DUPLICATE_DETECTION)
                .with(com.fasterxml.jackson.databind.DeserializationFeature.FAIL_ON_TRAILING_TOKENS).readTree(raw);
        } catch (java.io.IOException e) { throw invalid(); }
    }

    public <T> T parse(String raw, Class<T> type) {
        try {
            return json.readValue(raw,type);
        } catch (com.fasterxml.jackson.core.JsonProcessingException e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"请检查请求字段格式");
        }
    }

    public <T> T parse(JsonNode body, Class<T> type) {
        try {
            if (body==null || !body.isObject()) throw invalid();
            return json.treeToValue(body,type);
        } catch (com.fasterxml.jackson.core.JsonProcessingException e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"请检查请求字段格式");
        }
    }

    private static UUID uuid(String value) {
        try {
            var id=UUID.fromString(value);
            if (id.toString().equalsIgnoreCase(value)) return id;
        } catch (IllegalArgumentException ignored) { }
        throw invalid();
    }

    private static Long version(JsonNode node) {
        if (node.isMissingNode() || node.isNull()) return null;
        if (!node.asText().matches("0|[1-9][0-9]{0,18}")) throw invalid();
        try { return Long.valueOf(node.asText()); }
        catch (NumberFormatException e) { throw invalid(); }
    }

    private static JsonNode canonical(JsonNode node) {
        if (node.isArray()) {
            var array=com.fasterxml.jackson.databind.node.JsonNodeFactory.instance.arrayNode();
            node.forEach(child->array.add(canonical(child)));
            return array;
        }
        if (!node.isObject()) return node;
        var object=com.fasterxml.jackson.databind.node.JsonNodeFactory.instance.objectNode();
        var keys=new TreeSet<String>();
        node.fieldNames().forEachRemaining(keys::add);
        for (String key:keys) object.set(key,canonical(node.get(key)));
        return object;
    }

    public static String digest(ObjectNode body, String scope) {
        var safe=body.deepCopy();
        safe.remove(List.of("password","username","requestId"));
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                .digest((scope+"\n"+safe).getBytes(java.nio.charset.StandardCharsets.UTF_8)));
        } catch (java.security.NoSuchAlgorithmException e) { throw new IllegalStateException(e); }
    }

    private enum Doc {
        purchaseRequisition("purchase_requisition","requisition_id"),
        purchasePlan("purchase_plan","plan_id"),
        purchaseOrder("purchase_order","order_id"),
        purchaseIn("purchase_in","bill_id"),
        purchaseReturn("purchase_return","bill_id");
        final String table, fk;
        Doc(String table,String fk) { this.table=table; this.fk=fk; }
    }

    private Map<String,Object> state(Doc doc,String no) {
        var rows=db.queryForList("""
            SELECT b.id,b.bill_no,b.status,b.version,
                lines.line_count,lines.line_ids
            FROM %s b CROSS JOIN LATERAL (
                SELECT count(*) AS line_count, array_to_string((array_agg(l.id ORDER BY l.id))[1:40],',') AS line_ids
                FROM %s_line l WHERE l.%s=b.id
            ) lines WHERE b.bill_no=? FOR UPDATE OF b
            """.formatted(doc.table,doc.table,doc.fk),no);
        if (rows.isEmpty()) return Map.of();
        var result = new LinkedHashMap<>(rows.getFirst());
        if (doc == Doc.purchaseIn || doc == Doc.purchaseReturn) {
            String sql = doc == Doc.purchaseIn ? """
                SELECT DISTINCT source_order_no FROM purchase_in_line WHERE bill_id=? AND source_order_no IS NOT NULL
                UNION SELECT blue.bill_no FROM purchase_in red JOIN purchase_in blue ON blue.id=red.red_source_bill_id
                WHERE red.bill_no=? ORDER BY 1 LIMIT 40
                """ : """
                SELECT DISTINCT source_in_no FROM purchase_return_line WHERE bill_id=? AND source_in_no IS NOT NULL
                ORDER BY 1 LIMIT 40
                """;
            result.put("sources", doc == Doc.purchaseIn
                ? db.queryForList(sql,String.class,result.get("id"),no)
                : db.queryForList(sql,String.class,result.get("id")));
        }
        return result;
    }

    @TenantTransactional
    public Map<String,Object> execute(String type,String billNo,String action,Integer lineNo,
                                      JsonNode input,Supplier<Map<String,Object>> write) {
        return executeOne(type,billNo,action,lineNo,input,write,null);
    }

    public String validateBatch(String type, JsonNode input) {
        if (!Set.of("purchaseOrder","purchaseIn","purchaseReturn").contains(type)
                || !input.path("targets").isArray() || input.path("targets").isEmpty() || input.path("targets").size()>100) throw invalid();
        return cleanReason(input);
    }

    public void requireVoidReason(JsonNode body) {
        if (body == null || !body.isObject()) throw invalid();
        if (cleanReason(body).isEmpty())
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "请填写作废原因");
    }

    private static String cleanReason(JsonNode body) {
        if (body.hasNonNull("reason") && !body.path("reason").isTextual()) throw invalid();
        return OperationReason.clean(body.path("reason").asText(""));
    }

    @TenantTransactional
    public Map<String,Object> batch(String type, String action, JsonNode input,
                                   java.util.function.Function<String,Map<String,Object>> write) {
        validateBatch(type,input);
        var permission = switch (action) {
            case "REVERSE" -> DocumentAction.REVERSE;
            case "VOID","DELETE" -> DocumentAction.DELETE;
            case "AUDIT","CLOSE","UNCLOSE","FREEZE","UNFREEZE" -> DocumentAction.AUDIT;
            default -> throw invalid();
        };
        permissions.requirePermission(type,permission);
        if (!type.equals("purchaseOrder") && (action.endsWith("CLOSE") || action.endsWith("FREEZE"))) throw invalid();
        enter(db);
        var items = new TreeMap<String,ObjectNode>();
        var graph = json.createObjectNode();
        var roots = graph.putArray("lines");
        for (var target : input.path("targets")) {
            String no = target.path("billNo").asText("").trim();
            var item = json.createObjectNode().put("billNo",no);
            if (target.has("id")) item.set("id",target.get("id"));
            if (target.has("documentId")) item.set("documentId",target.get("documentId"));
            item.set("expectedVersion",target.path("expectedVersion"));
            if (input.has("reason")) item.set("reason",input.path("reason"));
            if (no.isBlank() || items.putIfAbsent(no,item)!=null) throw invalid();
            roots.addObject().put("sourceOrderNo",no);
        }
        items.keySet().forEach(no -> lockService.assertWritable(type,no));
        lockGraph("",graph);
        if (!type.equals("purchaseOrder") && (action.equals("AUDIT") || action.equals("REVERSE")))
            com.bld.erp.inventory.application.InventoryPostingService.lockPurchaseBalances(
                db, items.keySet().toArray(String[]::new),type.equals("purchaseIn"));
        UUID correlation = UUID.randomUUID();
        items.forEach((no,item) -> executeOne(type,no,action,null,item,()->write.apply(no),correlation));
        return Map.of("count",items.size());
    }

    private Map<String,Object> executeOne(String type,String billNo,String action,Integer lineNo,
                                          JsonNode input,Supplier<Map<String,Object>> write,UUID batchId) {
        if (!(input instanceof ObjectNode body)) throw invalid();
        var doc=Doc.valueOf(type);
        if (doc==Doc.purchasePlan) throw conflict("采购计划只读");
        if (batchId==null) enter(db);
        String no=billNo==null?"":billNo.trim();
        boolean manual=doc==Doc.purchaseRequisition && action.equals("MANUAL");
        boolean create=manual || no.isEmpty() && action.equals("SAVE") && doc!=Doc.purchaseRequisition;
        boolean transfer=doc==Doc.purchaseRequisition && (action.equals("ORDERS") || action.equals("PREVIEW"));
        if (transfer) {
            permissions.requirePermission("purchaseOrder", DocumentAction.READ);
            permissions.requirePermission("purchaseOrder", DocumentAction.CREATE);
        }
        if ((manual || action.equals("ORDERS")) && !body.hasNonNull("requestId")) throw invalid();
        var idText=body.path("documentId").asText(body.path("id").asText(""));
        if (body.hasNonNull("id") && !idText.equals(body.get("id").asText())
                || body.hasNonNull("billNo") && !no.equals(body.get("billNo").asText().trim())) throw invalid();
        Long expectedVersion=version(body.path("expectedVersion"));
        if (create ? expectedVersion!=null || !idText.isEmpty() : expectedVersion==null || idText.isBlank())
            throw invalid();
        UUID id=create?null:uuid(idText);
        String supplied = cleanReason(body);
        var reason=switch (action) {
            case "SAVE" -> create ? "新建草稿" : "保存草稿";
            case "AUDIT","REVERSE","DELETE","RED_REVERSE" -> {
                if ((doc==Doc.purchaseIn || doc==Doc.purchaseReturn || doc==Doc.purchaseOrder)
                        && !action.equals("AUDIT") && (!body.path("reason").isTextual() || supplied.isBlank()))
                    throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"请填写操作原因");
                yield !supplied.isBlank() ? supplied : switch (action) {
                    case "AUDIT" -> "确认审核";
                    case "REVERSE" -> "冲回审核影响并退回草稿";
                    case "DELETE" -> "删除未过账草稿";
                    default -> "原单全额红冲纠错";
                };
            }
            case "VOID","CLOSE","UNCLOSE","FREEZE","UNFREEZE","LINE_CLOSE","LINE_UNCLOSE",
                 "LINE_FREEZE","LINE_UNFREEZE","REVIEW_REPLENISHMENT" -> supplied;
            default -> action;
        };
        if (Set.of("VOID","CLOSE","FREEZE","LINE_CLOSE","LINE_FREEZE","REVIEW_REPLENISHMENT").contains(action)
                && reason.isEmpty()) throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"请填写操作原因");
        var cmd=new PurchaseAudit.Command(action,body.hasNonNull("requestId")?uuid(body.get("requestId").asText()):null,
            digest(manual || transfer?(ObjectNode)canonical(body):body,type+"/"+no+"/"+lineNo),reason.isEmpty()?action:reason,batchId==null?UUID.randomUUID():batchId);
        var replay=audit.replay(cmd,doc.table);
        if (replay!=null) return replay;
        if (batchId==null) lockGraph(no,body);
        Map<String,Object> before=create?Map.of():state(doc,no);
        if (!create) {
            if (before.isEmpty()) throw new ResponseStatusException(HttpStatus.NOT_FOUND,"单据不存在");
            if (!id.equals(before.get("id"))) throw conflict("单据已删除或标识已变更，请重新打开");
            if (!expectedVersion.equals(before.get("version")))
                throw new VersionConflict(no+" 当前版本 "+before.get("version")+"，已被其他操作修改，请对照新版后保存");
            if (lineNo!=null) {
                var lines=db.queryForList("SELECT id FROM "+doc.table+"_line WHERE "+doc.fk+"=? AND line_no=?",id,lineNo);
                if (lines.isEmpty()) throw new ResponseStatusException(HttpStatus.NOT_FOUND,"单据行不存在");
                if (!uuid(body.path("lineId").asText()).equals(lines.getFirst().get("id"))) throw conflict("单据行已被替换");
            }
            if (doc==Doc.purchaseOrder) {
                PurchaseOrderPlanSource.lock(db,PurchaseOrderPlanSource.stored(db,no));
                if (action.endsWith("CLOSE") && !action.endsWith("UNCLOSE")) guardClose(id,no,lineNo);
            }
            if (action.equals("PREVIEW")) return write.get();
            if (db.update("UPDATE "+doc.table+" SET version=version WHERE id=? AND version=? AND status=?",id,expectedVersion,before.get("status"))!=1)
                throw conflict("单据已变化，请刷新");
        }
        if (doc==Doc.purchaseOrder && action.equals("SAVE")) {
            rejectPlanKeys(body);
            for (var line:body.path("lines")) rejectPlanKeys(line);
        }
        if (action.equals("SAVE")) validateSources(doc,body);
        var result=new LinkedHashMap<String,Object>();
        return audit.record(cmd,doc.table,before,()->{
            // Capture the original identity while the draft still exists. All of these
            // rows already belong to the locked graph. Failure rolls back both targets.
            boolean releaseRed = doc == Doc.purchaseIn && (action.equals("VOID") || action.equals("DELETE"));
            var originals = releaseRed ? db.queryForList("""
                SELECT blue.id,blue.version FROM purchase_in red JOIN purchase_in blue ON blue.id=red.red_source_bill_id
                WHERE red.id=? AND red.status='DRAFT'
                """,id) : List.<Map<String,Object>>of();
            result.putAll(write.get());
            for (var original : originals)
                audit.releaseRed((UUID)original.get("id"), (Long)original.get("version"), no);
            return result;
        },()->{
            String target=create ? String.valueOf(result.get("billNo")):no;
            if (!create && !transfer && !action.equals("DELETE"))
                db.update("UPDATE "+doc.table+" SET version=version+1,updated_at=now() WHERE id=? AND version=?",id,expectedVersion);
            var after=state(doc,target);
            if (after.isEmpty() && !action.equals("DELETE")) throw conflict("写入后单据不存在");
            return after;
        });
    }

    private void validateSources(Doc doc,ObjectNode body) {
        Doc source=switch (doc) {
            case purchaseOrder -> Doc.purchaseRequisition;
            case purchaseIn -> Doc.purchaseOrder;
            case purchaseReturn -> Doc.purchaseIn;
            default -> null;
        };
        if (source==null) return;
        var versions=new TreeMap<String,Long>();
        for (var line:body.path("lines")) {
            String no=line.path("sourceOrderNo").asText("").trim();
            if (no.isEmpty()) continue;
            var expected=version(line.path("sourceVersion"));
            if (expected==null) throw invalid();
            if (!expected.equals(versions.computeIfAbsent(no,key->expected))) throw conflict("来源版本不一致，请重新选源");
        }
        var header=body.path("sourceOrderNo").asText("").trim();
        if (doc==Doc.purchaseIn && !header.isEmpty() && !versions.containsKey(header)) {
            var expected=version(body.path("sourceVersion"));
            if (expected==null) throw invalid();
            versions.put(header,expected);
        }
        if (versions.isEmpty()) return;
        var rows=db.queryForList("SELECT bill_no,version FROM "+source.table+" WHERE bill_no=ANY(?)",
            (Object)versions.keySet().toArray(String[]::new));
        if (rows.size()!=versions.size() || rows.stream().anyMatch(row ->
                !versions.get(row.get("bill_no")).equals(row.get("version"))))
            throw new VersionConflict("来源已删除或版本已变化，请重新选源");
    }

    private static void rejectPlanKeys(JsonNode row) {
        row.fieldNames().forEachRemaining(key -> {
            if (key.replace("_","").toLowerCase(Locale.ROOT).startsWith("sourcepurchaseplan"))
                throw conflict("采购计划已退役，请从已审请购生成订单");
        });
    }

    private void guardClose(UUID id,String no,Integer lineNo) {
        var rows=db.queryForList("""
            SELECT DISTINCT b.bill_no FROM purchase_in b LEFT JOIN purchase_in_line l ON l.bill_id=b.id
            WHERE b.status='DRAFT' AND b.red_source_bill_id IS NULL AND
              ((l.source_order_no=? AND (?::int IS NULL OR l.source_line_no IS NULL OR l.source_line_no=?))
              OR (b.source_order_id=? AND (l.source_order_no IS DISTINCT FROM ? OR NOT EXISTS (
                    SELECT FROM purchase_order_line ol WHERE ol.order_id=b.source_order_id AND ol.line_no=l.source_line_no))))
            ORDER BY b.bill_no
            """,String.class,no,lineNo,lineNo,id,no);
        if (!rows.isEmpty()) throw conflict(permissions.hasPermission("purchaseIn",DocumentAction.READ)
            ? "请先处理草稿入库单 "+rows : "存在待处理的草稿入库单，请联系入库单经办人处理");
    }

    // Include both historical number edges and stable references. The advisory lock serializes
    // graph writers. The second read catches changes made outside the application.
    private List<Map<String,Object>> graph(String[] roots) {
        return db.queryForList("""
            WITH RECURSIVE edges(a,b) AS (
              SELECT p.bill_no,r.bill_no FROM purchase_plan p JOIN purchase_requisition r
                ON r.id=p.source_requisition_id OR r.bill_no=p.source_requisition_no
              UNION ALL SELECT p.bill_no,l.source_requisition_no FROM purchase_plan_line l JOIN purchase_plan p ON p.id=l.plan_id
              UNION ALL SELECT p.bill_no,r.bill_no FROM purchase_plan p JOIN purchase_plan_line l ON l.plan_id=p.id
                JOIN purchase_requisition_line rl ON rl.id=l.source_requisition_line_id JOIN purchase_requisition r ON r.id=rl.requisition_id
              UNION ALL SELECT o.bill_no,p.bill_no FROM purchase_order o JOIN purchase_order_line l ON l.order_id=o.id
                JOIN purchase_plan_line pl ON pl.id=l.source_purchase_plan_line_id JOIN purchase_plan p ON p.id=pl.plan_id
              UNION ALL SELECT o.bill_no,l.source_requisition_no FROM purchase_order_line l JOIN purchase_order o ON o.id=l.order_id
              UNION ALL SELECT o.bill_no,r.bill_no FROM purchase_order_line l JOIN purchase_order o ON o.id=l.order_id
                JOIN purchase_requisition_line rl ON rl.id=l.source_requisition_line_id JOIN purchase_requisition r ON r.id=rl.requisition_id
              UNION ALL SELECT o.bill_no,l.source_purchase_plan_no FROM purchase_order_line l JOIN purchase_order o ON o.id=l.order_id
              UNION ALL SELECT o.bill_no,p.bill_no FROM purchase_order_line l JOIN purchase_order o ON o.id=l.order_id
                JOIN purchase_plan p ON p.id=l.source_purchase_plan_id
              UNION ALL SELECT i.bill_no,l.source_order_no FROM purchase_in i JOIN purchase_in_line l ON l.bill_id=i.id
              UNION ALL SELECT i.bill_no,o.bill_no FROM purchase_in i JOIN purchase_order o ON i.source_order_id=o.id
              UNION ALL SELECT i.bill_no,b.bill_no FROM purchase_in i JOIN purchase_in b ON b.id=i.red_source_bill_id
              UNION ALL SELECT r.bill_no,l.source_in_no FROM purchase_return r JOIN purchase_return_line l ON l.bill_id=r.id
            ), nodes(n) AS (
              SELECT unnest(?::text[]) UNION
              SELECT CASE WHEN a=n THEN b ELSE a END FROM edges JOIN nodes ON a=n OR b=n
              WHERE b IS NOT NULL
            )
            SELECT n,a,b FROM nodes LEFT JOIN edges ON n=a ORDER BY n,a,b
            """,(Object)roots);
    }

    /** Called after the production roots, under enter(), before any balance lock. */
    public static void lockProductionSupply(TenantJdbc db) {
        for (var kind:Doc.values()) {
            String order=kind==Doc.purchaseIn?"(red_source_bill_id IS NOT NULL),id":"id";
            db.queryForList("SELECT id FROM "+kind.table+" ORDER BY "+order+" FOR UPDATE");
            db.queryForList("SELECT l.id FROM "+kind.table+"_line l JOIN "+kind.table+" b ON b.id=l."+kind.fk+
                " ORDER BY "+(kind==Doc.purchaseIn?"(b.red_source_bill_id IS NOT NULL),":"")+"l."+kind.fk+",l.id FOR UPDATE OF l");
        }
    }

    public void lockLegacy(String no) {
        enter(db);
        lockGraph(no,json.createObjectNode());
    }

    private void lockGraph(String no,ObjectNode body) {
        var roots=new TreeSet<String>();
        roots.add(no);
        roots.add(body.path("sourceOrderNo").asText("").trim());
        var sources=new TreeSet<String>();
        for (var line:body.path("lines")) {
            roots.add(line.path("sourceOrderNo").asText("").trim());
            if (line.hasNonNull("sourceRequisitionLineId")) sources.add(uuid(line.get("sourceRequisitionLineId").asText()).toString());
        }
        if (!sources.isEmpty()) roots.addAll(db.queryForList("""
            SELECT r.bill_no FROM purchase_requisition r JOIN purchase_requisition_line l ON l.requisition_id=r.id
            WHERE l.id=ANY(?::uuid[])
            """,String.class,(Object)sources.toArray(String[]::new)));
        roots.remove("");
        var seed=roots.toArray(String[]::new);
        var first=graph(seed);
        var numbers=first.stream().map(row->row.get("n").toString()).distinct().toArray(String[]::new);
        lockMasters(body,numbers);
        if (numbers.length==0) return;
        db.queryForList("""
            SELECT id FROM production_plan WHERE id IN (
                SELECT source_plan_id FROM purchase_requisition WHERE bill_no=ANY(?))
            ORDER BY id FOR UPDATE
            """,(Object)numbers);
        db.queryForList("""
            SELECT id FROM production_task WHERE id IN (
                SELECT l.source_task_id FROM purchase_requisition_line l JOIN purchase_requisition r
                ON r.id=l.requisition_id WHERE r.bill_no=ANY(?))
            ORDER BY id FOR UPDATE
            """,(Object)numbers);
        for (var kind:Doc.values()) {
            var order=kind==Doc.purchaseIn?"(red_source_bill_id IS NOT NULL),id":"id";
            db.queryForList("SELECT id FROM "+kind.table+" WHERE bill_no=ANY(?) ORDER BY "+order+" FOR UPDATE",(Object)numbers);
            db.queryForList("SELECT l.id FROM "+kind.table+"_line l JOIN "+kind.table+" b ON b.id=l."+kind.fk+
                " WHERE b.bill_no=ANY(?) ORDER BY "+(kind==Doc.purchaseIn?"(b.red_source_bill_id IS NOT NULL),":"")+"l."+kind.fk+",l.id FOR UPDATE OF l",(Object)numbers);
        }
        if (!first.equals(graph(seed))) throw conflict("来源关系已变化，请重新选择");
    }

    private void lockMasters(ObjectNode body,String[] numbers) {
        var suppliers=new TreeSet<String>();
        var products=new TreeSet<String>();
        var warehouses=new TreeSet<String>();
        var mappings=new TreeSet<String>();
        var productIds=new TreeSet<String>();
        var supplierIds=new TreeSet<String>();
        suppliers.add(body.path("supplierCode").asText("").trim());
        for (var line:body.path("lines")) {
            suppliers.add(line.path("supplierCode").asText("").trim());
            products.add(line.path("productCode").asText("").trim());
            warehouses.add(line.path("warehouseCode").asText("").trim());
            mappings.add(line.path("partnerMappingId").asText(""));
            productIds.add(line.path("productId").asText(""));
            supplierIds.add(line.path("supplierId").asText(""));
        }
        suppliers.addAll(db.queryForList("SELECT code FROM md_supplier WHERE id::text=ANY(?)",
            String.class,(Object)supplierIds.toArray(String[]::new)));
        products.addAll(db.queryForList("SELECT code FROM md_product WHERE id::text=ANY(?)",
            String.class,(Object)productIds.toArray(String[]::new)));
        for (var entry:List.of(Map.entry("md_supplier",suppliers),Map.entry("md_product",products),
                Map.entry("md_warehouse",warehouses))) {
            String field=entry.getKey().substring(3)+"_id";
            var union=new StringJoiner(" UNION ALL ");
            for (var kind:Doc.values()) union.add("SELECT "+(field.equals("supplier_id") && kind!=Doc.purchaseRequisition?"b.":"l.")+field+
                " FROM "+kind.table+" b JOIN "+kind.table+"_line l ON l."+kind.fk+"=b.id WHERE b.bill_no=ANY(?)");
            db.queryForList("SELECT id FROM "+entry.getKey()+" WHERE code=ANY(?) OR id IN ("+union+") ORDER BY id FOR SHARE",
                entry.getValue().toArray(String[]::new),numbers,numbers,numbers,numbers,numbers);
        }
        db.queryForList("SELECT id FROM md_product_partner_code WHERE id::text=ANY(?) ORDER BY id FOR UPDATE",
            (Object)mappings.toArray(String[]::new));
        db.queryForList("SELECT id FROM md_product_partner_price WHERE mapping_id::text=ANY(?) ORDER BY mapping_id,currency_code FOR UPDATE",
            (Object)mappings.toArray(String[]::new));
    }
}
