package com.jdy.erp.masterdata.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.jdy.erp.masterdata.api.MasterDataController;
import com.jdy.erp.shared.application.ProductSnapshotService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;

@SpringBootTest
class A209MasterMaintenanceConcurrencyIntegrationTest {
    @Autowired
    private MasterDataPatchService service;

    @Autowired
    private MasterDataController controller;

    @Autowired
    private ProductSnapshotService productSnapshotService;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @Autowired
    private ObjectMapper objectMapper;

    @Autowired
    private PlatformTransactionManager transactionManager;

    private final List<String> productCodes = new ArrayList<>();
    private final List<String> categoryCodes = new ArrayList<>();

    @AfterEach
    void cleanup() {
        for (var code : productCodes) {
            jdbcTemplate.update("DELETE FROM prod_bom WHERE code = ?", "BOM-" + code);
            jdbcTemplate.update("DELETE FROM md_product WHERE code = ?", code);
            jdbcTemplate.update("DELETE FROM md_product_name WHERE code = ?", code);
            jdbcTemplate.update("DELETE FROM sys_operation_log WHERE target_no = ? AND target_type IN ('md_product', 'md_product_name')", code);
        }
        for (var code : categoryCodes) {
            jdbcTemplate.update("DELETE FROM md_product_category WHERE code = ?", code);
            jdbcTemplate.update("DELETE FROM sys_operation_log WHERE target_no = ? AND target_type = 'md_product_category'", code);
        }
    }

    @Test
    void sameProductConcurrentMaintenanceSerializesAndRejectsTheSecondStaleVersion() throws Exception {
        var product = createAuditedProduct();
        var applied = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        var secondStarted = new CountDownLatch(1);
        try (var executor = Executors.newFixedThreadPool(2)) {
            try {
                var first = executor.submit(() -> new TransactionTemplate(transactionManager).execute(status -> {
                    var result = service.patch("product", product.code(), product.version(), Map.of(
                        "purchasePrice", objectMapper.valueToTree(10)
                    ));
                    applied.countDown();
                    await(release);
                    return result.version();
                }));
                assertThat(applied.await(10, TimeUnit.SECONDS)).isTrue();
                var second = executor.submit(() -> {
                    secondStarted.countDown();
                    return patchStatus("product", product.code(), product.version(), "purchasePrice", 20);
                });
                assertThat(secondStarted.await(10, TimeUnit.SECONDS)).isTrue();
                assertThatThrownBy(() -> second.get(250, TimeUnit.MILLISECONDS)).isInstanceOf(TimeoutException.class);
                release.countDown();
                assertThat(first.get(10, TimeUnit.SECONDS)).isEqualTo(product.version() + 1);
                assertThat(second.get(10, TimeUnit.SECONDS)).isEqualTo("HTTP_409");
            } finally {
                release.countDown();
            }
        }
        var current = jdbcTemplate.queryForMap("SELECT version, audit_status, purchase_price FROM md_product WHERE code = ?", product.code());
        assertThat(current).containsEntry("version", product.version() + 1).containsEntry("audit_status", "AUDITED");
        assertThat((java.math.BigDecimal) current.get("purchase_price")).isEqualByComparingTo("10");
    }

    @Test
    void referenceTransactionFinishesBeforeMaintenanceAndItsBomRemainsUnchanged() throws Exception {
        var product = createAuditedProduct();
        var referenceLocked = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        var maintenanceStarted = new CountDownLatch(1);
        try (var executor = Executors.newFixedThreadPool(2)) {
            try {
                var reference = executor.submit(() -> new TransactionTemplate(transactionManager).execute(status -> {
                    var snapshot = productSnapshotService.resolveForReference(null, product.code(), "物料");
                    referenceLocked.countDown();
                    await(release);
                    jdbcTemplate.update("""
                        INSERT INTO prod_bom (code, product_id, qty, enabled, is_current, audit_status)
                        VALUES (?, ?::uuid, 1, FALSE, FALSE, 'AUDITED')
                        """, "BOM-" + product.code(), snapshot.id());
                    return jdbcTemplate.queryForMap("SELECT * FROM prod_bom WHERE code = ?", "BOM-" + product.code());
                }));
                assertThat(referenceLocked.await(10, TimeUnit.SECONDS)).isTrue();
                var maintenance = executor.submit(() -> {
                    maintenanceStarted.countDown();
                    return service.patch("product", product.code(), product.version(), Map.of(
                        "purchasePrice", objectMapper.valueToTree(18),
                        "defaultWarehouseCode", objectMapper.valueToTree("CK-002")
                    ));
                });
                assertThat(maintenanceStarted.await(10, TimeUnit.SECONDS)).isTrue();
                assertThatThrownBy(() -> maintenance.get(250, TimeUnit.MILLISECONDS)).isInstanceOf(TimeoutException.class);
                release.countDown();
                var frozenBom = reference.get(10, TimeUnit.SECONDS);
                var result = maintenance.get(10, TimeUnit.SECONDS);
                assertThat(result.auditStatus()).isEqualTo("AUDITED");
                assertThat(result.version()).isEqualTo(product.version() + 1);
                assertThat(jdbcTemplate.queryForMap("SELECT * FROM prod_bom WHERE code = ?", "BOM-" + product.code())).isEqualTo(frozenBom);
            } finally {
                release.countDown();
            }
        }
    }

    @Test
    void categoryAuditAndReferenceWinAgainstTheWaitingDraftSave() throws Exception {
        var code = "CAT-A209-LOCK-" + suffix();
        categoryCodes.add(code);
        controller.create("productCategory", Map.of("code", code, "name", code, "remark", "原备注"));
        var productCode = "CP-A209-CAT-" + suffix();
        productCodes.add(productCode);
        controller.create("productName", Map.of("code", productCode, "name", productCode));
        controller.audit("productName", productCode);
        var audited = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        var saveStarted = new CountDownLatch(1);
        try (var executor = Executors.newFixedThreadPool(2)) {
            try {
                var auditAndReference = executor.submit(() -> new TransactionTemplate(transactionManager).execute(status -> {
                    controller.audit("productCategory", code);
                    controller.create("product", Map.of("code", productCode, "name", productCode, "category", code, "unit", "只"));
                    audited.countDown();
                    await(release);
                    return "COMMITTED";
                }));
                assertThat(audited.await(10, TimeUnit.SECONDS)).isTrue();
                var save = executor.submit(() -> {
                    saveStarted.countDown();
                    return patchStatus("productCategory", code, 0, "remark", "不应写入");
                });
                assertThat(saveStarted.await(10, TimeUnit.SECONDS)).isTrue();
                assertThatThrownBy(() -> save.get(250, TimeUnit.MILLISECONDS)).isInstanceOf(TimeoutException.class);
                release.countDown();
                assertThat(auditAndReference.get(10, TimeUnit.SECONDS)).isEqualTo("COMMITTED");
                assertThat(save.get(10, TimeUnit.SECONDS)).isEqualTo("HTTP_409");
            } finally {
                release.countDown();
            }
        }
        assertThat(jdbcTemplate.queryForMap("SELECT version, audit_status, remark FROM md_product_category WHERE code = ?", code))
            .containsEntry("version", 1L).containsEntry("audit_status", "AUDITED").containsEntry("remark", "原备注");
        assertThat(jdbcTemplate.queryForObject("""
            SELECT count(*) FROM md_product product
            JOIN md_product_category category ON category.id = product.product_category_id
            WHERE product.code = ? AND category.code = ?
            """, Integer.class, productCode, code)).isOne();
    }

    private ProductFixture createAuditedProduct() {
        var code = "CP-A209-LOCK-" + suffix();
        productCodes.add(code);
        controller.create("productName", Map.of("code", code, "name", code));
        controller.audit("productName", code);
        controller.create("product", Map.of(
            "code", code, "name", code, "category", "成品总成", "unit", "只", "defaultWarehouseCode", "CK-001"
        ));
        controller.audit("product", code);
        return new ProductFixture(code, jdbcTemplate.queryForObject("SELECT version FROM md_product WHERE code = ?", Long.class, code));
    }

    private String patchStatus(String type, String code, long version, String field, Object value) {
        try {
            service.patch(type, code, version, Map.of(field, objectMapper.valueToTree(value)));
            return "SAVED";
        } catch (ResponseStatusException exception) {
            return "HTTP_" + exception.getStatusCode().value();
        }
    }

    private void await(CountDownLatch latch) {
        try {
            if (!latch.await(10, TimeUnit.SECONDS)) {
                throw new AssertionError("A209 并发测试闸门等待超时");
            }
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            throw new AssertionError("A209 并发测试被中断", exception);
        }
    }

    private String suffix() {
        return Long.toUnsignedString(System.nanoTime(), 36).toUpperCase();
    }

    private record ProductFixture(String code, long version) {
    }
}
