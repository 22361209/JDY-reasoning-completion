package com.jdy.erp.purchase.application;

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
import org.junit.jupiter.api.Test;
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
class A210PurchaseCapabilityIntegrationTest {
    @Autowired private JdbcTemplate jdbcTemplate;
    @Autowired private ObjectMapper objectMapper;
    @Autowired private PlatformTransactionManager transactionManager;
    @Autowired private PurchaseOrderAppService orders;
    @Autowired private PurchaseInAppService receipts;
    @Autowired private PurchaseRequisitionAppService requisitions;
    @Autowired private PurchasePlanAppService plans;
    @MockitoBean private CurrentSessionService currentSessionService;

    private String token;
    private String productId;
    private String productCode;
    private Map<String, Object> supplier;
    private Map<String, Object> warehouse;

    @BeforeEach
    void bindTenantAndCreateOwnedProduct() {
        var account = jdbcTemplate.queryForMap("""
            SELECT id::text AS id, code, name, COALESCE(schema_name, '') AS "schemaName"
            FROM sys_account_set WHERE code = 'BLD-TEST'
            """);
        when(currentSessionService.currentAccountSetId()).thenReturn(String.valueOf(account.get("id")));
        var request = new MockHttpServletRequest();
        request.getSession(true).setAttribute(CurrentSessionService.SESSION_USERNAME, "admin");
        RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(request));
        TenantContext.setTenant(account);
        token = UUID.randomUUID().toString().replace("-", "").substring(0, 12);
        productCode = "A210-P-" + token;
        productId = createProduct(productCode);
        supplier = reference("md_supplier");
        warehouse = reference("md_warehouse");
    }

    @AfterEach
    void clearContext() {
        TenantContext.clear();
        RequestContextHolder.resetRequestAttributes();
    }

    static Stream<Arguments> capabilityCases() {
        return Stream.of(
            Arguments.of("purchase_order", "is_purchase", "可采购"),
            Arguments.of("purchase_in", "is_purchase", "可采购"),
            Arguments.of("purchase_in", "is_inventory", "可库存")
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
        var billNo = save(table, null, true);
        jdbcTemplate.update("UPDATE md_product SET " + flag + " = FALSE WHERE id = ?::uuid", productId);
        var before = documentState(table, billNo);
        rejects(label, () -> save(table, billNo, byId));
        assertThat(documentState(table, billNo)).isEqualTo(before);
    }

    @ParameterizedTest
    @MethodSource("capabilityCases")
    void oldDraftAuditRechecksCurrentFlagsAndRollsBackAllEffects(String table, String flag, String label) {
        var billNo = save(table, null, true);
        jdbcTemplate.update("UPDATE md_product SET " + flag + " = FALSE, name = 'changed current master' WHERE id = ?::uuid", productId);
        var before = documentState(table, billNo);
        rejects(label, () -> {
            if ("purchase_order".equals(table)) orders.audit(billNo);
            else receipts.audit(billNo);
        });
        assertThat(documentState(table, billNo)).isEqualTo(before);
        assertThat(jdbcTemplate.queryForObject("SELECT status FROM " + table + " WHERE bill_no = ?", String.class, billNo))
            .isEqualTo("DRAFT");
    }

    @ParameterizedTest
    @ValueSource(strings = {"save-requisition", "audit-requisition", "push-requisition", "audit-plan", "push-plan"})
    void planningEntryPointsCannotReuseAProductWhosePurchaseCapabilityWasRemoved(String operation) {
        var requisitionNo = seedRequisition();
        String planNo = null;
        if (!operation.equals("save-requisition") && !operation.equals("audit-requisition")) {
            requisitions.audit(requisitionNo);
        }
        if (operation.endsWith("-plan")) {
            requisitions.pushDown(requisitionNo);
            planNo = planNo(requisitionNo);
            if (operation.equals("push-plan")) plans.audit(planNo);
        }
        jdbcTemplate.update("UPDATE md_product SET is_purchase = FALSE WHERE id = ?::uuid", productId);
        var before = planningState(requisitionNo);
        var selectedPlanNo = planNo;
        rejects("可采购", () -> {
            switch (operation) {
                case "save-requisition" -> requisitions.saveDraft(requisitionRequest(requisitionNo));
                case "audit-requisition" -> requisitions.audit(requisitionNo);
                case "push-requisition" -> requisitions.pushDown(requisitionNo);
                case "audit-plan" -> plans.audit(selectedPlanNo);
                case "push-plan" -> plans.pushDownOrder(selectedPlanNo);
                default -> throw new IllegalArgumentException(operation);
            }
        });
        assertThat(planningState(requisitionNo)).isEqualTo(before);
    }

    @Test
    void planningAndOrderingNeedPurchaseNotInventoryAndReverseStillReleasesReservations() {
        jdbcTemplate.update("UPDATE md_product SET is_inventory = FALSE WHERE id = ?::uuid", productId);
        var requisitionNo = seedRequisition();
        requisitions.saveDraft(requisitionRequest(requisitionNo));
        requisitions.audit(requisitionNo);
        requisitions.pushDown(requisitionNo);
        var planNo = planNo(requisitionNo);
        plans.audit(planNo);
        jdbcTemplate.update("UPDATE md_product SET purchase_price = 999, tax_rate = 13, name = 'changed current master' WHERE id = ?::uuid", productId);
        var orderNo = String.valueOf(plans.pushDownOrder(planNo).get("purchaseOrderBillNo"));
        orders.audit(orderNo);
        var orderLine = jdbcTemplate.queryForMap("""
            SELECT unit_price, tax_rate FROM purchase_order_line line
            JOIN purchase_order header ON header.id = line.order_id WHERE header.bill_no = ?
            """, orderNo);
        assertThat((BigDecimal) orderLine.get("unit_price")).isEqualByComparingTo("17.50");
        assertThat((BigDecimal) orderLine.get("tax_rate")).isEqualByComparingTo("6");
        assertThat(jdbcTemplate.queryForObject("SELECT product_name_snapshot FROM purchase_plan_line WHERE product_id = ?::uuid", String.class, productId))
            .isEqualTo("frozen requisition name");
        jdbcTemplate.update("UPDATE md_product SET is_purchase = FALSE WHERE id = ?::uuid", productId);
        orders.reverse(orderNo);
        plans.reverse(planNo);
        assertThat(jdbcTemplate.queryForObject("SELECT ordered_qty FROM purchase_plan_line WHERE product_id = ?::uuid", BigDecimal.class, productId))
            .isEqualByComparingTo(BigDecimal.ZERO);
        assertThat(jdbcTemplate.queryForObject("SELECT planned_qty FROM purchase_requisition_line WHERE product_id = ?::uuid", BigDecimal.class, productId))
            .isEqualByComparingTo(BigDecimal.ZERO);
    }

    @Test
    void requisitionSaveCanRemoveAnIneligibleLineWithoutRewritingRetainedSnapshots() {
        var requisitionNo = seedRequisition();
        var unwantedId = createProduct("A210-REMOVED-" + token);
        jdbcTemplate.update("UPDATE md_product SET is_purchase = FALSE WHERE id = ?::uuid", unwantedId);
        jdbcTemplate.update("""
            INSERT INTO purchase_requisition_line (requisition_id, line_no, product_id, qty)
            SELECT id, 2, ?::uuid, 1 FROM purchase_requisition WHERE bill_no = ?
            """, unwantedId, requisitionNo);
        requisitions.saveDraft(requisitionRequest(requisitionNo));
        assertThat(jdbcTemplate.queryForObject("SELECT count(*) FROM purchase_requisition_line WHERE product_id = ?::uuid", Integer.class, unwantedId)).isZero();
        assertThat(jdbcTemplate.queryForObject("SELECT product_name_snapshot FROM purchase_requisition_line WHERE product_id = ?::uuid", String.class, productId))
            .isEqualTo("frozen requisition name");
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void generatedRequisitionChecksCurrentCapabilityAndKeepsSourceSnapshot(boolean allowed) {
        var parentId = createProduct("A210-PARENT-" + token);
        jdbcTemplate.update("UPDATE md_product SET is_produce = TRUE WHERE id = ?::uuid", parentId);
        var bomCode = "A210-BOM-" + token;
        var bomId = jdbcTemplate.queryForObject("INSERT INTO prod_bom (code, product_id) VALUES (?, ?::uuid) RETURNING id::text", String.class, bomCode, parentId);
        var bomLineId = jdbcTemplate.queryForObject("""
            INSERT INTO prod_bom_line (bom_id, line_no, material_id, qty)
            VALUES (?::uuid, 1, ?::uuid, 1) RETURNING id::text
            """, String.class, bomId, productId);
        var productionNo = "A210-PRODUCTION-" + token;
        var productionId = jdbcTemplate.queryForObject("""
            INSERT INTO production_plan (bill_no, bom_id, product_id, warehouse_id, planned_qty)
            VALUES (?, ?::uuid, ?::uuid, ?::uuid, 1) RETURNING id::text
            """, String.class, productionNo, bomId, parentId, warehouse.get("id"));
        var productionLineId = jdbcTemplate.queryForObject("""
            INSERT INTO production_plan_line (plan_id, line_no, bom_id, product_id,
                product_code_snapshot, product_name_snapshot, warehouse_id, bom_code_snapshot, bom_version_no, planned_qty)
            VALUES (?::uuid, 1, ?::uuid, ?::uuid, ?, 'A210 parent', ?::uuid, ?, 1, 1) RETURNING id::text
            """, String.class, productionId, bomId, parentId, "A210-PARENT-" + token, warehouse.get("id"), bomCode);
        var generated = new PurchaseRequisitionAppService.GeneratedLine(
            productionLineId, 1, null, 0, bomLineId, bomCode, 1, 1, "1",
            productId, productCode, "frozen source name", "frozen spec", "件",
            BigDecimal.ONE, BigDecimal.TEN, String.valueOf(warehouse.get("id")),
            String.valueOf(supplier.get("id")), String.valueOf(supplier.get("code")), String.valueOf(supplier.get("name")),
            BigDecimal.ONE, LocalDate.now().plusDays(7), "A210");
        jdbcTemplate.update("UPDATE md_product SET is_purchase = ?, name = 'changed current master' WHERE id = ?::uuid", allowed, productId);
        if (allowed) {
            var created = requisitions.createFromProductionPlan(productionId, productionNo, List.of(generated));
            assertThat(created.get("status")).isEqualTo("DRAFT");
            assertThat(jdbcTemplate.queryForObject("SELECT product_name_snapshot FROM purchase_requisition_line WHERE product_id = ?::uuid", String.class, productId))
                .isEqualTo("frozen source name");
        } else {
            rejects("可采购", () -> requisitions.createFromProductionPlan(productionId, productionNo, List.of(generated)));
            assertThat(jdbcTemplate.queryForObject("SELECT count(*) FROM purchase_requisition WHERE source_plan_id = ?::uuid", Integer.class, productionId)).isZero();
            assertThat(jdbcTemplate.queryForObject("SELECT count(*) FROM purchase_requisition_line WHERE product_id = ?::uuid", Integer.class, productId)).isZero();
        }
    }

    private String createProduct(String code) {
        return jdbcTemplate.queryForObject("""
            INSERT INTO md_product (code, name, spec, unit, product_category_id, unit_id,
                enabled, audit_status, is_purchase, is_inventory, purchase_price, tax_rate)
            VALUES (?, 'A210 frozen purchase name', 'A210 spec', '件',
                (SELECT id FROM md_product_category WHERE enabled AND audit_status = 'AUDITED' ORDER BY code LIMIT 1),
                (SELECT id FROM md_unit WHERE enabled AND audit_status = 'AUDITED' ORDER BY code LIMIT 1),
                TRUE, 'AUDITED', TRUE, TRUE, 17.50, 6) RETURNING id::text
            """, String.class, code);
    }

    private Map<String, Object> reference(String table) {
        return jdbcTemplate.queryForMap("SELECT id::text AS id, code, name FROM " + table
            + " WHERE enabled = TRUE AND audit_status = 'AUDITED' ORDER BY code LIMIT 1");
    }

    private String save(String table, String billNo, boolean byId) {
        var line = new LinkedHashMap<String, Object>();
        line.put(byId ? "productId" : "productCode", byId ? productId : productCode);
        line.put("warehouseCode", warehouse.get("code"));
        line.put("qty", BigDecimal.ONE);
        line.put("unitPrice", new BigDecimal("17.50"));
        line.put("taxRate", new BigDecimal("6"));
        var body = new LinkedHashMap<String, Object>(Map.of("supplierCode", supplier.get("code"),
            "billDate", LocalDate.now().toString(), "department", "A210", "ownerName", "A210", "currency", "CNY", "lines", List.of(line)));
        body.put("billNo", billNo);
        var saved = "purchase_order".equals(table)
            ? orders.saveDraft(objectMapper.convertValue(body, PurchaseOrderAppService.PurchaseOrderDraftRequest.class))
            : receipts.saveDraft(objectMapper.convertValue(body, PurchaseInAppService.PurchaseInDraftRequest.class));
        return String.valueOf(saved.get("billNo"));
    }

    private String seedRequisition() {
        var billNo = "A210-REQ-" + token;
        var id = jdbcTemplate.queryForObject("""
            INSERT INTO purchase_requisition (bill_no, supplier_id, supplier_code_snapshot, supplier_name_snapshot, status, owner_name)
            VALUES (?, ?::uuid, ?, ?, 'DRAFT', ?) RETURNING id::text
            """, String.class, billNo, supplier.get("id"), supplier.get("code"), supplier.get("name"), "A210-" + token);
        jdbcTemplate.update("""
            INSERT INTO purchase_requisition_line (requisition_id, line_no, product_id,
                product_code_snapshot, product_name_snapshot, product_spec_snapshot, product_unit_snapshot,
                warehouse_id, supplier_id, supplier_code_snapshot, supplier_name_snapshot, qty)
            VALUES (?::uuid, 1, ?::uuid, ?, 'frozen requisition name', 'frozen spec', '件', ?::uuid, ?::uuid, ?, ?, 2)
            """, id, productId, productCode, warehouse.get("id"), supplier.get("id"), supplier.get("code"), supplier.get("name"));
        return billNo;
    }

    private PurchaseRequisitionAppService.PurchaseRequisitionDraftRequest requisitionRequest(String billNo) {
        var row = jdbcTemplate.queryForMap("""
            SELECT header.version, line.id::text AS id FROM purchase_requisition header
            JOIN purchase_requisition_line line ON line.requisition_id = header.id
            WHERE header.bill_no = ? AND line.line_no = 1
            """, billNo);
        return new PurchaseRequisitionAppService.PurchaseRequisitionDraftRequest(billNo, ((Number) row.get("version")).longValue(),
            List.of(new PurchaseRequisitionAppService.PurchaseRequisitionLineDraftRequest(String.valueOf(row.get("id")), new BigDecimal("2"), String.valueOf(supplier.get("code")))));
    }

    private String planNo(String requisitionNo) {
        return jdbcTemplate.queryForObject("SELECT bill_no FROM purchase_plan WHERE source_requisition_no = ?", String.class, requisitionNo);
    }

    private void rejects(String capability, Runnable action) {
        var transaction = new TransactionTemplate(transactionManager);
        transaction.setPropagationBehavior(TransactionDefinition.PROPAGATION_NESTED);
        assertThatThrownBy(() -> transaction.executeWithoutResult(status -> action.run()))
            .isInstanceOfSatisfying(ResponseStatusException.class, error -> {
                assertThat(error.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
                assertThat(error.getReason()).contains(capability);
            });
    }

    private String documentState(String table, String billNo) {
        var owner = "purchase_order".equals(table) ? "order_id" : "bill_id";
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

    private String planningState(String requisitionNo) {
        return jdbcTemplate.queryForObject("""
            WITH requisition AS (SELECT * FROM purchase_requisition WHERE bill_no = ?),
            plan AS (SELECT * FROM purchase_plan WHERE source_requisition_id IN (SELECT id FROM requisition)),
            purchase_orders AS (SELECT * FROM purchase_order WHERE owner_name = ? OR id IN
                (SELECT order_id FROM purchase_order_line WHERE product_id = ?::uuid))
            SELECT jsonb_build_object(
                'requisition', (SELECT to_jsonb(r) FROM requisition r),
                'requisitionLines', (SELECT jsonb_agg(to_jsonb(l) ORDER BY l.line_no) FROM purchase_requisition_line l WHERE requisition_id IN (SELECT id FROM requisition)),
                'plans', (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM plan p),
                'planLines', (SELECT jsonb_agg(to_jsonb(l) ORDER BY l.id) FROM purchase_plan_line l WHERE plan_id IN (SELECT id FROM plan)),
                'orders', (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM purchase_orders p),
                'orderLines', (SELECT jsonb_agg(to_jsonb(l) ORDER BY l.id) FROM purchase_order_line l WHERE order_id IN (SELECT id FROM purchase_orders)),
                'numbering', (SELECT jsonb_agg(to_jsonb(n) ORDER BY n.id) FROM document_number_sequence n
                    WHERE document_type IN ('purchaseOrder', 'purchasePlan')),
                'logs', (SELECT jsonb_agg(to_jsonb(o) ORDER BY o.id) FROM sys_operation_log o WHERE target_id IN
                    (SELECT id FROM requisition UNION SELECT id FROM plan UNION SELECT id FROM purchase_orders))
            )::text
            """, String.class, requisitionNo, "A210-" + token, productId);
    }
}
