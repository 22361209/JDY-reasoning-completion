package com.bld.erp.sales.application;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import com.bld.erp.shared.application.LookupService;
import com.bld.erp.masterdata.costing.CostService;
import com.bld.erp.system.security.CurrentPermissionService;
import com.bld.erp.shared.application.DocumentFxCalculator.Currency;
import com.bld.erp.system.tenant.TenantJdbc;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.stereotype.Service;

@Service
public class SalesPriceMemoryService {
    private final TenantJdbc jdbcTemplate;
    private final LookupService lookupService;

    private final CurrentPermissionService permissions;
    private final CostService costing;
    private final TransactionTemplate transaction;

    private record Access(CostService.SalesTarget target, boolean stock) {}

    private Access access() {
        var target=costing.salesReference();
        return new Access(target,target!=null && permissions.hasPermission("inventory.stock.view"));
    }

    public SalesPriceMemoryService(TenantJdbc jdbcTemplate, LookupService lookupService,
                                   CurrentPermissionService permissions, CostService costing,
                                   @Qualifier("tenantTransactionManager") PlatformTransactionManager manager) {
        transaction=new TransactionTemplate(manager);
        transaction.setReadOnly(true);
        this.permissions=permissions;
        this.costing=costing;
        this.jdbcTemplate = jdbcTemplate;
        this.lookupService = lookupService;
    }

    public record Bucket(Currency currencyCode, UUID partnerMappingId, String partnerCodeNorm,
                         String unit, boolean taxIncluded) {
        public Bucket {
            if (currencyCode == null) currencyCode = Currency.CNY;
            if (partnerCodeNorm == null) partnerCodeNorm = "";
            if (unit != null && unit.isBlank()) unit = null;
        }
    }

    public record Batch(String customerCode, Currency currencyCode, List<Line> lines) {}
    public record Line(String productCode, UUID partnerMappingId, String partnerCodeNorm,
                       String unit, boolean taxIncluded) {}

    public Map<String,Object> batch(Batch request) {
        var access=access();
        return transaction.execute(status -> batch(request, access));
    }

    private Map<String,Object> batch(Batch request, Access access) {
        var customer = UUID.fromString(lookupService.lookupEnabledId("md_customer", request.customerCode(), "客户"));
        var buckets = new LinkedHashMap<String,Object>();
        for (var line:request.lines()) {
            var code = line.productCode().trim();
            var product = UUID.fromString(lookupService.lookupEnabledId("md_product", code, "商品"));
            var row = prices(customer,product,new Bucket(request.currencyCode(),line.partnerMappingId(),
                line.partnerCodeNorm(),line.unit(),line.taxIncluded()),access);
            buckets.put(row.get("bucket").toString(),sources(code,row,access));
        }
        return Map.of("customerCode",request.customerCode().trim(),"buckets",buckets);
    }

    public Map<String, Object> unitPrice(String customerCode, String productCode, Bucket bucket) {
        var access=access();
        return transaction.execute(status -> unitPrice(customerCode, productCode, bucket, access));
    }

    private Map<String, Object> unitPrice(String customerCode, String productCode, Bucket bucket, Access access) {
        var customer = UUID.fromString(lookupService.lookupEnabledId("md_customer", customerCode, "客户"));
        var product = UUID.fromString(lookupService.lookupEnabledId("md_product", productCode, "商品"));
        var data = prices(customer, product, bucket,access);
        var result = new LinkedHashMap<String,Object>();
        result.put("customerCode", customerCode.trim());
        result.put("productCode", productCode.trim());
        boolean useDefault = data.get("recent")==null && data.get("fallback")!=null;
        result.put("unitPrice", useDefault ? data.get("fallback") : data.get("recent"));
        result.put("source", useDefault ? "productDefault" : data.get("source"));
        result.put("sourceBillNo", data.get("bill"));
        return result;
    }

    public Map<String, Object> unitPriceSources(String customerCode, String productCodes, Bucket bucket) {
        var access=access();
        return transaction.execute(status -> unitPriceSources(customerCode, productCodes, bucket, access));
    }

    private Map<String, Object> unitPriceSources(String customerCode, String productCodes, Bucket bucket, Access access) {
        var customer = UUID.fromString(lookupService.lookupEnabledId("md_customer", customerCode, "客户"));
        if (productCodes.split(",",-1).length>100) throw new org.springframework.web.server.ResponseStatusException(org.springframework.http.HttpStatus.BAD_REQUEST,"最多查询100行");
        var products = new LinkedHashMap<String,Object>();
        var buckets = new LinkedHashMap<String,Object>();
        for (var code : Arrays.stream(productCodes.split(",")).map(String::trim)
                .filter(c -> !c.isEmpty()).distinct().toList()) {
            var product = UUID.fromString(lookupService.lookupEnabledId("md_product", code, "商品"));
            var row = prices(customer, product, bucket,access);
            var result = sources(code,row,access);
            products.put(code, result);
            buckets.put(row.get("bucket").toString(), result);
        }
        return Map.of("customerCode", customerCode.trim(), "products", products, "buckets", buckets);
    }

    private Map<String,Object> sources(String code, Map<String,Object> row, Access access) {
        var result = new LinkedHashMap<String,Object>();
        result.put("productCode", code);
        putSource(result, "recentPrice", price(row.get("recent")), "最近成交价", (String)row.get("bill"));
        putSource(result, "quotePrice", price(row.get("quote")), "最新有效报价", (String)row.get("quote_bill"));
        putSource(result, "historyMaxPrice", price(row.get("highest")), "历史最高价", null);
        putSource(result, "historyMinPrice", price(row.get("lowest")), "历史最低价", null);
        putSource(result, "historyAvgPrice", rounded(price(row.get("mean"))), "历史平均价", null);
        putSource(result, "defaultPrice", price(row.get("fallback")), "商品默认销售价", null);
        if (row.get("cost")!=null) putSource(result, "costPrice", rounded(price(row.get("cost"))), "库存加权成本价", null);
        if (row.get("recent")!=null && "CNY".equals(row.get("currency")) && access.target()!=null) {
            var target=access.target().lookup(code,(String)row.get("unit"),Boolean.TRUE.equals(row.get("included")));
            if (target!=null) result.put("targetPriceDifference",price(row.get("recent")).subtract(target));
        }
        return result;
    }

    // One predicate for every history branch, including quotes and aggregate prices.
    private Map<String,Object> prices(UUID customer, UUID product, Bucket bucket, Access access) {
        return jdbcTemplate.queryForMap("""
            WITH criteria AS (
              SELECT ?::uuid customer, p.id product, ?::text currency, ?::uuid mapping,
                     partner_code_norm(?) code, coalesce(?::text,p.unit) unit, ?::boolean included,
                     p.unit current_unit, p.default_sale_price
              FROM md_product p WHERE p.id=?
            ), history AS (
              %s UNION ALL %s UNION ALL %s UNION ALL %s
            ), matches AS (
              SELECT h.* FROM history h JOIN criteria c ON h.customer_id=c.customer AND h.product_id=c.product
               AND h.currency_code=c.currency AND h.partner_mapping_id IS NOT DISTINCT FROM c.mapping
               AND partner_code_norm(h.code)=c.code AND h.product_unit_snapshot=c.unit AND h.included=c.included
            ), deals AS (
              SELECT * FROM matches WHERE source <> 'quote'
            ), recent AS (
              SELECT * FROM deals ORDER BY bill_date DESC, created_at DESC, bill_no DESC,line_no DESC LIMIT 1
            ), quote AS (
              SELECT * FROM matches WHERE source='quote' ORDER BY bill_date DESC, created_at DESC,bill_no DESC,line_no DESC LIMIT 1
            )
            SELECT jsonb_build_array(c.customer,c.product,c.currency,c.mapping,c.code,c.unit,c.included)::text bucket,
                   c.unit,c.currency,c.included,d.price recent, coalesce(d.source,'UNPRICED') source, d.bill_no bill, q.price quote, q.bill_no quote_bill,
                   (SELECT max(price) FROM deals) highest, (SELECT min(price) FROM deals) lowest,
                   (SELECT avg(price) FROM deals) mean,
                   CASE WHEN plain THEN c.default_sale_price END fallback,
                   CASE WHEN ? AND plain THEN (SELECT sum(qty_on_hand*unit_cost)/nullif(sum(qty_on_hand),0)
                     FROM inv_stock_balance WHERE product_id=c.product AND qty_on_hand>0 AND unit_cost IS NOT NULL) END cost
            FROM criteria c CROSS JOIN LATERAL (SELECT c.currency='CNY' AND c.mapping IS NULL AND c.code=''
                AND c.unit=c.current_unit AND NOT c.included AS plain) flags
            LEFT JOIN recent d ON true LEFT JOIN quote q ON true
            """.formatted(branch("sales_order","order_id","salesOrder"), branch("delivery_notice","bill_id","deliveryNotice"),
                branch("sales_out","bill_id","salesOut"), branch("sales_quote","quote_id","quote")),
            customer, bucket.currencyCode().name(), bucket.partnerMappingId(), bucket.partnerCodeNorm(),
            bucket.unit(), bucket.taxIncluded(), product, access.stock());
    }

    private static String branch(String table, String fk, String source) {
        boolean quote = source.equals("quote");
        return """
            SELECT b.customer_id,l.product_id,l.currency_code,l.partner_mapping_id,
                   coalesce(l.partner_material_code,l.customer_material_code,'') code,l.product_unit_snapshot,
                   coalesce(l.tax_included,false) included,coalesce(l.original_unit_price,l.unit_price) price,
                   b.bill_no,b.bill_date,b.created_at,l.line_no,'%s' source
            FROM %s b JOIN %s_line l ON l.%s=b.id
            WHERE b.status='AUDITED' AND b.fx_status='KNOWN' AND l.fx_status='KNOWN'
              AND l.currency_code=b.%s %s
            """.formatted(source,table,table,fk,quote ? "currency_code" : "currency",
                quote ? "AND b.enabled AND b.valid_until>=CURRENT_DATE" :
                table.equals("sales_out") ? """
                    AND b.red_source_bill_id IS NULL AND NOT EXISTS (
                        SELECT 1 FROM sales_out red WHERE red.red_source_bill_id=b.id AND red.status='AUDITED')
                    """ : "");
    }

    private void putSource(Map<String, Object> target, String key, BigDecimal price, String label, String sourceBillNo) {
        var source = new LinkedHashMap<String, Object>();
        source.put("value", price == null ? null : price.toPlainString());
        source.put("available", price != null);
        source.put("label", label);
        if (sourceBillNo != null && !sourceBillNo.isBlank()) {
            source.put("sourceBillNo", sourceBillNo);
        }
        target.put(key, source);
    }

    private BigDecimal price(Object value) {
        return value instanceof BigDecimal decimal ? decimal : null;
    }

    private BigDecimal rounded(BigDecimal value) {
        return value == null ? null : value.setScale(6, RoundingMode.HALF_UP);
    }
}
