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
            FROM detail
        )
        SELECT * FROM ranked WHERE rn<=20 ORDER BY product,rn
        """;
    private static final String ORDER_FIELDS="""
        WITH detail AS (
        SELECT l.product_id::text AS product,h.bill_no AS "billNo",l.line_no AS "lineNo",
               w.code AS "warehouseCode",l.plan_delivery_date AS "dueDate",l.qty AS "orderQty",
        """;
    private static final String ORDER_FILTER="""
        LEFT JOIN md_warehouse w ON w.id=l.warehouse_id
        WHERE l.product_id=ANY(string_to_array(?,',')::uuid[]) AND (?='' OR w.code=?)
          AND h.status='AUDITED' AND h.close_status='OPEN' AND h.voided_at IS NULL
          AND l.line_close_status='OPEN'
        """;
    private static final String SALES=ORDER_FIELDS+"""
        b.code AS "customerCode",b.name AS "customerName",l.shipped_qty AS "shippedQty",
        greatest(l.qty-l.shipped_qty,0) AS remaining
        FROM sales_order h JOIN sales_order_line l ON l.order_id=h.id JOIN md_customer b ON b.id=h.customer_id
        """+ORDER_FILTER+" AND NOT l.line_closed AND l.qty>0 AND l.qty>l.shipped_qty"+DETAIL;
    private static final String PURCHASE=ORDER_FIELDS+"""
        b.code AS "supplierCode",b.name AS "supplierName",l.received_qty AS "receivedQty",
        greatest(l.qty-l.received_qty,0) AS remaining
        FROM purchase_order h JOIN purchase_order_line l ON l.order_id=h.id JOIN md_supplier b ON b.id=h.supplier_id
        """+ORDER_FILTER+" AND l.qty>l.received_qty"+DETAIL;
    private static final String PRODUCTION="""
        WITH detail AS (
        SELECT t.product_id::text AS product,h.bill_no AS "billNo",l.line_no AS "lineNo",
               d.name AS workshop,t.due_date AS "dueDate",t.qty AS "planQty",t.completed_qty AS "completedQty",
               greatest(t.qty-t.completed_qty,0) AS remaining,t.status
        FROM production_task_parent_line l JOIN production_task h ON h.id=l.task_id
        JOIN production_task t ON t.id=l.id JOIN md_warehouse w ON w.id=t.warehouse_id
        LEFT JOIN md_production_department d ON d.id=t.workshop_id
        WHERE t.product_id=ANY(string_to_array(?,',')::uuid[]) AND (?='' OR w.code=?)
          AND h.status='AUDITED' AND h.close_status='OPEN'
          AND t.status='AUDITED' AND t.close_status='OPEN' AND NOT l.closed AND t.voided_at IS NULL
          AND t.qty>t.completed_qty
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

    private static BigDecimal stock(Map<String,Object> row,String key) {
        return new BigDecimal(row.remove(key).toString());
    }

    static void attach(TenantJdbc db,OpenAccess access,List<Map<String,Object>> rows,String warehouse) {
        if (rows.isEmpty()) return;
        boolean purchase=access.scopes().contains("purchase.order.read");
        boolean production=access.scopes().contains("production.task.read");
        String ids=String.join(",",rows.stream().map(row->(String)row.get("productId")).toList());
        var sales=details(db,SALES,ids,warehouse,"pendingQty");
        Map<String,Group> purchases=purchase?details(db,PURCHASE,ids,warehouse,"inTransitQty"):Map.of();
        Map<String,Group> tasks=production?details(db,PRODUCTION,ids,warehouse,"inProgressQty"):Map.of();
        var empty=new Group();
        for (var row:rows) {
            var id=row.get("productId");
            var demand=sales.getOrDefault(id,empty);
            var supply=tasks.getOrDefault(id,empty);
            var available=stock(row,"stockAvailable");
            var transit=stock(row,"stockInTransit");
            var immediate=demand.total.subtract(available).max(ZERO);
            row.put("onHandQty",stock(row,"stockOnHand"));
            row.put("lockedQty",stock(row,"stockReserved"));
            row.put("availableQty",available);
            row.put("purchaseInTransitQty",transit);
            row.put("salesPendingQty",demand.total);
            row.put("productionInProgressQty",production?supply.total:null);
            row.put("immediateShortageQty",immediate);
            row.put("netShortageQty",immediate.subtract(transit).subtract(supply.total).max(ZERO));
            row.put("purchaseDetailsIncluded",purchase);
            row.put("productionIncluded",production);
            row.put("formulaNote","现货缺口为未发量减可用库存，净缺口再扣库存口径的采购在途"
                +(production?"和生产在制":"，未计生产在制")+"，最低为零。"+(purchase?"":"采购仅含汇总。"));
            row.put("salesOrders",demand.lines);
            row.put("purchaseOrders",purchases.getOrDefault(id,empty).lines);
            row.put("productionTasks",supply.lines);
        }
    }
}
