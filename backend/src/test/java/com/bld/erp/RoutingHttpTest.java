package com.bld.erp;

import com.fasterxml.jackson.databind.*;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import static org.assertj.core.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;

class RoutingHttpTest extends HttpSecurityFixture {
    private static final String API="/api/production/routings";
    private final ObjectMapper json=new ObjectMapper();
    private final String draft="""
        {"code":"GY-001","name":"焊接电泳","isTemplate":true,"status":"ENABLED","version":0,
         "steps":[{"seq":10,"stepName":"焊接","execMode":"IN_HOUSE","workshop":"西厂","nextDestination":"送电泳厂"},
                  {"seq":20,"stepName":"电泳","execMode":"OUTSOURCE","nextDestination":"入库"}]}
        """;

    private JsonNode call(MockHttpServletRequestBuilder request, int expected) throws Exception {
        var response=mvc.perform(request.session(session).header(HEADER,id).contentType("application/json"))
            .andReturn().getResponse();
        assertThat(response.getStatus()).as(response.getContentAsString()).isEqualTo(expected);
        return json.readTree(response.getContentAsByteArray());
    }

    @Test void templateBindingAndOptimisticWrites() throws Exception {
        var account=NativeFixture.create(lifecycle,platform,owner,"GY"+UUID.randomUUID().toString().substring(0,8));
        id=account.get("id").toString();
        var db=new JdbcTemplate(new DriverManagerDataSource(NativeFixture.tenantUrl(account.get("databaseName").toString()),
            System.getenv("BLD_MAINTENANCE_DB_USERNAME"),System.getenv("BLD_MAINTENANCE_DB_PASSWORD")));
        db.update("UPDATE tenant_runtime_state SET initialized=true");
        platform.update("UPDATE sys_account_set SET initialized=true WHERE id=?::uuid",id);
        session=loginAccount(account.get("code").toString());
        var products=db.queryForList("""
            UPDATE md_product SET enabled=true,audit_status='AUDITED'
            WHERE code IN ('CP-001','PJ-014') RETURNING id::text
            """,String.class);
        assertThat(products).hasSize(2);
        String path=API+"/"+call(post(API).content(draft),200).asText();
        call(post(API).content(draft),409);
        call(put(path).content(draft.replace("\"seq\":20","\"seq\":10")),400);
        assertThat(call(get(path),200).path("steps")).hasSize(2);
        var binding=json.createObjectNode().put("version",0);
        var items=binding.putArray("products");
        products.forEach(p->items.addObject().put("productId",p));
        call(put(path+"/bindings").content(binding.toString()),200);
        call(put(path+"/bindings").content(binding.toString()),409);
        call(delete(path+"?version=1"),409);
        call(put(path).content(draft),409);
        var changed=draft.replace("入库","入成品仓").replace("\"version\":0","\"version\":1");
        call(put(path).content(changed.replace("true","false")),409);
        call(put(path).content(changed),200);
        String query=API+"/guidance?productIds="+String.join(",",products);
        var rows=call(get(query),200);
        assertThat(rows).hasSize(4);
        assertThat(rows.get(1).path("nextDestination").asText()).isEqualTo("入成品仓");
        assertThat(rows.get(3).path("nextDestination").asText()).isEqualTo("入成品仓");
        var disable=json.createObjectNode().put("status","DISABLED").put("version",2);
        call(put(path+"/status").content(disable.toString()),200);
        call(put(path+"/status").content(disable.toString()),409);
        assertThat(call(get(query),200)).isEmpty();
        assertThat(call(get(query+"&includeDisabled=true"),200)).hasSize(4);
        binding.put("version",3).put("unbind",true);
        items.removeAll();
        products.forEach(p->items.addObject().put("productId",p).put("routingId",path.substring(API.length()+1)).put("routingVersion",3));
        call(put(path+"/bindings").content(binding.toString()),200);
        call(delete(path+"?version=4"),200);
    }

    @Test void accountAndIndependentPermissions() throws Exception {
        assertThat(mvc.perform(get(API).session(session)).andReturn().getResponse().getStatus()).isEqualTo(409);
        try {
            platform.update("UPDATE sys_permission_catalog SET enabled=false WHERE permission_code='production.routing.write'");
            call(get(API),200);
            call(post(API).content(draft),403);
            call(get(API+"/options"),403);
            platform.update("UPDATE sys_permission_catalog SET enabled=false WHERE permission_code='production.routing.read'");
            call(get(API),403);
            call(get(API+"/guidance?productIds="+UUID.randomUUID()),403);
        } finally {
            platform.update("UPDATE sys_permission_catalog SET enabled=true WHERE permission_code LIKE 'production.routing.%'");
        }
    }
}
