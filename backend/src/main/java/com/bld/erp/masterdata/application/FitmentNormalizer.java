package com.bld.erp.masterdata.application;

import com.bld.erp.system.tenant.TenantJdbc;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.http.HttpStatus;
import java.util.*;

@Component
public record FitmentNormalizer(TenantJdbc db) {
    public String name(String value) {
        return db.queryForObject("SELECT vehicle_key_v1(?)",String.class,value);
    }

    /** Caller holds the tenant fitment lock for writes, including prospect promotion. */
    public boolean activeProspectContact(UUID excluded,String contact,String phone) {
        if (contact==null && phone==null) return false;
        return Boolean.TRUE.equals(db.queryForObject("""
            SELECT EXISTS (
                SELECT FROM sales_prospect WHERE status='ACTIVE' AND id IS DISTINCT FROM ?::uuid
                AND replace(vehicle_key_v1(contact_info),' ','') IN (
                    nullif(replace(vehicle_key_v1(?),' ',''),''),
                    nullif(replace(vehicle_key_v1(?),' ',''),'')
                )
            )
            """,Boolean.class,excluded,contact,phone));
    }

    public String oe(String value) {
        String key=db.queryForObject("SELECT oe_key_v1(?)",String.class,value);
        require(!key.isEmpty() && value.length()<=120,"请填写有效 OE 号（最多 120 字符）");
        return key;
    }

    List<Map<String,Object>> importKeys(List<Map<String,String>> rows) {
        java.util.function.Function<String,String[]> field=k->rows.stream()
            .map(r->r.getOrDefault(k,"")).toArray(String[]::new);
        return db.queryForList("""
            SELECT upper(btrim(c)) AS code,vehicle_key_v1(z) AS z,vehicle_key_v1(e) AS e,oe_key_v1(o) AS oe
            FROM unnest(?::text[],?::text[],?::text[],?::text[]) WITH ORDINALITY t(c,z,e,o,n) ORDER BY n
            """,field.apply("code"),field.apply("nameZh"),field.apply("nameEn"),field.apply("oeNo"));
    }

    List<String> oeKeys(List<ProductFitmentQueryService.Row> rows) {
        if (rows.isEmpty()) return List.of();
        var input=rows.stream().map(ProductFitmentQueryService.Row::oeNo).toArray(String[]::new);
        for (String value:input) require(value!=null && value.length()<=120,"OE 号最多 120 字符");
        var values=db.queryForList("SELECT oe_key_v1(v) FROM unnest(?::text[]) WITH ORDINALITY t(v,n) ORDER BY n",
            String.class,(Object)input);
        require(!values.contains(""),"规范化后 OE 号不能为空");
        return values;
    }

    static void require(boolean ok,String message) {
        if (!ok) throw new ResponseStatusException(HttpStatus.BAD_REQUEST,message);
    }

    static void check(boolean ok,String message) {
        if (!ok) throw new ResponseStatusException(HttpStatus.CONFLICT,message);
    }

    static String digest(Object rows) {
        try {
            var bytes=new com.fasterxml.jackson.databind.ObjectMapper().writeValueAsBytes(rows);
            return HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256").digest(bytes));
        } catch (java.security.NoSuchAlgorithmException | com.fasterxml.jackson.core.JsonProcessingException ex) {
            throw new IllegalStateException("无法生成确认摘要",ex);
        }
    }
}
