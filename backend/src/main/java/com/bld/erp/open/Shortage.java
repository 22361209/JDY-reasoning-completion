package com.bld.erp.open;

import com.bld.erp.system.security.OpenAccess;
import com.bld.erp.system.tenant.TenantJdbc;
import java.math.BigDecimal;
import java.util.*;
import static java.math.BigDecimal.ZERO;

final class Shortage {
    private Shortage() {}

    // Rank after filtering, aggregate before limiting. Keys and window columns never leave this service.
    private static final String DETAIL="""
        ), ranked AS (
            SELECT detail.*,sum(remaining) OVER (PARTITION BY product) AS total,
                row_number() OVER (PARTITION BY product ORDER BY "dueDate" NULLS LAST,"billNo","lineNo") AS rn
            FROM detail WHERE remaining>0
        )
        SELECT * FROM ranked WHERE rn<=20 ORDER BY product,rn
        """;
    private static final String ORDER_FIELDS="""
        detail AS (
        SELECT l.product_id::text AS product,h.bill_no AS "billNo",l.line_no AS "lineNo",
               w.code AS "warehouseCode",l.plan_delivery_date AS "dueDate",l.qty AS "orderQty",
        """;
    private static final String ORDER_FILTER="""
        LEFT JOIN md_warehouse w ON w.id=l.warehouse_id
        WHERE l.product_id=ANY(string_to_array(?,',')::uuid[]) AND (?='' OR w.code=?)
          AND h.status='AUDITED' AND h.close_status='OPEN' AND h.voided_at IS NULL
          AND l.line_close_status='OPEN'
        """;
    private static final String SALES="WITH "+ORDER_FIELDS+"""
        b.code AS "customerCode",b.name AS "customerName",l.shipped_qty AS "shippedQty",
        """+OpenQueries.SALES_PENDING+"""
        AS remaining
        FROM sales_order h JOIN sales_order_line l ON l.order_id=h.id JOIN md_customer b ON b.id=h.customer_id
        """+ORDER_FILTER+DETAIL;
    private static final String PURCHASE=OpenQueries.PURCHASE_SUPPLY+","+ORDER_FIELDS+"""
        b.code AS "supplierCode",b.name AS "supplierName",l.qty-s.qty AS "receivedQty",s.qty AS remaining
        FROM purchase_order h JOIN purchase_order_line l ON l.order_id=h.id JOIN md_supplier b ON b.id=h.supplier_id
        JOIN supply s ON s.id=l.id
        """+ORDER_FILTER+DETAIL;
    private static final String PRODUCTION="""
        WITH detail AS (
        SELECT t.product_id::text AS product,h.bill_no AS "billNo",l.line_no AS "lineNo",
               d.name AS workshop,t.due_date AS "dueDate",l.planned_qty AS "planQty",t.completed_qty AS "completedQty",
               greatest(l.planned_qty-l.completed_qty-l.scrap_qty,0) AS remaining,t.status
        FROM production_task_parent_balance l JOIN production_task h ON h.id=l.task_id
        JOIN production_task t ON t.id=l.id JOIN md_warehouse w ON w.id=t.warehouse_id
        LEFT JOIN md_production_department d ON d.id=t.workshop_id
        WHERE t.product_id=ANY(string_to_array(?,',')::uuid[]) AND (?='' OR w.code=?)
          AND h.status='AUDITED' AND h.close_status='OPEN'
          AND t.status='AUDITED' AND t.close_status='OPEN' AND NOT l.closed AND t.voided_at IS NULL
          AND h.frozen_status='NORMAL' AND t.frozen_status='NORMAL' AND NOT l.frozen AND w.enabled
        """+DETAIL;

    private static final class Group {
        BigDecimal total=ZERO;
        final List<Map<String,Object>> lines=new ArrayList<>();
    }

    private static Map<String,Group> details(TenantJdbc db,String sql,String ids,String warehouse,String field) {
        var result=new HashMap<String,Group>();
        for (var line:db.queryForList(sql,ids,warehouse,warehouse)) {
            var group=result.computeIfAbsent((String)line.remove("product"),key->new Group());
            group.total=(BigDecimal)line.remove("total");
            line.remove("rn");
            line.put(field,line.remove("remaining"));
            group.lines.add(line);
        }
        return result;
    }

    static void attach(TenantJdbc db,OpenAccess access,List<Map<String,Object>> rows,String warehouse) {
        if (rows.isEmpty()) return;
        boolean purchase=access.scopes().contains("purchase.order.read");
        boolean production=access.scopes().contains("production.task.read");
        String ids=String.join(",",rows.stream().map(row->(String)row.get("productId")).toList());
        var sales=details(db,SALES,ids,warehouse,"pendingQty");
        Map<String,Group> purchases=purchase?details(db,PURCHASE,ids,warehouse,"inTransitQty"):Map.of();
        Map<String,Group> tasks=production?details(db,PRODUCTION,ids,warehouse,"inProgressQty"):Map.of();
        var excluded=new ArrayList<String>();
        if (!purchase) excluded.add("purchaseInTransit");
        if (!production) excluded.add("productionInProgress");
        var empty=new Group();
        for (var row:rows) {
            var id=row.get("productId");
            var demand=sales.getOrDefault(id,empty);
            var supply=tasks.getOrDefault(id,empty);
            var available=(BigDecimal)row.get("availableQty");
            var transit=purchases.getOrDefault(id,empty).total;
            var immediate=demand.total.subtract(available).max(ZERO);
            row.put("purchaseIncluded",purchase);
            row.put("excludedSupply",excluded);
            row.put("purchaseInTransitQty",purchase?transit:null);
            row.put("salesPendingQty",demand.total);
            row.put("productionInProgressQty",production?supply.total:null);
            row.put("immediateShortageQty",immediate);
            row.put("netShortageQty",immediate.subtract(transit).subtract(supply.total).max(ZERO));
            row.put("purchaseDetailsIncluded",purchase);
            row.put("productionIncluded",production);
            row.put("formulaNote","现货缺口为未发量减可用库存。净缺口"
                +(purchase?"扣除可执行采购在途":"不计采购在途")+(production?"，扣除生产在制":"，不计生产在制")+"，最低为零。");
            row.put("salesOrders",demand.lines);
            row.put("purchaseOrders",purchases.getOrDefault(id,empty).lines);
            row.put("productionTasks",supply.lines);
        }
    }
}
