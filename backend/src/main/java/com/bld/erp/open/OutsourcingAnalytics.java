package com.bld.erp.open;

import com.bld.erp.shared.application.AccountTimeZone;
import com.bld.erp.system.tenant.TenantJdbc;
import java.time.LocalDate;
import java.util.*;
import static com.bld.erp.open.OpenAnalytics.*;

final class OutsourcingAnalytics {
    private OutsourcingAnalytics() {}
    private static final String MATCH="""
          AND strpos(lower(concat_ws(' ',s.code,s.name)),lower(?))>0
          AND strpos(lower(concat_ws(' ',p.code,p.name,p.spec)),lower(?))>0
        """;
    static final String POOL="""
        WITH balances AS (
          SELECT s.code AS "vendorCode",s.name AS "vendorName",p.code AS "productCode",p.name AS "productName",
                 p.spec,p.unit,b.qty_balance AS "qtyBalance"
          FROM outsourcing_vendor_pool_balance b JOIN md_supplier s ON s.id=b.supplier_id
          JOIN md_product p ON p.id=b.material_id WHERE b.qty_balance>0
        """+MATCH+") ";
    // V1 represents executable work with AUDITED + OPEN. There is no separate freeze column.
    static final String WORK="""
        WITH work AS (
          SELECT h.bill_no AS "billNo",s.code AS "vendorCode",s.name AS "vendorName",
                 min(l.plan_delivery_date) AS "dueDate",sum(l.qty-l.received_qty) AS "remainingQty",
                 sum(l.qty-l.received_qty) FILTER (WHERE l.plan_delivery_date<?) AS "overdueQty"
          FROM outsourcing_work_order h JOIN outsourcing_work_order_line l ON l.work_order_id=h.id
          JOIN md_supplier s ON s.id=h.supplier_id JOIN md_product p ON p.id=l.product_id
          WHERE h.status='AUDITED' AND h.close_status='OPEN' AND l.qty>l.received_qty
        """+MATCH+" GROUP BY h.bill_no,s.code,s.name) ";

    private static void work(TenantJdbc db,Params p,LocalDate today,boolean late,Map<String,Object> result) {
        String prefix=late?"overdue":"open";
        var rows=db.queryForList(WORK+"""
            SELECT *,count(*) OVER () AS total FROM work WHERE (? OR "overdueQty">0)
            ORDER BY "dueDate","billNo" LIMIT 50
            """,today,p.get("vendor"),p.get("product"),!late);
        long count=rows.isEmpty()?0:((Number)rows.getFirst().get("total")).longValue();
        rows.forEach(row->row.remove("total"));
        result.put(prefix+"WorkOrders",rows);
        result.put(prefix+"WorkOrderCount",count);
        result.put(prefix+"WorkOrdersTruncated",count>rows.size());
    }

    private static Object flows(TenantJdbc db,Params p,SalesAnalytics.Period period) {
        return db.queryForMap("""
            WITH flow(kind,day,supplier_id,product_id,qty) AS (
              SELECT 'issue',h.bill_date,h.supplier_id,l.product_id,l.qty FROM outsourcing_material_issue h
                JOIN outsourcing_material_issue_line l ON l.issue_id=h.id WHERE h.status='AUDITED'
              UNION ALL SELECT 'receipt',h.bill_date,h.supplier_id,l.product_id,l.qty FROM outsourcing_receipt h
                JOIN outsourcing_receipt_line l ON l.receipt_id=h.id WHERE h.status='AUDITED'
              UNION ALL SELECT 'return',h.bill_date,h.supplier_id,l.product_id,l.qty FROM outsourcing_return h
                JOIN outsourcing_return_line l ON l.return_id=h.id WHERE h.status='AUDITED'
              UNION ALL SELECT 'materialReturn',h.bill_date,h.supplier_id,l.material_id,l.qty FROM outsourcing_material_return h
                JOIN outsourcing_material_return_line l ON l.document_id=h.id WHERE h.status='AUDITED'
              UNION ALL SELECT 'scrap',h.bill_date,h.supplier_id,l.product_id,l.qty FROM outsourcing_scrap h
                JOIN outsourcing_scrap_line l ON l.scrap_id=h.id WHERE h.status='AUDITED'
              UNION ALL SELECT 'pool',h.bill_date,h.supplier_id,l.material_id,l.qty FROM outsourcing_pool_scrap h
                JOIN outsourcing_pool_scrap_line l ON l.document_id=h.id WHERE h.status='AUDITED'
            )
            SELECT coalesce(sum(qty) FILTER (WHERE kind='issue'),0) AS "issuedQty",
                   coalesce(sum(qty) FILTER (WHERE kind='receipt'),0) AS "receivedQty",
                   coalesce(sum(qty) FILTER (WHERE kind='return'),0) AS "returnedQty",
                   coalesce(sum(qty) FILTER (WHERE kind='materialReturn'),0) AS "materialReturnedQty",
                   coalesce(sum(qty) FILTER (WHERE kind='scrap'),0) AS "scrapQty",
                   coalesce(sum(qty) FILTER (WHERE kind='pool'),0) AS "poolScrapQty"
            FROM flow f JOIN md_supplier s ON s.id=f.supplier_id JOIN md_product p ON p.id=f.product_id
            WHERE day BETWEEN ? AND ?
            """+MATCH,period.dateFrom(),period.dateTo(),p.get("vendor"),p.get("product"));
    }

    static Object query(TenantJdbc db,Params p) {
        var period=p.values().containsKey("dateFrom") || p.values().containsKey("dateTo")?p.period():null;
        var today=AccountTimeZone.today();
        var result=new LinkedHashMap<String,Object>();
        var pool=db.queryForList(POOL+"""
            SELECT * FROM balances CROSS JOIN (
              SELECT count(DISTINCT "vendorCode") AS vendors,count(DISTINCT "productCode") AS products,count(*) AS total
              FROM balances
            ) counts ORDER BY "qtyBalance" DESC,"vendorCode","productCode" LIMIT ?
            """,p.get("vendor"),p.get("product"),p.top());
        result.put("vendorCount",pool.isEmpty()?0:pool.getFirst().get("vendors"));
        result.put("materialCount",pool.isEmpty()?0:pool.getFirst().get("products"));
        result.put("balanceCount",pool.isEmpty()?0:pool.getFirst().get("total"));
        result.put("truncated",!pool.isEmpty() && ((Number)pool.getFirst().get("total")).longValue()>pool.size());
        pool.forEach(row->{row.remove("vendors");row.remove("products");row.remove("total");});
        result.put("vendorPoolBalances",pool);
        work(db,p,today,false,result);
        work(db,p,today,true,result);
        section(result,"period","periodSummary",period==null?null:flows(db,p,period));
        result.put("feeNote","现网一期未启用委外加工费结算台账，本接口仅提供委外加工在制与外协厂毛坯池数量追踪");
        return result;
    }
}
