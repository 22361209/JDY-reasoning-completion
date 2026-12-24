package com.jdy.erp.masterdata.application;

import com.jdy.erp.system.tenant.TenantJdbc;
import java.util.*;
import java.time.LocalDate;
import org.springframework.web.server.ResponseStatusException;
import static org.springframework.http.HttpStatus.*;

final class PartnerPriceAuditQuery {
    static List<Map<String,Object>> read(TenantJdbc db,String side,UUID mapping,String currency,UUID cursor,
            UUID batch,String source,LocalDate from,LocalDate to) {
        if(source!=null && source.isEmpty()) source=null;
        if(currency!=null && currency.isEmpty()) currency=null;
        try {
            if (currency != null) PartnerPriceRules.currency(currency);
        } catch (IllegalArgumentException invalid) {
            throw new ResponseStatusException(BAD_REQUEST,"币种无效");
        }
        try {
            if (source != null) PartnerPriceRules.AuditSource.valueOf(source);
        } catch (IllegalArgumentException invalid) {
            throw new ResponseStatusException(BAD_REQUEST,"筛选条件无效");
        }
        if (from!=null && to!=null && from.isAfter(to))
            throw new ResponseStatusException(BAD_REQUEST,"筛选条件无效");
        if(mapping!=null && !Boolean.TRUE.equals(db.queryForObject(
            "SELECT EXISTS(SELECT FROM md_product_partner_code WHERE id=? AND partner_type=?)",Boolean.class,mapping,side)))
            throw new ResponseStatusException(NOT_FOUND,"对照不存在");
        return db.queryForList("""
            SELECT a.id AS cursor,a.currency_code,a.source,a.old_unit_price::text,a.old_tax_rate,a.old_tax_included,
                a.new_unit_price::text,a.new_tax_rate,a.new_tax_included,a.reason,a.operator_name,a.operated_at,
                m.partner_product_code,a.batch_id,'TJ-'||upper(left(replace(a.batch_id::text,'-',''),12)) batch_no
            FROM md_partner_price_audit a JOIN md_product_partner_code m ON m.id=a.mapping_id
            WHERE m.partner_type=? AND (?::uuid IS NULL OR a.mapping_id=?) AND (?::text IS NULL OR a.currency_code=?)
              AND (?::uuid IS NULL OR a.batch_id=?) AND (?::text IS NULL OR a.source=?)
              AND (?::date IS NULL OR a.operated_at>=?::date::timestamp AT TIME ZONE 'Asia/Shanghai')
              AND (?::date IS NULL OR a.operated_at<(?::date+1)::timestamp AT TIME ZONE 'Asia/Shanghai')
              AND (?::uuid IS NULL OR (a.operated_at,a.id)<(SELECT t.operated_at,t.id FROM md_partner_price_audit t
                JOIN md_product_partner_code c ON c.id=t.mapping_id WHERE t.id=? AND c.partner_type=?))
            ORDER BY a.operated_at DESC,a.id DESC LIMIT 50
            """,side,mapping,mapping,currency,currency,batch,batch,source,source,from,from,to,to,cursor,cursor,side);
    }
}
