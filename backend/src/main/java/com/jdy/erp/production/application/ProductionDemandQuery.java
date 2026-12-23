package com.jdy.erp.production.application;

import com.jdy.erp.system.tenant.*;
import java.util.*;
import org.springframework.stereotype.Service;

@Service
@TenantTransactional(readOnly=true)
public class ProductionDemandQuery {
    private final TenantJdbc db;
    public ProductionDemandQuery(TenantJdbc db) { this.db=db; }

    static final String STAMPING = "d.code='CY' AND d.enabled AND d.audit_status='AUDITED'";
    private static final String HEADERS = """
        SELECT b.id,b.code bom_code,b.bom_category,b.product_id,b.version_no,b.is_current,%s revision
        FROM prod_bom b WHERE b.enabled AND b.audit_status='AUDITED'
        """.formatted(BomIntegrity.REVISION);

    record Demand(List<Map<String,Object>> headers,List<Map<String,Object>> queue,List<Map<String,Object>> edges,List<Map<String,Object>> slots) {}

    static final String URGENT="00000000-0000-0000-0000-000000000000";

    Demand simulate(Demand base,com.fasterxml.jackson.databind.JsonNode draft,String no) {
        var queue=new ArrayList<>(base.queue());
        int index=0;
        for (var line:draft.path("lines")) {
            var qty=line.path("qty").asText();
            if (!qty.matches("[0-9]{1,14}([.][0-9]{1,4})?") || new java.math.BigDecimal(qty).signum()<=0)
                throw new IllegalArgumentException();
            var warehouse=line.path("warehouseCode").asText("").strip();
            if (warehouse.isEmpty()) warehouse=draft.path("warehouseCode").asText("").strip();
            var rows=db.queryForList("""
                SELECT b.id bom_id,b.product_id,b.version_no bom_version_no,p.unit,w.id warehouse_id
                FROM prod_bom b JOIN md_product p ON p.id=b.product_id
                JOIN md_warehouse w ON (CASE WHEN ?='' THEN w.id=p.default_warehouse_id ELSE w.code=? END)
                WHERE b.id::text=? AND b.is_current AND b.product_id::text=?
                """,warehouse,warehouse,line.path("expectedBomId").asText(),line.path("productId").asText());
            if (rows.size()!=1) throw new IllegalArgumentException();
            var candidate=rows.getFirst();
            candidate.put("plan_id",UUID.fromString(URGENT));
            candidate.put("line_no",++index);
            candidate.put("plan_line_no",index);
            candidate.put("id",new UUID(0,index));
            candidate.put("kind","PLAN");
            candidate.put("qty",new java.math.BigDecimal(qty));
            candidate.put("bill_no",no);
            candidate.put("bom_revision",line.path("expectedBomRevision").asText());
            var due=line.path("planDeliveryDate").asText(line.path("needDate").asText(""));
            candidate.put("need_date",due.isBlank()?null:java.sql.Date.valueOf(due));
            queue.add(candidate);
        }
        if (index==0) throw new IllegalArgumentException();
        queue.sort(Comparator.<Map<String,Object>,String>comparing(r->Objects.toString(r.get("need_date"),"~"))
            .thenComparing(r->r.get("bill_no").toString()).thenComparingInt(r->((Number)r.get("line_no")).intValue())
            .thenComparing(r->r.get("kind").toString()).thenComparing(r->r.get("id").toString()));
        return new Demand(base.headers(),queue,base.edges(),base.slots());
    }

    /** V2 uses delivery date (nulls last), bill, line, kind and id. Priority is informational only. */
    Demand load() {
        var queue=db.queryForList("""
            WITH roots AS (
              SELECT plan_line_id,sum(qty) qty FROM production_task
              WHERE status<>'VOID' AND source_kind='PLAN_ROOT' GROUP BY plan_line_id
            )
            SELECT p.id plan_id,p.bill_no,l.line_no,l.id,l.plan_delivery_date need_date,'PLAN' kind,
              l.planned_qty-coalesce(r.qty,0) qty,l.bom_id,l.product_id,l.warehouse_id,l.product_unit_snapshot unit,
              p.version,l.bom_revision,l.bom_version_no,false has_child,l.priority,
              l.source_sales_order_line_id source_id, l.planned_qty original_qty,coalesce(r.qty,0) used_qty,
              l.id plan_line_id,NULL::uuid task_id,NULL::uuid snapshot_id,l.line_no plan_line_no,l.department_code,
              p.plan_mode,l.release_plan_snapshot::text releases,NULL::integer policy_version
            FROM production_plan p JOIN production_plan_line l ON l.plan_id=p.id
            LEFT JOIN roots r ON r.plan_line_id=l.id
            WHERE p.status='AUDITED' AND p.close_status='OPEN' AND p.frozen_status='NORMAL'
              AND l.line_close_status='OPEN' AND l.line_frozen_status='NORMAL'
            UNION ALL
            SELECT t.plan_id,t.bill_no,coalesce(m.line_no,0),coalesce(m.id,t.id),coalesce(t.due_date,l.plan_delivery_date),
              CASE WHEN t.status='DRAFT' THEN 'DRAFT' ELSE 'TASK' END,
              greatest(m.required_qty-m.issued_qty,0),NULL,m.product_id,m.issue_warehouse_id,m.product_unit_snapshot,
              t.version,coalesce(m.bom_revision,t.bom_revision),m.bom_version_no,
              EXISTS(SELECT FROM production_task c WHERE c.parent_task_id=t.id AND c.status<>'VOID'
                AND c.source_bom_line_id=m.source_bom_line_id),0,m.source_bom_line_id,m.required_qty,m.issued_qty,
              l.id,t.id,m.id,l.line_no,t.department_code,p.plan_mode,l.release_plan_snapshot::text,t.policy_version
            FROM production_task t LEFT JOIN production_task_material_snapshot m ON m.task_id=t.id
            LEFT JOIN production_plan_line l ON l.id=t.plan_line_id
            LEFT JOIN production_plan p ON p.id=t.plan_id
            WHERE t.status IN ('AUDITED','DRAFT') AND t.close_status='OPEN' AND t.frozen_status='NORMAL'
              AND (m.id IS NULL OR (m.issue_strategy<>'COMMON' AND m.line_close_status='OPEN' AND m.line_frozen_status='NORMAL'))
            ORDER BY need_date NULLS LAST,bill_no,line_no,kind,id
            """);
        var edges=db.queryForList("""
            WITH headers AS MATERIALIZED (
              %s
            )
            SELECT b.*,l.id edge,l.line_no edge_no,l.issue_strategy,l.material_id,coalesce(l.issue_warehouse_id,p.default_warehouse_id) warehouse_id,
              l.material_qty,l.product_qty,coalesce(l.unit_qty,l.qty) legacy,l.qty_numerator,l.qty_denominator,
              l.loss_rate,l.fixed_loss_qty,l.child_bom_id,c.id child,l.child_bom_version_no,l.child_bom_code_snapshot,c.version_no child_version,
              (%s) stamping,p.unit,p.code
            FROM headers b JOIN prod_bom_line l ON l.bom_id=b.id
            JOIN md_product p ON p.id=l.material_id
            LEFT JOIN md_production_department d ON d.id=p.default_workshop_id AND d.enabled AND d.audit_status='AUDITED'
            LEFT JOIN headers c ON c.product_id=l.material_id AND
              (c.id=l.child_bom_id OR (l.child_bom_id IS NULL AND l.child_bom_version_no IS NULL
                AND l.child_bom_code_snapshot IS NULL AND p.is_produce AND c.is_current))
            WHERE l.issue_strategy<>'COMMON' ORDER BY b.id,l.line_no,l.id
            """.formatted(HEADERS,STAMPING));
        return new Demand(db.queryForList(HEADERS+" ORDER BY b.id"),queue,edges,db.queryForList("""
            SELECT DISTINCT link.source_plan_id,r.status,r.version,r.id FROM purchase_requisition r
            LEFT JOIN purchase_requisition_line l ON l.requisition_id=r.id
            LEFT JOIN production_plan_line p ON p.id=l.source_plan_line_id
            CROSS JOIN LATERAL (VALUES (r.source_plan_id),(l.source_plan_id),(p.plan_id)) link(source_plan_id)
            WHERE link.source_plan_id IS NOT NULL AND r.status<>'VOID' ORDER BY r.id,link.source_plan_id
            """));
    }
}
