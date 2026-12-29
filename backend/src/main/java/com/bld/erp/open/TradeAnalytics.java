package com.bld.erp.open;

import com.bld.erp.system.security.OpenAccess;
import com.bld.erp.system.tenant.TenantJdbc;
import java.math.*;
import java.util.*;
import static java.math.BigDecimal.ZERO;
import static com.bld.erp.open.OpenQueries.invalid;
import static com.bld.erp.open.OpenAnalytics.*;
import com.bld.erp.masterdata.costing.CostService;
import static com.bld.erp.open.SalesAnalytics.*;
import static java.util.Comparator.comparing;

final class TradeAnalytics {
    private TradeAnalytics() {}
    // Normalize the supplier dimension before using the common signed-fact grouping.
    static final String INBOUND="""
        SELECT h.bill_date AS day,CASE WHEN h.status='AUDITED' AND h.red_source_bill_id IS NULL AND l.qty>0
            AND NOT EXISTS (SELECT 1 FROM purchase_in r WHERE r.red_source_bill_id=h.id
                            AND r.status IN ('AUDITED','RED_REVERSED')) THEN h.bill_no END AS positive,
            h.supplier_id AS cid,b.code AS "customerCode",b.name AS "customerName",l.product_id AS pid,
            h.currency,l.qty,l.amount,CASE WHEN h.fx_status='KNOWN' AND l.fx_status='KNOWN' THEN l.base_net_amount END AS base_net,
        """+OpenQueries.PRODUCT_FIELDS+"""
        FROM purchase_in h JOIN purchase_in_line l ON h.id=l.bill_id
        JOIN md_supplier b ON b.id=h.supplier_id JOIN md_product p ON p.id=l.product_id
        WHERE h.status IN ('AUDITED','RED_REVERSED')
        """;
    static final String PURCHASE=INBOUND+"""
        UNION ALL
        SELECT h.bill_date,NULL,h.supplier_id,b.code,b.name,l.product_id,coalesce(h.currency_code,'UNKNOWN'),
            -l.qty,CASE WHEN h.currency_code IS NOT NULL THEN -l.amount END,CASE WHEN h.fx_status='KNOWN' AND l.fx_status='KNOWN' THEN -l.base_net_amount END,
        """+OpenQueries.PRODUCT_FIELDS+"""
        FROM purchase_return h JOIN purchase_return_line l ON h.id=l.bill_id
        JOIN md_supplier b ON b.id=h.supplier_id JOIN md_product p ON p.id=l.product_id WHERE h.status='AUDITED'
        """;

    private static Map<String,Object> net(TenantJdbc db,Params p,Period period,boolean sales,boolean returns) {
        var data=new Data(db,sales?"OUTBOUND":returns?"PURCHASE":"INBOUND",period,p.get("product"),p.get(sales?"customer":"supplier"),p.get("currency"));
        var result=data.summary.view(true);
        var measure=Measure.choose(data.summary,new Totals());
        result.put("rankingBasis",measure.basis());
        result.put("rankingNote",measure.note());
        result.put("returnsIncluded",returns);
        result.put("basisNote",!returns?"仅已审核采购入库总额（未含采购退货与收付款核销）":"已审核"+(sales?"销售出库":"采购入库")+"净额，不含收付款核销（现网未启用应收应付模块）");
        var rows=list(data.customers.values(),comparing(measure::value).reversed(),p.top(),true);
        if (!sales) {
            result.put("distinctSupplierCount",result.remove("distinctCustomerCount"));
            for (var row:rows) {
                row.put("supplierCode",row.remove("customerCode"));
                row.put("supplierName",row.remove("customerName"));
            }
        }
        result.put(sales?"topCustomers":"topSuppliers",rows);
        return result;
    }

    private static final class Margin {
        final String code,name;
        BigDecimal revenue=ZERO,cost=ZERO;
        long priced,missing;
        Margin(String code,String name) { this.code=code; this.name=name; }
        void add(Map<String,Object> row,ReferencePrices.Price price) {
            long count=((Number)row.get("lines")).longValue();
            if (price==null || price.basePrice()==null || !price.unit().equals(row.get("unit")) || row.get("net")==null) {
                missing+=count;
                return;
            }
            priced+=count;
            revenue=revenue.add(decimal(row,"net"));
            cost=cost.add(decimal(row,"qty").multiply(price.basePrice()));
        }
        BigDecimal profit() { return revenue.subtract(cost).setScale(2,RoundingMode.HALF_UP); }
        Map<String,Object> view(String dimension) {
            var result=new LinkedHashMap<String,Object>();
            if (dimension!=null) {
                result.put(dimension+"Code",code);
                result.put(dimension+"Name",name);
            }
            result.put("pricedLineCount",priced);
            result.put("missingCostLineCount",missing);
            result.put("pricedNetAmount",priced==0?null:revenue);
            result.put("marginAmount",priced==0?null:profit());
            result.put("marginRate",priced==0?null:rate(profit(),revenue));
            return result;
        }
    }

    private static void ranks(Map<String,Object> result,String key,Collection<Margin> groups,int top) {
        var order=comparing(Margin::profit);
        for (boolean high:List.of(true,false)) {
            String label=key.equals("product")?"Products":"Customers";
            result.put((high?"top":"bottom")+label,groups.stream().filter(m->m.priced>0)
                .sorted((high?order.reversed():order).thenComparing(m->m.code)).limit(top).map(m->m.view(key)).toList());
        }
    }

    private static Map<String,Object> margin(TenantJdbc db,CostService costs,Params p,Period period) {
        var rows=db.queryForList(filtered(OUTBOUND)+"""
            SELECT pid,p.code,p.name,f.unit,"customerCode","customerName",sum(base_net) AS net,sum(f.qty) AS qty,count(*) AS lines
            FROM facts f JOIN md_product p ON p.id=f.pid
            GROUP BY pid,p.code,p.name,f.unit,"customerCode","customerName",base_net IS NULL
            """,SalesTrends.args(p,period));
        var loaded=ReferencePrices.load(db,costs,rows);
        var total=new Margin(null,null);
        var products=new HashMap<String,Margin>();
        var customers=new HashMap<String,Margin>();
        for (var row:rows) {
            var price=loaded.prices().get(row.get("pid"));
            total.add(row,price);
            products.computeIfAbsent((String)row.get("code"),code->new Margin(code,(String)row.get("name"))).add(row,price);
            customers.computeIfAbsent((String)row.get("customerCode"),code->new Margin(code,(String)row.get("customerName"))).add(row,price);
        }
        var result=total.view(null);
        result.put("currency","CNY");
        result.put("costBasis",loaded.basis());
        result.put("disclaimer","参考估算毛利，非财务移动加权成本账");
        result.put("coverageNote","仅含销售与成本均有本位币依据且单位可比的行，缺价、缺汇率或单位不符计入缺成本行。");
        ranks(result,"product",products.values(),p.top());
        ranks(result,"customer",customers.values(),p.top());
        return result;
    }

    static Object query(TenantJdbc db,CostService costs,OpenAccess token,Params p) {
        boolean sales=token.scopes().contains("sales.out.read"),purchase=token.scopes().contains("purchase.in.read");
        var period=p.period();
        var before=p.previous();
        var result=new LinkedHashMap<String,Object>();
        for (boolean selling:List.of(true,false)) {
            boolean returns=selling || token.scopes().contains("purchase.return.read");
            var data=(selling?sales:purchase)?net(db,p,period,selling,returns):null;
            if (data!=null && before!=null) data.put("previousYear",net(db,p,before,selling,returns));
            section(result,selling?"sales":"purchase",selling?"salesOutboundNet":"purchaseInboundNet",data);
        }
        var estimate=sales && token.scopes().contains(PRICE)?margin(db,costs,p,period):null;
        if (estimate!=null && before!=null) {
            var previous=margin(db,costs,p,before);
            estimate.put("previousYear",previous);
            var now=(BigDecimal)estimate.get("marginAmount");
            var prior=(BigDecimal)previous.get("marginAmount");
            estimate.put("marginGrowthRate",now==null || prior==null?null:rate(now.subtract(prior),prior.abs()));
        }
        section(result,"margin","referenceMargin",estimate);
        return result;
    }
}
