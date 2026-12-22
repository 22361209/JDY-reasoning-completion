package com.jdy.erp.masterdata.application;

import com.jdy.erp.system.tenant.TenantJdbc;
import java.util.*;

final class PartnerPriceAuditQuery {
    static List<Map<String,Object>> read(TenantJdbc db,String side,UUID mapping,String currency,UUID cursor) {
        if (!Boolean.TRUE.equals(db.queryForObject(
            "SELECT EXISTS(SELECT FROM md_product_partner_code WHERE id=? AND partner_type=?)",Boolean.class,mapping,side)))
            throw new org.springframework.web.server.ResponseStatusException(org.springframework.http.HttpStatus.NOT_FOUND,"对照不存在");
        if (currency!=null && currency.isBlank()) currency=null;
        return db.queryForList("""
            SELECT a.id AS cursor,a.currency_code,a.source,a.old_unit_price::text,a.old_tax_rate,a.old_tax_included,
                a.new_unit_price::text,a.new_tax_rate,a.new_tax_included,a.reason,a.operator_name,a.operated_at
            FROM md_partner_price_audit a JOIN md_product_partner_code m ON m.id=a.mapping_id
            WHERE m.partner_type=? AND a.mapping_id=? AND (?::text IS NULL OR a.currency_code=?)
              AND (?::uuid IS NULL OR (a.operated_at,a.id)<(SELECT operated_at,id FROM md_partner_price_audit
                WHERE id=? AND mapping_id=?))
            ORDER BY a.operated_at DESC,a.id DESC LIMIT 50
            """,side,mapping,currency,currency,cursor,cursor,mapping);
    }
}
