package com.jdy.erp.sales.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.when;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Stream;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.jdy.erp.system.security.CurrentSessionService;
import com.jdy.erp.system.tenant.TenantContext;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;
import org.springframework.web.server.ResponseStatusException;

@SpringBootTest
@Transactional
class A210SalesCapabilityIntegrationTest {
    @Autowired private JdbcTemplate jdbcTemplate;
    @Autowired private ObjectMapper objectMapper;
    @Autowired private PlatformTransactionManager transactionManager;
    @Autowired private SalesQuoteAppService quotes;
    @Autowired private SalesOrderAppService orders;
    @Autowired private DeliveryNoticeAppService notices;
    @Autowired private SalesOutAppService shipments;
    @MockitoBean private CurrentSessionService currentSessionService;

    private String token;
    private String productId;
    private String productCode;
    private String customerCode;
    private String warehouseCode;

    @BeforeEach
    void bindTenantAndCreateOwnedProduct() {
        var account = jdbcTemplate.queryForMap("""
            SELECT id::text AS id, code, name, COALESCE(schema_name, '') AS "schemaName"
            FROM sys_account_set WHERE code = 'BLD-TEST'
            """);
        var admin = jdbcTemplate.queryForMap("SELECT id::text AS id FROM public.sys_user WHERE username = 'admin'");
        when(currentSessionService.currentUserId()).thenReturn(String.valueOf(admin.get("id")));
        when(currentSessionService.currentUsername()).thenReturn("admin");
        when(currentSessionService.currentDisplayName()).thenReturn("A210 capability test");
        when(currentSessionService.currentRoleCode()).thenReturn("ADMIN");
        when(currentSessionService.currentAccountSetId()).thenReturn(String.valueOf(account.get("id")));
        var request = new MockHttpServletRequest();
        request.getSession(true).setAttribute(CurrentSessionService.SESSION_USERNAME, "admin");
        RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(request));
        TenantContext.setTenant(account);
        token = UUID.randomUUID().toString().replace("-", "").substring(0, 12);
        productCode = "A210-S-" + token;
        productId = jdbcTemplate.queryForObject("""
            INSERT INTO md_product (code, name, spec, unit, product_category_id, unit_id,
                enabled, audit_status, is_sale, is_inventory)
            VALUES (?, 'A210 frozen sales name', 'A210 spec', '件',
                (SELECT id FROM md_product_category WHERE enabled AND audit_status = 'AUDITED' ORDER BY code LIMIT 1),
                (SELECT id FROM md_unit WHERE enabled AND audit_status = 'AUDITED' ORDER BY code LIMIT 1),
                TRUE, 'AUDITED', TRUE, TRUE)
            RETURNING id::text
            """, String.class, productCode);
        customerCode = referenceCode("md_customer");
        warehouseCode = referenceCode("md_warehouse");
    }

    @AfterEach
    void clearContext() {
        TenantContext.clear();
        RequestContextHolder.resetRequestAttributes();
    }

    static Stream<Arguments> capabilityCases() {
        return Stream.of(
            Arguments.of("sales_quote", "is_sale", "可销售"),
            Arguments.of("sales_order", "is_sale", "可销售"),
            Arguments.of("delivery_notice", "is_sale", "可销售"),
            Arguments.of("delivery_notice", "is_inventory", "可库存"),
            Arguments.of("sales_out", "is_sale", "可销售"),
            Arguments.of("sales_out", "is_inventory", "可库存")
        );
    }

    static Stream<Arguments> saveCases() {
        return capabilityCases().flatMap(arguments -> Stream.of(true, false).map(byId -> {
            var values = arguments.get();
            return Arguments.of(values[0], values[1], values[2], byId);
        }));
    }

    @ParameterizedTest
    @MethodSource("saveCases")
    void directUuidAndCodeCannotBypassDraftSave(String table, String flag, String label, boolean byId) {
        var source = "sales_out".equals(table) ? historicalNotice() : null;
        var billNo = save(table, null, true, source);
        jdbcTemplate.update("UPDATE md_product SET " + flag + " = FALSE WHERE id = ?::uuid", productId);
        var before = state(table, billNo);
        rejects(label, () -> save(table, billNo, byId, source));
        assertThat(state(table, billNo)).isEqualTo(before);
    }

    @ParameterizedTest
    @MethodSource("capabilityCases")
    void oldDraftAuditRechecksCurrentFlagsAndRollsBackAllEffects(String table, String flag, String label) {
        var source = "sales_out".equals(table) ? historicalNotice() : null;
        var billNo = save(table, null, true, source);
        jdbcTemplate.update("UPDATE md_product SET " + flag + " = FALSE, name = 'changed current master' WHERE id = ?::uuid", productId);
        var before = state(table, billNo);
        rejects(label, () -> audit(table, billNo));
        assertThat(state(table, billNo)).isEqualTo(before);
        assertThat(jdbcTemplate.queryForObject("SELECT status FROM " + table + " WHERE bill_no = ?", String.class, billNo))
            .isEqualTo("DRAFT");
    }

    @ParameterizedTest
    @ValueSource(strings = {"sales_quote", "sales_order"})
    void commercialDocumentsDoNotRequireInventoryAndKeepSavedSnapshots(String table) {
        jdbcTemplate.update("UPDATE md_product SET is_inventory = FALSE WHERE id = ?::uuid", productId);
        var billNo = save(table, null, true, null);
        jdbcTemplate.update("UPDATE md_product SET name = 'changed current master' WHERE id = ?::uuid", productId);
        audit(table, billNo);
        assertThat(jdbcTemplate.queryForObject("SELECT status FROM " + table + " WHERE bill_no = ?", String.class, billNo))
            .isEqualTo("AUDITED");
        assertThat(jdbcTemplate.queryForObject("SELECT product_name_snapshot FROM " + table + "_line WHERE product_id = ?::uuid", String.class, productId))
            .isEqualTo("A210 frozen sales name");
    }

    private String historicalNotice() {
        var billNo = save("delivery_notice", null, true, null);
        // This fixture represents an existing approved source. The tests exercise rejection
        // before posting, not the delivery reservation workflow covered by its own suite.
        jdbcTemplate.update("UPDATE delivery_notice SET status = 'AUDITED' WHERE bill_no = ?", billNo);
        return billNo;
    }

    private String save(String table, String billNo, boolean byId, String source) {
        var line = new LinkedHashMap<String, Object>();
        line.put(byId ? "productId" : "productCode", byId ? productId : productCode);
        line.put("warehouseCode", warehouseCode);
        line.put("qty", BigDecimal.ONE);
        line.put("unitPrice", new BigDecimal("17.50"));
        line.put("taxRate", new BigDecimal("6"));
        if ("delivery_notice".equals(table)) line.put("sourceLineNo", 1);
        if (source != null) {
            line.put("sourceDeliveryNoticeNo", source);
            line.put("sourceDeliveryLineNo", 1);
        }
        var body = new LinkedHashMap<String, Object>();
        body.put("billNo", billNo);
        body.put("customerCode", customerCode);
        body.put("billDate", LocalDate.now().toString());
        body.put("department", "A210");
        body.put("ownerName", "A210");
        body.put("lines", List.of(line));
        if ("sales_quote".equals(table)) {
            body.put("validUntil", LocalDate.now().plusDays(7).toString());
        }
        var saved = switch (table) {
            case "sales_quote" -> quotes.saveDraft(objectMapper.convertValue(body, SalesQuoteAppService.SalesQuoteDraftRequest.class));
            case "sales_order" -> orders.saveDraft(objectMapper.convertValue(body, SalesOrderAppService.SalesOrderDraftRequest.class));
            case "delivery_notice" -> notices.saveDraft(objectMapper.convertValue(body, DeliveryNoticeAppService.DeliveryNoticeDraftRequest.class));
            case "sales_out" -> shipments.saveDraft(objectMapper.convertValue(body, SalesOutAppService.SalesOutDraftRequest.class));
            default -> throw new IllegalArgumentException(table);
        };
        return String.valueOf(saved.get("billNo"));
    }

    private void audit(String table, String billNo) {
        switch (table) {
            case "sales_quote" -> quotes.audit(billNo);
            case "sales_order" -> orders.audit(billNo);
            case "delivery_notice" -> notices.audit(billNo);
            case "sales_out" -> shipments.audit(billNo);
            default -> throw new IllegalArgumentException(table);
        }
    }

    private void rejects(String capability, Runnable action) {
        // The savepoint isolates capability cases; committed HTTP fixtures separately
        // prove application transaction rollback (this wrapper alone cannot prove it).
        var transaction = new TransactionTemplate(transactionManager);
        transaction.setPropagationBehavior(TransactionDefinition.PROPAGATION_NESTED);
        assertThatThrownBy(() -> transaction.executeWithoutResult(status -> action.run()))
            .isInstanceOfSatisfying(ResponseStatusException.class, error -> {
                assertThat(error.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
                assertThat(error.getReason()).contains(capability);
            });
    }

    private String referenceCode(String table) {
        return jdbcTemplate.queryForObject("SELECT code FROM " + table
            + " WHERE enabled = TRUE AND audit_status = 'AUDITED' ORDER BY code LIMIT 1", String.class);
    }

    private String state(String table, String billNo) {
        var owner = Map.of("sales_quote", "quote_id", "sales_order", "order_id", "delivery_notice", "bill_id", "sales_out", "bill_id").get(table);
        return jdbcTemplate.queryForObject("""
            SELECT jsonb_build_object(
                'header', (SELECT to_jsonb(h) FROM %s h WHERE bill_no = ?),
                'lines', (SELECT COALESCE(jsonb_agg(to_jsonb(l) ORDER BY l.line_no), '[]'::jsonb)
                    FROM %s_line l JOIN %s h ON h.id = l.%s WHERE h.bill_no = ?),
                'stock', (SELECT COALESCE(jsonb_agg(to_jsonb(s) ORDER BY s.id), '[]'::jsonb) FROM inv_stock_balance s WHERE product_id = ?::uuid),
                'txns', (SELECT COALESCE(jsonb_agg(to_jsonb(t) ORDER BY t.id), '[]'::jsonb) FROM inv_stock_txn t WHERE product_id = ?::uuid),
                'logs', (SELECT COALESCE(jsonb_agg(to_jsonb(o) ORDER BY o.id), '[]'::jsonb) FROM sys_operation_log o WHERE target_no = ?)
            )::text
            """.formatted(table, table, table, owner), String.class, billNo, billNo, productId, productId, billNo);
    }
}
