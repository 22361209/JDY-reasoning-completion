package com.bld.erp.open;

import com.bld.erp.system.security.OpenAccess;
import com.bld.erp.system.tenant.TenantJdbc;
import java.math.*;
import com.bld.erp.shared.application.AccountTimeZone;
import java.time.LocalDate;
import java.util.*;
import static java.math.BigDecimal.ZERO;
import static com.bld.erp.open.OpenQueries.invalid;
import static com.bld.erp.open.OpenAnalytics.*;
import static com.bld.erp.open.SalesAnalytics.*;
import static java.util.Comparator.comparing;

final class SalesTrends {
    private SalesTrends() {}

    static final String RETURNS="""
        SELECT h.bill_date AS day,h.bill_no AS positive,h.customer_id AS cid,b.code AS "customerCode",
               b.name AS "customerName",l.product_id AS pid,h.currency,l.qty,l.amount,
               CASE WHEN h.fx_status='KNOWN' AND l.fx_status='KNOWN' THEN l.base_net_amount END AS base_net,
        """+OpenQueries.PRODUCT_FIELDS+"""
        FROM sales_return h JOIN sales_return_line l ON h.id=l.bill_id
        JOIN md_product p ON p.id=l.product_id JOIN md_customer b ON b.id=h.customer_id
        WHERE h.status='AUDITED'
        """;

    static Object[] args(Params p,Period period) {
        return new Object[]{period.dateFrom(),period.dateTo(),p.get("currency"),p.get("currency"),p.get("product"),p.get("customer")};
    }

    private static final String DIMENSION="""
        , dimension AS (
            SELECT f.cid,f.pid,f.currency,f.positive,f.qty,f.amount,f.base_net,%s AS label
            FROM matched f JOIN md_product p ON p.id=f.pid
            LEFT JOIN md_product_category c ON c.id=p.product_category_id
        ), period_match AS (
            SELECT *,count(positive) OVER period_part AS positive_count,sum(qty) OVER period_part AS net_qty,
                   sum(amount) OVER period_part AS net_amount,coalesce(sum(base_net) OVER period_part,0) AS net_base
            FROM dimension WINDOW period_part AS (PARTITION BY label,cid,pid,currency)
        ), visible AS (
            SELECT *,dense_rank() OVER (ORDER BY label) AS position
            FROM period_match WHERE positive_count>0 OR net_qty<>0 OR net_amount<>0 OR net_base<>0
        )
        SELECT label,currency,count(DISTINCT positive) AS orders,sum(qty) AS qty,sum(amount) AS amount,
            coalesce(sum(base_net),0) AS known_base,count(*)-count(base_net) AS missing_fx,
            count(DISTINCT pid) AS products,count(DISTINCT cid) AS customers
        FROM visible WHERE position<=101 GROUP BY GROUPING SETS ((label),(label,currency)) ORDER BY label
        """;

    private static List<Map<String,Object>> breakdown(TenantJdbc db,String source,Params p,Period period,
                                                     String granularity,Totals summary) {
        boolean category=granularity==null;
        String label=category?"coalesce(c.name,p.category,'未分类')":
            granularity.equals("MONTH")?"to_char(day,'YYYY-MM')":"to_char(day,'YYYY-\"Q\"Q')";
        var groups=new LinkedHashMap<String,Totals>();
        String sql=filtered(source)+DIMENSION.formatted(label);
        for (var row:db.queryForList(sql,args(p,period)))
            groups.computeIfAbsent((String)row.get("label"),k->new Totals()).accept(row);
        var result=new ArrayList<Map<String,Object>>();
        var measure=Measure.choose(summary,new Totals());
        groups.forEach((key,t)->{
            var row=t.view(false);
            row.put(category?"category":"period",key);
            if (category) {
                row.put("qtyShare",rate(t.qty,summary.qty));
                row.put("amountShare",measure.monetary()?rate(measure.value(t),measure.value(summary)):null);
            }
            result.add(row);
        });
        return result;
    }

    private static final String ORDER_LINES="""
        WITH orders AS (
            SELECT h.bill_no AS "billNo",l.line_no AS "lineNo",l.plan_delivery_date AS "dueDate",
                b.code AS "customerCode",b.name AS "customerName",h.customer_id,l.product_id,
                l.qty+l.reship_qty-l.closed_short_qty AS demand,
        """+OpenQueries.SALES_PENDING+" AS pending, "+OpenQueries.PRODUCT_FIELDS+"""
            FROM sales_order h JOIN sales_order_line l ON h.id=l.order_id
            JOIN md_product p ON p.id=l.product_id JOIN md_customer b ON b.id=h.customer_id
            LEFT JOIN md_warehouse w ON w.id=l.warehouse_id
            WHERE h.status='AUDITED' AND h.voided_at IS NULL
              AND h.frozen_status='NORMAL' AND l.line_frozen_status='NORMAL' AND (?='' OR h.currency=?)
              AND strpos(lower(concat_ws(' ',l.product_code_snapshot,l.product_name_snapshot,l.product_spec_snapshot,p.code,p.name,p.spec)),lower(?))>0
              AND strpos(lower(concat_ws(' ',b.code,b.name)),lower(?))>0
        )
        """;
    private static void delivery(TenantJdbc db,Params p,LocalDate today,boolean outbound,Map<String,Object> result) {
        var c=p.get("currency");
        var late=db.queryForList(ORDER_LINES+"""
            , late AS (SELECT "billNo","customerCode","customerName",min("dueDate") AS "dueDate",
                       ?::date-min("dueDate") AS "overdueDays",count(*) AS "lineCount",sum(pending) AS "pendingQty"
                FROM orders WHERE pending>0 AND "dueDate"<?::date GROUP BY 1,2,3)
            SELECT *,count(*) OVER () AS bills,sum("lineCount") OVER () AS lines
            FROM late ORDER BY "overdueDays" DESC,"billNo" LIMIT 50
            """,c,c,p.get("product"),p.get("customer"),today,today);
        result.put("overdueOrderCount",late.isEmpty()?0:late.getFirst().get("bills"));
        result.put("overdueLineCount",late.isEmpty()?0:late.getFirst().get("lines"));
        late.forEach(row->{ row.remove("bills"); row.remove("lines"); });
        result.put("overdueOrders",late);
        result.put("deliveryIncluded",outbound);
        result.put("onTimeDeliveryRate",!outbound?null:db.queryForObject(ORDER_LINES+"""
            SELECT round(100.0*count(*) FILTER (WHERE (
                SELECT sum(d.qty) FROM sales_out s JOIN sales_out_line d ON d.bill_id=s.id
                WHERE d.source_order_no=o."billNo" AND d.source_line_no=o."lineNo" AND d.product_id=o.product_id
                  AND s.customer_id=o.customer_id AND s.bill_date<=o."dueDate" AND s.status='AUDITED'
                  AND s.red_source_bill_id IS NULL AND NOT EXISTS (SELECT 1 FROM sales_out r
                    WHERE r.red_source_bill_id=s.id AND r.status IN ('AUDITED','RED_REVERSED'))
            )>=demand)/nullif(count(*),0),4)
            FROM orders o WHERE demand>0 AND "dueDate" BETWEEN ? AND least(?::date,?::date)
            """,BigDecimal.class,c,c,p.get("product"),p.get("customer"),p.period().dateFrom(),p.period().dateTo(),today));
    }

    private static Map<String,Object> quotations(TenantJdbc db,Params p,LocalDate today) {
        var parameters=Arrays.copyOf(args(p,p.period()),7);
        parameters[6]=today;
        var rows=db.queryForList("""
            WITH quotes AS (
                SELECT h.bill_no AS "billNo",h.valid_until AS "validUntil",h.enabled,
                    b.code AS "customerCode",b.name AS "customerName",h.currency_code AS currency,
                    h.total_amount AS amount,CASE WHEN h.fx_status='KNOWN' THEN h.base_amount END AS base,
                    EXISTS (SELECT 1 FROM sales_order o JOIN sales_order_line d ON d.order_id=o.id
                        WHERE o.customer_id=h.customer_id AND d.source_order_no=h.bill_no
                          AND o.status='AUDITED' AND o.voided_at IS NULL) AS converted
                FROM sales_quote h JOIN md_customer b ON b.id=h.customer_id
                WHERE h.status='AUDITED' AND h.bill_date BETWEEN ? AND ? AND (?='' OR h.currency_code=?)
                  AND EXISTS (SELECT 1 FROM sales_quote_line l JOIN md_product p ON p.id=l.product_id
                      WHERE l.quote_id=h.id AND strpos(lower(concat_ws(' ',p.code,p.name,p.spec,l.product_code_snapshot,
                          l.product_name_snapshot,l.product_spec_snapshot)),lower(?))>0)
                  AND strpos(lower(concat_ws(' ',b.code,b.name)),lower(?))>0
            ), eligible AS (
                SELECT * FROM quotes WHERE NOT converted AND enabled AND "validUntil">=?::date
            ), ranking AS (
                SELECT count(DISTINCT currency)=1 AND count(currency)=count(*) AS single,
                       count(base)=count(*) AS complete FROM eligible
            ), counts AS (SELECT count(*) AS total,count(*) FILTER (WHERE converted) AS won FROM quotes)
            SELECT total,won,"billNo","customerCode","customerName","validUntil",currency,amount,base AS "knownBaseAmount"
            FROM counts CROSS JOIN ranking LEFT JOIN eligible ON single OR complete
            ORDER BY CASE WHEN single THEN amount ELSE base END DESC,"billNo" LIMIT 50
            """,parameters);
        var result=new LinkedHashMap<String,Object>();
        var total=decimal(rows.getFirst(),"total");
        var won=decimal(rows.getFirst(),"won");
        result.put("quotationCount",total);
        result.put("convertedCount",won);
        result.put("conversionRate",rate(won,total));
        rows.forEach(row->{ row.remove("total"); row.remove("won"); });
        result.put("topUnconverted",rows.stream().filter(row->row.get("billNo")!=null).limit(p.top()).toList());
        return result;
    }

    private static Object returns(TenantJdbc db,Params p) {
        var data=new Data(db,"RETURNS",p.period(),p.get("product"),p.get("customer"),p.get("currency"));
        var result=data.summary.view(true);
        result.put("returnCount",result.remove("orderCount"));
        var shipped=db.queryForObject(filtered(OUTBOUND)+" SELECT sum(qty) FROM matched WHERE positive IS NOT NULL",
            BigDecimal.class,args(p,p.period()));
        result.put("returnRate",shipped==null?null:rate(data.summary.qty,shipped));
        var order=comparing((Totals t)->t.qty).reversed();
        result.put("topCustomers",list(data.customers.values(),order,p.top(),true));
        result.put("topProducts",list(data.products.values(),order,p.top(),true));
        return result;
    }

    static Object query(TenantJdbc db,OpenAccess token,Params p) {
        String basis=p.values().getOrDefault("basis","ORDER"),grain=p.values().getOrDefault("granularity","MONTH");
        if (!Set.of("ORDER","OUTBOUND").contains(basis) || !Set.of("MONTH","QUARTER").contains(grain)) throw invalid();
        if (basis.equals("OUTBOUND")) token.check("sales.out.read");
        var period=p.period();
        var previous=p.previous();
        var source=basis.equals("ORDER")?ORDER:OUTBOUND;
        var data=new Data(db,basis,period,p.get("product"),p.get("customer"),p.get("currency"));
        var measure=Measure.choose(data.summary,new Totals());
        var result=new LinkedHashMap<String,Object>();
        result.put("basis",basis);
        result.put("granularity",grain);
        result.put("rankingBasis",measure.basis());
        result.put("rankingNote",measure.note());
        result.put("series",breakdown(db,source,p,period,grain,data.summary));
        if (previous!=null) result.put("previousSeries",breakdown(db,source,p,previous,grain,data.summary));
        capped(result,"categoryShare",breakdown(db,source,p,period,null,data.summary));
        result.put("topProductsByAmount",measure.monetary()?list(data.products.values(),comparing(measure::value).reversed(),p.top(),true):List.of());
        result.put("topProductsByQty",list(data.products.values(),comparing((Totals t)->t.qty).reversed(),p.top(),true));
        result.put("slowMovingProducts",db.queryForList(filtered(source)+"""
            SELECT p.code,p.name,p.spec,p.unit FROM md_product p WHERE p.enabled AND p.audit_status='AUDITED' AND p.is_sale
            AND strpos(lower(concat_ws(' ',p.code,p.name,p.spec)),lower(?))>0
            AND NOT EXISTS (SELECT 1 FROM facts f WHERE f.pid=p.id GROUP BY f.pid HAVING sum(f.qty)<>0)
            ORDER BY p.code LIMIT ?
            """,period.dateFrom(),period.dateTo(),p.get("currency"),p.get("currency"),p.get("product"),p.get("customer"),p.get("product"),p.top()));
        boolean outbound=token.scopes().contains("sales.out.read");
        var today=AccountTimeZone.today();
        delivery(db,p,today,outbound,result);
        result.put("quotationConversion",quotations(db,p,today));
        section(result,"returns","returnsSummary",outbound?returns(db,p):null);
        return result;
    }
}
