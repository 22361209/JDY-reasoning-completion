package com.bld.erp.production.application;

import com.bld.erp.masterdata.application.PartnerPriceWriter.DecimalLiteral;
import com.bld.erp.system.tenant.TenantJdbc;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.annotation.JsonDeserialize;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.*;
import org.springframework.web.server.ResponseStatusException;
import static org.springframework.http.HttpStatus.*;

/** One public document, one immutable posting key per parent. Never resolve a line by product code. */
public final class ProductionParents {
    private ProductionParents() {}

    record Draft(UUID parentLineId, String productCode, String bomCode, String expectedBomId,
                 Integer expectedBomVersion, String expectedBomRevision, String warehouseCode,
                 String departmentCode, LocalDate plannedStart, LocalDate dueDate, String remark,
                 @JsonDeserialize(using=DecimalLiteral.Measurement.class) BigDecimal plannedQty,
                 List<Material> materials) {}
    record Material(UUID parentLineId, UUID materialLineId, Integer lineNo, String productCode,
                    @JsonDeserialize(using=DecimalLiteral.Measurement.class) BigDecimal requiredQty) {}
    record Row(UUID id, String number, boolean multiple) {}

    static ResponseStatusException bad() { return new ResponseStatusException(BAD_REQUEST,"请核对母件行、用量与来源"); }
    static ResponseStatusException conflict() { return new ResponseStatusException(CONFLICT,"母件行或冻结用料已变化，请重新核对"); }

    public static final String PUBLIC_NUMBER = """
        (SELECT h.bill_no FROM production_task_parent_line x JOIN production_task h ON h.id=x.task_id WHERE x.id=t.id)
        """;

    public static final String PUBLIC_LINE = PUBLIC_NUMBER + """
        ||coalesce((SELECT ' · 行'||l.line_no FROM production_task_parent_line l
            WHERE l.id=t.id AND EXISTS(SELECT FROM production_task_parent_line o
                WHERE o.task_id=l.task_id AND o.id<>l.id)),'')
        """;

    static List<Row> rows(TenantJdbc db,String number) {
        return db.queryForList("""
            SELECT e.id,e.bill_no,count(*) OVER ()>1 AS multiple FROM production_task h
            JOIN production_task_parent_line l ON l.task_id=h.id JOIN production_task e ON e.id=l.id
            WHERE h.bill_no=? ORDER BY l.line_no
            """,number).stream().map(r -> new Row((UUID)r.get("id"),(String)r.get("bill_no"),(Boolean)r.get("multiple"))).toList();
    }

    static Row select(TenantJdbc db,String number,JsonNode input) {
        var rows=rows(db,number);
        if (rows.size()==1 && !input.hasNonNull("parentLineId")) return rows.getFirst();
        return rows.stream().filter(r->r.id().toString().equals(input.path("parentLineId").asText()))
            .findFirst().orElseThrow(ProductionParents::conflict);
    }

    static void verifyParent(Row row,JsonNode input) {
        for (var item:input.path("lines"))
            if (item.has("parentLineId") && !row.id().toString().equals(item.path("parentLineId").asText())) throw conflict();
    }

    static void verifyMaterialKeys(TenantJdbc db, Row row,JsonNode input) {
        var lines=input.path("lines");
        if (lines.isMissingNode() || lines.isNull()) return;
        if (!row.multiple() && lines.findValues("materialLineId").isEmpty()) return;
        if (!lines.isArray() || lines.size()>500) throw bad();
        var keys=new HashMap<Integer,String>();
        for (var m:db.queryForList("SELECT id,line_no FROM production_task_material_snapshot WHERE parent_line_id=?",row.id()))
            keys.put((Integer)m.get("line_no"),m.get("id").toString());
        for (var item:lines) {
            int line=item.path("sourceLineNo").asInt(item.path("lineNo").asInt());
            if (!item.path("materialLineId").isTextual() || !item.path("materialLineId").asText().equals(keys.get(line))) throw conflict();
        }
    }

    static UUID verifySource(TenantJdbc db,JsonNode input,String source) {
        var rows=db.queryForList("""
            SELECT l.id,l.task_id,EXISTS(SELECT FROM production_task_parent_line sibling
                WHERE sibling.task_id=l.task_id AND sibling.id<>l.id) AS multiple FROM production_material_issue i
            JOIN production_task_parent_line l ON l.id=i.task_id WHERE i.bill_no=?
            """,source);
        if (rows.isEmpty()) return null;
        var row=rows.getFirst();
        if ((Boolean.TRUE.equals(row.get("multiple")) || input.has("parentLineId"))
                && !row.get("id").toString().equals(input.path("parentLineId").asText())) throw conflict();
        var lines=input.path("lines");
        if (lines.size()>500) throw bad();
        var materials=new HashMap<String,String>();
        if (!lines.findValues("materialLineId").isEmpty())
            for (var m:db.queryForList("""
                SELECT i.id,s.id AS material FROM production_material_issue_line i
                JOIN production_material_issue h ON h.id=i.issue_id
                JOIN production_task_material_snapshot s ON s.parent_line_id=h.task_id
                    AND s.line_no=i.line_no AND s.product_id=i.product_id WHERE h.bill_no=?
                """,source)) materials.put(m.get("id").toString(),m.get("material").toString());
        for (var line:lines) {
            if (line.has("parentLineId") && !row.get("id").toString().equals(line.path("parentLineId").asText())) throw conflict();
            if (line.has("materialLineId") && !line.path("materialLineId").asText().equals(
                    materials.get(line.path("sourceIssueLineId").asText()))) throw conflict();
        }
        return (UUID)row.get("task_id");
    }

    static void verifyDraftMaterials(TenantJdbc db,UUID document,List<Draft> lines) {
        if (lines.stream().noneMatch(l->l.materials()!=null)) return;
        var keys=new HashMap<UUID,Map<String,Object>>();
        if (document!=null) for (var row:db.queryForList("""
            SELECT s.id,s.parent_line_id,s.line_no,s.product_code_snapshot FROM production_task_material_snapshot s
            JOIN production_task_parent_line l ON l.id=s.parent_line_id WHERE l.task_id=?
            """,document)) keys.put((UUID)row.get("id"),row);
        for (var line:lines) if (line.materials()!=null) for (var item:line.materials()) {
            if (item==null || item.parentLineId()!=null && !item.parentLineId().equals(line.parentLineId())) throw conflict();
            if (item.materialLineId()==null) continue;
            var frozen=keys.get(item.materialLineId());
            if (frozen==null || !frozen.get("parent_line_id").equals(line.parentLineId())
                    || !frozen.get("line_no").equals(item.lineNo())
                    || !Objects.equals(frozen.get("product_code_snapshot"),item.productCode())) throw conflict();
        }
    }

    static List<Map<String,Object>> detail(TenantJdbc db,Object task) {
        return details(db,List.of(task.toString())).getOrDefault(task.toString(),List.of());
    }

    public static Map<String,List<Map<String,Object>>> details(TenantJdbc db,List<String> documents) {
        var result=new HashMap<String,List<Map<String,Object>>>();
        if (documents.isEmpty()) return result;
        String ids=String.join(",",documents);
        var rows=db.queryForList("""
            SELECT l.task_id::text AS document,l.id::text AS "parentLineId",l.line_no AS "lineNo",l.managed,e.product_unit_snapshot AS unit,l.planned_start AS "plannedStart",
                l.due_date AS "dueDate",l.remark,l.status,l.planned_qty::text AS "plannedQty",
                l.completed_qty::text AS "completedQty",l.scrap_qty::text AS "finalScrapQty",
                l.net_issued_qty::text AS "netIssuedQty",e.product_id::text AS "productId",e.product_code_snapshot AS "productCode",
                e.product_name_snapshot AS "productName",e.bom_code_snapshot AS "bomCode",
                e.bom_revision AS "expectedBomRevision",e.bom_id::text AS "expectedBomId",
                e.bom_version_no AS "expectedBomVersion",e.warehouse_code_snapshot AS "warehouseCode",
                e.department_code AS "departmentCode",e.plan_line_id AS "planLineId",
                e.warehouse_name_snapshot AS "warehouseName",e.department_name_snapshot AS "departmentName",
                CASE WHEN l.closed THEN 'CLOSED' ELSE e.close_status END AS "closeStatus",
                CASE WHEN l.frozen THEN 'FROZEN' ELSE e.frozen_status END AS "frozenStatus",
                CASE WHEN l.completed_qty+l.scrap_qty>=l.planned_qty THEN 'COMPLETED'
                     WHEN l.completed_qty+l.scrap_qty>0 THEN 'PARTIAL' ELSE 'IN_PROGRESS' END AS progress
            FROM production_task_parent_balance l JOIN production_task e ON e.id=l.id
            WHERE l.task_id=ANY(string_to_array(?,',')::uuid[]) ORDER BY l.task_id,l.line_no
            """,ids);
        var parts=new HashMap<String,List<Map<String,Object>>>();
        for (var m:db.queryForList("""
            SELECT s.parent_line_id::text AS "parentLineId",s.id::text AS "materialLineId",s.line_no AS "lineNo",
                s.product_id::text AS "productId",s.product_code_snapshot AS "productCode",s.product_name_snapshot AS "productName",
                s.issue_strategy AS "issueStrategy",s.product_unit_snapshot AS unit,s.issue_warehouse_code_snapshot AS "warehouseCode",
                s.issue_warehouse_name_snapshot AS "warehouseName",s.loss_rate::text AS "lossRate",
                s.fixed_loss_qty::text AS "fixedLossQty",coalesce(s.qty_numerator,s.unit_qty)::text AS "materialQty",
                coalesce(s.qty_denominator,1)::text AS "productQty",
                s.unit_qty,s.qty_numerator,s.qty_denominator,s.loss_rate,s.fixed_loss_qty,
                s.required_qty::text AS "requiredQty",s.issued_qty::text AS "netIssuedQty",
                s.reconciled_qty::text AS "consumedQty",losses.loss::text AS "confirmedLossQty",metrics.shortage::text AS "shortageQty"
            FROM production_task_parent_line l JOIN production_task_material_snapshot s ON s.parent_line_id=l.id %s
            WHERE l.task_id=ANY(string_to_array(?,',')::uuid[]) ORDER BY l.task_id,l.line_no,s.line_no
            """.formatted(ProductionMaterialQuantityService.materialJoin()),ids)) {
            var unit=(BigDecimal)m.remove("unit_qty");
            var numerator=(BigDecimal)m.remove("qty_numerator");
            var denominator=(BigDecimal)m.remove("qty_denominator");
            var rate=Objects.requireNonNullElse((BigDecimal)m.remove("loss_rate"),BigDecimal.ZERO);
            var fixed=Objects.requireNonNullElse((BigDecimal)m.remove("fixed_loss_qty"),BigDecimal.ZERO);
            try {
                var basis=BomQuantityPolicy.usage(null,null,unit,numerator,denominator);
                m.put("unitWithLoss",basis.required(BomQuantityPolicy.of(BigDecimal.ONE),rate,fixed).display().toPlainString());
            } catch (BomQuantityPolicy.InvalidQuantity legacy) {
                m.put("unitWithLoss",null);
            }
            parts.computeIfAbsent((String)m.get("parentLineId"),k->new ArrayList<>()).add(m);
        }
        for (var row:rows) {
            row.put("materials",parts.getOrDefault(row.get("parentLineId"),List.of()));
            result.computeIfAbsent((String)row.remove("document"),k->new ArrayList<>()).add(row);
        }
        return result;
    }
}
