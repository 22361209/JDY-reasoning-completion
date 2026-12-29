package com.bld.erp.open;

import com.bld.erp.system.security.OpenAccess;
import com.bld.erp.system.tenant.TenantJdbc;
import java.math.*;
import java.util.*;
import static java.math.BigDecimal.ZERO;
import static com.bld.erp.open.OpenQueries.invalid;
import static com.bld.erp.open.OpenAnalytics.*;
import com.bld.erp.masterdata.costing.CostService;
import com.bld.erp.production.application.BomQueryService;
import com.bld.erp.system.tenant.TenantTransactional;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.*;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.web.server.ResponseStatusException;

@Service
public class OpenAnalytics {
    private final TenantJdbc db;
    private final CostService costs;
    private final BomQueryService boms;
    private final ObjectMapper json;
    public OpenAnalytics(TenantJdbc db,CostService costs,BomQueryService boms,ObjectMapper json) {
        this.db=db;
        this.costs=costs;
        this.boms=boms;
        this.json=json;
    }

    static final String PRICE="master.supplierMaterialPrice.read";
    static final Map<String,String> FILTERS=Map.of(
        "purchase","dateFrom dateTo supplier product currency comparePreviousYear topN",
        "production","dateFrom dateTo workshop product topN",
        "outsourcing","dateFrom dateTo vendor product topN",
        "quality","dateFrom dateTo product topN",
        "boss-brief","window",
        "sales-trends","dateFrom dateTo granularity basis product customer currency comparePreviousYear topN",
        "inventory","warehouseCode q dormantDays topN",
        "inventory-movements","dateFrom dateTo q warehouseCode page size",
        "bom-kitting","mode productCode qty billNo q page size",
        "trade-and-margin","dateFrom dateTo product customer supplier currency comparePreviousYear topN");

    record Params(Map<String,String> values) {
        String get(String key) { return values.getOrDefault(key,"").strip(); }
        int number(String key,int fallback,int max) {
            if (!values.containsKey(key)) return fallback;
            String raw=get(key);
            if (!raw.matches("[1-9][0-9]{0,3}")) throw invalid();
            int n=Integer.parseInt(raw);
            if (n>max) throw invalid();
            return n;
        }
        int top() { return number("topN",10,50); }
        int page() { return number("page",1,200); }
        int size() { return number("size",20,50); }
        int offset() { return (page()-1)*size(); }
        SalesAnalytics.Period period() {
            return new SalesAnalytics.Period(OpenQueries.date(values,"dateFrom"),OpenQueries.date(values,"dateTo"));
        }
        SalesAnalytics.Period previous() {
            if (!Boolean.parseBoolean(get("comparePreviousYear"))) return null;
            var now=period();
            return new SalesAnalytics.Period(now.dateFrom().minusYears(1),now.dateTo().minusYears(1));
        }
    }

    static BigDecimal rate(BigDecimal part,BigDecimal total) {
        return total.signum()==0?null:part.movePointRight(2).divide(total,4,RoundingMode.HALF_UP);
    }
    static BigDecimal decimal(Map<String,Object> row,String field) {
        return new BigDecimal(row.get(field).toString());
    }
    static void capped(Map<String,Object> result,String name,List<?> rows) {
        result.put(name,rows.subList(0,Math.min(rows.size(),100)));
        result.put(name+"Truncated",rows.size()>100);
    }

    static void ranked(Map<String,Object> result,String name,List<?> rows,int max) {
        result.put(name,rows.subList(0,Math.min(rows.size(),max)));
        result.put(name+"Truncated",rows.size()>max);
    }

    static void section(Map<String,Object> result,String flag,String name,Object value) {
        result.put(flag+"Included",value!=null);
        result.put(name,value);
    }

    @TenantTransactional(readOnly=true,isolation=Isolation.REPEATABLE_READ)
    public byte[] query(String route,Map<String,String> values) {
        var token=OpenAccess.require();
        token.checkRoute("analytics/"+route);
        if (!FILTERS.containsKey(route) || !List.of(FILTERS.get(route).split(" ")).containsAll(values.keySet())
                || values.values().stream().anyMatch(v->v.length()>100 || v.chars().anyMatch(Character::isISOControl)
                    || v.chars().allMatch(c->Character.isWhitespace(c) || Character.isSpaceChar(c) || c==0xfeff)))
            throw invalid();
        var p=new Params(values);
        if (p.get("warehouseCode").length()>80 || p.get("productCode").length()>80
                || !Set.of("","CNY","USD","EUR","HKD","JPY","GBP").contains(p.get("currency"))
                || !Set.of("","true","false").contains(p.get("comparePreviousYear"))) throw invalid();
        p.top();
        Object result=switch(route) {
            case "purchase" -> PurchaseAnalytics.query(db,token,p);
            case "production" -> ProductionAnalytics.query(db,token,p);
            case "outsourcing" -> OutsourcingAnalytics.query(db,p);
            case "quality" -> QualityAnalytics.query(db,p);
            case "boss-brief" -> BossBrief.query(db,token,p);
            case "sales-trends" -> SalesTrends.query(db,token,p);
            case "inventory" -> InventoryAnalytics.overview(db,costs,token,p);
            case "inventory-movements" -> InventoryAnalytics.movements(db,p);
            case "bom-kitting" -> Kitting.query(db,boms,token,p);
            case "trade-and-margin" -> TradeAnalytics.query(db,costs,token,p);
            default -> throw invalid();
        };
        return encode(result);
    }

    // Send exactly the measured UTF-8 bytes. Reject before committing any partial JSON.
    byte[] encode(Object result) {
        var out=new ByteArrayOutputStream() {
            private void reserve(int n) {
                if (n>4*1024*1024-count)
                    throw new ResponseStatusException(HttpStatus.PAYLOAD_TOO_LARGE,"结果过大，请缩小查询范围");
            }
            @Override public void write(byte[] b,int off,int len) { reserve(len); super.write(b,off,len); }
            @Override public void write(int b) { reserve(1); super.write(b); }
        };
        try { json.writeValue(out,result); }
        catch (IOException e) {
            if (e.getCause() instanceof ResponseStatusException limit) throw limit;
            throw new IllegalStateException("分析结果序列化失败",e);
        }
        return out.toByteArray();
    }
}
