package com.bld.erp.masterdata.application;

import com.bld.erp.shared.application.DocumentFxCalculator.Currency;
import com.bld.erp.masterdata.application.PartnerPriceRules.AuditSource;

import com.bld.erp.system.tenant.TenantJdbc;
import java.math.BigDecimal;
import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.annotation.JsonDeserialize;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

public final class PartnerPriceWriter {
    // Validate the JSON token before BigDecimal can erase an exponent or leading sign.
    public static final class DecimalLiteral extends JsonDeserializer<BigDecimal> {
        public static boolean ordinary(String value) {
            return value!=null && value.length()<=64 && value.matches("[0-9]+([.][0-9]+)?");
        }

        // Weight, volume and FX have different precision from a unit price.
        public static final class Measurement extends JsonDeserializer<BigDecimal> {
            @Override public BigDecimal deserialize(JsonParser parser, DeserializationContext context) throws java.io.IOException {
                if (!ordinary(parser.getText())) throw JsonMappingException.from(parser,"请输入普通非负十进制数");
                return new BigDecimal(parser.getText());
            }
        }

        @Override public BigDecimal deserialize(JsonParser parser, DeserializationContext context) throws java.io.IOException {
            String value=parser.getText();
            boolean valid = "taxRate".equals(parser.currentName())
                ? PartnerPriceRules.rateLiteral(value) : PartnerPriceRules.priceLiteral(value);
            if (!valid) throw JsonMappingException.from(parser,"请输入普通十进制数");
            return new BigDecimal(value);
        }
    }

    public record Price(@JsonDeserialize(using=DecimalLiteral.class) BigDecimal unitPrice, Boolean taxIncluded,
                        @JsonDeserialize(using=DecimalLiteral.class) BigDecimal taxRate, String reason,
                        UUID requestId, Long expectedVersion, boolean confirmZeroPrice) {
        @com.fasterxml.jackson.annotation.JsonAnySetter
        public void reject(String field,Object value) { throw new IllegalArgumentException(field); }
    }

    static String validate(Price p) {
        if (p==null || !PartnerPriceRules.validPrice(p.unitPrice())
            || p.unitPrice().signum()==0 && !p.confirmZeroPrice() || p.taxIncluded()==null
            || !PartnerPriceRules.validRate(p.taxRate()) || p.requestId()==null)
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"请检查单价、零价确认、税率和调价原因");
        return PartnerPriceRules.requiredReason(p.reason());
    }

    static void put(TenantJdbc db, UUID mapping, Currency currency, Price p, UUID actor, String name) {
        put(db,mapping,currency,p,actor,name,null);
    }

    static void put(TenantJdbc db, UUID mapping, Currency currency, Price p, UUID actor, String name, UUID batch) {
        String reason = validate(p);
        String c=currency.name();
        var rows=db.queryForList("""
            SELECT * FROM md_product_partner_price WHERE mapping_id=? AND currency_code=? FOR UPDATE
            """,mapping,c);
        var replay=db.queryForList("""
            SELECT (mapping_id=? AND currency_code=? AND source=?
                AND old_version IS NOT DISTINCT FROM ?::bigint AND new_unit_price=? AND new_tax_rate=?
                AND new_tax_included=? AND reason=? AND operator_id=? AND confirm_zero_price=?) AS same
            FROM md_partner_price_audit WHERE request_id=?
            """,Boolean.class,mapping,c,AuditSource.MANUAL.name(),p.expectedVersion(),p.unitPrice(),p.taxRate(),p.taxIncluded(),reason,
            actor,p.confirmZeroPrice(),p.requestId());
        if (!replay.isEmpty()) {
            if (replay.size()==1 && replay.getFirst()) return;
            throw new ResponseStatusException(HttpStatus.CONFLICT,"请求编号已用于其他调价");
        }
        Map<String,Object> old=rows.isEmpty()?Map.of():rows.getFirst();
        if (!Objects.equals(p.expectedVersion(),old.get("version")))
            throw new ResponseStatusException(HttpStatus.CONFLICT,"价格已变更，请刷新");
        if (!old.isEmpty() && p.unitPrice().compareTo((BigDecimal)old.get("unit_price"))==0
            && p.taxRate().compareTo((BigDecimal)old.get("tax_rate"))==0
            && p.taxIncluded().equals(old.get("tax_included"))) return;
        db.update("""
            INSERT INTO md_product_partner_price(mapping_id,currency_code,unit_price,tax_rate,tax_included,created_by,updated_by)
            VALUES(?,?,?,?,?,?,?) ON CONFLICT(mapping_id,currency_code) DO UPDATE
            SET unit_price=excluded.unit_price,tax_rate=excluded.tax_rate,tax_included=excluded.tax_included,
                updated_by=excluded.updated_by,updated_at=now(),version=md_product_partner_price.version+1
            """,mapping,c,p.unitPrice(),p.taxRate(),p.taxIncluded(),actor,actor);
        appendAudit(db, new Audit(mapping, currency, batch == null ? AuditSource.MANUAL : AuditSource.IMPORT,
            (BigDecimal) old.get("unit_price"), (BigDecimal) old.get("tax_rate"), (Boolean) old.get("tax_included"),
            p.expectedVersion(), p.unitPrice(), p.taxRate(), p.taxIncluded(), old.isEmpty() ? 0 : p.expectedVersion()+1,
            reason, p.requestId(), actor, name, p.confirmZeroPrice(), batch));
    }

    record Audit(UUID mapping, Currency currency, AuditSource source,
                 BigDecimal oldPrice, BigDecimal oldRate, Boolean oldIncluded, Long oldVersion,
                 BigDecimal newPrice, BigDecimal newRate, boolean newIncluded, long newVersion,
                 String reason, UUID request, UUID actor, String username, boolean zeroConfirmed, UUID batch) {}

    static void appendAudit(TenantJdbc db, Audit a) {
        db.update("""
            INSERT INTO md_partner_price_audit(mapping_id,currency_code,source,old_unit_price,old_tax_rate,old_tax_included,
                old_version,new_unit_price,new_tax_rate,new_tax_included,new_version,reason,request_id,operator_id,operator_name,confirm_zero_price,batch_id)
            VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
            """, a.mapping, a.currency.name(), a.source.name(), a.oldPrice, a.oldRate, a.oldIncluded, a.oldVersion,
            a.newPrice, a.newRate, a.newIncluded, a.newVersion, a.reason, a.request, a.actor, a.username, a.zeroConfirmed, a.batch);
    }
}
