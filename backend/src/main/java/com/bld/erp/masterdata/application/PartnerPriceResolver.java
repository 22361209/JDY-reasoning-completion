package com.bld.erp.masterdata.application;

import java.math.*;
import java.util.*;
import com.bld.erp.system.tenant.TenantJdbc;
import org.springframework.web.server.ResponseStatusException;
import static org.springframework.http.HttpStatus.*;

record PartnerPriceResolver(TenantJdbc db,String table,String side) {
    private void active(String master,UUID id) {
        var rows=db.queryForList("SELECT enabled AND audit_status='AUDITED' FROM "+master+" WHERE id=?",Boolean.class,id);
        if(rows.isEmpty()) throw new ResponseStatusException(NOT_FOUND,"主档不存在");
        if(!rows.getFirst()) throw new ResponseStatusException(BAD_REQUEST,"主档未审核或已停用");
    }

    List<Map<String,Object>> lookup(UUID partner,UUID product,String code,String currency,String basis,String order,int page,int size) {
        return lookup(partner, product, code, currency, basis, order, page, size, false);
    }

    List<Map<String,Object>> suggestions(UUID partner,String code,String currency) {
        return lookup(partner,null,code,currency,"EXCLUDED","ASC",1,20,true);
    }

    private List<Map<String,Object>> lookup(UUID partner,UUID product,String code,String currency,String basis,String order,int page,int size,boolean suggest) {
        if(partner!=null) active(table,partner);
        if(product!=null) active("md_product",product);
        if(!suggest && code!=null && MasterCodePolicy.externalKey(db, code).isEmpty())
            throw new ResponseStatusException(BAD_REQUEST,side.equals("CUSTOMER")?"客户料号不能为空":"供应商料号不能为空");
        if(!Set.of("EXCLUDED","INCLUDED").contains(basis)||!Set.of("ASC","DESC").contains(order)||page<1||size<1||size>500)
            throw new ResponseStatusException(BAD_REQUEST,"比价参数错误");
        if(partner==null) return compare(new UUID[]{product},currency,basis,order,page,size);
        var rows=db.queryForList("""
            SELECT m.id "mappingId",m.version "mappingVersion",m.partner_product_code "partnerProductCode",
              m.partner_product_name "partnerProductName",m.is_default "isDefault",b.name "partnerName",b.id "partnerId",
              p.id "productId",p.code "productCode",p.name "productName",p.unit,p.spec,
              m.partner_code_norm=partner_code_norm(?) AS "exactMatch",
              r.version "priceVersion",r.unit_price "unitPrice",r.tax_rate "taxRate",r.tax_included "taxIncluded"
            FROM md_product_partner_code m JOIN %s b ON b.id=m.partner_id JOIN md_product p ON p.id=m.product_id
            LEFT JOIN md_product_partner_price r ON r.mapping_id=m.id AND r.currency_code=?
            WHERE m.partner_type=? AND m.enabled AND b.enabled AND b.audit_status='AUDITED' AND p.enabled AND p.audit_status='AUDITED'
              AND (?::uuid IS NULL OR m.partner_id=?) AND (?::uuid IS NULL OR m.product_id=?)
              AND (?::text IS NULL OR m.partner_code_norm=partner_code_norm(?)
                   OR (? AND strpos(m.partner_code_norm,partner_code_norm(?))>0))
              AND (NOT ? OR CASE WHEN m.partner_type='CUSTOMER' THEN p.is_sale ELSE p.is_purchase END)
            ORDER BY "exactMatch" DESC,m.is_default DESC,m.partner_code_norm,m.id LIMIT ?
            """.formatted(table),code,currency,side,partner,partner,product,product,code,code,suggest,code,suggest,suggest?20:null);
        if(!suggest) rows.forEach(row->row.remove("exactMatch"));
        for(var row:rows) {
            var price=(BigDecimal)row.get("unitPrice");
            row.put("currencyCode",currency);
            row.put("priceMissing",price==null);
            if(price==null) continue;
            var factor=BigDecimal.ONE.add(((BigDecimal)row.get("taxRate")).movePointLeft(2));
            boolean included=(boolean)row.get("taxIncluded");
            var net=included?price.divide(factor,PartnerPriceRules.SCALE,RoundingMode.HALF_UP):price;
            var gross=included?price:price.multiply(factor).setScale(PartnerPriceRules.SCALE,RoundingMode.HALF_UP);
            row.put("unitPrice",price.toPlainString());
            row.put("excludedPrice",net.toPlainString());
            row.put("includedPrice",gross.toPlainString());
            row.put("normalizedComparePrice",(basis.equals("INCLUDED")?gross:net).toPlainString());
        }
        return rows;
    }

    List<Map<String,Object>> compare(UUID[] product,String currency,String basis,String order,int page,int size) {
        // Force enough fractional digits before division to avoid double rounding near half a micro-unit.
        return db.queryForList("""
            SELECT m.id "mappingId",m.version "mappingVersion",m.partner_product_code "partnerProductCode",
              m.partner_product_name "partnerProductName",m.is_default "isDefault",b.name "partnerName",b.id "partnerId",b.code "partnerCode",
              p.id "productId",p.code "productCode",p.name "productName",p.unit,p.spec,
              r.version "priceVersion",?::text "currencyCode",r.unit_price::text "unitPrice",
              r.tax_rate "taxRate",r.tax_included "taxIncluded",r.unit_price IS NULL "priceMissing",
              prices.net::text "excludedPrice",prices.gross::text "includedPrice",ranking.amount::text "normalizedComparePrice"
            FROM md_product_partner_code m JOIN %s b ON b.id=m.partner_id JOIN md_product p ON p.id=m.product_id
            LEFT JOIN md_product_partner_price r ON r.mapping_id=m.id AND r.currency_code=?
            CROSS JOIN LATERAL (SELECT
              CASE WHEN r.tax_included THEN ROUND(r.unit_price::numeric(40,25)*100/(100+r.tax_rate),6)
                ELSE r.unit_price END net,
              CASE WHEN r.tax_included THEN r.unit_price ELSE ROUND(r.unit_price*(100+r.tax_rate)*0.01,6) END gross
            ) prices
            CROSS JOIN LATERAL (SELECT CASE WHEN ? THEN prices.gross ELSE prices.net END amount) ranking
            WHERE m.partner_type=? AND m.product_id=ANY(?::uuid[]) AND m.enabled AND b.enabled AND b.audit_status='AUDITED'
              AND p.enabled AND p.audit_status='AUDITED'
            ORDER BY ranking.amount %s NULLS LAST,m.partner_code_norm ASC,m.id ASC LIMIT ? OFFSET ?
            """.formatted(table,order.equals("ASC")?"ASC":"DESC"),currency,currency,basis.equals("INCLUDED"),side,product,size,(page-1L)*size);
    }
}
