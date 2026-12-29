package com.bld.erp.open;

import com.bld.erp.sales.application.SalesReportQuerySpec;
import com.bld.erp.system.security.OpenAccess;
import com.bld.erp.system.tenant.TenantJdbc;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.util.*;
import static com.bld.erp.open.OpenQueries.*;
import static java.math.BigDecimal.ZERO;
import static java.util.Comparator.comparing;

final class SalesAnalytics {
    private SalesAnalytics() {}

    // Short closures reduce the original order. A reversed shipment or a return
    // requiring reshipment changes fulfillment only. Deduct other returns on their bill date.
    static final String ORDER="""
        WITH entries AS (
            SELECT h.bill_date AS day,l.id,n.qty,round(l.amount*n.qty/nullif(l.qty,0),2) AS amount,
                   CASE WHEN h.fx_status='KNOWN' AND l.fx_status='KNOWN'
                        THEN round(l.base_net_amount*n.qty/nullif(l.qty,0),2) END AS base_net,
                   h.bill_no AS positive
            FROM sales_order h JOIN sales_order_line l ON l.order_id=h.id
            CROSS JOIN LATERAL (SELECT greatest(l.qty-l.closed_short_qty,0) AS qty) n
            WHERE h.status='AUDITED' AND h.voided_at IS NULL AND l.qty>0 AND n.qty>0
            UNION ALL
            SELECT r.bill_date,l.id,-d.qty,-d.amount,
                   CASE WHEN r.fx_status='KNOWN' AND d.fx_status='KNOWN' THEN -d.base_net_amount END,NULL
            FROM sales_return r JOIN sales_return_line d ON d.bill_id=r.id
            JOIN sales_out_line s ON s.id=d.source_out_line_id
            JOIN sales_order h ON h.bill_no=s.source_order_no AND h.customer_id=r.customer_id
                AND h.currency=r.currency AND h.status='AUDITED' AND h.voided_at IS NULL
            JOIN sales_order_line l ON l.order_id=h.id AND l.line_no=s.source_line_no AND l.product_id=d.product_id
            WHERE r.status='AUDITED' AND NOT d.reship_required
        )
        SELECT e.day,e.positive,h.id AS order_id,h.customer_id AS cid,b.code AS "customerCode",b.name AS "customerName",
               l.product_id AS pid,h.currency,e.qty,e.amount,e.base_net,
        """+PRODUCT_FIELDS+"""
        FROM entries e JOIN sales_order_line l ON l.id=e.id JOIN sales_order h ON h.id=l.order_id
        JOIN md_product p ON p.id=l.product_id JOIN md_customer b ON b.id=h.customer_id
        """;
    static final String OUTBOUND="WITH signed_sales AS ("+SalesReportQuerySpec.SIGNED_SALES_FACT_SQL+"""
        )
        SELECT "billDate" AS day,CASE WHEN "documentType"='SALES_OUT' AND qty>0 AND EXISTS (
            SELECT 1 FROM sales_out h WHERE h.bill_no="billNo" AND h.status='AUDITED' AND h.red_source_bill_id IS NULL
              AND NOT EXISTS (SELECT 1 FROM sales_out r WHERE r.red_source_bill_id=h.id
                              AND r.status IN ('AUDITED','RED_REVERSED'))
        ) THEN "billNo" END AS positive,
            "customerId" AS cid,"customerCode","customerName","productId" AS pid,"productCode","productName",
            specification AS spec,unit,currency,qty,amount,"knownBaseNetAmount" AS base_net
        FROM signed_sales
        """;

    // Distinct counts need a cross-currency grouping. Money is only summed within one currency.
    static final String FILTER="""
        WITH src AS (%s), matched AS (
            SELECT *,count(positive) OVER part AS positive_count,sum(qty) OVER part AS net_qty,
                   sum(amount) OVER part AS net_amount,coalesce(sum(base_net) OVER part,0) AS net_base
            FROM src WHERE day BETWEEN ? AND ? AND (?='' OR currency=?)
              AND strpos(lower(concat_ws(' ',"productCode","productName",spec)),lower(?))>0
              AND strpos(lower(concat_ws(' ',"customerCode","customerName")),lower(?))>0
            WINDOW part AS (PARTITION BY cid,pid,currency)
        ), facts AS (
            SELECT * FROM matched WHERE positive_count>0 OR net_qty<>0 OR net_amount<>0 OR net_base<>0
        )
        """;
    static String filtered(String source) { return FILTER.formatted(source); }

    private static final String GROUPS=FILTER+"""
        SELECT pid,cid,max("productCode") AS "productCode",max("productName") AS "productName",
               CASE WHEN count(DISTINCT nullif(spec,''))>1 THEN '多规格' ELSE max(spec) END AS spec,
               CASE WHEN count(DISTINCT unit)>1 THEN '多单位' ELSE max(unit) END AS unit,
               max("customerCode") AS "customerCode",max("customerName") AS "customerName",
               count(DISTINCT positive) AS orders,count(DISTINCT pid) AS products,count(DISTINCT cid) AS customers,
               coalesce(sum(qty),0) AS qty,NULL::text AS currency,NULL::numeric AS amount,
               coalesce(sum(base_net),0) AS known_base,count(*)-count(base_net) AS missing_fx
        FROM facts GROUP BY GROUPING SETS ((),(pid),(cid))
        UNION ALL
        SELECT pid,cid,NULL,NULL,NULL,NULL,NULL,NULL,count(DISTINCT positive),NULL,NULL,sum(qty),currency,sum(amount),sum(base_net),count(*)-count(base_net)
        FROM facts GROUP BY GROUPING SETS ((currency),(pid,currency),(cid,currency))
        """;

    record Period(LocalDate dateFrom,LocalDate dateTo) {
        Period {
            if (dateFrom==null || dateTo==null || dateFrom.getYear()<1 || dateFrom.isAfter(dateTo)
                    || dateTo.isAfter(dateFrom.plusYears(5))) throw invalid();
        }
    }
    record Money(String currency,BigDecimal amount,long orderCount,BigDecimal qty) {}

    static final class Totals {
        final Map<String,Object> identity=new LinkedHashMap<>();
        final Map<String,Money> currencies=new TreeMap<>();
        BigDecimal qty=ZERO,knownBase=ZERO;
        long missingFx;
        long orders,products,customers;

        void accept(Map<String,Object> r) {
            String currency=(String)r.get("currency");
            long count=((Number)r.get("orders")).longValue();
            if (currency!=null) {
                currencies.put(currency,new Money(currency,(BigDecimal)r.get("amount"),count,(BigDecimal)r.get("qty")));
                return;
            }
            qty=(BigDecimal)r.get("qty");
            orders=count;
            knownBase=(BigDecimal)r.get("known_base");
            missingFx=((Number)r.get("missing_fx")).longValue();
            products=((Number)r.get("products")).longValue();
            customers=((Number)r.get("customers")).longValue();
            if (r.get("pid")!=null) {
                for (String key:List.of("productCode","productName","spec","unit")) identity.put(key,r.get(key));
            } else if (r.get("cid")!=null) {
                for (String key:List.of("customerCode","customerName")) identity.put(key,r.get(key));
            }
        }

        BigDecimal amount(String currency) {
            var money=currencies.get(currency);
            return money==null?ZERO:money.amount;
        }
        String code() { return (String)identity.getOrDefault("customerCode",identity.get("productCode")); }

        Map<String,Object> view(boolean summary) {
            var result=new LinkedHashMap<>(identity);
            result.put("orderCount",orders);
            result.put("knownBaseNetAmount",knownBase);
            result.put("missingFxCount",missingFx);
            if (!identity.containsKey("productCode")) result.put("distinctProductCount",products);
            if (!identity.containsKey("customerCode")) result.put(summary?"distinctCustomerCount":"customerCount",customers);
            result.put(summary?"totalQty":"qty",qty);
            String currency=currencies.size()==1?currencies.keySet().iterator().next():null;
            result.put("currency",currency);
            result.put(summary?"totalAmount":"amount",currencies.isEmpty()?ZERO:currency==null?null:amount(currency));
            result.put("byCurrency",currencies.values());
            return result;
        }
    }

    static final class Data {
        final Totals summary=new Totals();
        final Map<Object,Totals> products=new HashMap<>(),customers=new HashMap<>();
        Data(TenantJdbc db,String basis,Period period,String product,String customer,String currency) {
            String sql=GROUPS.formatted(switch(basis) {
                case "ORDER" -> ORDER;
                case "OUTBOUND" -> OUTBOUND;
                case "PURCHASE_ORDER" -> PurchaseAnalytics.ORDER;
                case "PURCHASE_RETURN" -> PurchaseAnalytics.RETURNS;
                case "INBOUND" -> TradeAnalytics.INBOUND;
                case "PURCHASE" -> TradeAnalytics.PURCHASE;
                case "RETURNS" -> SalesTrends.RETURNS;
                default -> throw invalid();
            });
            for (var row:db.queryForList(sql,period.dateFrom,period.dateTo,currency,currency,product,customer)) {
                Object pid=row.get("pid"),cid=row.get("cid");
                var group=pid!=null?products.computeIfAbsent(pid,k->new Totals()):
                    cid!=null?customers.computeIfAbsent(cid,k->new Totals()):summary;
                group.accept(row);
            }
        }
    }

    static List<Map<String,Object>> list(Collection<Totals> groups,Comparator<Totals> order,int limit,boolean rank) {
        var result=new ArrayList<Map<String,Object>>();
        for (var totals:groups.stream().sorted(order.thenComparing(Totals::code)).limit(limit).toList()) {
            var row=totals.view(false);
            if (rank) row.put("rank",result.size()+1);
            result.add(row);
        }
        return result;
    }

    private static void delta(Map<String,Object> row,String key,BigDecimal current,BigDecimal previous) {
        var diff=current.subtract(previous);
        row.put(key+"Delta",diff);
        row.put(key+"GrowthRate",previous.signum()==0?null:
            diff.movePointRight(2).divide(previous.abs(),4,RoundingMode.HALF_UP));
        row.put(key+"Trend",previous.signum()==0?"NO_BASELINE":diff.signum()>0?"UP":diff.signum()<0?"DOWN":"FLAT");
    }

    private static Set<String> currencies(Totals now,Totals before) {
        var codes=new TreeSet<>(now.currencies.keySet());
        codes.addAll(before.currencies.keySet());
        return codes;
    }

    private static Map<String,Object> difference(Totals now,Totals before) {
        var row=new LinkedHashMap<String,Object>();
        row.put("currentQty",now.qty);
        row.put("previousQty",before.qty);
        delta(row,"qty",now.qty,before.qty);
        row.put("orderCountDelta",now.orders-before.orders);
        row.put("distinctProductCountDelta",now.products-before.products);
        var codes=currencies(now,before);
        if (codes.size()<=1) {
            String currency=codes.isEmpty()?"":codes.iterator().next();
            row.put("currency",codes.isEmpty()?null:currency);
            row.put("currentAmount",now.amount(currency));
            row.put("previousAmount",before.amount(currency));
            delta(row,"amount",now.amount(currency),before.amount(currency));
        } else {
            for (var key:List.of("currency","currentAmount","previousAmount","amountDelta","amountGrowthRate","amountTrend"))
                row.put(key,null);
        }
        row.put("byCurrencyComparison",codes.stream().map(code->{
            var part=new LinkedHashMap<String,Object>();
            part.put("currency",code);
            part.put("currentAmount",now.amount(code));
            part.put("previousAmount",before.amount(code));
            delta(part,"amount",now.amount(code),before.amount(code));
            return part;
        }).toList());
        row.put("currentKnownBaseNetAmount",now.knownBase);
        row.put("previousKnownBaseNetAmount",before.knownBase);
        row.put("missingFxCount",now.missingFx+before.missingFx);
        return row;
    }

    // Only compare amounts sharing the same unit. Incomplete conversions are
    // disclosed as partial sums and never used as if they covered the full period.
    record Measure(String basis,String currency,String note) {
        static Measure choose(Totals a,Totals b) {
            var codes=currencies(a,b);
            if (codes.contains("UNKNOWN")) return new Measure("QUANTITY",null,"存在币种不明的历史单据，仅按数量排序。");
            if (codes.size()==1) return new Measure("ORIGINAL",codes.iterator().next(),"单一币种，按原币不含税金额。");
            if (codes.isEmpty()) return new Measure("QUANTITY",null,"无交易记录。");
            if (a.missingFx+b.missingFx==0)
                return new Measure("BASE_NET","CNY","多币种，按已知汇率折算的本位币不含税金额。");
            return new Measure("QUANTITY",null,"多币种且汇率不全，按数量排序，金额请分币种查看。");
        }
        BigDecimal value(Totals t) {
            return switch(basis) {
                case "ORIGINAL" -> t.amount(currency);
                case "BASE_NET" -> t.knownBase;
                default -> t.qty;
            };
        }
        boolean monetary() { return currency!=null; }
    }

    private record Change(Totals current,Totals previous,Measure directionBasis,BigDecimal metricDelta,BigDecimal qtyDelta) {
        Map<String,Object> view() {
            var row=difference(current,previous);
            row.put("changeBasis",directionBasis.basis);
            row.put("changeCurrency",directionBasis.currency);
            row.putAll(current.identity.isEmpty()?previous.identity:current.identity);
            return row;
        }
        String code() { return current.identity.isEmpty()?previous.code():current.code(); }
    }

    static Map<String,Object> compare(Data now,Data before,Period period,int limit) {
        var result=difference(now.summary,before.summary);
        result.put("dateFrom",period.dateFrom);
        result.put("dateTo",period.dateTo);
        result.put("previousSummary",before.summary.view(true));
        var ids=new HashSet<>(now.customers.keySet());
        ids.addAll(before.customers.keySet());
        var empty=new Totals();
        var growing=new ArrayList<Change>();
        var declining=new ArrayList<Change>();
        int added=0,lost=0;
        var measure=Measure.choose(now.summary,before.summary);
        result.put("changeCurrency",measure.currency);
        result.put("changeBasis",measure.basis);
        result.put("changeNote",measure.note+(measure.monetary()?"金额持平再比数量。":
            "客户增减按各自可比的原币或本位币金额判断，仍无法折算时按数量。"));
        for (var id:ids) {
            var a=now.customers.getOrDefault(id,empty);
            var b=before.customers.getOrDefault(id,empty);
            // A missing rate for another customer must not reverse an otherwise comparable trend.
            var local=measure.monetary()?measure:Measure.choose(a,b);
            var change=new Change(a,b,local,measure.value(a).subtract(measure.value(b)),a.qty.subtract(b.qty));
            int direction=local.value(a).compareTo(local.value(b));
            if (direction==0) direction=change.qtyDelta.signum();
            if (b.orders==0 && a.orders>0) { added++; direction=1; }
            if (a.orders==0 && b.orders>0) { lost++; direction=-1; }
            if (direction>0) growing.add(change);
            if (direction<0) declining.add(change);
        }
        var order=comparing(Change::metricDelta).thenComparing(Change::qtyDelta);
        result.put("growingCustomers",growing.stream().sorted(order.reversed().thenComparing(Change::code))
            .limit(limit).map(Change::view).toList());
        result.put("decliningCustomers",declining.stream().sorted(order.thenComparing(Change::code))
            .limit(limit).map(Change::view).toList());
        result.put("customerChangeSummary",Map.of("growingCount",growing.size(),"decliningCount",declining.size(),
            "flatCount",ids.size()-growing.size()-declining.size(),"newCount",added,"churnedCount",lost));
        return result;
    }

    static Object query(TenantJdbc db,OpenAccess token,Map<String,String> params) {
        var period=new Period(date(params,"dateFrom"),date(params,"dateTo"));
        String basis=params.getOrDefault("basis","ORDER"),year=params.getOrDefault("comparePreviousYear","false");
        if (!Set.of("ORDER","OUTBOUND").contains(basis) || !Set.of("true","false").contains(year)) throw invalid();
        int limit;
        try { limit=Integer.parseInt(params.getOrDefault("topN","10")); }
        catch (NumberFormatException e) { throw invalid(); }
        if (limit<1 || limit>50) throw invalid();
        Period previous=null;
        if (params.containsKey("compareFrom") || params.containsKey("compareTo"))
            previous=new Period(date(params,"compareFrom"),date(params,"compareTo"));
        else if (year.equals("true"))
            previous=new Period(period.dateFrom.minusYears(1),period.dateTo.minusYears(1));
        String product=params.getOrDefault("product","").strip(),customer=params.getOrDefault("customer","").strip();
        String currency=params.getOrDefault("currency","").strip().toUpperCase(Locale.ROOT);
        if (!Set.of("","CNY","USD","EUR","HKD","JPY","GBP").contains(currency)) throw invalid();
        if ("OUTBOUND".equals(basis)) token.check("sales.out.read");
        var data=new Data(db,basis,period,product,customer,currency);
        var measure=Measure.choose(data.summary,new Totals());
        var amount=comparing(measure::value).reversed();
        var quantity=comparing((Totals t)->t.qty).reversed();
        var byAmount=amount.thenComparing(comparing((Totals t)->t.orders).reversed());
        var response=new LinkedHashMap<String,Object>();
        response.put("period",Map.of("dateFrom",period.dateFrom,"dateTo",period.dateTo,"basis",basis));
        response.put("summary",data.summary.view(true));
        response.put("rankingCurrency",measure.currency);
        response.put("rankingBasis",measure.basis);
        response.put("rankingNote",measure.note);
        response.put("products",list(data.products.values(),quantity.thenComparing(amount),50,false));
        response.put("customers",list(data.customers.values(),byAmount,50,false));
        response.put("topCustomersByAmount",measure.monetary()?list(data.customers.values(),byAmount,limit,true):List.of());
        response.put("topCustomersByQty",list(data.customers.values(),quantity.thenComparing(amount),limit,true));
        if (previous!=null)
            response.put("comparison",compare(data,new Data(db,basis,previous,product,customer,currency),previous,limit));
        return response;
    }
}
