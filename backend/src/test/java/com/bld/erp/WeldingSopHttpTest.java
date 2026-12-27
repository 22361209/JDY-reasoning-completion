package com.bld.erp;

import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import static org.assertj.core.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class WeldingSopHttpTest extends HttpSecurityFixture {
    private static final String API="/api/production/welding-sops/";
    private final ObjectMapper json=new ObjectMapper();
    private String product;
    private JdbcTemplate raw;
    private final UUID photo=UUID.randomUUID();

    private ObjectNode fixture() throws Exception {
        var account=NativeFixture.create(lifecycle,platform,owner,"SOP"+UUID.randomUUID().toString().substring(0,8));
        id=account.get("id").toString();
        raw=new JdbcTemplate(new DriverManagerDataSource(NativeFixture.tenantUrl(account.get("databaseName").toString()),
            System.getenv("BLD_MAINTENANCE_DB_USERNAME"),System.getenv("BLD_MAINTENANCE_DB_PASSWORD")));
        raw.update("UPDATE tenant_runtime_state SET initialized=true");
        platform.update("UPDATE sys_account_set SET initialized=true WHERE id=?::uuid",id);
        session=loginAccount(account.get("code").toString());
        product=raw.queryForObject("SELECT id::text FROM md_product WHERE code='CP-001'",String.class);
        raw.update("INSERT INTO prod_bom(code,product_id) VALUES('W318',?::uuid)",product);
        raw.update("""
            INSERT INTO prod_bom_line(bom_id,line_no,material_id,qty)
            SELECT b.id,1,p.id,2 FROM prod_bom b JOIN md_product p ON p.id<>b.product_id
            WHERE b.code='W318' ORDER BY p.code LIMIT 1
            """);
        var detail=read("editor/"+product);
        var body=(ObjectNode)json.readTree("""
            {"expectedVersion":0,"version":1,"uploads":{},"document":{"childPhotos":{},"content":{
              "fixtureCode":"F318","changeReason":"","fixturePhotos":[],
              "steps":[{"order":1,"title":"定位","keyPoints":"翻面","hint":""}],
              "surfaceRequirements":[],"inspectionItems":[{"order":1,"name":"表面","category":"SURFACE_CHECK","method":"目视"}]}}}
            """);
        return body.put("requestId",UUID.randomUUID().toString()).put("bomRevision",detail.path("bomRevision").asText());
    }

    private JsonNode read(String path) throws Exception {
        return json.readTree(mvc.perform(get(API+path).session(session).header(HEADER,id)).andExpect(status().isOk())
            .andReturn().getResponse().getContentAsByteArray());
    }

    private int publish(ObjectNode input) throws Exception {
        return mvc.perform(post(API+product+"/publish").session(session).header(HEADER,id)
            .contentType("application/json").content(input.toString())).andReturn().getResponse().getStatus();
    }

    @Test void concurrentPublicationAndBomFence() throws Exception {
        var input=fixture();
        var save=API+product+"/save";
        assertThat(purchasePost(save,input.toString(),200)).isEqualTo(purchasePost(save,input.toString(),200));
        purchasePost(save,input.deepCopy().put("version",2).toString(),409);
        assertThat(publish(input.put("requestId",UUID.randomUUID().toString()))).isEqualTo(409);
        input.put("expectedVersion",1);
        var other=input.deepCopy().put("requestId",UUID.randomUUID().toString());
        try (var pool=Executors.newFixedThreadPool(2)) {
            var a=pool.submit(()->publish(input));
            var b=pool.submit(()->publish(other));
            assertThat(List.of(a.get(),b.get())).containsExactlyInAnyOrder(200,409);
        }
        input.put("version",2).put("expectedVersion",2).put("requestId",UUID.randomUUID().toString());
        assertThat(publish(input)).isEqualTo(400);
        ((ObjectNode)input.at("/document/content")).put("changeReason","变更夹具");
        assertThat(publish(input)).isEqualTo(200);
        assertThat(read(product).get("version").asInt()).isEqualTo(2);
        assertThat(raw.queryForList("SELECT status FROM welding_sop_version ORDER BY edition",String.class))
            .containsExactly("OBSOLETE","PUBLISHED");
        raw.update("UPDATE prod_bom SET remark='changed' WHERE code='W318'");
        mvc.perform(get(API+product).session(session).header(HEADER,id)).andExpect(status().isConflict());
    }

    @Test void privatePhotosAreBoundToAccountProductAndEdition() throws Exception {
        var input=fixture();
        var output=new java.io.ByteArrayOutputStream();
        javax.imageio.ImageIO.write(new java.awt.image.BufferedImage(12,12,1),"png",output);
        var data=Base64.getEncoder().encodeToString(output.toByteArray());
        var upload=input.withObject("/uploads").putObject(photo.toString()).put("name","../x.png")
            .put("mime","image/png").put("data",data);
        input.withObject("/document/content").withArray("fixturePhotos").addObject()
            .put("photoId",photo.toString()).putArray("markers");
        assertThat(publish(input)).isEqualTo(400);
        upload.put("name","x.png").put("data",Base64.getEncoder().encodeToString(new byte[16]));
        assertThat(publish(input)).isEqualTo(400);
        upload.put("data",data);
        assertThat(publish(input)).isEqualTo(200);
        String path=API+product+"/photos/"+photo+"?revision=1";
        mvc.perform(get(path).session(session)).andExpect(status().isConflict());
        mvc.perform(get(path).session(session).header(HEADER,UUID.randomUUID())).andExpect(status().isConflict());
        mvc.perform(get(path).session(session).header(HEADER,id)).andExpect(status().isOk())
            .andExpect(header().string("Cache-Control","no-store")).andExpect(content().bytes(output.toByteArray()));
        mvc.perform(get(API+product+"/photos/"+UUID.randomUUID()+"?revision=1").session(session).header(HEADER,id))
            .andExpect(status().isConflict());
        input.put("requestId",UUID.randomUUID().toString()).put("version",2).put("expectedVersion",1);
        input.withObject("/document/content").put("changeReason","替换夹具").putArray("fixturePhotos");
        input.putObject("uploads");
        assertThat(publish(input)).isEqualTo(200);
        mvc.perform(get(path).session(session).header(HEADER,id)).andExpect(status().isConflict());
    }
}
