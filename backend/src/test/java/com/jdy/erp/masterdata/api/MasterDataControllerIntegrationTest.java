package com.jdy.erp.masterdata.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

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
class MasterDataControllerIntegrationTest {
    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private ObjectMapper objectMapper;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @Test
    void referencePricePatchAcceptsNumericOneMillionthAndKeepsStrictStringValidation() throws Exception {
        var admin = login("admin", "admin123");
        var code = "CP-A211-NUMBER-" + Long.toUnsignedString(System.nanoTime(), 36).toUpperCase();
        jdbcTemplate.update("INSERT INTO md_product_name(code, name, audit_status) VALUES (?, ?, 'AUDITED')", code, code);
        mockMvc.perform(post("/api/master-data/product").session(admin).contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsBytes(Map.of(
                    "code", code, "name", code, "category", "成品总成", "unit", "只", "purchasePrice", "0.123456"
                ))))
            .andExpect(status().isCreated());
        mockMvc.perform(patch("/api/master-data/product/{code}", code).session(admin).contentType(MediaType.APPLICATION_JSON)
                .content("""
                    {"version":0,"changes":{"purchasePrice":1e-6,"costPrice":0.000001,"minSalePrice":1.0E-6}}
                    """))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.purchasePrice").value("0.000001"))
            .andExpect(jsonPath("$.costPrice").value("0.000001"))
            .andExpect(jsonPath("$.minSalePrice").value("0.000001"))
            .andExpect(jsonPath("$.version").value(1));
        var beforeRejected = jdbcTemplate.queryForMap("SELECT * FROM md_product WHERE code = ?", code);
        for (var rawValue : List.of("\"1e-6\"", "\"0.0000010\"", "0.0000001", "1000000000000")) {
            mockMvc.perform(patch("/api/master-data/product/{code}", code).session(admin).contentType(MediaType.APPLICATION_JSON)
                    .content("{\"version\":1,\"changes\":{\"purchasePrice\":" + rawValue + "}}"))
                .andExpect(status().isBadRequest());
            assertThat(jdbcTemplate.queryForMap("SELECT * FROM md_product WHERE code = ?", code)).isEqualTo(beforeRejected);
        }
    }

    @Test
    void referencePriceCreateReadsRawJsonNumbersExactlyWithoutChangingStringRules() throws Exception {
        var admin = login("admin", "admin123");
        var code = "CP-A211-HTTP-" + Long.toUnsignedString(System.nanoTime(), 36).toUpperCase();
        jdbcTemplate.update("INSERT INTO md_product_name(code, name, audit_status) VALUES (?, ?, 'AUDITED')", code, code);
        var raw = """
            {"code":"%s","name":"%s","category":"成品总成","unit":"只",
             "purchasePrice":999999999999.999999,"costPrice":1e-6,"minSalePrice":"0.123456"}
            """.formatted(code, code);
        mockMvc.perform(post("/api/master-data/product").session(admin).contentType(MediaType.APPLICATION_JSON).content(raw))
            .andExpect(status().isCreated())
            .andExpect(jsonPath("$.purchasePrice").value("999999999999.999999"))
            .andExpect(jsonPath("$.costPrice").value("0.000001"))
            .andExpect(jsonPath("$.minSalePrice").value("0.123456"));
        mockMvc.perform(get("/api/lists/product-master-list").session(admin).param("keyword", code))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.rows[0].purchasePrice").value("999999999999.999999"))
            .andExpect(jsonPath("$.rows[0].costPrice").value("0.000001"));
        assertThat(jdbcTemplate.queryForObject("SELECT purchase_price FROM md_product WHERE code = ?", java.math.BigDecimal.class, code))
            .isEqualByComparingTo("999999999999.999999");
    }

    @Test
    void referencePriceCreateRejectsRawRoundingInvalidShapesAndExponentStringsWithoutWriting() throws Exception {
        var admin = login("admin", "admin123");
        var code = "CP-A211-REJECT-" + Long.toUnsignedString(System.nanoTime(), 36).toUpperCase();
        jdbcTemplate.update("INSERT INTO md_product_name(code, name, audit_status) VALUES (?, ?, 'AUDITED')", code, code);
        for (var rawValue : List.of("0.1234560000000000001", "1.0000000", "1e12", "1e100000", "1e-7", "\"1e-6\"", "true", "[]", "{}")) {
            var body = """
                {"code":"%s","name":"%s","category":"成品总成","unit":"只","purchasePrice":%s}
                """.formatted(code, code, rawValue);
            mockMvc.perform(post("/api/master-data/product").session(admin).contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isBadRequest());
            assertThat(jdbcTemplate.queryForObject("SELECT COUNT(*) FROM md_product WHERE code = ?", Long.class, code)).isZero();
        }
        for (var malformed : List.of("{", "null", "[]", "{} {}")) {
            mockMvc.perform(post("/api/master-data/product").session(admin).contentType(MediaType.APPLICATION_JSON).content(malformed))
                .andExpect(status().isBadRequest());
        }
        var warehouse = login("warehouse", "warehouse123");
        mockMvc.perform(post("/api/master-data/product").session(warehouse).contentType(MediaType.APPLICATION_JSON).content("{}"))
            .andExpect(status().isForbidden());
    }

    @Test
    void manualPostDelegatesToSharedCreateContractAndKeepsLegacyResponseAndDefaults() throws Exception {
        var admin = login("admin", "admin123");
        var suffix = Long.toUnsignedString(System.nanoTime(), 36).toUpperCase();
        var customerCode = "KH-A143-HTTP-" + suffix;
        var unitCode = "DW-A143-HTTP-" + suffix;

        mockMvc.perform(post("/api/master-data/customer")
                .session(admin)
                .contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsBytes(Map.of(
                    "code", customerCode,
                    "name", "A143 HTTP 客户"
                ))))
            .andExpect(status().isCreated())
            .andExpect(jsonPath("$.id").isString())
            .andExpect(jsonPath("$.systemNo").isString())
            .andExpect(jsonPath("$.code").value(customerCode))
            .andExpect(jsonPath("$.name").value("A143 HTTP 客户"));

        assertThat(jdbcTemplate.queryForMap("""
            SELECT customer_level, settlement_method, enabled, audit_status, version
            FROM md_customer
            WHERE code = ?
            """, customerCode))
            .containsEntry("customer_level", "普通客户")
            .containsEntry("settlement_method", "月结")
            .containsEntry("enabled", true)
            .containsEntry("audit_status", "DRAFT")
            .containsEntry("version", 0L);

        mockMvc.perform(post("/api/master-data/unit")
                .session(admin)
                .contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsBytes(Map.of("code", unitCode))))
            .andExpect(status().isCreated())
            .andExpect(jsonPath("$.code").value(unitCode))
            .andExpect(jsonPath("$.name").value(unitCode));

        mockMvc.perform(post("/api/master-data/customer")
                .session(admin)
                .contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsBytes(Map.of(
                    "code", customerCode,
                    "name", "重复客户"
                ))))
            .andExpect(status().isConflict());
        mockMvc.perform(post("/api/master-data/unsupported")
                .session(admin)
                .contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsBytes(Map.of(
                    "code", "UNSUPPORTED",
                    "name", "不支持"
                ))))
            .andExpect(status().isNotFound());
    }

    @Test
    void manualPostStillEnforcesPermissionBeforeCreateServiceWork() throws Exception {
        var warehouse = login("warehouse", "warehouse123");
        var code = "KH-A143-DENY-" + Long.toUnsignedString(System.nanoTime(), 36).toUpperCase();

        mockMvc.perform(post("/api/master-data/customer")
                .session(warehouse)
                .contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsBytes(Map.of("code", code, "name", "无权客户"))))
            .andExpect(status().isForbidden());

        assertThat(jdbcTemplate.queryForObject(
            "SELECT COUNT(*) FROM md_customer WHERE code = ?",
            Long.class,
            code
        )).isZero();
    }

    @Test
    void categoryUsesVersionedPatchAndStaleSaveCannotUndoAudit() throws Exception {
        var admin = login("admin", "admin123");
        var code = "LB-A209-HTTP-" + Long.toUnsignedString(System.nanoTime(), 36).toUpperCase();
        var body = objectMapper.writeValueAsBytes(Map.of("code", code, "name", code));
        mockMvc.perform(post("/api/master-data/productCategory").session(admin)
                .contentType(MediaType.APPLICATION_JSON).content(body))
            .andExpect(status().isCreated())
            .andExpect(jsonPath("$.version").value(0))
            .andExpect(jsonPath("$.auditStatus").value("未审核"));
        mockMvc.perform(get("/api/lists/product-category-list").session(admin).param("keyword", code))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.rows[0].version").value(0));
        mockMvc.perform(put("/api/master-data/productCategory/{code}", code).session(admin)
                .contentType(MediaType.APPLICATION_JSON).content(body))
            .andExpect(status().isMethodNotAllowed());
        mockMvc.perform(post("/api/master-data/productCategory/{code}/audit", code).session(admin))
            .andExpect(status().isOk()).andExpect(jsonPath("$.version").value(1));
        mockMvc.perform(patch("/api/master-data/productCategory/{code}", code).session(admin)
                .contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsBytes(Map.of("version", 0, "changes", Map.of("name", "过期编辑")))))
            .andExpect(status().isConflict());
        assertThat(jdbcTemplate.queryForMap(
            "SELECT name, audit_status, version FROM md_product_category WHERE code = ?", code))
            .containsEntry("name", code).containsEntry("audit_status", "AUDITED").containsEntry("version", 1L);
    }

    @Test
    void auditedProductMaintenanceKeepsRealAuditLogAndRejectsUnauthorizedUpdates() throws Exception {
        var admin = login("admin", "admin123");
        var code = "CP-A209-HTTP-" + Long.toUnsignedString(System.nanoTime(), 36).toUpperCase();
        jdbcTemplate.update("INSERT INTO md_product_name(code, name, audit_status) VALUES (?, ?, 'AUDITED')", code, code);
        mockMvc.perform(post("/api/master-data/product").session(admin)
                .contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsBytes(Map.of("code", code, "name", code, "category", "成品总成", "unit", "只"))))
            .andExpect(status().isCreated());
        mockMvc.perform(post("/api/master-data/product/{code}/audit", code).session(admin))
            .andExpect(status().isOk());
        var version = jdbcTemplate.queryForObject("SELECT version FROM md_product WHERE code = ?", Long.class, code);
        var payload = objectMapper.writeValueAsBytes(Map.of("version", version, "changes", Map.of(
            "purchasePrice", 12.34, "drawingFileName", "a209.pdf", "drawingFileData", com.jdy.erp.masterdata.ProductAttachmentTestFiles.pdfGroup("a209.pdf"))));
        mockMvc.perform(patch("/api/master-data/product/{code}", code)
                .session(login("warehouse", "warehouse123")).contentType(MediaType.APPLICATION_JSON).content(payload))
            .andExpect(status().isForbidden());
        mockMvc.perform(patch("/api/master-data/product/{code}", code)
                .session(admin).contentType(MediaType.APPLICATION_JSON).content(payload))
            .andExpect(status().isOk()).andExpect(jsonPath("$.auditStatus").value("已审核"))
            .andExpect(jsonPath("$.version").value(version + 1));
        var log = jdbcTemplate.queryForMap("""
            SELECT before_state::text AS before_state, after_state::text AS after_state, failure_reason AS reason
            FROM sys_operation_log WHERE action_code = 'PATCH_MASTER_DATA' AND target_no = ?
            ORDER BY operated_at DESC LIMIT 1
            """, code);
        assertThat(objectMapper.readTree(String.valueOf(log.get("before_state"))).path("auditStatus").asText()).isEqualTo("AUDITED");
        assertThat(objectMapper.readTree(String.valueOf(log.get("after_state"))).path("auditStatus").asText()).isEqualTo("AUDITED");
        assertThat(String.valueOf(log.get("reason"))).contains("purchasePrice", "drawingFileData", "version=" + version + "->" + (version + 1))
            .doesNotContain(java.util.Base64.getEncoder().encodeToString(com.jdy.erp.masterdata.ProductAttachmentTestFiles.pdf()), "a209.pdf");
        mockMvc.perform(patch("/api/master-data/product/{code}/status", code).session(admin)
                .contentType(MediaType.APPLICATION_JSON).content(objectMapper.writeValueAsBytes(Map.of("status", "禁用"))))
            .andExpect(status().isOk()).andExpect(jsonPath("$.auditStatus").value("已审核"))
            .andExpect(jsonPath("$.status").value("禁用")).andExpect(jsonPath("$.version").value(version + 2));
    }

    private MockHttpSession login(String username, String password) throws Exception {
        var session = new MockHttpSession();
        mockMvc.perform(post("/api/system/login")
                .session(session)
                .contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsBytes(Map.of(
                    "username", username,
                    "password", password,
                    "accountSetCode", "BLD-TEST"
                ))))
            .andExpect(status().isOk());
        return session;
    }
}
