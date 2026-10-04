package com.jdy.erp.masterdata.api;

import static com.jdy.erp.masterdata.ProductAttachmentTestFiles.*;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.List;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.annotation.Transactional;

@SpringBootTest
@AutoConfigureMockMvc
@Transactional
class ProductAttachmentIntegrationTest {
    @Autowired private MockMvc mvc;
    @Autowired private ObjectMapper json;
    @Autowired private JdbcTemplate jdbc;

    @Test
    void uploadReadReplaceRemovePreservesBytesAndVersionWithoutLeakingContentIntoList() throws Exception {
        var admin = login("admin", "admin123");
        var code = code();
        var png = file("中文图片.png", "image/png", png());
        var jpeg = file("第二张.jpeg", "image/jpeg", jpeg());
        create(admin, code, Map.of("drawingFileName", "图纸.pdf", "drawingFileData", pdfGroup("图纸.pdf"),
            "imageFileNames", "中文图片.png; 第二张.jpeg", "imageFileData", group(png, jpeg)));
        mvc.perform(get("/api/master-data/product/{code}/attachments", code).session(admin).param("version", "0"))
            .andExpect(status().isOk()).andExpect(header().string("Cache-Control", "no-store"))
            .andExpect(jsonPath("$.code").value(code)).andExpect(jsonPath("$.version").value(0))
            .andExpect(jsonPath("$.drawingFiles[0].data").value(file("图纸.pdf", "application/pdf", pdf()).get("data")))
            .andExpect(jsonPath("$.imageFiles[0].data").value(png.get("data")))
            .andExpect(jsonPath("$.imageFiles[1].data").value(jpeg.get("data")))
            .andExpect(jsonPath("$.unavailable").isEmpty());
        mvc.perform(get("/api/lists/product-master-list").session(admin).param("keyword", code))
            .andExpect(status().isOk()).andExpect(jsonPath("$.rows[0].drawingFileName").value("图纸.pdf"))
            .andExpect(jsonPath("$.rows[0].drawingFileData").doesNotExist())
            .andExpect(jsonPath("$.rows[0].imageFileData").doesNotExist());
        patch(admin, code, 0, Map.of("imageFileNames", "第二张.jpeg", "imageFileData", group(jpeg)), 200);
        mvc.perform(get("/api/master-data/product/{code}/attachments", code).session(admin).param("version", "1"))
            .andExpect(status().isOk()).andExpect(jsonPath("$.imageFiles.length()").value(1))
            .andExpect(jsonPath("$.imageFiles[0].data").value(jpeg.get("data")))
            .andExpect(jsonPath("$.drawingFiles.length()").value(1));
        var empty = new LinkedHashMap<String, Object>();
        for (var key : List.of("drawingFileName", "drawingFileData", "imageFileNames", "imageFileData")) empty.put(key, null);
        patch(admin, code, 1, empty, 200);
        mvc.perform(get("/api/master-data/product/{code}/attachments", code).session(admin).param("version", "2"))
            .andExpect(status().isOk()).andExpect(jsonPath("$.drawingFiles").isEmpty())
            .andExpect(jsonPath("$.imageFiles").isEmpty()).andExpect(jsonPath("$.unavailable").isEmpty());
        var row = jdbc.queryForMap("SELECT drawing_file_name, drawing_file_data, image_file_names, image_file_data FROM md_product WHERE code = ?", code);
        assertThat(row.values()).containsOnlyNulls();
        mvc.perform(get("/api/master-data/product/{code}/attachments", code).session(admin).param("version", "0"))
            .andExpect(status().isConflict());
        mvc.perform(get("/api/master-data/product/{code}/attachments", code + "-absent").session(admin).param("version", "0"))
            .andExpect(status().isNotFound());
        mvc.perform(get("/api/master-data/product/{code}/attachments", code).session(admin))
            .andExpect(status().isBadRequest());
    }

    @Test
    void invalidCreateAndMixedPatchRejectAtomicallyIncludingUnpairedRemoval() throws Exception {
        var admin = login("admin", "admin123");
        var code = code();
        name(code);
        var payload = new LinkedHashMap<String, Object>(Map.of("code", code, "name", code, "category", "成品总成", "unit", "只"));
        payload.put("drawingFileName", "broken.pdf"); payload.put("drawingFileData", "%PDF-");
        mvc.perform(post("/api/master-data/product").session(admin).contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsBytes(payload)))
            .andExpect(status().isBadRequest());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM md_product WHERE code = ?", Long.class, code)).isZero();
        payload.put("drawingFileData", pdfGroup("broken.pdf"));
        mvc.perform(post("/api/master-data/product").session(admin).contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsBytes(payload)))
            .andExpect(status().isCreated());
        var before = row(code);
        patch(admin, code, 0, Map.of("purchasePrice", "0.123456", "drawingFileName", "fake.pdf", "drawingFileData", group(file("fake.pdf", "application/pdf", new byte[] {1, 2, 3}))), 400);
        var onlyName = new LinkedHashMap<String, Object>(); onlyName.put("drawingFileName", null);
        patch(admin, code, 0, onlyName, 400);
        patch(admin, code, 0, Map.of("imageFileNames", "fake.png", "imageFileData", group(file("other.png", "image/png", png()))), 400);
        assertThat(row(code)).isEqualTo(before);
    }

    @Test
    void legacyBadContentIsUnavailableAndUnrelatedMaintenanceDoesNotReadOrClearIt() throws Exception {
        var admin = login("admin", "admin123");
        var code = code(); create(admin, code, Map.of());
        jdbc.update("UPDATE md_product SET drawing_file_name='old.pdf', drawing_file_data='private-broken-data', image_file_names='old.png', image_file_data=NULL WHERE code=?", code);
        mvc.perform(get("/api/master-data/product/{code}/attachments", code).session(admin).param("version", "0"))
            .andExpect(status().isOk()).andExpect(jsonPath("$.drawingFiles").isEmpty()).andExpect(jsonPath("$.imageFiles").isEmpty())
            .andExpect(jsonPath("$.unavailable.length()").value(2))
            .andExpect(jsonPath("$.unavailable[0].field").value("drawingFileName"))
            .andExpect(jsonPath("$.unavailable[0].message").value("内容不可用，请重新上传"))
            .andExpect(content().string(org.hamcrest.Matchers.not(org.hamcrest.Matchers.containsString("private-broken-data"))));
        patch(admin, code, 0, Map.of("purchasePrice", "0.123456"), 200);
        assertThat(row(code)).containsEntry("drawing_file_data", "private-broken-data").containsEntry("image_file_data", null);
        patch(admin, code, 1, Map.of("imageFileNames", "valid.png", "imageFileData", pngGroup("valid.png")), 200);
        mvc.perform(get("/api/master-data/product/{code}/attachments", code).session(admin).param("version", "2"))
            .andExpect(status().isOk()).andExpect(jsonPath("$.drawingFiles").isEmpty()).andExpect(jsonPath("$.imageFiles.length()").value(1))
            .andExpect(jsonPath("$.unavailable.length()").value(1));
        var remove = new LinkedHashMap<String, Object>(); remove.put("drawingFileName", null); remove.put("drawingFileData", null);
        patch(admin, code, 2, remove, 200);
        mvc.perform(get("/api/master-data/product/{code}/attachments", code).session(admin).param("version", "3"))
            .andExpect(status().isOk()).andExpect(jsonPath("$.unavailable").isEmpty());
    }

    @Test
    void readingAllowsEitherExistingPermissionButWritingStillRequiresManage() throws Exception {
        var admin = login("admin", "admin123");
        var code = code(); create(admin, code, Map.of("drawingFileName", "view.pdf", "drawingFileData", pdfGroup("view.pdf")));
        var warehouse = login("warehouse", "warehouse123");
        mvc.perform(get("/api/master-data/product/{code}/attachments", code).session(warehouse).param("version", "0"))
            .andExpect(status().isOk()).andExpect(jsonPath("$.drawingFiles[0].name").value("view.pdf"));
        patch(warehouse, code, 0, Map.of("drawingFileName", "replace.pdf", "drawingFileData", pdfGroup("replace.pdf")), 403);
        var finance = login("finance", "finance123");
        mvc.perform(get("/api/master-data/product/{code}/attachments", code).session(finance).param("version", "0"))
            .andExpect(status().isForbidden());
        mvc.perform(get("/api/master-data/product/{code}/attachments", code).session(admin).param("version", "0"))
            .andExpect(status().isOk());
        assertThat(row(code)).containsEntry("version", 0L);
    }

    private String code() { return "A212-" + Long.toUnsignedString(System.nanoTime(), 36).toUpperCase(); }
    private void name(String code) { jdbc.update("INSERT INTO md_product_name(code,name,audit_status) VALUES (?,?,'AUDITED')", code, code); }
    private Map<String, Object> row(String code) { return jdbc.queryForMap("SELECT * FROM md_product WHERE code=?", code); }
    private void create(MockHttpSession session, String code, Map<String, Object> additions) throws Exception {
        name(code);
        var body = new LinkedHashMap<String, Object>(Map.of("code", code, "name", code, "category", "成品总成", "unit", "只")); body.putAll(additions);
        mvc.perform(post("/api/master-data/product").session(session).contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsBytes(body)))
            .andExpect(status().isCreated());
    }
    private void patch(MockHttpSession session, String code, long version, Map<String, Object> changes, int status) throws Exception {
        mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch("/api/master-data/product/{code}", code)
                .session(session).contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsBytes(Map.of("version", version, "changes", changes))))
            .andExpect(status().is(status));
    }
    private MockHttpSession login(String username, String password) throws Exception {
        var session = new MockHttpSession();
        mvc.perform(post("/api/system/login").session(session).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsBytes(Map.of("username", username, "password", password, "accountSetCode", "BLD-TEST"))))
            .andExpect(status().isOk());
        return session;
    }
}
