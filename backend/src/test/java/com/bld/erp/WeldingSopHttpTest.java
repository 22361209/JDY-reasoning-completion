package com.bld.erp;

import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.util.*;
import java.nio.file.*;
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
        return json.readTree(mvc.perform(get((path.startsWith("?")?API.substring(0,API.length()-1):API)+path).session(session).header(HEADER,id)).andExpect(status().isOk())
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
        assertThat(publish(input)).isEqualTo(409);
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
        var rival=input.deepCopy().put("requestId",UUID.randomUUID().toString());
        try (var pool=Executors.newFixedThreadPool(2)) {
            var a=pool.submit(()->publish(input));
            var b=pool.submit(()->publish(rival));
            assertThat(List.of(a.get(),b.get())).containsExactlyInAnyOrder(200,409);
        }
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
            .andExpect(header().string("Cache-Control","private, no-store"))
            .andExpect(header().string("Content-Disposition","inline"))
            .andExpect(header().string("X-Content-Type-Options","nosniff")).andExpect(content().bytes(output.toByteArray()));
        mvc.perform(get(API+product+"/photos/"+UUID.randomUUID()+"?revision=1").session(session).header(HEADER,id))
            .andExpect(status().isConflict());
        input.put("requestId",UUID.randomUUID().toString()).put("version",2).put("expectedVersion",1);
        input.withObject("/document/content").put("changeReason","替换夹具").putArray("fixturePhotos");
        input.putObject("uploads");
        assertThat(publish(input)).isEqualTo(200);
        mvc.perform(get(path).session(session).header(HEADER,id)).andExpect(status().isConflict());
    }

    private static String png(int width) throws Exception {
        var output=new java.io.ByteArrayOutputStream();
        javax.imageio.ImageIO.write(new java.awt.image.BufferedImage(width,3,1),"png",output);
        return Base64.getEncoder().encodeToString(output.toByteArray());
    }

    private ObjectNode attach(ObjectNode input,UUID key) throws Exception {
        input.withObject("/document/content").putArray("fixturePhotos").addObject()
            .put("photoId",key.toString()).putArray("markers");
        return input.putObject("uploads").putObject(key.toString()).put("name","clamp.png")
            .put("mime","image/png").put("data",png(12));
    }

    private String image() { return product+"/photos/"+photo+"?revision=1"; }

    @Test void decoderLimitsAndIdempotentPreflight() throws Exception {
        var input=fixture();
        var upload=attach(input,photo);
        upload.put("data",png(1601));
        assertThat(purchasePost(API+product+"/publish",input.toString(),400).path("message").asText()).contains("1600");
        upload.put("data",Base64.getEncoder().encodeToString(Arrays.copyOf(Base64.getDecoder().decode(png(2)),400001)));
        assertThat(publish(input)).isEqualTo(400);
        upload.put("name","a.svg").put("mime","image/svg+xml")
            .put("data",Base64.getEncoder().encodeToString("<svg></svg>".getBytes()));
        assertThat(publish(input)).isEqualTo(400);
        upload.put("name","a.webp").put("mime","image/webp").put("data",png(2));
        assertThat(publish(input)).isEqualTo(400);
        upload.put("data","UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoCAAMAAUAmJaQAA3AA/v02aAA=");
        assertThat(publish(input)).isEqualTo(200);
        var lock=Path.of(System.getenv("BLD_PRIVATE_ROOT"),".render.lock");
        var saved=Files.move(lock,lock.resolveSibling(".saved-"+UUID.randomUUID()));
        try {
            Files.createDirectory(lock);
            assertThat(publish(input)).isEqualTo(200);
            upload.put("name","changed.webp");
            assertThat(publish(input)).isEqualTo(409);
            input.put("requestId",UUID.randomUUID().toString());
            assertThat(publish(input)).isEqualTo(409);
            input.put("version",2).put("expectedVersion",1);
            input.withObject("/document/content").put("changeReason","调整位置");
            attach(input,UUID.randomUUID());
            assertThat(purchasePost(API+product+"/publish",input.toString(),503).path("message").asText())
                .isEqualTo("私图读写失败，请稍后重试");
        } finally {
            Files.deleteIfExists(lock);
            Files.move(saved,lock);
        }
    }

    @Test void draftAndPhotosRequireIndependentGrants() throws Exception {
        var input=fixture();
        attach(input,photo);
        purchasePost(API+product+"/save",input.toString(),200);
        mvc.perform(get(API+image()).session(session).header(HEADER,id)).andExpect(status().isConflict());
        mvc.perform(get(API+"editor/"+image()).session(session).header(HEADER,id)).andExpect(status().isOk());
        assertThat(read("?q=CP-001").size()).isZero();
        assertThat(read("editor?q=CP-001").get(0).path("status").asText()).isEqualTo("DRAFT");
        try {
            platform.update("UPDATE sys_permission_catalog SET enabled=false WHERE permission_code='production.welding_sop.publish'");
            assertThat(publish(input)).isEqualTo(403);
            platform.update("UPDATE sys_permission_catalog SET enabled=false WHERE permission_code='production.welding_sop.manage'");
            for (String path:List.of("editor","editor/"+image(),"editor/"+product))
                mvc.perform(get(API+path).session(session).header(HEADER,id)).andExpect(status().isForbidden());
            purchasePost(API+product+"/save",input.toString(),403);
            platform.update("UPDATE sys_permission_catalog SET enabled=false WHERE permission_code='production.welding_sop.view'");
            for (String path:List.of(image(),product,"current?productCode=CP-001"))
                mvc.perform(get(API+path).session(session).header(HEADER,id)).andExpect(status().isForbidden());
        } finally {
            platform.update("UPDATE sys_permission_catalog SET enabled=true WHERE permission_code LIKE 'production.welding_sop.%'");
        }
    }

    @Test void productAndTenantCannotReuseAnotherPhoto() throws Exception {
        var input=fixture();
        attach(input,photo);
        assertThat(publish(input)).isEqualTo(200);
        String original=image();
        var other=raw.queryForObject("""
            UPDATE md_product SET enabled=true,audit_status='AUDITED' WHERE code='CP-118' RETURNING id::text
            """,String.class);
        raw.update("INSERT INTO prod_bom(code,product_id) VALUES('W319',?::uuid)",other);
        raw.update("INSERT INTO prod_bom_line(bom_id,line_no,material_id,qty) SELECT id,1,?::uuid,1 FROM prod_bom WHERE code='W319'",product);
        input.putObject("uploads");
        input.put("requestId",UUID.randomUUID().toString()).put("bomRevision",read("editor/"+other).path("bomRevision").asText());
        purchasePost(API+other+"/save",input.toString(),400);
        var first=id;
        var second=fixture();
        assertThat(id).isNotEqualTo(first);
        assertThat(publish(second)).isEqualTo(200);
        for (var path:List.of(original,image(),"editor/"+original))
            mvc.perform(get(API+path).session(session).header(HEADER,id)).andExpect(status().isConflict());
        mvc.perform(get(API+original).session(session).header(HEADER,first)).andExpect(status().isConflict())
            .andExpect(header().string("X-Account-Conflict","true"));
    }

    @Test void failedReplacementRollsBackFilesAndPreservesPublishedPhoto() throws Exception {
        var input=fixture();
        attach(input,photo);
        assertThat(publish(input)).isEqualTo(200);
        var dir=Path.of(System.getenv("BLD_PRIVATE_ROOT"),id);
        Path v1;
        try (var entries=Files.walk(dir)) { v1=entries.filter(Files::isRegularFile).findFirst().orElseThrow(); }
        var bytes=Files.readAllBytes(v1);
        input.put("requestId",UUID.randomUUID().toString()).put("version",2).put("expectedVersion",1);
        input.withObject("/document/content").put("changeReason","更换焊具");
        attach(input,UUID.randomUUID()).put("data",png(28));
        raw.execute("ALTER TABLE welding_sop_step ADD CONSTRAINT reject_revision CHECK (revision=1)");
        try {
            assertThat(publish(input)).isEqualTo(500);
            try (var entries=Files.walk(dir)) { assertThat(entries.filter(Files::isRegularFile)).containsExactly(v1); }
            assertThat(read(product).path("version").asInt()).isEqualTo(1);
        } finally { raw.execute("ALTER TABLE welding_sop_step DROP CONSTRAINT reject_revision"); }
        for (var missing:List.of(v1,v1.getParent())) {
            var saved=Files.move(missing,missing.resolveSibling("saved"));
            try {
                mvc.perform(get(API+image()).session(session).header(HEADER,id)).andExpect(status().isServiceUnavailable())
                    .andExpect(jsonPath("$.message").value("私图读写失败，请稍后重试"));
            } finally { Files.move(saved,missing); }
        }
        assertThat(publish(input)).isEqualTo(200);
        assertThat(Files.readAllBytes(v1)).isEqualTo(bytes);
        try (var entries=Files.walk(dir)) { assertThat(entries.filter(Files::isRegularFile)).hasSize(2); }
    }

    @Test void exactLookupAndPhotosDoNotWaitForFitmentWriter() throws Exception {
        var input=fixture();
        attach(input,photo);
        assertThat(publish(input)).isEqualTo(200);
        assertThat(read("?q=CP-00").get(0).path("productId").asText()).isEqualTo(product);
        mvc.perform(get(API+"current?productCode=CP-00").session(session).header(HEADER,id)).andExpect(status().isConflict());
        try (var connection=raw.getDataSource().getConnection(); var statement=connection.createStatement()) {
            connection.setAutoCommit(false);
            statement.execute("SELECT pg_advisory_xact_lock(71010,1)");
            try {
                var detail=read("current?productCode=CP-001");
                assertThat(detail.path("productId").asText()).isEqualTo(product);
                assertThat(detail.path("parts").size()).isEqualTo(1);
                mvc.perform(get(API+image()).session(session).header(HEADER,id)).andExpect(status().isOk());
            } finally { connection.rollback(); }
        }
    }

    @Test void discardDoesNotAffectPublishedEdition() throws Exception {
        var input=fixture();
        purchasePost(API+product+"/save",input.toString(),200);
        var discard=API+product+"/discard";
        purchasePost(discard,"{\"expectedVersion\":0}",409);
        purchasePost(discard,"{\"expectedVersion\":1}",200);
        var detail=read("editor/"+product);
        assertThat(detail.get("document").isNull()).isTrue();
        assertThat(publish(input.put("requestId",UUID.randomUUID().toString()).put("expectedVersion",2))).isEqualTo(200);
        purchasePost(discard,"{\"expectedVersion\":3}",409);
        assertThat(read(product).path("status").asText()).isEqualTo("PUBLISHED");
    }
}
