package com.jdy.erp.masterdata.application;

import java.math.*;
import java.util.*;
import com.jdy.erp.system.tenant.TenantJdbc;
import org.springframework.web.server.ResponseStatusException;
import static org.springframework.http.HttpStatus.*;

record PartnerPriceResolver(TenantJdbc db,String table,String side) {
    private void active(String master,UUID id) {
        var rows=db.queryForList("SELECT enabled AND audit_status='AUDITED' FROM "+master+" WHERE id=?",Boolean.class,id);
        if(rows.isEmpty()) throw new ResponseStatusException(NOT_FOUND,"主档不存在");
        if(!rows.getFirst()) throw new ResponseStatusException(BAD_REQUEST,"主档未审核或已停用");
    }

    List<Map<String,Object>> lookup(UUID partner,UUID product,String code,String currency,String basis,String order,int page,int size) {
        if(partner!=null) active(table,partner);
        if(product!=null) active("md_product",product);
        if(code!=null && "".equals(db.queryForObject("SELECT partner_code_norm(?)",String.class,code)))
            throw new ResponseStatusException(BAD_REQUEST,"对方编码不能为空");
        if(!Set.of("EXCLUDED","INCLUDED").contains(basis)||!Set.of("ASC","DESC").contains(order)||page<1||size<1||size>500)
            throw new ResponseStatusException(BAD_REQUEST,"比价参数错误");
        var rows=db.queryForList("""
            SELECT m.id "mappingId",m.version "mappingVersion",m.partner_product_code "partnerProductCode",
              m.partner_product_name "partnerProductName",m.is_default "isDefault",b.name "partnerName",b.id "partnerId",
              p.id "productId",p.code "productCode",p.name "productName",p.unit,p.spec,
              r.version "priceVersion",r.unit_price "unitPrice",r.tax_rate "taxRate",r.tax_included "taxIncluded"
            FROM md_product_partner_code m JOIN %s b ON b.id=m.partner_id JOIN md_product p ON p.id=m.product_id
            LEFT JOIN md_product_partner_price r ON r.mapping_id=m.id AND r.currency_code=?
            WHERE m.partner_type=? AND m.enabled AND b.enabled AND b.audit_status='AUDITED' AND p.enabled AND p.audit_status='AUDITED'
              AND (?::uuid IS NULL OR m.partner_id=?) AND (?::uuid IS NULL OR m.product_id=?)
              AND (?::text IS NULL OR m.partner_code_norm=partner_code_norm(?))
            ORDER BY %s m.partner_code_norm,m.id
            """.formatted(table,partner==null?"":"m.is_default DESC,"),currency,side,partner,partner,product,product,code,code);
        for(var row:rows) {
            var price=(BigDecimal)row.get("unitPrice");
            row.put("currencyCode",currency);
            row.put("priceMissing",price==null);
            if(price==null) continue;
            var factor=BigDecimal.ONE.add(((BigDecimal)row.get("taxRate")).movePointLeft(2));
            boolean included=(boolean)row.get("taxIncluded");
            var net=included?price.divide(factor,6,RoundingMode.HALF_UP):price;
            var gross=included?price:price.multiply(factor).setScale(6,RoundingMode.HALF_UP);
            row.put("unitPrice",price.toPlainString());
            row.put("excludedPrice",net.toPlainString());
            row.put("includedPrice",gross.toPlainString());
            row.put("normalizedComparePrice",(basis.equals("INCLUDED")?gross:net).toPlainString());
        }
        if(partner!=null) return rows;
        Comparator<BigDecimal> cmp=order.equals("ASC")?Comparator.naturalOrder():Comparator.reverseOrder();
        return rows.stream().sorted(Comparator.comparing(r->r.get("normalizedComparePrice")==null?null:
            new BigDecimal((String)r.get("normalizedComparePrice")),Comparator.nullsLast(cmp)))
            .skip((page-1L)*size).limit(size).toList();
    }
}
