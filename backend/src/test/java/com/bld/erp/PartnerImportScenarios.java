package com.bld.erp;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.*;
import java.util.*;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.springframework.mock.web.*;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.jdbc.core.JdbcTemplate;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;
import static org.assertj.core.api.Assertions.assertThat;

record PartnerImportScenarios(MockMvc mvc,MockHttpSession user,String account,JdbcTemplate db,String type) {
    static final String ROOT="/api/master-data/import/", JOB=ROOT+"jobs/", HEADER="X-Account-Set-Id";
    String preview(String value,String kind,boolean high) throws Exception {
        var bytes=mvc.perform(get(ROOT+"templates/"+type).session(user).header(HEADER,account))
            .andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray();
        try (var book=new XSSFWorkbook(new ByteArrayInputStream(bytes));var out=new ByteArrayOutputStream()) {
            var sheet=book.getSheetAt(0);
            assertThat(sheet.getColumnStyle(2).getDataFormatString()).isEqualTo("@");
            var row=sheet.createRow(2);
            int i=0;
            for (var v:List.of("S1","CP-001","001","@name","否","EUR",value,"否","13","=reason"))
                row.createCell(i++).setCellValue(v);
            if ("ERROR".equals(kind)) row.getCell(2).setCellValue(1);
            if ("formula".equals(kind)) row.getCell(2).setCellFormula("1+1");
            book.write(out);
            var file=new MockMultipartFile("file","test.xlsx","application/octet-stream",out.toByteArray());
            var result=mvc.perform(multipart(JOB+type+"/preview").file(file).session(user).header(HEADER,account));
            if ("formula".equals(kind)) { result.andExpect(status().isBadRequest()); return ""; }
            var json=result.andExpect(status().isCreated()).andExpect(jsonPath("$.rows[0].payload.kind").value(kind))
                .andExpect(jsonPath("$.partnerPrice.requiresHighImpactConfirm").value(high)).andReturn().getResponse().getContentAsByteArray();
            return new ObjectMapper().readTree(json).path("id").asText();
        }
    }
    int confirm(String id,boolean high) throws Exception {
        return mvc.perform(post(JOB+id+"/confirm").param("confirmHighImpact",String.valueOf(high)).session(user).header(HEADER,account))
            .andReturn().getResponse().getStatus();
    }
    String run() throws Exception {
        preview("10","formula",false);
        assertThat(confirm(preview("10","ERROR",false),true)).isEqualTo(400);
        var id=preview("10","NEW",false);
        try(var pool=java.util.concurrent.Executors.newFixedThreadPool(2)) {
            var a=pool.submit(()->confirm(id,false));
            var b=pool.submit(()->confirm(id,false));
            assertThat(List.of(a.get(),b.get())).containsExactly(200,200);
        }
        var csv=mvc.perform(get(JOB+id+"/error-receipt").session(user).header(HEADER,account))
            .andExpect(status().isOk()).andReturn().getResponse().getContentAsString(java.nio.charset.StandardCharsets.UTF_8);
        assertThat(csv).startsWith("\ufeff").contains("'001","'@name","'=reason");
        assertThat(confirm(preview("10","UNCHANGED",false),false)).isEqualTo(400);
        var stale=preview("11","PRICE_CHANGE",false);
        var change=preview("12","PRICE_CHANGE",true);
        assertThat(confirm(change,false)).isEqualTo(400);
        assertThat(confirm(change,true)).isEqualTo(200);
        assertThat(confirm(stale,true)).isEqualTo(409);
        assertThat(db.queryForObject("SELECT status FROM md_import_batch WHERE id=?::uuid",String.class,stale)).isEqualTo("STALE");
        mvc.perform(get(JOB+stale).session(user).header(HEADER,account))
            .andExpect(status().isOk()).andExpect(jsonPath("$.errorRows").value(0))
            .andExpect(jsonPath("$.canConfirm").value(false));
        var receipt=mvc.perform(get(JOB+stale+"/error-receipt").session(user).header(HEADER,account))
            .andExpect(status().isOk()).andReturn().getResponse().getContentAsString(java.nio.charset.StandardCharsets.UTF_8);
        assertThat(receipt).contains("整批未写入");
        var zero=preview("0","PRICE_CHANGE",true);
        assertThat(confirm(zero,true)).isEqualTo(200);
        assertThat(db.queryForList("SELECT confirm_zero_price FROM md_partner_price_audit WHERE source='IMPORT' AND batch_id IN (?::uuid,?::uuid,?::uuid,?::uuid) ORDER BY new_version",Boolean.class,id,change,stale,zero))
            .containsExactly(false,false,true);
        return id;
    }
    void denied(String id) throws Exception {
        for (var path:List.of(ROOT+"templates/"+type,JOB+id+"?type=product",JOB+id+"/error-receipt",ROOT+"jobs?type="+type))
            mvc.perform(get(path).session(user).header(HEADER,account)).andExpect(status().isForbidden());
        mvc.perform(multipart(JOB+type+"/preview").file(new MockMultipartFile("file","test.xlsx",
            "application/octet-stream",new byte[]{1})).session(user).header(HEADER,account)).andExpect(status().isForbidden());
        assertThat(confirm(id,true)).isEqualTo(403);
    }
}
