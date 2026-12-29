package com.bld.erp.open;

import com.bld.erp.system.security.OpenAccess;
import com.bld.erp.system.tenant.TenantJdbc;
import java.math.*;
import com.bld.erp.shared.application.AccountTimeZone;
import java.util.*;
import static java.math.BigDecimal.ZERO;
import static com.bld.erp.open.OpenQueries.invalid;
import static com.bld.erp.open.OpenAnalytics.*;
import com.bld.erp.masterdata.costing.CostService;
import static com.bld.erp.inventory.application.InventoryMovementReportQuerySpec.*;

final class InventoryAnalytics {
    private InventoryAnalytics() {}
    private static final String FLOW="WITH flow AS (SELECT "+BUSINESS_DATE+"""
        AS day,txn.id,txn.occurred_at,txn.product_id,txn.normalized_source_type,txn.source_bill_no,
        txn.qty_delta,txn.qty_on_hand_after,w.code AS warehouse,p.code,p.name,p.spec,p.unit
        """+FORMAL_TXNS+"""
        JOIN md_product p ON p.id=txn.product_id JOIN md_warehouse w ON w.id=txn.warehouse_id
        WHERE (?='' OR w.code=?) AND strpos(lower(concat_ws(' ',p.code,p.name,p.spec)),lower(?))>0
        """;

    static Object movements(TenantJdbc db,Params p) {
        var period=p.period();
        var w=p.get("warehouseCode");
        var items=db.queryForList(FLOW+"""
            ), movements AS (SELECT *,day>=? AS during FROM flow WHERE day<=?)
            SELECT code,name,spec,unit,sum(CASE WHEN during THEN 0 ELSE qty_delta END) AS "openingQty",
                sum(CASE WHEN during AND qty_delta>0 THEN qty_delta ELSE 0 END) AS "inQty",
                sum(CASE WHEN during AND qty_delta<0 THEN -qty_delta ELSE 0 END) AS "outQty",
                sum(qty_delta) AS "closingQty"
            FROM movements GROUP BY code,name,spec,unit ORDER BY code LIMIT ? OFFSET ?
            """,w,w,p.get("q"),period.dateFrom(),period.dateTo(),p.size(),p.offset());
        var txns=db.queryForList(FLOW+"""
            ) SELECT code,name,spec,unit,day AS "billDate",normalized_source_type AS "billType",source_bill_no AS "billNo",
               warehouse AS "warehouseCode",qty_delta AS "qtyDelta",qty_on_hand_after AS "qtyOnHandAfter",count(*) OVER () AS total
            FROM flow WHERE day BETWEEN ? AND ? ORDER BY day DESC,occurred_at DESC,id LIMIT 50
            """,w,w,p.get("q"),period.dateFrom(),period.dateTo());
        long count=txns.isEmpty()?0:((Number)txns.getFirst().get("total")).longValue();
        txns.forEach(row->row.remove("total"));
        return Map.of("page",p.page(),"size",p.size(),"items",items,"recentTxns",txns,
            "txnsTruncated",count>txns.size(),"totalTxnCount",count);
    }

    private static final String FILTER="""
        WHERE w.enabled AND (?='' OR w.code=?) AND strpos(lower(concat_ws(' ',p.code,p.name,p.spec)),lower(?))>0
        """;
    private static final String STOCK="""
        stock AS (
            SELECT p.id AS pid,p.code,p.name,p.spec,p.unit,coalesce(c.name,p.category,'未分类') AS category,
                w.code AS "warehouseCode",w.name AS "warehouseName",b.qty_on_hand AS qty
            FROM inv_stock_balance b JOIN md_product p ON p.id=b.product_id JOIN md_warehouse w ON w.id=b.warehouse_id
            LEFT JOIN md_product_category c ON c.id=p.product_category_id
        """+FILTER+" AND b.qty_on_hand>0) ";
    private static final String PRODUCTS="""
        SELECT pid,code,name,spec,unit,category,sum(qty) AS "onHandQty" FROM stock GROUP BY pid,code,name,spec,unit,category
        """;
    private static final String ALERTS="""
        WITH thresholds AS (
            SELECT p.code,p.name,p.spec,p.unit,w.code AS "warehouseCode",s.safety_qty AS "safetyQty",
                s.max_qty AS "maxQty",coalesce(b.qty_on_hand,0) AS "onHandQty",coalesce(b.qty_available,0) AS "availableQty"
            FROM inv_safety_stock_setting s JOIN md_product p ON p.id=s.product_id JOIN md_warehouse w ON w.id=s.warehouse_id
            LEFT JOIN inv_stock_balance b ON b.product_id=s.product_id AND b.warehouse_id=s.warehouse_id
        """+FILTER+"""
        ), alerts AS (
            SELECT *,"availableQty"<"safetyQty" AS low,greatest("safetyQty"-"availableQty","availableQty"-"maxQty") AS gap
            FROM thresholds WHERE "availableQty"<"safetyQty" OR "availableQty">"maxQty"
        ), ranked AS (
            SELECT *,count(*) OVER () AS total,row_number() OVER (PARTITION BY low ORDER BY gap DESC,code,"warehouseCode") AS rn FROM alerts
        ) SELECT * FROM ranked WHERE rn<=? ORDER BY rn
        """;

    static Object overview(TenantJdbc db,CostService costs,OpenAccess token,Params p) {
        String w=p.get("warehouseCode"),q=p.get("q");
        int days=p.number("dormantDays",90,3650);
        var result=new LinkedHashMap<String,Object>();
        var alerts=db.queryForList(ALERTS,w,w,q,p.top());
        var low=new ArrayList<Map<String,Object>>();
        var high=new ArrayList<Map<String,Object>>();
        Object count=alerts.isEmpty()?0:alerts.getFirst().get("total");
        for (var row:alerts) {
            row.remove("total"); row.remove("rn");
            (Boolean.TRUE.equals(row.remove("low"))?low:high).add(row);
        }
        result.put("safetyStockAlerts",Map.of("totalAlertCount",count,"belowSafety",low,"aboveMax",high));
        var today=AccountTimeZone.today();
        var dormant=db.queryForList(FLOW+" AND w.enabled), "+STOCK+", products AS ("+PRODUCTS+"""
            ), latest AS (SELECT product_id,max(day) AS last_day FROM flow GROUP BY product_id)
            SELECT code,name,spec,unit,"onHandQty",last_day AS "lastMovementDate",?::date-last_day AS "dormantDays"
            FROM products LEFT JOIN latest ON pid=product_id WHERE last_day IS NULL OR ?::date-last_day>=?
            ORDER BY last_day NULLS FIRST,"onHandQty" DESC,code LIMIT ?
            """,w,w,q,w,w,q,today,today,days,p.top());
        result.put("dormantStock",Map.of("agingBasis","LAST_MOVEMENT_DAYS","dormantDays",days,"items",dormant));
        capped(result,"categoryDistribution",db.queryForList("WITH "+STOCK+"""
            SELECT category,count(DISTINCT pid) AS "skuCount",sum(qty) AS "onHandQty" FROM stock GROUP BY category ORDER BY category LIMIT 101
            """,w,w,q));
        capped(result,"warehouseDistribution",db.queryForList("WITH "+STOCK+"""
            SELECT "warehouseCode","warehouseName",count(DISTINCT pid) AS "skuCount",sum(qty) AS "onHandQty"
            FROM stock GROUP BY 1,2 ORDER BY 1 LIMIT 101
            """,w,w,q));
        section(result,"valuation","referenceValuation",token.scopes().contains(PRICE)?
            valuation(db,costs,db.queryForList("WITH "+STOCK+PRODUCTS,w,w,q),p.top()):null);
        return result;
    }

    private static Object valuation(TenantJdbc db,CostService costs,List<Map<String,Object>> stock,int top) {
        var loaded=ReferencePrices.load(db,costs,stock);
        var prices=loaded.prices();
        var amounts=new TreeMap<String,BigDecimal>();
        var categories=new TreeMap<String,Map<String,BigDecimal>>();
        var ranked=new TreeMap<String,List<Map<String,Object>>>();
        for (var row:stock) {
            var price=prices.get(row.remove("pid"));
            if (price==null) continue;
            var amount=price.unitPrice().multiply(decimal(row,"onHandQty")).setScale(2,RoundingMode.HALF_UP);
            String currency=price.currency();
            row.put("amount",amount);
            row.put("currency",currency);
            row.put("source",price.source());
            amounts.merge(currency,amount,BigDecimal::add);
            categories.computeIfAbsent((String)row.get("category"),k->new TreeMap<>()).merge(currency,amount,BigDecimal::add);
            ranked.computeIfAbsent(currency,k->new ArrayList<>()).add(row);
        }
        var order=Comparator.comparing((Map<String,Object> r)->decimal(r,"amount")).reversed().thenComparing(r->r.get("code").toString());
        return Map.of("costBasis",loaded.basis(),"disclaimer","库存参考货值，非财务移动加权存货账",
            "pricedSkuCount",prices.size(),"missingPriceSkuCount",stock.size()-prices.size(),
            "byCurrency",amounts.entrySet().stream().map(e->Map.of("currency",e.getKey(),"amount",e.getValue())).toList(),
            "byCategoryTruncated",categories.size()>100,
            "byCategory",categories.entrySet().stream().limit(100).map(e->Map.of("category",e.getKey(),"byCurrency",e.getValue())).toList(),
            "topProducts",ranked.values().stream().flatMap(rows->rows.stream().sorted(order).limit(top)).toList());
    }
}
