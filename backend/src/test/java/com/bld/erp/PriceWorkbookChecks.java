package com.bld.erp;

import com.fasterxml.jackson.databind.*;
import java.io.*;
import java.util.*;
import java.util.concurrent.*;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.*;
import org.springframework.test.web.servlet.MockMvc;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;
import static org.assertj.core.api.Assertions.assertThat;

record PriceWorkbookChecks(MockMvc mvc,MockHttpSession user,String account,JdbcTemplate db,JdbcTemplate platform) {
    static final String ROOT="/api/master-data/import/", JOB=ROOT+"jobs/", H="X-Account-Set-Id", TYPE="customerMaterialPrice";
    static final ObjectMapper JSON=new ObjectMapper();
    static List<Object> line(String code,Object price,Object... changes) {
        var values=new ArrayList<Object>(List.of("WBC","CP-001",code,"名称","否","CNY",price,"是","13","调整"));
        for(int i=0;i<changes.length;i+=2) values.set((Integer)changes[i],changes[i+1]);
        return values;
    }
    @SafeVarargs final JsonNode preview(List<Object>... rows) throws Exception {
        var bytes=mvc.perform(get(ROOT+"templates/"+TYPE).session(user).header(H,account))
            .andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray();
        try(var book=new XSSFWorkbook(new ByteArrayInputStream(bytes));var out=new ByteArrayOutputStream()) {
            var sheet=book.getSheetAt(0);
            assertThat(sheet.getRow(1).getCell(1).getStringCellValue()).isEqualTo("物料编码");
            assertThat(sheet.getRow(1).getCell(2).getStringCellValue()).isEqualTo("客户料号");
            assertThat(sheet.getRow(1).getCell(3).getStringCellValue()).isEqualTo("客户品名");
            for(int c:List.of(0,1,2,6,8)) assertThat(sheet.getColumnStyle(c).getDataFormatString()).isEqualTo("@");
            int n=2;
            for(var values:rows) {
                var row=sheet.createRow(n++);
                int index=0;
                for(var v:values) {
                    var cell=row.createCell(index++);
                    if(v instanceof Double d) cell.getCTCell().setV(d.toString());
                    else if(v.equals("#ERR")) cell.setCellErrorValue(org.apache.poi.ss.usermodel.FormulaError.NA.getCode());
                    else cell.setCellValue(v.toString());
                }
            }
            book.write(out);
            var file=new MockMultipartFile("file","rows.xlsx","application/octet-stream",out.toByteArray());
            return JSON.readTree(mvc.perform(multipart(JOB+TYPE+"/preview").file(file).session(user).header(H,account))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsByteArray());
        }
    }
    String id(JsonNode j){return j.get("id").asText();}
    int confirm(JsonNode j,boolean high) throws Exception {
        return mvc.perform(post(JOB+id(j)+"/confirm").session(user).header(H,account).param("confirmHighImpact",""+high))
            .andReturn().getResponse().getStatus();
    }
    void save(JsonNode j) throws Exception {assertThat(confirm(j,true)).as(j.toString()).isEqualTo(200);}
    String snapshot(){
        return db.queryForObject("""
            SELECT (SELECT jsonb_agg(m ORDER BY id) FROM md_product_partner_code m)::text ||
            (SELECT jsonb_agg(p ORDER BY id) FROM md_product_partner_price p)::text ||
            (SELECT jsonb_agg(a ORDER BY id) FROM md_partner_price_audit a)::text
            """,String.class);
    }
    void tax() throws Exception {
        save(preview(line("A","100"),line("B","100",8,"0")));
        var j=preview(line("A","110",7,"否"),line("B","100",8,"50"));
        assertThat(j.at("/rows/0/payload/netDeltaPercent").asText()).isEqualTo("24.30%");
        assertThat(j.at("/rows/1/payload/netDeltaPercent").asText()).isEqualTo("-33.33%");
        for(var row:j.path("rows")) assertThat(row.at("/payload/requiresHighImpactConfirm").asBoolean()).isTrue();
        assertThat(confirm(j,false)).isEqualTo(400);
        save(j);
    }
    void numeric() throws Exception {
        save(preview(line("001",1e-6,8,1e-4)));
        assertThat(db.queryForObject("SELECT count(*) FROM md_product_partner_code m JOIN md_product_partner_price p ON p.mapping_id=m.id WHERE partner_product_code='001' AND unit_price=.000001 AND tax_rate=.0001",Integer.class)).isOne();
        var before=snapshot();
        var j=preview(line("a",1e-7),line("b","1e2"),line("c","+10"),line("d","1",2,1.0),
            line("e","1",9,"#ERR"),line("f","1",9," 　"),line("g","1",2,""),line("ok","10"));
        assertThat(j.path("errorRows").asInt()).as(j.toString()).isEqualTo(7);
        assertThat(confirm(j,true)).isEqualTo(400);
        assertThat(snapshot()).isEqualTo(before);
        var csv=mvc.perform(get(JOB+id(j)+"/error-receipt").session(user).header(H,account)).andExpect(status().isOk())
            .andReturn().getResponse().getContentAsString(java.nio.charset.StandardCharsets.UTF_8);
        assertThat(csv).contains("\"'1.0\"").doesNotContain("\"'\"");
    }
    void groups() throws Exception {
        save(preview(line("x","14"),line("off","1")));
        db.update("UPDATE md_product_partner_code SET enabled=false WHERE partner_product_code='off'");
        db.update("INSERT INTO md_customer(code,name,audit_status,enabled) VALUES('D','D','DRAFT',true),('F','F','AUDITED',false)");
        for(var j:List.of(preview(line("a","1"),line("　A ","2")),
                preview(line("b","2"),line("b","3",3,"不同",5,"USD")),
                preview(line("c","1"),line("c","1",4,"是",5,"USD")),
                preview(line("d","1",4,"是"),line("e","2",4,"是")),
                preview(line("x","1",1,"CP-002"),line("off","1")),
                preview(line("g","1",0,"D"),line("h","1",0,"F")))){
            assertThat(j.path("errorRows").asInt()).as(j.toString()).isEqualTo(2);
            for(var r:j.path("rows"))assertThat(r.path("payload").has("oldPrice")).isFalse();
            assertThat(confirm(j,true)).isEqualTo(400);
        }
    }
    void changes() throws Exception {
        var zero=preview(line("A","0"),line("A","1",5,"USD"));
        assertThat(confirm(zero,false)).isEqualTo(400);
        save(zero);
        assertThat(db.queryForList("SELECT confirm_zero_price FROM md_partner_price_audit ORDER BY currency_code",Boolean.class)).containsExactly(true,false);
        var row=line("A","0",3,"更名",4,"是");
        var meta=preview(row);
        assertThat(meta.at("/partnerPrice/metadataChanged").asInt()).isOne();
        assertThat(meta.at("/partnerPrice/requiresHighImpactConfirm").asBoolean()).isFalse();
        assertThat(confirm(meta,false)).isEqualTo(200);
        assertThat(db.queryForObject("SELECT count(*) FROM md_product_partner_code WHERE is_default AND partner_product_name='更名'",Integer.class)).isOne();
        assertThat(db.queryForObject("SELECT max(version) FROM md_product_partner_price",Long.class)).isZero();
        assertThat(db.queryForObject("SELECT count(*) FROM md_partner_price_audit",Integer.class)).isEqualTo(2);
        var same=preview(row);
        assertThat(same.path("canConfirm").asBoolean()).isFalse();
        assertThat(confirm(same,true)).isEqualTo(400);
        var raise=preview(line("A","2",3,"更名",4,"是"));
        assertThat(confirm(raise,false)).isEqualTo(400);
        save(raise);
    }
    void drift() throws Exception {
        save(preview(line("A","1"),line("B","2")));
        for(String sql:List.of("UPDATE md_customer SET version=version+1 WHERE code='WBC'",
            "UPDATE md_product_partner_code SET version=version+1 WHERE partner_product_code='A'",
            "UPDATE md_product_partner_code SET is_default=true,version=version+1 WHERE partner_product_code='B'",
            "UPDATE md_product_partner_price SET version=version+1")) {
            var j=preview(line("NEW","3"),line("A","5"));
            db.update(sql);
            var before=snapshot();
            assertThat(confirm(j,true)).isEqualTo(409);
            assertThat(snapshot()).isEqualTo(before);
            assertThat(db.queryForObject("SELECT status FROM md_import_batch WHERE id=?::uuid",String.class,id(j))).isEqualTo("STALE");
        }
    }
    void race(Callable<Integer> a,Callable<Integer> b) throws Exception {
        var barrier=new CyclicBarrier(2);
        try(var pool=Executors.newFixedThreadPool(2)){
            var left=pool.submit(()->{barrier.await(10,TimeUnit.SECONDS);return a.call();});
            var right=pool.submit(()->{barrier.await(10,TimeUnit.SECONDS);return b.call();});
            assertThat(List.of(left.get(),right.get())).containsExactlyInAnyOrder(200,409);
        }
    }
    void concurrency() throws Exception {
        var left=preview(line("A","1"));
        var right=preview(line("A","2"));
        race(()->confirm(left,true),()->confirm(right,true));
        assertThat(db.queryForObject("SELECT count(*) FROM md_partner_price_audit",Integer.class)).isOne();
        String api="/api/master-data/customer-material-prices";
        var mapping=db.queryForObject("SELECT id FROM md_product_partner_code",UUID.class);
        var update=preview(line("A","4"));
        race(()->confirm(update,true),()->mvc.perform(put(api+"/mappings/"+mapping+"/prices/CNY")
            .session(user).header(H,account).contentType("application/json").content("""
            {"expectedVersion":0,"unitPrice":"3","taxIncluded":true,"taxRate":"13","reason":"手调","requestId":"%s"}
            """.formatted(UUID.randomUUID()))).andReturn().getResponse().getStatus());
        var batch=preview(line("A","7"));
        var params=JSON.createObjectNode().put("currencyCode","CNY").put("mode","FIXED").put("delta","1")
            .put("reason","批调").put("expectedTaxIncluded",true);
        params.putArray("mappingIds").add(mapping.toString());
        var result=JSON.readTree(mvc.perform(post(api+"/adjustments/preview").session(user).header(H,account)
            .contentType("application/json").content(params.toString())).andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray());
        params.put("previewDigest",result.get("previewDigest").asText()).put("requestId",UUID.randomUUID().toString());
        params.putArray("targets").addObject().put("mappingId",mapping.toString()).put("expectedVersion",1);
        race(()->confirm(batch,true),()->mvc.perform(post(api+"/adjustments/confirm").session(user).header(H,account)
            .contentType("application/json").content(params.toString())).andReturn().getResponse().getStatus());
        var retry=preview(line("A","10"));
        db.execute("""
            CREATE FUNCTION test_deadlock() RETURNS trigger LANGUAGE plpgsql AS $$
            BEGIN RAISE EXCEPTION 'deadlock detected' USING ERRCODE='40P01'; END $$;
            CREATE TRIGGER price_deadlock BEFORE UPDATE ON md_product_partner_price FOR EACH ROW EXECUTE FUNCTION test_deadlock()
            """);
        try {
            assertThat(confirm(retry,true)).isEqualTo(409);
            assertThat(db.queryForObject("SELECT status FROM md_import_batch WHERE id=?::uuid",String.class,id(retry))).isEqualTo("VALIDATED");
        } finally { db.execute("DROP TRIGGER price_deadlock ON md_product_partner_price; DROP FUNCTION test_deadlock()"); }
        save(retry);
    }
    void permissions() throws Exception {
        String grant="UPDATE sys_permission SET enabled=? WHERE role_id=(SELECT id FROM sys_role WHERE code='ADMIN') AND permission_code IN ('master.data.manage','master.product.write','master.fitment.manage','master.supplierMaterialPrice.manage','master.customerMaterialPrice.manage','master.customerMaterialPrice.read','master.supplierMaterialPrice.read')";
        String one="UPDATE sys_permission SET enabled=true WHERE role_id=(SELECT id FROM sys_role WHERE code='ADMIN') AND permission_code=?";
        try {
            platform.update(grant,false);
            platform.update(one,"master.customerMaterialPrice.manage");
            mvc.perform(get(ROOT+"templates").session(user).header(H,account)).andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(1)).andExpect(jsonPath("$[0].type").value(TYPE));
            mvc.perform(get(ROOT+"jobs").session(user).header(H,account)).andExpect(status().isForbidden());
            var j=preview(line("A","1"));
            save(j);
            String path=JOB+id(j);
            for(var url:List.of(path,path+"/error-receipt",ROOT+"jobs?type="+TYPE))
                mvc.perform(get(url).session(user).header(H,account)).andExpect(status().isOk());
            assertThat(db.queryForObject("SELECT operator_id=created_by FROM md_partner_price_audit a JOIN md_import_batch b ON b.id=a.batch_id",Boolean.class)).isTrue();
            mvc.perform(get(path).session(user).header(H,UUID.randomUUID())).andExpect(status().isConflict());
            db.update("UPDATE md_import_batch SET created_by=gen_random_uuid() WHERE id=?::uuid",id(j));
            mvc.perform(get(path).session(user).header(H,account)).andExpect(status().isForbidden());
            var exp=preview(line("E","1"));
            db.update("UPDATE md_import_batch SET created_at=now()-interval '2 hours',expires_at=now()-interval '1 hour' WHERE id=?::uuid",id(exp));
            assertThat(confirm(exp,true)).isEqualTo(410);
            for(var perm:List.of("master.supplierMaterialPrice.manage","master.data.manage","master.fitment.manage","master.customerMaterialPrice.read")){
                platform.update(grant,false);
                platform.update(one,perm);
                new PartnerImportScenarios(mvc,user,account,db,TYPE).denied(id(exp));
            }
        } finally {platform.update(grant,true);}
        for(var view:List.of("header","detail"))
            mvc.perform(get("/api/lists/sales-order-form-list").session(user).header(H,account).param("view",view)
                .param("sortField","currency").param("sortOrder","asc").param("columnFilters","{\"currency\":{\"operator\":\"等于\",\"value\":\"USD\"}}"))
                .andExpect(status().isOk());
    }
}
