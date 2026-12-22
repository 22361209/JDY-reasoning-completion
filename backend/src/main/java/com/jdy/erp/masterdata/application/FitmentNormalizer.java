package com.jdy.erp.masterdata.application;

import com.jdy.erp.system.tenant.TenantJdbc;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.http.HttpStatus;
import java.util.*;

@Component
public record FitmentNormalizer(TenantJdbc db) {
    public String name(String value) {
        return db.queryForObject("SELECT vehicle_key_v1(?)",String.class,value);
    }

    public String oe(String value) {
        String key=db.queryForObject("SELECT oe_key_v1(?)",String.class,value);
        require(!key.isEmpty() && value.length()<=120,"请填写有效 OE 号（最多 120 字符）");
        return key;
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
