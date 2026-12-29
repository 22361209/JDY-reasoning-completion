package com.bld.erp.open;

import com.bld.erp.system.security.OpenAccess;
import com.bld.erp.system.tenant.TenantJdbc;
import java.math.*;
import java.util.*;
import static java.math.BigDecimal.ZERO;
import static com.bld.erp.open.OpenQueries.invalid;
import static com.bld.erp.open.OpenAnalytics.*;
import com.bld.erp.masterdata.costing.CostService;

/** Per-request reference cost shared by inventory and margin, in the current product unit. */
final class ReferencePrices {
    private ReferencePrices() {}
    record Loaded(Map<UUID,Price> prices,String basis) {}
    record Price(String source,String currency,BigDecimal unitPrice,BigDecimal basePrice,String unit) {}

    private static final String PRICES="""
        SELECT p.id,p.unit,r.source,r.currency,r.price,r.base
        FROM md_product p LEFT JOIN LATERAL (
            (SELECT 1 AS priority,'PURCHASE_IN' AS source,h.currency,l.unit_price AS price,
                 CASE WHEN h.fx_status='KNOWN' AND l.fx_status='KNOWN' AND l.currency_code=h.currency
                      THEN l.unit_price*l.exchange_rate END AS base
             FROM purchase_in h JOIN purchase_in_line l ON l.bill_id=h.id
             WHERE ? AND l.product_id=p.id AND h.status='AUDITED' AND h.red_source_bill_id IS NULL
               AND l.qty>0 AND l.unit_price>0 AND coalesce(nullif(l.product_unit_snapshot,''),p.unit)=p.unit
               AND NOT EXISTS (SELECT 1 FROM purchase_in r WHERE r.red_source_bill_id=h.id AND r.status IN ('AUDITED','RED_REVERSED'))
             ORDER BY h.bill_date DESC,h.created_at DESC,h.bill_no DESC,l.line_no DESC LIMIT 1)
            UNION ALL
            (SELECT 2,'SUPPLIER',r.currency_code,net.price,CASE WHEN r.currency_code='CNY' THEN net.price END
             FROM md_product_partner_code m JOIN md_product_partner_price r ON r.mapping_id=m.id
             JOIN md_supplier s ON s.id=m.supplier_id
             CROSS JOIN LATERAL (SELECT CASE WHEN r.tax_included THEN r.unit_price/(1+r.tax_rate/100)
                                              ELSE r.unit_price END AS price) net
             WHERE m.product_id=p.id AND m.enabled AND p.enabled AND p.audit_status='AUDITED'
               AND s.enabled AND s.audit_status='AUDITED' AND r.unit_price>0
               AND coalesce(nullif(p.purchase_unit,''),p.unit)=p.unit
             ORDER BY m.is_default DESC,r.updated_at DESC,r.id LIMIT 1)
            ORDER BY priority LIMIT 1
        ) r ON true WHERE p.id=ANY(?::uuid[])
        """;

    static Loaded load(TenantJdbc db,CostService costs,List<Map<String,Object>> rows) {
        var token=OpenAccess.require();
        token.check(PRICE);
        boolean includePurchaseIn=token.scopes().contains("purchase.in.read");
        var codes=new LinkedHashMap<UUID,String>();
        for (var row:rows) codes.put((UUID)row.get("pid"),(String)row.get("code"));
        var ids=new ArrayList<>(codes.keySet());
        var result=new HashMap<UUID,Price>();
        for (int i=0;i<ids.size();i+=500) {
            var batch=ids.subList(i,Math.min(i+500,ids.size()));
            var targets=costs.openTargets(batch.stream().map(codes::get).toList());
            for (var row:db.queryForList(PRICES,includePurchaseIn,batch.toArray(UUID[]::new))) {
                UUID id=(UUID)row.get("id");
                var price=targets.get(id);
                var unit=(String)row.get("unit");
                if (price!=null && price.signum()>0) result.put(id,new Price("COST_CARD","CNY",price,price,unit));
                else if (row.get("price")!=null) result.put(id,new Price((String)row.get("source"),(String)row.get("currency"),
                    decimal(row,"price"),(BigDecimal)row.get("base"),unit));
            }
        }
        return new Loaded(result,"件类管板核价卡目标价 → "+(includePurchaseIn?"最近已审核采购入库单价 → ":"")+"有效供应商价目（不含税）");
    }
}
