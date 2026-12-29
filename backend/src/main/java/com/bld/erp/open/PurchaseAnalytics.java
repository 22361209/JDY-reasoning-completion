package com.bld.erp.open;

import com.bld.erp.shared.application.AccountTimeZone;
import com.bld.erp.system.security.OpenAccess;
import com.bld.erp.system.tenant.TenantJdbc;
import java.time.LocalDate;
import java.util.*;
import static com.bld.erp.open.OpenAnalytics.*;
import static com.bld.erp.open.SalesAnalytics.*;
import static java.util.Comparator.comparing;

final class PurchaseAnalytics {
    private PurchaseAnalytics() {}

    // Use the signed-fact dimensions shared with TradeAnalytics. Rename the counterparty at the boundary.
    static final String ORDER="""
        SELECT h.bill_date AS day,h.bill_no AS positive,h.supplier_id AS cid,b.code AS "customerCode",
               b.name AS "customerName",l.product_id AS pid,h.currency,l.qty,l.amount,
               CASE WHEN h.fx_status='KNOWN' AND l.fx_status='KNOWN' THEN l.base_net_amount END AS base_net,
        """+OpenQueries.PRODUCT_FIELDS+"""
        FROM purchase_order h JOIN purchase_order_line l ON l.order_id=h.id
        JOIN md_supplier b ON b.id=h.supplier_id JOIN md_product p ON p.id=l.product_id
        WHERE h.status='AUDITED' AND h.voided_at IS NULL AND l.qty>0
          AND h.frozen_status='NORMAL' AND l.line_frozen_status='NORMAL'
        """;
    static final String RETURNS="""
        SELECT h.bill_date AS day,h.bill_no AS positive,h.supplier_id AS cid,b.code AS "customerCode",
               b.name AS "customerName",l.product_id AS pid,coalesce(h.currency_code,'UNKNOWN') AS currency,l.qty,
               CASE WHEN h.currency_code IS NOT NULL THEN l.amount END AS amount,
               CASE WHEN h.fx_status='KNOWN' AND l.fx_status='KNOWN' THEN l.base_net_amount END AS base_net,
        """+OpenQueries.PRODUCT_FIELDS+"""
        FROM purchase_return h JOIN purchase_return_line l ON l.bill_id=h.id
        JOIN md_supplier b ON b.id=h.supplier_id JOIN md_product p ON p.id=l.product_id WHERE h.status='AUDITED'
        """;

    private static Data data(TenantJdbc db,Params p,String basis,Period period) {
        return new Data(db,basis,period,p.get("product"),p.get("supplier"),p.get("currency"));
    }

    private static Map<String,Object> receiptTotals(TenantJdbc db,Params p,Period period,boolean returns) {
        var total=new Totals();
        // Only the currency buckets and overall total are needed here.
        for (var row:db.queryForList(filtered(returns?TradeAnalytics.PURCHASE:TradeAnalytics.INBOUND)+"""
            SELECT currency,count(DISTINCT positive) AS orders,count(DISTINCT pid) AS products,
                   count(DISTINCT cid) AS customers,coalesce(sum(qty),0) AS qty,sum(amount) AS amount,
                   coalesce(sum(base_net),0) AS known_base,count(*)-count(base_net) AS missing_fx
            FROM facts GROUP BY GROUPING SETS ((),(currency))
            """,period.dateFrom(),period.dateTo(),p.get("currency"),p.get("currency"),p.get("product"),p.get("supplier")))
            total.accept(row);
        var result=supplier(total.view(true));
        result.put("basisNote",returns?"已审入库净额，扣除已审退货":"已审入库总额，不含采购退货");
        return result;
    }

    private static Map<String,Object> supplier(Map<String,Object> row) {
        var result=new LinkedHashMap<String,Object>();
        row.forEach((k,v)->result.put(k.replace("Customer","Supplier").replace("customer","supplier"),
            k.equals("changeNote")?v.toString().replace("客户","供应商"):v));
        return result;
    }

    private static Map<String,Object> comparison(Data now,Data prior,Period period,int top) {
        var result=supplier(compare(now,prior,period,top));
        result.put("previousSummary",supplier(prior.summary.view(true)));
        var counts=(Map<?,?>)result.get("supplierChangeSummary");
        for (String direction:List.of("growing","declining")) {
            String name=direction+"Suppliers";
            @SuppressWarnings("unchecked")
            var rows=(List<Map<String,Object>>)result.get(name);
            result.put(name,rows.stream().map(PurchaseAnalytics::supplier).toList());
            result.put(name+"Truncated",((Number)counts.get(direction+"Count")).intValue()>top);
        }
        return result;
    }

    static final String LATE=OpenQueries.EXECUTABLE_PURCHASE+"""
        , late AS (
          SELECT h.bill_no AS "billNo",b.code AS "supplierCode",b.name AS "supplierName",
                 min(s.plan_delivery_date) AS "dueDate",?::date-min(s.plan_delivery_date) AS "overdueDays",
                 count(*) AS "lineCount",sum(s.qty) AS "remainingQty"
          FROM executable s JOIN purchase_order_line l ON l.id=s.id JOIN purchase_order h ON h.id=l.order_id
          JOIN md_product p ON p.id=s.product_id JOIN md_supplier b ON b.id=h.supplier_id
          WHERE s.plan_delivery_date<? AND (?='' OR h.currency=?)
            AND strpos(lower(concat_ws(' ',b.code,b.name)),lower(?))>0
            AND strpos(lower(concat_ws(' ',p.code,p.name,p.spec,l.product_code_snapshot,l.product_name_snapshot,l.product_spec_snapshot)),lower(?))>0
          GROUP BY 1,2,3
        )
        """;
    private static void overdue(TenantJdbc db,Params p,LocalDate today,Map<String,Object> result) {
        var rows=db.queryForList(LATE+"""
            SELECT *,count(*) OVER () AS bills,sum("lineCount") OVER () AS lines
            FROM late ORDER BY "overdueDays" DESC,"billNo" LIMIT 50
            """,today,today,p.get("currency"),p.get("currency"),p.get("supplier"),p.get("product"));
        long count=rows.isEmpty()?0:((Number)rows.getFirst().get("bills")).longValue();
        result.put("overdueOrderCount",count);
        result.put("overdueLineCount",rows.isEmpty()?0:rows.getFirst().get("lines"));
        rows.forEach(row->{row.remove("bills");row.remove("lines");});
        result.put("truncated",count>rows.size());
        result.put("overduePurchaseOrders",rows);
    }

    private static final String VALID_IN="""
        FROM purchase_in i JOIN purchase_in_line d ON d.bill_id=i.id
        WHERE i.status='AUDITED' AND i.red_source_bill_id IS NULL AND d.qty>0
          AND NOT EXISTS (SELECT 1 FROM purchase_in r WHERE r.red_source_bill_id=i.id AND r.status IN ('AUDITED','RED_REVERSED'))
        """;
    private static void receipts(TenantJdbc db,Params p,Period period,LocalDate today,Map<String,Object> result) {
        var currency=p.get("currency");
        var delivery=db.queryForList("""
            WITH receipts AS (
              SELECT i.supplier_id,i.currency,i.source_order_id,d.source_order_no,d.source_line_no,d.product_id,i.bill_date,d.qty
            """+VALID_IN+"""
            ), lines AS (
              SELECT b.code,b.name,l.id,sum(r.qty)>=l.qty AS timely
              FROM purchase_order h JOIN purchase_order_line l ON l.order_id=h.id
              JOIN md_supplier b ON b.id=h.supplier_id JOIN md_product p ON p.id=l.product_id
              LEFT JOIN receipts r ON r.supplier_id=h.supplier_id AND r.currency=h.currency
                AND (r.source_order_id IS NULL OR r.source_order_id=h.id) AND r.source_order_no=h.bill_no
                AND r.source_line_no=l.line_no AND r.product_id=l.product_id AND r.bill_date<=l.plan_delivery_date
              WHERE h.status='AUDITED' AND h.voided_at IS NULL AND l.qty>0
                AND h.frozen_status='NORMAL' AND l.line_frozen_status='NORMAL'
                AND l.plan_delivery_date BETWEEN ? AND least(?::date,?::date) AND (?='' OR h.currency=?)
                AND strpos(lower(concat_ws(' ',b.code,b.name)),lower(?))>0
                AND strpos(lower(concat_ws(' ',p.code,p.name,p.spec,l.product_code_snapshot,l.product_name_snapshot,l.product_spec_snapshot)),lower(?))>0
              GROUP BY b.code,b.name,l.id
            )
            SELECT code AS "supplierCode",name AS "supplierName",count(*) AS "dueLineCount",
                   count(*) FILTER (WHERE timely) AS "onTimeLineCount",
                   round(100.0*count(*) FILTER (WHERE timely)/count(*),4) AS "onTimeRate"
            FROM lines GROUP BY code,name ORDER BY count(*) DESC,code LIMIT ?
            """,period.dateFrom(),period.dateTo(),today,currency,currency,p.get("supplier"),p.get("product"),p.top()+1);
        ranked(result,"onTimeDelivery",delivery,p.top());
        var prices=db.queryForList("""
            WITH received AS (
              SELECT i.bill_date,i.created_at,i.bill_no,d.line_no,d.product_id,i.supplier_id,i.currency,d.unit_price,
                     d.product_unit_snapshot AS unit
            """+VALID_IN+"""
                AND i.bill_date BETWEEN ? AND ? AND (?='' OR i.currency=?)
                AND nullif(trim(d.product_unit_snapshot),'') IS NOT NULL AND d.unit_price IS NOT NULL
            ), compared AS (
              SELECT p.code,p.name,p.spec,r.*,lead(unit_price) OVER revisions AS previous,
                     row_number() OVER revisions AS rn
              FROM received r JOIN md_product p ON p.id=r.product_id JOIN md_supplier b ON b.id=r.supplier_id
              WHERE strpos(lower(concat_ws(' ',b.code,b.name)),lower(?))>0
                AND strpos(lower(concat_ws(' ',p.code,p.name,p.spec)),lower(?))>0
              WINDOW revisions AS (PARTITION BY r.product_id,r.unit,r.currency
                  ORDER BY r.bill_date DESC,r.created_at DESC,r.bill_no DESC,r.line_no DESC)
            )
            SELECT code AS "productCode",name AS "productName",spec,unit,currency,bill_date AS "latestDate",
                   unit_price AS "latestPrice",previous AS "previousPrice",unit_price-previous AS "priceDelta",
                   round(100*(unit_price-previous)/nullif(previous,0),4) AS "changeRate"
            FROM compared WHERE rn=1 AND previous IS NOT NULL
            ORDER BY abs((unit_price-previous)/nullif(previous,0)) DESC NULLS LAST,code,unit,currency LIMIT ?
            """,period.dateFrom(),period.dateTo(),currency,currency,p.get("supplier"),p.get("product"),p.top()+1);
        ranked(result,"priceVolatility",prices,p.top());
    }

    static Object query(TenantJdbc db,OpenAccess token,Params p) {
        var period=p.period();
        var before=p.previous();
        var today=AccountTimeZone.today();
        var result=new LinkedHashMap<String,Object>();
        var orders=data(db,p,"PURCHASE_ORDER",period);
        var measure=Measure.choose(orders.summary,new Totals());
        result.put("rankingBasis",measure.basis());
        result.put("rankingCurrency",measure.currency());
        result.put("rankingNote",measure.note());
        result.put("summary",supplier(orders.summary.view(true)));
        var groups=orders.customers.values();
        ranked(result,"topSuppliersByAmount",measure.monetary()?list(groups,comparing(measure::value).reversed(),p.top()+1,true)
            .stream().map(PurchaseAnalytics::supplier).toList():List.of(),p.top());
        ranked(result,"topSuppliersByQty",list(groups,comparing((Totals t)->t.qty).reversed(),p.top()+1,true)
            .stream().map(PurchaseAnalytics::supplier).toList(),p.top());
        result.put("comparison",before==null?null:comparison(orders,data(db,p,"PURCHASE_ORDER",before),before,p.top()));
        overdue(db,p,today,result);
        boolean received=token.scopes().contains("purchase.in.read");
        boolean returns=token.scopes().contains("purchase.return.read");
        section(result,"receipts","receiptsSummary",received?receiptTotals(db,p,period,returns):null);
        if (received) receipts(db,p,period,today,result);
        else for (var key:List.of("onTimeDelivery","priceVolatility")) {
            result.put(key,null);
            result.put(key+"Truncated",null);
        }
        Map<String,Object> summary=null;
        if (returns) {
            var returned=data(db,p,"PURCHASE_RETURN",period);
            summary=supplier(returned.summary.view(true));
            summary.put("returnRate",rate(returned.summary.qty,orders.summary.qty));
            summary.put("rateBasis","区间已审退货量 / 已审正向订购量（%）");
            var byQty=comparing((Totals t)->t.qty).reversed();
            ranked(summary,"topSuppliers",list(returned.customers.values(),byQty,p.top()+1,true).stream().map(PurchaseAnalytics::supplier).toList(),p.top());
            ranked(summary,"topProducts",list(returned.products.values(),byQty,p.top()+1,true).stream().map(PurchaseAnalytics::supplier).toList(),p.top());
        }
        section(result,"returns","returnsSummary",summary);
        return result;
    }
}
