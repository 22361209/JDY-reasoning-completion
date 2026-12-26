package com.bld.erp;

import com.bld.erp.collaboration.EventPump;
import com.bld.erp.system.tenant.TenantContext;
import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.io.ByteArrayOutputStream;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import static org.assertj.core.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class QualityPhase7aTest extends HttpSecurityFixture {
    static final String API="/api/quality/";
    final ObjectMapper json=new ObjectMapper();
    JdbcTemplate raw;
    Map<String,Object> account;

    void start() throws Exception {
        String code="Q"+UUID.randomUUID().toString().substring(0,8);
        account=NativeFixture.create(lifecycle,platform,owner,code);
        id=account.get("id").toString();
        raw=new JdbcTemplate(new DriverManagerDataSource(NativeFixture.tenantUrl(account.get("databaseName").toString()),
            System.getenv("BLD_MAINTENANCE_DB_USERNAME"),System.getenv("BLD_MAINTENANCE_DB_PASSWORD")));
        raw.update("UPDATE tenant_runtime_state SET initialized=true");
        platform.update("UPDATE sys_account_set SET initialized=true WHERE id=?::uuid",id);
        session=loginAccount(code);
    }
    ObjectNode cmd(int revision) {
        return json.createObjectNode().put("requestId",UUID.randomUUID().toString()).put("expectedRevision",revision);
    }
    JsonNode send(String path,ObjectNode body,int status) throws Exception {
        return purchasePost(API+path,body.toString(),status);
    }
    JsonNode read(String path) throws Exception {
        return json.readTree(mvc.perform(get(API+path).header(HEADER,id).session(session)).andExpect(status().isOk())
            .andReturn().getResponse().getContentAsByteArray());
    }
    String image(String format) throws Exception {
        var output=new ByteArrayOutputStream();
        javax.imageio.ImageIO.write(new java.awt.image.BufferedImage(16,12,1),format,output);
        return Base64.getEncoder().encodeToString(output.toByteArray());
    }
    String stock() {
        return raw.queryForObject("""
            SELECT md5(coalesce((SELECT jsonb_agg(to_jsonb(b) ORDER BY to_jsonb(b))::text FROM inv_stock_balance b),'') ||
                coalesce((SELECT jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t))::text FROM inv_stock_txn t),''))
            """,String.class);
    }
    ObjectNode reading(int rev,int round,String value) {
        return cmd(rev).put("id","X").put("sample",1).put("round",round).put("value",value);
    }
    int race(String path) throws Exception {
        return mvc.perform(post(API+path).header(HEADER,id).session(session).contentType("application/json")
            .content(reading(1,1,"42.026").toString())).andReturn().getResponse().getStatus();
    }
    @Test void dailyContract() throws Exception {
        start();
        String stock=stock(),product=raw.queryForObject("SELECT id::text FROM md_product LIMIT 1",String.class);
        var upload=cmd(0).put("productId",product).put("mime","image/png").put("name","part.png").put("data",image("png"));
        send("drawings",upload.deepCopy().put("path","../file"),400);
        send("drawings",upload.deepCopy().put("name","../part.png"),400);
        for(String bad:List.of("<svg></svg>","<html></html>"))
            send("drawings",upload.deepCopy().put("data",Base64.getEncoder().encodeToString(bad.getBytes())),400);
        send("drawings",upload.deepCopy().put("data","iVBORw0KGgo="),400);
        assertThat(raw.queryForObject("SELECT count(*) FROM quality_drawing WHERE status='FAILED'",Integer.class)).isOne();
        upload.put("requestId",UUID.randomUUID().toString());
        var drawing=send("drawings",upload,200);
        String did=drawing.path("drawingId").asText();
        var spec=cmd(0).put("productId",product).put("stage","DAILY").put("drawingId",did);
        spec.putArray("items").addObject().put("id","X").put("name","孔径").put("bubble",1).put("samples",1)
            .put("page",1).put("rotation",90).put("x",0.5).put("y",1).put("kind","QUANTITATIVE")
            .put("nominal","42").put("upper","+0.025").put("lower","+0.005");
        send("specs",spec.deepCopy().put("stage","IQC"),400);
        var badSpec=spec.deepCopy();
        ((ObjectNode)badSpec.get("items").get(0)).put("samples",11);
        send("specs",badSpec,400);
        ((ObjectNode)badSpec.get("items").get(0)).put("samples",1).put("rotation",45);
        send("specs",badSpec,400);
        var published=send("specs",spec,200);
        var open=cmd(1).put("productId",product).put("stage","DAILY").put("drawingId",did).put("specId",published.get("specId").asText());
        var empty=open.deepCopy();
        empty.putArray("selected");
        send("inspections",empty,400);
        var old=send("inspections",open,200);
        String path="inspections/"+old.get("id").asText();
        send(path+"/submit",cmd(0),400);
        send(path+"/measure",reading(0,0,""),400);
        for(String value:List.of("42.005","42.025")) {
            var other=send("inspections",open.deepCopy().put("requestId",UUID.randomUUID().toString()),200);
            String url="inspections/"+other.get("id").asText();
            send(url+"/measure",reading(0,0,value),200);
            assertThat(send(url+"/submit",cmd(1),200).get("status").asText()).isEqualTo("PASSED");
        }
        var first=reading(0,0,"42.004");
        var result=send(path+"/measure",first,200);
        assertThat(result.path("readings").get(0).get("passed").asBoolean()).isFalse();
        assertThat(send(path+"/measure",first,200)).isEqualTo(result);
        send(path+"/measure",first.deepCopy().put("value","42.005"),409);
        send(path+"/measure",reading(1,0,"42.005"),409);
        try(var pool=Executors.newVirtualThreadPerTaskExecutor()) {
            var a=pool.submit(()->race(path+"/measure"));
            var b=pool.submit(()->race(path+"/measure"));
            assertThat(List.of(a.get(),b.get())).containsExactlyInAnyOrder(200,409);
            var upgrade=pool.submit(()->{
                var v2=send("drawings",upload.deepCopy().put("requestId",UUID.randomUUID().toString()).put("expectedRevision",drawing.get("version").asInt()),200);
                return send("specs",spec.deepCopy().put("requestId",UUID.randomUUID().toString()).put("expectedRevision",1)
                    .put("drawingId",v2.get("drawingId").asText()),200);
            });
            assertThat(read(path).get("snapshot")).isEqualTo(old.get("snapshot"));
            assertThat(upgrade.get().path("specVersion").asInt()).isEqualTo(2);
        }
        send("inspections",open.deepCopy().put("requestId",UUID.randomUUID().toString()),409);
        var latest=read("products/"+product);
        var next=send("inspections",cmd(2).put("productId",product).put("stage","DAILY")
            .put("drawingId",latest.path("drawingId").asText()).put("specId",latest.path("spec").path("specId").asText()),200);
        assertThat(next.get("snapshot").path("specVersion").asInt()).isEqualTo(2);
        assertThat(next.get("snapshot").path("drawingId")).isNotEqualTo(old.get("snapshot").path("drawingId"));
        send(path+"/measure",reading(2,4,"42.025"),400);
        send(path+"/photo",cmd(2).put("name","x.jpg").put("mime","image/jpeg").put("data",image("png")),400);
        var photo=send(path+"/photo",cmd(2).put("name","现场.jpg").put("mime","image/jpeg").put("data",image("jpg")),200);
        var cancel=cmd(3);
        cancel.putArray("selected");
        send(path+"/submit",cancel,400);
        var done=send(path+"/submit",cmd(3),200);
        assertThat(done.path("status").asText()).isEqualTo("FAILED");
        assertThat(done.get("snapshot")).isEqualTo(old.get("snapshot"));
        send(path+"/measure",reading(5,2,"42.005"),409);
        TenantContext.setTenant(account);
        try { context.getBean(EventPump.class).drain(); } finally { TenantContext.clear(); }
        String task=raw.queryForObject("SELECT id::text FROM collab_task WHERE summary_code='QUALITY_FAILED' AND assignee_user_id=?",
            String.class,platform.queryForObject("SELECT id FROM sys_user WHERE username=?",UUID.class,owner));
        purchasePost("/api/collaboration/tasks/"+task+"/complete","{\"expectedVersion\":0}",200);
        assertThat(read(path)).isEqualTo(done);
        assertThat(stock()).isEqualTo(stock);
        String original=drawing.get("original").asText();
        var urls=List.of("drawings/"+did+"/files/"+original,"drawings/"+did+"/files/"+drawing.path("pages").get(0).get("id").asText(),
            path+"/photos/"+photo.get("photos").get(0).asText());
        for(String url:urls) mvc.perform(get(API+url).session(session).header(HEADER,id)).andExpect(status().isOk())
            .andExpect(header().string("Cache-Control","no-store")).andExpect(header().string("X-Content-Type-Options","nosniff"));
        var file=Path.of(System.getenv("BLD_PRIVATE_ROOT"),id,account.get("databaseId").toString(),original,drawing.get("version").asText());
        var moved=Files.move(file,file.resolveSibling("saved"));
        Files.createSymbolicLink(file,moved);
        mvc.perform(get(API+urls.getFirst()).session(session).header(HEADER,id)).andExpect(status().isBadRequest());
        Files.delete(file);
        Files.move(moved,file);
        try {
            platform.update("UPDATE sys_permission_catalog SET enabled=false WHERE permission_code IN ('quality.drawing.view','quality.inspection.view')");
            for(String url:urls) mvc.perform(get(API+url).session(session).header(HEADER,id)).andExpect(status().isForbidden());
        } finally {
            platform.update("UPDATE sys_permission_catalog SET enabled=true WHERE permission_code IN ('quality.drawing.view','quality.inspection.view')");
        }
        start();
        for(String url:urls) mvc.perform(get(API+url).session(session).header(HEADER,id)).andExpect(status().isNotFound());
    }
}
