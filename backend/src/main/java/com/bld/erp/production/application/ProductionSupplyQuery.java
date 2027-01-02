package com.bld.erp.production.application;

import com.bld.erp.system.tenant.*;
import com.bld.erp.purchase.application.PurchaseOrderExecutionQuery;
import java.util.*;
import java.math.BigDecimal;
import org.springframework.stereotype.Service;

@Service
@TenantTransactional(readOnly=true)
public class ProductionSupplyQuery {
    private final TenantJdbc db;
    public ProductionSupplyQuery(TenantJdbc db) { this.db=db; }

    record Supply(List<Map<String,Object>> warehouses,List<Map<String,Object>> products,
                  List<Map<String,Object>> rows,List<Map<String,Object>> warnings,List<Map<String,Object>> draftOrders) {}

    Supply load() {
        var warehouses=db.queryForList("""
            SELECT id,warehouse_type,version,code,
                enabled AND audit_status='AUDITED' AND warehouse_type IN ('原料仓','半成品仓','成品仓','普通仓') usable
            FROM md_warehouse ORDER BY id
            """);
        var products=db.queryForList("SELECT id,code,unit,is_produce,is_subcontract,is_purchase,default_supplier_id,default_workshop_id,version,enabled AND audit_status='AUDITED' usable FROM md_product ORDER BY id");
        // qty_available already reflects reservations. Only unposted internal issues compete here.
        var rows=db.queryForList("""
            WITH internal AS (
              SELECT h.id,h.version,l.product_id,l.warehouse_id,l.qty
              FROM outsourcing_material_issue h JOIN outsourcing_material_issue_line l ON l.issue_id=h.id
              WHERE h.status='DRAFT' AND NOT h.pool_posted
              UNION ALL
              SELECT r.id,r.version,c.material_id,c.warehouse_id,c.actual_qty
              FROM outsourcing_receipt r JOIN outsourcing_receipt_consumption c ON c.receipt_id=r.id
              WHERE r.status='DRAFT' AND NOT r.consumption_posted AND r.supply_mode='BACKFLUSH_WAREHOUSE'
            ), drafts AS (
              SELECT product_id,warehouse_id,sum(qty) occupied,
                string_agg(id::text||':'||version,',' ORDER BY id) basis
              FROM internal GROUP BY product_id,warehouse_id
            )
            SELECT 'stock' kind,coalesce(b.product_id,d.product_id) product_id,coalesce(b.warehouse_id,d.warehouse_id) warehouse_id,
              p.unit,b.version,d.basis,coalesce(d.occupied,0) occupied,b.qty_available,
              greatest(coalesce(b.qty_available,0)-coalesce(d.occupied,0),0) qty
            FROM inv_stock_balance b FULL JOIN drafts d USING(product_id,warehouse_id)
            JOIN md_product p ON p.id=coalesce(b.product_id,d.product_id)
            WHERE b.qty_available>0 OR d.occupied>0 ORDER BY 2,3
            """);
        rows.addAll(db.queryForList("SELECT 'purchase' kind,x.* FROM ("+PurchaseOrderExecutionQuery.supply()+") x ORDER BY x.id"));
        // Tracking zeroes remainingQty on warnings. Use its pre-warning balance for open lines.
        var warnings=db.queryForList(PurchaseOrderExecutionQuery.tracking()+"""
            SELECT e."orderLineId",e.version,e.warning,l.product_id,l.warehouse_id,e.unit,e."billNo" AS bill_no,l.line_no FROM execution e
            JOIN purchase_order_line l ON l.id=e."orderLineId"
            WHERE "documentStatus"='AUDITED' AND warning<>'' AND e.available>0
              AND e."closeStatus"='OPEN' AND e."lineCloseStatus"='OPEN' ORDER BY "orderLineId"
            """);
        rows.addAll(db.queryForList("""
            SELECT CASE WHEN r.status='DRAFT' THEN 'draftRequisition' ELSE 'soft' END kind,
              l.id,r.bill_no,l.line_no,l.product_id,l.warehouse_id,l.product_unit_snapshot unit,r.version,
              coalesce(l.need_date,l.plan_delivery_date) plan_delivery_date,
              greatest(l.qty-l.ordered_qty-l.planned_qty,0) qty,
              s.id IS NOT NULL AND l.unit_price IS NOT NULL AND l.price_source IS DISTINCT FROM 'UNPRICED'
                AND r.fx_status='KNOWN' AND l.fx_status='KNOWN' AND r.exchange_rate=l.exchange_rate
                AND l.exchange_rate>0 AND r.currency_code=l.currency_code AND r.source_type<>'LEGACY_UNKNOWN' valid
            FROM purchase_requisition r JOIN purchase_requisition_line l ON l.requisition_id=r.id
            LEFT JOIN md_supplier s ON s.id=l.supplier_id AND s.enabled AND s.audit_status='AUDITED'
            WHERE r.status IN ('DRAFT','AUDITED') AND l.qty>l.ordered_qty+l.planned_qty AND l.line_close_status='OPEN' AND l.line_frozen_status='NORMAL'
            ORDER BY l.id
            """));
        var materials=db.queryForList("""
            WITH issued AS (
              SELECT task_id,id,product_id,required_qty,sum(issued_qty-%s) net,
                line_close_status='OPEN' AND line_frozen_status='NORMAL' active
              FROM production_task_material_snapshot m WHERE issue_strategy='ISSUE'
              GROUP BY task_id,id,product_id,required_qty
            ), scrap AS (
              SELECT h.task_id,sum(l.scrap_qty) discarded FROM production_completion h
              JOIN production_completion_line l ON l.completion_id=h.id
              WHERE h.status='AUDITED' AND l.is_final_scrap_output GROUP BY h.task_id
            )
            SELECT t.id,coalesce(owner.bill_no,t.bill_no) bill_no,coalesce(parent.line_no,1) line_no,t.plan_id,t.root_task_id batch_root,t.product_id,t.product_unit_snapshot unit,t.warehouse_id,t.due_date plan_delivery_date,
              (SELECT (x->>'netGap')::numeric FROM production_plan_line pl,
                  jsonb_array_elements(pl.release_plan_snapshot->'releases') x
                  WHERE pl.id=t.plan_line_id AND x->>'taskId'=t.id::text AND x->>'event'='RELEASE'
                    AND t.source_kind='BOM_CHILD') committed_qty,
              t.version,t.qty task_qty,t.completed_qty,coalesce(s.discarded,0) discarded,
              i.product_id material,i.required_qty,i.net,i.active,d.id workshop_id,
              (EXISTS(SELECT FROM prod_bom_line line WHERE line.material_id=t.product_id AND line.issue_strategy='ISSUE')
                OR EXISTS(SELECT FROM issued demand WHERE demand.product_id=t.product_id AND demand.active)) component
            FROM production_task t
            LEFT JOIN production_task_parent_line parent ON parent.id=t.id
            LEFT JOIN production_task owner ON owner.id=parent.task_id
            LEFT JOIN md_production_department d ON d.enabled AND d.audit_status='AUDITED'
              AND (d.id=t.workshop_id OR (t.workshop_id IS NULL AND d.code=t.department_code))
            LEFT JOIN issued i ON i.task_id=t.id LEFT JOIN scrap s ON s.task_id=t.id
            WHERE t.status='AUDITED' AND t.qty>t.completed_qty+coalesce(s.discarded,0)
              AND t.close_status='OPEN' AND t.frozen_status='NORMAL' ORDER BY t.id,i.id
            """.formatted(ProductionMaterialQuantityService.lossSql("m")));
        var graph=new HashMap<Object,Set<Object>>();
        var byTask=new LinkedHashMap<Object,List<Map<String,Object>>>();
        for (var m:materials) {
            byTask.computeIfAbsent(m.get("id"),k->new ArrayList<>()).add(m);
            if (m.get("material")!=null) graph.computeIfAbsent(m.get("product_id"),k->new HashSet<>()).add(m.get("material"));
        }
        for (var parts:byTask.values()) {
            var row=new LinkedHashMap<>(parts.getFirst());
            if (!Boolean.TRUE.equals(row.get("component"))) continue;
            var qty=(BigDecimal)row.get("task_qty");
            boolean valid=qty!=null && qty.signum()>0 && row.get("workshop_id")!=null;
            var cap=valid?qty:BigDecimal.ZERO;
            for (var m:parts) {
                if (!valid || !Boolean.TRUE.equals(m.get("active")) || !(m.get("required_qty") instanceof BigDecimal required) || required.signum()<=0
                    || !(m.get("net") instanceof BigDecimal net) || net.signum()<0 || cycle(graph,m.get("material"),row.get("product_id"))) {
                    valid=false;
                    break;
                }
                try {
                    cap=cap.min(new BigDecimal(BomQuantityPolicy.supported(net,qty,required)));
                } catch (BomQuantityPolicy.InvalidQuantity ex) {
                    valid=false;
                    break;
                }
            }
            if (row.get("committed_qty") instanceof BigDecimal bound) cap=cap.min(bound);
            row.put("kind","wip");
            row.put("valid",valid);
            row.put("parts",parts);
            row.put("qty",cap.subtract((BigDecimal)row.get("completed_qty")).subtract((BigDecimal)row.get("discarded")).max(BigDecimal.ZERO));
            if (!valid || ((BigDecimal)row.get("qty")).signum()>0) rows.add(row);
        }
        // Draft orders invalidate the preview but never provide a second supply.
        return new Supply(warehouses,products,rows,warnings,db.queryForList("""
            SELECT h.id,h.version,l.id line_id,l.product_id,l.warehouse_id,l.qty,l.source_requisition_line_id
            FROM purchase_order h LEFT JOIN purchase_order_line l ON l.order_id=h.id
            WHERE h.status='DRAFT' ORDER BY h.id,l.id
            """));
    }

    private static boolean cycle(Map<Object,Set<Object>> graph,Object start,Object goal) {
        var todo=new ArrayDeque<Object>();
        var seen=new HashSet<Object>();
        todo.add(start);
        while (!todo.isEmpty()) {
            var id=todo.remove();
            if (id.equals(goal)) return true;
            if (seen.add(id)) todo.addAll(graph.getOrDefault(id,Set.of()));
        }
        return false;
    }
}
