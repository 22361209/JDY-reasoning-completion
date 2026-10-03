package com.jdy.erp.shared.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

import com.jdy.erp.shared.application.ProductSnapshotService.Capability;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.IllegalTransactionStateException;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;

@SpringBootTest
class ProductCapabilityIntegrationTest {
    @Autowired JdbcTemplate jdbc;
    @Autowired ProductSnapshotService products;
    @Autowired PlatformTransactionManager transactions;
    private final List<String> ids = new ArrayList<>();

    @AfterEach
    void cleanup() {
        for (var id : ids) jdbc.update("DELETE FROM md_product WHERE id=?::uuid", id);
    }

    @Test
    void eachCapabilityRejectsIdAndCodeWhileLegacyReferencesAndOtherCapabilitiesRemainValid() {
        var columns = List.of("is_purchase", "is_sale", "is_inventory", "is_produce", "is_subcontract");
        for (var index = 0; index < columns.size(); index++) {
            var product = product();
            jdbc.update("UPDATE md_product SET " + columns.get(index) + "=FALSE WHERE id=?::uuid", product.id());
            var denied = Capability.values()[index];
            for (var byId : List.of(true, false)) {
                assertThatThrownBy(() -> tx().execute(status -> products.resolveForReference(
                    byId ? product.id() : null, byId ? null : product.code(), "测试物料", denied)))
                    .isInstanceOf(ResponseStatusException.class).hasMessageContaining("不能用于此业务");
            }
            tx().executeWithoutResult(status -> {
                assertThat(products.resolveForReference(product.id(), null, "来源物料").id()).isEqualTo(product.id());
                for (var allowed : Capability.values()) if (allowed != denied) {
                    assertThat(products.resolveForReference(null, product.code(), "其他业务", allowed).id()).isEqualTo(product.id());
                }
            });
            assertThat(products.resolve(product.id(), null, "历史读取").code()).isEqualTo(product.code());
        }
    }

    @Test
    void combinedCapabilityAndLifecycleCannotBeBypassedAndTransactionIsMandatory() {
        var product = product();
        assertThatThrownBy(() -> products.resolveForReference(product.id(), null, "商品", Capability.SALE))
            .isInstanceOf(IllegalTransactionStateException.class);
        jdbc.update("UPDATE md_product SET is_inventory=FALSE WHERE id=?::uuid", product.id());
        assertThatThrownBy(() -> tx().execute(status -> products.resolveForReference(product.id(), null, "出库", Capability.SALE, Capability.INVENTORY)))
            .isInstanceOf(ResponseStatusException.class).hasMessageContaining("可库存");
        for (var state : List.of("enabled=FALSE", "enabled=TRUE,audit_status='DRAFT'")) {
            jdbc.update("UPDATE md_product SET " + state + " WHERE id=?::uuid", product.id());
            assertThatThrownBy(() -> tx().execute(status -> products.resolveForReference(product.id(), null, "商品", Capability.SALE)))
                .isInstanceOf(ResponseStatusException.class).hasMessageContaining("不存在、未审核或已禁用");
        }
    }

    @Test
    void capabilityReferencePreventsConcurrentNonKeyFlagChangeUntilTransactionEnds() throws Exception {
        var product = product();
        var locked = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        var mutationStarted = new CountDownLatch(1);
        try (var executor = Executors.newFixedThreadPool(2)) {
            var reference = executor.submit(() -> tx().execute(status -> {
                products.resolveForReference(product.id(), null, "商品", Capability.SALE);
                locked.countDown(); await(release); return true;
            }));
            assertThat(locked.await(10, TimeUnit.SECONDS)).isTrue();
            var mutation = executor.submit(() -> {
                mutationStarted.countDown();
                return jdbc.update("UPDATE md_product SET is_sale=FALSE WHERE id=?::uuid", product.id());
            });
            assertThat(mutationStarted.await(10, TimeUnit.SECONDS)).isTrue();
            try {
                assertThatThrownBy(() -> mutation.get(200, TimeUnit.MILLISECONDS)).isInstanceOf(TimeoutException.class);
            } finally { release.countDown(); }
            assertThat(reference.get(10, TimeUnit.SECONDS)).isTrue();
            assertThat(mutation.get(10, TimeUnit.SECONDS)).isOne();
        } finally { release.countDown(); }
        assertThatThrownBy(() -> tx().execute(status -> products.resolveForReference(product.id(), null, "商品", Capability.SALE)))
            .isInstanceOf(ResponseStatusException.class).hasMessageContaining("可销售");
    }

    @Test
    void referenceWaitingForCommittedFlagChangeRechecksCurrentValue() throws Exception {
        var product = product();
        var changed = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        var referenceStarted = new CountDownLatch(1);
        try (var executor = Executors.newFixedThreadPool(2)) {
            var mutation = executor.submit(() -> tx().execute(status -> {
                jdbc.update("UPDATE md_product SET is_purchase=FALSE WHERE id=?::uuid", product.id());
                changed.countDown(); await(release); return true;
            }));
            assertThat(changed.await(10, TimeUnit.SECONDS)).isTrue();
            var reference = executor.submit(() -> {
                referenceStarted.countDown();
                return tx().execute(status -> products.resolveForReference(product.id(), null, "商品", Capability.PURCHASE));
            });
            assertThat(referenceStarted.await(10, TimeUnit.SECONDS)).isTrue();
            try {
                assertThatThrownBy(() -> reference.get(200, TimeUnit.MILLISECONDS)).isInstanceOf(TimeoutException.class);
            } finally { release.countDown(); }
            assertThat(mutation.get(10, TimeUnit.SECONDS)).isTrue();
            assertThatThrownBy(() -> reference.get(10, TimeUnit.SECONDS)).hasCauseInstanceOf(ResponseStatusException.class);
        } finally { release.countDown(); }
    }

    private TransactionTemplate tx() { return new TransactionTemplate(transactions); }
    private Product product() {
        var code = "A210-CAP-" + UUID.randomUUID().toString().substring(0, 12);
        var id = jdbc.queryForObject("""
            INSERT INTO md_product(code,name,unit,unit_id,product_category_id,enabled,audit_status,is_purchase,is_sale,is_inventory,is_produce,is_subcontract)
            VALUES (?,?,'件',
                (SELECT id FROM md_unit WHERE enabled AND audit_status='AUDITED' ORDER BY code LIMIT 1),
                (SELECT id FROM md_product_category WHERE enabled AND audit_status='AUDITED' ORDER BY code LIMIT 1),
                TRUE,'AUDITED',TRUE,TRUE,TRUE,TRUE,TRUE) RETURNING id::text
            """, String.class, code, code);
        ids.add(id); return new Product(id, code);
    }
    private void await(CountDownLatch latch) {
        try { assertThat(latch.await(10, TimeUnit.SECONDS)).isTrue(); }
        catch (InterruptedException error) { Thread.currentThread().interrupt(); throw new AssertionError(error); }
    }
    private record Product(String id, String code) {}
}
