package com.bld.erp;

import java.util.*;
import java.util.concurrent.*;
import com.fasterxml.jackson.databind.*;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import static org.assertj.core.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class CostHttpTest extends HttpSecurityFixture {
    private static final String API="/api/master-data/tube-sheet-costing";
    private static final String ACCESS="""
        UPDATE sys_permission SET enabled=? WHERE role_id=(SELECT id FROM sys_role WHERE code='ADMIN')
          AND permission_code=?
        """;
    private static final String D="master.data.manage", R="master.supplierMaterialPrice.read", M="master.supplierMaterialPrice.manage";
    private final UUID grade=UUID.randomUUID();
    private JdbcTemplate open() throws Exception {
        var code="COST"+UUID.randomUUID().toString().substring(0,8);
        var target=NativeFixture.create(lifecycle,platform,owner,code);
        var raw=new JdbcTemplate(new DriverManagerDataSource(NativeFixture.tenantUrl(target.get("databaseName").toString()),
            System.getenv("BLD_MAINTENANCE_DB_USERNAME"),System.getenv("BLD_MAINTENANCE_DB_PASSWORD")));
        id=target.get("id").toString();
        raw.update("UPDATE tenant_runtime_state SET initialized=true");
        platform.update("UPDATE sys_account_set SET initialized=true WHERE id=?::uuid",id);
        session=loginAccount(code);
        request(put(API+"/grades/"+grade),"""
            {"code":"Q235","name":"钢","density":"7.85","expectedVersion":-1}
            """,200);
        return raw;
    }
    private JsonNode request(MockHttpServletRequestBuilder builder,String body,int status) throws Exception {
        var response=mvc.perform(builder.session(session).header(HEADER,id).contentType("application/json").content(body))
            .andReturn().getResponse();
        assertThat(response.getStatus()).as(response.getContentAsString(java.nio.charset.StandardCharsets.UTF_8)).isEqualTo(status);
        return new ObjectMapper().readTree(response.getContentAsByteArray());
    }
    private void grant(boolean d,boolean r,boolean m) {
        platform.update(ACCESS,d,D);
        platform.update(ACCESS,r,R);
        platform.update(ACCESS,m,M);
    }
    @Test void splitAccessAndCny() throws Exception {
        var firstId=id;
        var raw=open();
        var product=raw.queryForObject("""
            UPDATE md_product SET enabled=true,audit_status='AUDITED',unit='件',purchase_unit='件'
            WHERE code='CP-001' RETURNING id
            """,UUID.class);
        var supplier=raw.queryForObject("INSERT INTO md_supplier(code,name,audit_status) VALUES ('A','报价厂','AUDITED') RETURNING id",UUID.class);
        var mapping=raw.queryForObject("""
            INSERT INTO md_product_partner_code(product_id,partner_type,supplier_id,partner_product_code)
            VALUES (?,'SUPPLIER',?,'ABC') RETURNING id
            """,UUID.class,product,supplier);
        raw.update("""
            INSERT INTO md_product_partner_price(mapping_id,currency_code,unit_price,tax_included,tax_rate,created_by,updated_by)
            VALUES (?,'CNY',10,false,13,gen_random_uuid(),gen_random_uuid())
            """,mapping);
        String path=API+"/cards/"+product;
        String geometry="""
            {"shape":"MANUAL_FALLBACK","gradeId":"%s","lockedKg":"2"}
            """.formatted(grade);
        String full="""
            {"expectedVersion":-1,"geometry":%s,"pricing":{"basis":"UPPER","targetTax":13,
             "lockedPriceKg":4.25,"operations":[{"name":"切","mode":"PIECE","rate":1.5}]}}
            """.formatted(geometry);
        request(put(path),full,200);
        try {
            grant(true,false,false);
            for (var url:List.of("/quote","/comparison")) request(get(path+url),"",403);
            request(get(API+"/market?gradeId="+grade),"",403);
            request(put(path+"/pricing"),"{}",403);
            request(post(API+"/quotes/preview"),"{}",403);
            request(get(API+"/audit"),"",403);
            request(put(path+"/geometry"),full,400);
            request(post(API+"/weights/preview"),"{\"geometry\":"+geometry+"}",200);
            request(post(API+"/weights/preview"),"{\"geometry\":"+geometry.replace("\"2\"","2e0")+"}",400);
            request(put(path+"/geometry"),"{\"expectedVersion\":0,\"geometry\":"+geometry+"}",200);
            for (var url:List.of("/cards","/cards/"+product,"/grades/basic","/cards/"+product+"/bom-reference"))
                assertThat(request(get(API+url),"",200).toString().toLowerCase(Locale.ROOT))
                    .doesNotContain("price","operations","supplier","targettax","basekg","difference","missing","报价厂","4.25");
            grant(false,true,false);
            request(put(path),full,403);
            request(put(path+"/geometry"),"{}",403);
            request(post(API+"/market/preview"),"{}",403);
            request(get(API+"/audit"),"",403);
            var row=request(get(path+"/comparison"),"",200).at("/suppliers/0");
            assertThat(row.path("difference").asText()).isEqualTo("1.300000");
            assertThat(row.path("percent").asText()).isEqualTo("13.00");
            raw.update("UPDATE md_product SET purchase_unit='kg' WHERE id=?",product);
            assertThat(request(get(path+"/comparison"),"",200).at("/suppliers/0/status").asText()).isEqualTo("单位待换算");
            raw.update("UPDATE md_product_partner_price SET currency_code='USD' WHERE mapping_id=?",mapping);
            assertThat(request(get(path+"/comparison"),"",200).at("/suppliers/0/status").asText()).isEqualTo("缺人民币现价");
            grant(false,false,true);
            request(get(API+"/audit"),"",200);
            request(put(path+"/geometry"),"{}",403);
            request(put(path+"/pricing"),"""
                {"expectedVersion":1,"pricing":{"basis":"NOMINAL","targetTax":13,"operations":[]}}
                """,200);
            assertThat(request(get(path+"/quote"),"",200).at("/quote/status").asText()).isEqualTo("INCOMPLETE_PRICING");
            grant(false,false,false);
            request(get(path),"",403);
        } finally { grant(true,true,true); }
        mvc.perform(get(path).session(session).header(HEADER,firstId)).andExpect(status().isConflict())
            .andExpect(header().string("X-Account-Conflict","true"));
        // A second login can replace the previous session. Verify isolation with a live FIRST session.
        var first=loginAccount("FIRST");
        mvc.perform(get(API+"/cards").session(first).header(HEADER,firstId)).andExpect(status().isOk());
        mvc.perform(get(path).session(first).header(HEADER,firstId)).andExpect(status().isNotFound());
    }

    private String rule(int revision) {
        return """
            {"requestId":"%s","gradeId":"%s","expectedRevision":%d,"reason":"尺寸加价",
             "rule":{"id":"%s","shape":"ROUND_TUBE","stateCode":"退火","axis":"OD","lo":0,"hi":80,"extraKg":1,"enabled":true}}
            """.formatted(UUID.randomUUID(),grade,revision,UUID.randomUUID());
    }
    @Test void marketConcurrency() throws Exception {
        var raw=open();
        var product=raw.queryForObject("UPDATE md_product SET audit_status='AUDITED',enabled=true WHERE code='CP-001' RETURNING id",UUID.class);
        request(put(API+"/cards/"+product+"/geometry"),"""
            {"expectedVersion":-1,"geometry":{"shape":"MANUAL_FALLBACK","lockedKg":2,"gradeId":"%s"}}
            """.formatted(grade),200);
        var change="""
            {"requestId":"%s","gradeId":"%s","expectedRevision":2,"reason":"行情","unit":"TON","price":4250}
            """.formatted(UUID.randomUUID(),grade);
        var confirm=API+"/market/confirm";
        var preview=request(post(API+"/market/preview"),change,200);
        assertThat(preview.at("/impacts/0/after/includedPrice").asText()).isEqualTo("8.500000");
        var receipt=request(post(confirm),change,200);
        assertThat(request(post(confirm),change,200)).isEqualTo(receipt);
        request(post(confirm),change.replace("4250","4260"),409);
        var gate=new CyclicBarrier(2);
        try (var pool=Executors.newFixedThreadPool(2)) {
            Callable<Integer> action=()->{
                gate.await(10,TimeUnit.SECONDS);
                return mvc.perform(post(confirm).session(session).header(HEADER,id).contentType("application/json")
                    .content(rule(3))).andReturn().getResponse().getStatus();
            };
            var a=pool.submit(action);
            var b=pool.submit(action);
            assertThat(List.of(a.get(),b.get())).containsExactlyInAnyOrder(200,409);
        }
        request(post(confirm),rule(4),409);
        assertThat(raw.queryForObject("SELECT count(*) FROM md_cost_rule",Integer.class)).isOne();
        assertThat(raw.queryForObject("SELECT count(*) FROM md_cost_audit WHERE action='MARKET'",Integer.class)).isEqualTo(2);
        assertThatThrownBy(()->raw.update("DELETE FROM md_cost_audit")).hasStackTraceContaining("Cost audit is immutable");
        assertThatThrownBy(()->raw.update("UPDATE md_cost_audit SET reason='x'")).hasStackTraceContaining("Cost audit is immutable");
    }
}
