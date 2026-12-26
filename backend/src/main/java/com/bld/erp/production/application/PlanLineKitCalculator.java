package com.bld.erp.production.application;

import com.bld.erp.system.tenant.TenantJdbc;
import java.math.BigDecimal;
import java.util.*;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

/** A plan line is the unit of demand, even if several people subscribed to it. */
@Service
public class PlanLineKitCalculator {
    private final TenantJdbc db;
    public PlanLineKitCalculator(TenantJdbc db) { this.db=db; }

    public static final String REMAINING="""
        l.planned_qty-coalesce((SELECT sum(t.qty) FROM production_task t WHERE t.plan_line_id=l.id
            AND t.source_kind='PLAN_ROOT' AND t.status<>'VOID'),0)
        """;

    public record Material(UUID product,UUID warehouse) {}
    public record Kit(String state,Set<Material> shortages,boolean shared) {}
    private static class Demand {
        boolean invalid;
        Map<Material,BomQuantityPolicy.Fraction> amounts=new HashMap<>();
    }
    public Map<UUID,Kit> calculate() {
        return calculate(Map.of());
    }
    public Map<UUID,Kit> calculate(Map<Material,BigDecimal> lowPoints) {
        Map<UUID,Demand> demand=new HashMap<>();
        Map<Material,BigDecimal> available=new HashMap<>();
        var total=new HashMap<Material,BomQuantityPolicy.Fraction>();
        var rows=db.queryForList("""
            WITH watched AS MATERIALIZED (
              SELECT DISTINCT plan_line_id FROM urgent_watch WHERE active AND NOT suspended
            ), lines AS MATERIALIZED (
              SELECT l.id,l.bom_id,l.bom_revision,l.bom_version_no,l.product_id,(%s) remaining FROM watched a JOIN production_plan_line l ON l.id=a.plan_line_id
              JOIN production_plan p ON p.id=l.plan_id
              WHERE p.status='AUDITED' AND p.close_status='OPEN' AND p.frozen_status='NORMAL'
                AND l.line_close_status='OPEN' AND l.line_frozen_status='NORMAL' AND (%s)>0
            ), stock AS (%s)
            SELECT l.id,l.remaining,s.material_id,w.id warehouse_id,s.material_qty,s.product_qty,s.qty_numerator,s.qty_denominator,
                coalesce(s.unit_qty,s.qty) AS "unitQty",s.loss_rate,s.fixed_loss_qty,coalesce(stock.available_qty,0) available
            FROM lines l LEFT JOIN prod_bom b ON b.id=l.bom_id AND b.product_id=l.product_id AND b.enabled AND b.audit_status='AUDITED'
                AND (l.bom_revision IS NULL OR (l.bom_version_no=b.version_no AND l.bom_revision=%s))
            LEFT JOIN prod_bom_line s ON s.bom_id=b.id AND s.issue_strategy='ISSUE'
            LEFT JOIN md_product m ON m.id=s.material_id AND m.enabled AND m.audit_status='AUDITED'
            LEFT JOIN md_warehouse w ON m.id IS NOT NULL AND w.id=coalesce(s.issue_warehouse_id,m.default_warehouse_id)
                AND w.enabled AND w.audit_status='AUDITED' AND w.warehouse_type IN ('原料仓','半成品仓','成品仓','普通仓')
            LEFT JOIN stock ON stock.product_id=s.material_id AND stock.warehouse_id=w.id
            """.formatted(REMAINING,REMAINING,ProductionKitQuery.STOCK,BomIntegrity.REVISION));
        for(var row:rows) {
            var d=demand.computeIfAbsent((UUID)row.get("id"),k->new Demand());
            var key=new Material((UUID)row.get("material_id"),(UUID)row.get("warehouse_id"));
            if(key.product==null || key.warehouse==null) { d.invalid=true; continue; }
            try {
                var qty=BomQueryService.usage(row).required(BomQuantityPolicy.of((BigDecimal)row.get("remaining")),
                    (BigDecimal)row.get("loss_rate"),(BigDecimal)row.get("fixed_loss_qty"));
                d.amounts.merge(key,qty,BomQuantityPolicy.Fraction::plus);
                available.put(key,BomQuantityPolicy.of((BigDecimal)row.get("available")).display());
            } catch(IllegalArgumentException | ArithmeticException | ResponseStatusException e) { d.invalid=true; }
        }
        for(var d:demand.values()) if(!d.invalid)
            d.amounts.forEach((k,v)->total.merge(k,v,BomQuantityPolicy.Fraction::plus));
        var result=new HashMap<UUID,Kit>();
        demand.forEach((id,d)->{
            var missing=new HashSet<Material>();
            boolean shared=false;
            if(!d.invalid) for(var entry:d.amounts.entrySet()) {
                var k=entry.getKey();
                if(entry.getValue().display().compareTo(lowPoints.getOrDefault(k,available.get(k)))>0) missing.add(k);
                else if(total.get(k).display().compareTo(available.get(k))>0) shared=true;
            }
            result.put(id,new Kit(d.invalid || d.amounts.isEmpty()?"UNAVAILABLE":missing.isEmpty()?"READY":"SHORT",missing,shared));
        });
        return result;
    }
}
