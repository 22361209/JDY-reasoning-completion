package com.jdy.erp.system.security;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.request;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.jdy.erp.system.tenant.TenantContext;
import com.jdy.erp.system.tenant.TenantDataSourceRegistry;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Stream;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.api.parallel.Execution;
import org.junit.jupiter.api.parallel.ExecutionMode;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.beans.factory.config.BeanFactoryPostProcessor;
import org.springframework.beans.factory.support.BeanDefinitionRegistry;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.autoconfigure.web.servlet.MockMvcPrint;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.server.ResponseStatusException;

/**
 * Nineteen instances: thirteen independent module contracts and six cross-entry contracts.
 * Complete MVC dispatch, real login/session validation, permission SQL, policy and tenant JDBC;
 * no controller/service/permission mocks. MockHttpSession intentionally does not test TCP,
 * browser cookies, Redis session transport, or every one of the separate 180 registered routes.
 * Allowed missing-document requests prove entry into business validation, NOT a successful
 * business operation. A separate sales-order flow exercises actual C/A/V/D effects.
 * Only the explicitly isolated A220 root database and UUID-owned tenants/identities are used.
 */
@SpringBootTest(properties = {
    "spring.autoconfigure.exclude=org.springframework.boot.autoconfigure.session.SessionAutoConfiguration",
    "spring.flyway.enabled=false"
})
@AutoConfigureMockMvc(print = MockMvcPrint.NONE, printOnlyOnFailure = false)
@ActiveProfiles("test")
@EnabledIfEnvironmentVariable(named = "JDY_MIGRATION_TEST_ISOLATED", matches = "true")
@Execution(ExecutionMode.SAME_THREAD)
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
@Import(A220RegisteredHttpPermissionIntegrationTest.NoUnrelatedJobs.class)
class A220RegisteredHttpPermissionIntegrationTest {
    // Frozen from the business route contract, never generated from runtime annotations/policy.
    private record Module(String group, String type, String table, String route, String create, int absentWrite) {
        @Override public String toString() { return group; }
    }
    private static Stream<Module> modules() {
        return Stream.of(
            new Module("sales.order", "salesOrder", "sales_order", "/api/sales-orders", "/api/sales-orders/draft", 409),
            new Module("sales.out", "salesOut", "sales_out", "/api/sales-outs", "/api/sales-outs/draft", 409),
            new Module("purchase.order", "purchaseOrder", "purchase_order", "/api/purchase-orders", "/api/purchase-orders/draft", 409),
            new Module("purchase.in", "purchaseIn", "purchase_in", "/api/purchase-ins", "/api/purchase-ins/draft", 404),
            new Module("purchase.return", "purchaseReturn", "purchase_return", "/api/purchase-returns", "/api/purchase-returns/draft", 404),
            new Module("production.task", "productionTask", "production_task", "/api/production/tasks", "/api/production/tasks", 409),
            new Module("production.document", "materialIssue", "production_material_issue", "/api/production/material-issues", "/api/production/material-issues/draft", 409),
            new Module("inventory.other_stock_in", "otherStockIn", "other_stock_in", "/api/other-stock-ins", "/api/other-stock-ins/draft", 409),
            new Module("inventory.other_stock_out", "otherStockOut", "other_stock_out", "/api/other-stock-outs", "/api/other-stock-outs/draft", 409),
            new Module("inventory.stock_transfer", "stockTransfer", "stock_transfer", "/api/stock-transfers", "/api/stock-transfers/draft", 409),
            new Module("inventory.stock_count", "stockCount", "stock_count", "/api/stock-counts", "/api/stock-counts/draft", 404),
            new Module("inventory.stock_count_gain", "stockCountGain", "stock_count_gain", "/api/stock-count-gains", "/api/stock-count-gains/draft", 404),
            new Module("inventory.stock_count_loss", "stockCountLoss", "stock_count_loss", "/api/stock-count-losses", "/api/stock-count-losses/draft", 404));
    }

    @DynamicPropertySource
    static void isolatedProperties(DynamicPropertyRegistry properties) {
        // Executed before any application DataSource is constructed; no permissive defaults.
        var url = System.getenv("JDY_DB_URL");
        var username = System.getenv("JDY_DB_USERNAME");
        var password = System.getenv("JDY_DB_PASSWORD");
        if (!"true".equals(System.getenv("JDY_MIGRATION_TEST_ISOLATED")) || url == null
            || !url.matches("jdbc:postgresql://127\\.0\\.0\\.1:25432/jdy_a196_a220_[a-f0-9]{16}")
            || username == null || username.isBlank() || password == null || password.isBlank()) {
            throw new IllegalStateException("A220 HTTP test requires its explicitly owned isolated PostgreSQL instance");
        }
        properties.add("spring.datasource.url", () -> url);
        properties.add("spring.datasource.username", () -> username);
        properties.add("spring.datasource.password", () -> password);
        properties.add("spring.data.redis.host", () -> "127.0.0.1");
        properties.add("spring.data.redis.port", () -> 26379);
        properties.add("jdy.security.password-reset.redis-host", () -> "127.0.0.1");
        properties.add("jdy.security.password-reset.redis-port", () -> 26379);
    }

    @TestConfiguration(proxyBeanMethods = false)
    static class NoUnrelatedJobs {
        // No scheduled cleanup/retry job may mutate unrelated fixtures while this context exists.
        // This changes scheduling only; all request-side security/application beans remain real.
        @Bean static BeanFactoryPostProcessor disableScheduledJobsForOwnedHttpFixture() {
            return factory -> {
                var name = "org.springframework.context.annotation.internalScheduledAnnotationProcessor";
                if (factory instanceof BeanDefinitionRegistry registry && registry.containsBeanDefinition(name)) {
                    registry.removeBeanDefinition(name);
                }
            };
        }
    }

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired PasswordHashService passwordHashes;
    @Autowired TenantDataSourceRegistry tenantPools;
    @Autowired @Qualifier("platformJdbcTemplate") JdbcTemplate db;
    private final List<Tenant> tenants = new ArrayList<>();
    private final List<Identity> identities = new ArrayList<>();
    private final List<MockHttpSession> sessions = new ArrayList<>();
    private Tenant tenant;
    private Identity actor;
    private MockHttpSession session;

    @BeforeEach
    void ownFixture() throws Exception {
        TenantContext.clear();
        assertThat(db.queryForObject("SELECT current_database()", String.class))
            .matches("jdy_a196_a220_[a-f0-9]{16}");
        assertThat(db.queryForObject("SELECT count(*) FROM public.flyway_schema_history WHERE version='131' AND success", Integer.class))
            .as("root must apply V131 before this class; HTTP tests do not migrate").isEqualTo(1);
        tenant = createTenant();
        actor = createIdentity(tenant);
        session = login(actor, tenant);
        grants(actor, Set.of("inventory.stock_count.read", "inventory.stock_count.create"));
        var stock = tree(call(session, "GET", "/api/stock-counts/book-quantity?productCode=" + tenant.productCode
            + "&warehouseCode=" + tenant.warehouseCode, null, 200));
        assertThat(stock.path("bookQuantity").decimalValue().intValueExact()).as("inventory sentinel visible in actual tenant scope").isEqualTo(10);
        grants(actor, Set.of());
    }

    @ParameterizedTest(name = "registered HTTP action separation: {0}")
    @MethodSource("modules")
    void thirteenGroupsRequireReadAndOnlyTheSelectedWriteAction(Module module) throws Exception {
        var bill = seedHeader(tenant, module.table(), "DRAFT", "matrix");
        var missing = "A220_ABSENT_" + UUID.randomUUID().toString().replace("-", "");
        var before = businessSnapshot(tenant);
        for (var profile : List.of(Set.<String>of(), Set.of("read"), Set.of("read", "create"),
            Set.of("read", "audit"), Set.of("read", "reverse"), Set.of("read", "delete"),
            Set.of("create", "audit", "reverse", "delete"))) {
            grantActions(actor, module.group(), profile);
            boolean read = profile.contains("read");
            var present = call(session, "GET", module.route() + "/" + bill, null, read ? 200 : 403);
            if (read) assertThat(present.getResponse().getContentAsString()).contains(bill);
            call(session, "GET", module.route() + "/" + missing, null, read ? 404 : 403);
            for (var action : List.of("create", "audit", "reverse", "delete")) {
                boolean allowed = read && profile.contains(action);
                if (action.equals("create")) {
                    // Valid JSON with a deliberate business input error, not malformed JSON/binding.
                    var result = call(session, "POST", module.create(), invalidDraft(module, bill), allowed ? 400 : 403);
                    if (allowed) {
                        assertBusinessFailure(result, 400);
                        if (Set.of("stockCount", "stockCountGain", "stockCountLoss").contains(module.type())) {
                            assertThat(((ResponseStatusException) result.getResolvedException()).getReason())
                                .isEqualTo("单据身份必须是完整 UUID");
                        }
                    }
                } else {
                    for (var key : List.of(bill, missing)) {
                        if (allowed && key.equals(bill)) continue; // positive effects have a separate fixture below
                        var path = action.equals("delete")
                            ? "/api/document-lifecycle/" + module.type() + "/" + key + "/void"
                            : module.route() + "/" + key + "/" + action;
                        var body = action.equals("delete") ? Map.of("reason", "A220 owned absent bill", "password", actor.password()) : null;
                        // voidBill calls downstreamImpact before its draft-state transition; an absent header is 404.
                        var absent = action.equals("delete") ? 404 : action.equals("audit")
                            && Set.of("salesOrder", "otherStockIn", "otherStockOut", "stockTransfer").contains(module.type())
                            ? 404 : module.absentWrite();
                        var status = allowed ? absent : 403;
                        var result = call(session, "POST", path, body, status);
                        if (allowed) assertBusinessFailure(result, status);
                    }
                }
            }
            assertThat(businessSnapshot(tenant)).as(module.group() + " profile " + profile + " has no business, stock or source changes")
                .isEqualTo(before);
        }
    }

    @Test
    void legacyOutputsCsvHtmlPdfAndReportsUseReadWithoutAudit() throws Exception {
        var bill = seedSalesOrder(tenant, "DRAFT", "output", 5);
        var outputs = List.of("/api/sales-orders/" + bill + "/export", "/api/sales-orders/" + bill + "/print",
            "/api/documents/sales-order/" + bill + "/export.csv", "/api/documents/sales-order/" + bill + "/print.html",
            "/api/documents/sales-order/" + bill + "/print.pdf", "/api/lists/sales-order-form-list/export.csv");
        var before = businessSnapshot(tenant);
        for (var profile : List.of(Set.of("sales.order.audit"), Set.of("sales.order.read"))) {
            grants(actor, profile);
            boolean allowed = profile.contains("sales.order.read");
            for (var path : outputs) {
                var result = call(session, "GET", path, null, allowed ? 200 : 403);
                if (allowed && path.endsWith("print.pdf")) {
                    assertThat(new String(result.getResponse().getContentAsByteArray(), 0, 5, StandardCharsets.US_ASCII)).isEqualTo("%PDF-");
                } else if (allowed) assertThat(result.getResponse().getContentAsString(StandardCharsets.UTF_8)).contains(bill);
                if (!path.startsWith("/api/lists/")) {
                    call(session, "GET", path.replace(bill, "A220_MISSING_OUTPUT"), null, allowed ? 404 : 403);
                }
            }
        }
        for (var report : List.of("sales-detail", "sales-summary", "sales-order-tracking", "material-scrap-summary")) {
            var group = report.equals("material-scrap-summary") ? "production.document" : "sales.order";
            for (var suffix : List.of("", "/export.csv")) {
                grants(actor, Set.of(group + ".audit"));
                var reportPath = "/api/reports/" + report + suffix + "?dateFrom=2026-10-01&dateTo=2026-10-31";
                call(session, "GET", reportPath, null, 403);
                grants(actor, Set.of(group + ".read"));
                call(session, "GET", reportPath, null, 200);
            }
        }
        assertThat(businessSnapshot(tenant)).isEqualTo(before);
    }

    @Test
    void sourceSelectorRequiresTargetReadCreateAndReturnsFixedProjectionWithoutSourceRead() throws Exception {
        var bill = seedSalesOrder(tenant, "AUDITED", "source", 5);
        var oldGet = "/api/sales-orders/selectable-lines?customerCode=" + tenant.customerCode;
        var list = "/api/lists/sales-order-source-selector";
        var before = businessSnapshot(tenant);
        for (var codes : List.of(Set.of("sales.out.read"), Set.of("sales.out.create"), Set.of("sales.order.read"))) {
            grants(actor, codes);
            call(session, "GET", oldGet, null, 403);
            call(session, "GET", list, null, 403);
        }
        grants(actor, Set.of("sales.out.read", "sales.out.create"));
        var legacy = tree(call(session, "GET", oldGet, null, 200)).path("lines");
        var current = tree(call(session, "GET", list, null, 200)).path("rows");
        assertProjectedSalesOrder(legacy, bill);
        assertProjectedSalesOrder(current, bill);
        call(session, "GET", "/api/sales-orders/" + bill, null, 403);
        call(session, "GET", "/api/documents/sales-order/" + bill + "/export.csv", null, 403);
        call(session, "GET", list + "/export.csv", null, 403);
        call(session, "GET", list + "?sortField=ownerName", null, 400);
        call(session, "GET", "/api/lists/a220-unknown-source-selector", null, 404);
        // Same fixed ALL semantics on existing outsourcing routes; no outsourcing type registration.
        for (var codes : List.of(Set.of("production.document.read"), Set.of("production.document.create"))) {
            grants(actor, codes);
            call(session, "GET", "/api/outsourcing/work-orders/sources?target=issue", null, 403);
        }
        grants(actor, Set.of("production.document.read", "production.document.create"));
        call(session, "GET", "/api/outsourcing/work-orders/sources?target=issue", null, 200);
        call(session, "GET", "/api/outsourcing/work-orders/sources?target=unexpected", null, 400);
        call(session, "GET", "/api/outsourcing/receipts/sources?target=unexpected", null, 400);
        assertThat(businessSnapshot(tenant)).isEqualTo(before);
    }

    @Test
    void realCreateAuditReverseDeleteAndLifecycleUseIndependentActions() throws Exception {
        grantActions(actor, "sales.order", Set.of("read", "create"));
        var draft = new LinkedHashMap<>(validSalesOrder(""));
        draft.remove("billNo"); // numbering is a real application concern; no manually invented new number
        var bill = tree(call(session, "POST", "/api/sales-orders/draft", draft, 201)).path("billNo").asText();
        assertThat(bill).isNotBlank();
        assertStatus(tenant, "sales_order", bill, "DRAFT");
        call(session, "POST", "/api/sales-orders/" + bill + "/audit", null, 403);
        grantActions(actor, "sales.order", Set.of("read", "audit"));
        call(session, "POST", "/api/sales-orders/" + bill + "/audit", null, 200);
        assertStatus(tenant, "sales_order", bill, "AUDITED");
        call(session, "POST", "/api/sales-orders/draft", validSalesOrder(bill), 403);
        var lifecycle = "/api/document-lifecycle/salesOrder/" + bill;
        call(session, "POST", lifecycle + "/close", Map.of("reason", "A220 close"), 200);
        assertThat(text("SELECT close_status FROM " + table(tenant, "sales_order") + " WHERE bill_no=?", bill)).isEqualTo("CLOSED");
        call(session, "POST", lifecycle + "/unclose", null, 200);
        call(session, "POST", lifecycle + "/freeze", Map.of("reason", "A220 freeze"), 200);
        call(session, "POST", lifecycle + "/unfreeze", null, 200);
        call(session, "POST", "/api/sales-orders/" + bill + "/reverse", null, 403);
        grantActions(actor, "sales.order", Set.of("read", "reverse"));
        call(session, "POST", lifecycle + "/close", Map.of("reason", "A220 forbidden"), 403);
        call(session, "POST", "/api/sales-orders/" + bill + "/reverse", null, 200);
        assertStatus(tenant, "sales_order", bill, "DRAFT");
        call(session, "DELETE", "/api/sales-orders/" + bill, null, 403);
        grantActions(actor, "sales.order", Set.of("read", "delete"));
        call(session, "POST", "/api/sales-orders/" + bill + "/audit", null, 403);
        call(session, "DELETE", "/api/sales-orders/" + bill, null, 200);
        assertThat(count(tenant, "sales_order", "bill_no=?", bill)).isZero();
        assertThat(count(tenant, "inv_stock_txn", "TRUE")).isZero();
    }

    @Test
    void lockOwnershipRevocationOverrideAndNewTypeCapabilityBoundariesAreReal() throws Exception {
        var bill = seedSalesOrder(tenant, "DRAFT", "lock", 1);
        var path = "/api/document-locks/salesOrder/" + bill;
        grants(actor, Set.of("sales.order.read"));
        call(session, "GET", path, null, 200);
        call(session, "POST", path + "/acquire", null, 403);
        grants(actor, Set.of("sales.order.read", "sales.order.audit"));
        call(session, "POST", path + "/acquire", null, 200);
        assertThat(text("SELECT holder_user_id::text FROM " + table(tenant, "doc_edit_lock") + " WHERE bill_no=?", bill)).isEqualTo(actor.id);
        grants(actor, Set.of());
        call(session, "GET", path, null, 403);
        call(session, "POST", path + "/acquire", null, 403);
        assertThat(tree(call(session, "DELETE", path, null, 200)).path("released").asBoolean()).isTrue();
        assertThat(count(tenant, "doc_edit_lock", "TRUE")).isZero();
        var other = createIdentity(tenant);
        var otherSession = login(other, tenant);
        grants(other, Set.of("sales.order.read", "sales.order.create"));
        call(otherSession, "POST", path + "/acquire", null, 200);
        assertThat(tree(call(session, "DELETE", path, null, 200)).path("released").asBoolean()).isFalse();
        call(session, "POST", path + "/override", null, 403);
        grants(actor, Set.of("document.lock.override"));
        call(session, "POST", path + "/override", null, 200);
        call(session, "GET", "/api/sales-orders/" + bill, null, 403);
        call(session, "POST", "/api/sales-orders/" + bill + "/audit", null, 403);
        call(session, "DELETE", path, null, 200);
        grants(actor, Set.of("purchase.order.read", "purchase.order.create", "purchase.order.audit",
            "production.task.read", "production.task.create", "production.task.audit"));
        for (var type : List.of("purchaseRequisition", "purchasePlan", "productionPlan")) {
            call(session, "GET", "/api/document-locks/" + type + "/A220_MISSING", null, 400);
            call(session, "POST", "/api/document-locks/" + type + "/A220_MISSING/acquire", null, 400);
            call(session, "POST", "/api/document-lifecycle/" + type + "/A220_MISSING/close", Map.of("reason", "A220 boundary"), 404);
        }
        call(session, "POST", "/api/document-locks/unknown/A220_MISSING/acquire", null, 404);
        assertThat(count(tenant, "doc_edit_lock", "TRUE")).isZero();
    }

    @Test
    void revocationIsImmediateAndSameBillNumberDoesNotCrossTenantOrRevokedAccountGrant() throws Exception {
        var second = createTenant();
        var bill = seedSalesOrder(tenant, "DRAFT", "same", 3);
        seedSalesOrderWithNumber(second, bill, "DRAFT", 9);
        db.update("INSERT INTO public.sys_user_account_set(user_id,account_set_id,role_code,is_default,enabled) VALUES (?::uuid,?::uuid,?,false,true)", actor.id, second.id, actor.roleCode);
        grants(actor, Set.of("sales.order.read"));
        assertThat(tree(call(session, "GET", "/api/sales-orders/" + bill, null, 200)).path("lines").get(0).path("qty").decimalValue().intValueExact()).isEqualTo(3);
        call(session, "POST", "/api/system/account-sets/current", Map.of("accountSetCode", second.code), 200);
        assertThat(tree(call(session, "GET", "/api/sales-orders/" + bill, null, 200)).path("lines").get(0).path("qty").decimalValue().intValueExact()).isEqualTo(9);
        db.update("UPDATE public.sys_permission SET enabled=false WHERE role_id=?::uuid AND permission_code='sales.order.read'", actor.roleId);
        var beforeA = businessSnapshot(tenant);
        var beforeB = businessSnapshot(second);
        call(session, "GET", "/api/sales-orders/" + bill, null, 403);
        call(session, "GET", "/api/sales-orders/A220_ABSENT", null, 403);
        grants(actor, Set.of("sales.order.read"));
        // Revoke all of this user's owned accounts, so authorized-default fallback cannot mask denial.
        db.update("UPDATE public.sys_user_account_set SET enabled=false WHERE user_id=?::uuid", actor.id);
        call(session, "GET", "/api/sales-orders/" + bill, null, 403);
        assertThat(businessSnapshot(tenant)).isEqualTo(beforeA);
        assertThat(businessSnapshot(second)).isEqualTo(beforeB);
    }

    @Test
    void newlyCreatedRoleHasNoImplicitRightsAndOldAuditNeverActsAsWildcard() throws Exception {
        var bill = seedSalesOrder(tenant, "DRAFT", "empty", 2);
        assertThat(db.queryForObject("SELECT count(*) FROM public.sys_permission WHERE role_id=?::uuid", Integer.class, actor.roleId)).isZero();
        var before = businessSnapshot(tenant);
        call(session, "GET", "/api/sales-orders/" + bill, null, 403);
        grants(actor, Set.of("sales.order.audit"));
        call(session, "GET", "/api/sales-orders/" + bill, null, 403);
        call(session, "POST", "/api/sales-orders/" + bill + "/audit", null, 403);
        grants(actor, Set.of("sales.order.read", "sales.order.audit"));
        call(session, "GET", "/api/sales-orders/" + bill, null, 200);
        call(session, "POST", "/api/sales-orders/draft", validSalesOrder(bill), 403);
        call(session, "POST", "/api/sales-orders/" + bill + "/reverse", null, 403);
        call(session, "DELETE", "/api/sales-orders/" + bill, null, 403);
        db.update("UPDATE public.sys_role SET enabled=false WHERE id=?::uuid", actor.roleId);
        call(session, "GET", "/api/sales-orders/" + bill, null, 401);
        assertThat(businessSnapshot(tenant)).isEqualTo(before);
    }

    private Object invalidDraft(Module module, String bill) {
        if (module.type.equals("productionTask")) return Map.of("draftId", "not-a-uuid", "billNo", bill);
        if (module.type.equals("materialIssue")) return Map.of("billNo", bill, "lines", List.of());
        if (Set.of("stockCount", "stockCountGain", "stockCountLoss").contains(module.type)) {
            // Nonempty, constructible DTO: the real service rejects document identity at checkMutation,
            // after permission dispatch, account/number validation and loading the existing draft.
            return Map.of("billNo", bill, "billDate", "2026-10-06", "documentId", "not-a-uuid", "version", "0",
                "expectedAccountSetId", tenant.id, "lines", List.of(Map.of("productCode", tenant.productCode,
                    "warehouseCode", tenant.warehouseCode, "qty", 1, "unitPrice", 1)));
        }
        return Map.of("billNo", bill, "billDate", "2026-10-06", "lines", List.of(Map.of("qty", -1, "unitPrice", 1)));
    }

    private Map<String, Object> validSalesOrder(String bill) {
        return Map.of("billNo", bill, "billDate", "2026-10-06", "customerCode", tenant.customerCode,
            "department", "A220 department", "lines", List.of(Map.of("productCode", tenant.productCode,
                "warehouseCode", tenant.warehouseCode, "qty", 2, "unitPrice", 10, "taxRate", 0)));
    }

    private void assertProjectedSalesOrder(JsonNode rows, String bill) {
        // Purpose-specific allowlist fixed from frontend consumption, not DocumentSourceProjection.
        var fields = Set.of("billNo", "lineNo", "productId", "productCode", "productName", "spec", "unit", "netWeight", "grossWeight",
            "warehouseCode", "unitPrice", "amount", "taxInclusiveUnitPrice", "taxRate", "taxAmount", "priceTaxTotal", "lineRemark",
            "customerCode", "customer", "billDate", "currency", "department", "remainingQty", "customerMaterialCode", "customerOrderNo", "planDeliveryDate");
        assertThat(rows.isArray()).isTrue();
        assertThat(rows.size()).isEqualTo(1);
        var row = rows.get(0);
        var actual = new LinkedHashSet<String>();
        row.fieldNames().forEachRemaining(actual::add);
        assertThat(actual).isSubsetOf(fields).contains("billNo", "lineNo", "productCode", "department", "remainingQty");
        assertThat(row.path("billNo").asText()).isEqualTo(bill);
        assertThat(row.path("remainingQty").decimalValue().intValueExact()).isEqualTo(5);
        assertThat(row.path("department").asText()).isEqualTo("A220 department");
        assertThat(actual).doesNotContain("ownerName", "createdBy", "shippedQty", "stockOnHand", "availableNoticeQty");
    }

    private MvcResult call(MockHttpSession targetSession, String method, String path, Object body, int expected) throws Exception {
        var builder = request(HttpMethod.valueOf(method), path).session(targetSession);
        if (body != null) builder.contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsBytes(body));
        var result = mvc.perform(builder).andReturn();
        // Never attach result/session/body to a failed assertion: login and void bodies contain secrets.
        assertThat(result.getResponse().getStatus()).as(method + " " + path).isEqualTo(expected);
        return result;
    }

    private void assertBusinessFailure(MvcResult result, int status) {
        assertThat(result.getResolvedException()).isInstanceOf(ResponseStatusException.class);
        var failure = (ResponseStatusException) result.getResolvedException();
        assertThat(failure.getStatusCode().value()).isEqualTo(status);
        assertThat(failure.getReason()).isNotBlank();
    }

    private JsonNode tree(MvcResult result) throws Exception { return json.readTree(result.getResponse().getContentAsByteArray()); }

    private MockHttpSession login(Identity identity, Tenant account) throws Exception {
        var result = new MockHttpSession();
        sessions.add(result);
        call(result, "POST", "/api/system/login", Map.of("username", identity.username, "password", identity.password, "accountSetCode", account.code), 200);
        return result;
    }

    private void grantActions(Identity identity, String group, Set<String> actions) {
        grants(identity, actions.stream().map(action -> group + "." + action).collect(java.util.stream.Collectors.toSet()));
    }

    private void grants(Identity identity, Set<String> codes) {
        db.update("DELETE FROM public.sys_permission WHERE role_id=?::uuid", identity.roleId);
        for (var code : codes) {
            assertThat(db.queryForObject("SELECT count(*) FROM public.sys_permission_catalog WHERE permission_code=? AND enabled", Integer.class, code))
                .as("the test never creates/enables global permission catalog entries: " + code).isEqualTo(1);
            db.update("INSERT INTO public.sys_permission(role_id,permission_code,enabled) VALUES (?::uuid,?,true)", identity.roleId, code);
        }
    }

    private Tenant createTenant() {
        var t = new Tenant();
        tenants.add(t); // ownership registered before the first statement, including failed setup cleanup
        db.update("INSERT INTO public.sys_account_set(id,code,name,database_name,schema_name,enabled,initialized,accounting_period,business_period) "
            + "VALUES (?::uuid,?,'A220 owned HTTP fixture',current_database(),?,true,true,'2026-10','2026-10')", t.id, t.code, t.schema);
        assertThat(db.queryForObject("SELECT public.jdy_sync_tenant_schema(?,true)", Integer.class, t.schema)).isEqualTo(92);
        // Explicit system numbers avoid consuming shared public master-data sequences.
        db.update("INSERT INTO " + table(t, "md_customer") + "(id,code,name,audit_status,system_no) VALUES (?::uuid,?,'A220 customer','AUDITED',200000001)", t.customerId, t.customerCode);
        db.update("INSERT INTO " + table(t, "md_supplier") + "(id,code,name,audit_status,system_no) VALUES (?::uuid,?,'A220 supplier','AUDITED',300000001)", t.supplierId, t.supplierCode);
        db.update("INSERT INTO " + table(t, "md_warehouse") + "(id,code,name,audit_status,system_no) VALUES (?::uuid,?,'A220 warehouse','AUDITED',400000001)", t.warehouseId, t.warehouseCode);
        db.update("INSERT INTO " + table(t, "md_product_category") + "(id,code,name,audit_status) VALUES (?::uuid,'A220_CAT','A220 category','AUDITED')", t.categoryId);
        db.update("INSERT INTO " + table(t, "md_unit") + "(id,code,name,audit_status) VALUES (?::uuid,'A220_UNIT','A220 unit','AUDITED')", t.unitId);
        db.update("INSERT INTO " + table(t, "md_product") + "(id,code,name,unit,category,product_category_id,unit_id,audit_status,is_purchase,is_sale,is_inventory,is_produce,system_no) "
            + "VALUES (?::uuid,?,'A220 product','A220_UNIT','A220 category',?::uuid,?::uuid,'AUDITED',true,true,true,true,100000001)", t.productId, t.productCode, t.categoryId, t.unitId);
        db.update("INSERT INTO " + table(t, "prod_bom") + "(id,code,product_id,qty) VALUES (?::uuid,?,?::uuid,1)", t.bomId, "A220_BOM_" + t.suffix, t.productId);
        db.update("INSERT INTO " + table(t, "production_task") + "(id,bill_no,bom_id,product_id,warehouse_id,qty,status) VALUES (?::uuid,?,?::uuid,?::uuid,?::uuid,1,'DRAFT')",
            t.taskId, "A220_TASK_" + t.suffix, t.bomId, t.productId, t.warehouseId);
        var inventoryScope = UUID.nameUUIDFromBytes(("inventory:" + text("SELECT current_database()") + ":" + t.schema).getBytes(StandardCharsets.UTF_8)).toString();
        db.update("INSERT INTO " + table(t, "inv_stock_balance") + "(account_set_id,product_id,warehouse_id,qty_on_hand,qty_available,qty_reserved) VALUES (?::uuid,?::uuid,?::uuid,10,10,0)", inventoryScope, t.productId, t.warehouseId);
        System.out.println("A220 HTTP owned schema created: " + t.schema);
        return t;
    }

    private Identity createIdentity(Tenant t) {
        var suffix = UUID.randomUUID().toString().replace("-", "");
        var identity = new Identity(UUID.randomUUID().toString(), "a220_http_" + suffix, UUID.randomUUID().toString(),
            "A220_HTTP_" + suffix, "A220!" + UUID.randomUUID());
        identities.add(identity);
        db.update("INSERT INTO public.sys_role(id,code,name,enabled) VALUES (?::uuid,?,'A220 owned HTTP role',true)", identity.roleId, identity.roleCode);
        db.update("INSERT INTO public.sys_user(id,username,display_name,password_hash,enabled,default_account_set_id) VALUES (?::uuid,?,'A220 owned HTTP user',?,true,?::uuid)",
            identity.id, identity.username, passwordHashes.encode(identity.password), t.id);
        db.update("INSERT INTO public.sys_user_role(user_id,role_id) VALUES (?::uuid,?::uuid)", identity.id, identity.roleId);
        db.update("INSERT INTO public.sys_user_account_set(user_id,account_set_id,role_code,is_default,enabled) VALUES (?::uuid,?::uuid,?,true,true)", identity.id, t.id, identity.roleCode);
        return identity;
    }

    private String seedHeader(Tenant t, String name, String status, String label) {
        var bill = "A220_" + label + "_" + t.suffix;
        if (name.equals("production_task")) {
            db.update("UPDATE " + table(t, name) + " SET bill_no=?,status=? WHERE id=?::uuid", bill, status, t.taskId);
        } else if (name.equals("production_material_issue")) {
            db.update("INSERT INTO " + table(t, name) + "(bill_no,task_id,status) VALUES (?,?::uuid,?)", bill, t.taskId, status);
        } else if (Set.of("sales_order", "sales_out").contains(name)) {
            db.update("INSERT INTO " + table(t, name) + "(bill_no,customer_id,bill_date,status,department,owner_name) VALUES (?,?::uuid,'2026-10-06',?,'A220 department','A220 private owner')", bill, t.customerId, status);
        } else if (Set.of("purchase_order", "purchase_in", "purchase_return").contains(name)) {
            db.update("INSERT INTO " + table(t, name) + "(bill_no,supplier_id,bill_date,status) VALUES (?,?::uuid,'2026-10-06',?)", bill, t.supplierId, status);
        } else {
            db.update("INSERT INTO " + table(t, name) + "(bill_no,bill_date,status) VALUES (?,'2026-10-06',?)", bill, status);
        }
        return bill;
    }

    private String seedSalesOrder(Tenant t, String status, String label, int quantity) {
        var bill = seedHeader(t, "sales_order", status, label);
        seedSalesLine(t, bill, quantity);
        return bill;
    }
    private void seedSalesOrderWithNumber(Tenant t, String bill, String status, int quantity) {
        db.update("INSERT INTO " + table(t, "sales_order") + "(bill_no,customer_id,bill_date,status,department) VALUES (?,?::uuid,'2026-10-06',?,'A220 department')", bill, t.customerId, status);
        seedSalesLine(t, bill, quantity);
    }
    private void seedSalesLine(Tenant t, String bill, int quantity) {
        db.update("INSERT INTO " + table(t, "sales_order_line") + "(order_id,line_no,product_id,warehouse_id,qty,unit_price,amount,tax_rate,price_tax_total) "
            + "SELECT id,1,?::uuid,?::uuid,?,10,?*10,0,?*10 FROM " + table(t, "sales_order") + " WHERE bill_no=?", t.productId, t.warehouseId, quantity, quantity, quantity, bill);
    }

    private Map<String, String> businessSnapshot(Tenant t) {
        var names = db.queryForList("SELECT tablename FROM pg_tables WHERE schemaname=? AND tablename <> 'sys_operation_log' ORDER BY tablename", String.class, t.schema);
        assertThat(names).isNotEmpty();
        var result = new LinkedHashMap<String, String>();
        for (var name : names) {
            // All owned tenant rows, including inventory, source quantities, locks and sequences.
            // Only expected permission-failure/export audit logs are excluded, never business rows.
            result.put(name, text("SELECT md5(COALESCE(string_agg(row_to_json(x)::text,'|' ORDER BY row_to_json(x)::text),'')) FROM " + table(t, name) + " x"));
        }
        return result;
    }

    private void assertStatus(Tenant t, String name, String bill, String expected) {
        assertThat(text("SELECT status FROM " + table(t, name) + " WHERE bill_no=?", bill)).isEqualTo(expected);
    }
    private String text(String sql, Object... args) { return db.queryForObject(sql, String.class, args); }
    private int count(Tenant t, String name, String where, Object... args) {
        return db.queryForObject("SELECT count(*) FROM " + table(t, name) + " WHERE " + where, Integer.class, args);
    }
    private String table(Tenant t, String name) {
        if (!t.schema.matches("tenant_a220_http_[a-f0-9]{32}") || !name.matches("[a-z][a-z0-9_]*")) throw new IllegalStateException("unsafe owned identifier");
        return '"' + t.schema + "\".\"" + name + '"';
    }

    @AfterEach
    void removeOnlyOwnedFixtures() {
        TenantContext.clear();
        RequestContextHolder.resetRequestAttributes();
        var failures = new ArrayList<Throwable>();
        for (var ownedSession : sessions) {
            try { if (!ownedSession.isInvalid()) ownedSession.invalidate(); } catch (RuntimeException exception) { failures.add(exception); }
        }
        // This distinct, dirtied application context owns only this class's tenant pools.
        try { tenantPools.close(); } catch (RuntimeException exception) { failures.add(exception); }
        for (var identity : identities.reversed()) {
            cleanup(failures, () -> db.update("DELETE FROM public.sys_operation_log WHERE actor_username=? OR operated_by=?::uuid", identity.username, identity.id));
            cleanup(failures, () -> db.update("DELETE FROM public.sys_session_account_scope WHERE user_id=?::uuid", identity.id));
            cleanup(failures, () -> db.update("DELETE FROM public.sys_user_account_set WHERE user_id=?::uuid", identity.id));
            cleanup(failures, () -> db.update("DELETE FROM public.sys_user_role WHERE user_id=?::uuid", identity.id));
            cleanup(failures, () -> db.update("DELETE FROM public.sys_user WHERE id=?::uuid", identity.id));
            cleanup(failures, () -> db.update("DELETE FROM public.sys_permission WHERE role_id=?::uuid", identity.roleId));
            cleanup(failures, () -> db.update("DELETE FROM public.sys_role WHERE id=?::uuid", identity.roleId));
            cleanup(failures, () -> {
                assertThat(db.queryForObject("SELECT count(*) FROM public.sys_user WHERE id=?::uuid", Integer.class, identity.id)).isZero();
                assertThat(db.queryForObject("SELECT count(*) FROM public.sys_role WHERE id=?::uuid", Integer.class, identity.roleId)).isZero();
                assertThat(db.queryForObject("SELECT count(*) FROM public.sys_session_account_scope WHERE user_id=?::uuid", Integer.class, identity.id)).isZero();
            });
        }
        for (var t : tenants.reversed()) {
            try {
                if (!t.schema.matches("tenant_a220_http_[a-f0-9]{32}")) throw new IllegalStateException("refusing unowned schema cleanup");
                var registered = db.queryForList("SELECT id::text FROM public.sys_account_set WHERE schema_name=?", String.class, t.schema);
                if (!registered.isEmpty() && !registered.equals(List.of(t.id))) throw new IllegalStateException("owned schema identity changed");
                db.execute("DROP SCHEMA IF EXISTS \"" + t.schema + "\" CASCADE");
                db.update("DELETE FROM public.sys_account_set WHERE id=?::uuid AND schema_name=?", t.id, t.schema);
                assertThat(db.queryForObject("SELECT count(*) FROM pg_namespace WHERE nspname=?", Integer.class, t.schema)).isZero();
                assertThat(db.queryForObject("SELECT count(*) FROM public.sys_account_set WHERE id=?::uuid", Integer.class, t.id)).isZero();
                System.out.println("A220 HTTP owned schema removed: " + t.schema);
            } catch (RuntimeException | AssertionError exception) { failures.add(exception); }
        }
        System.out.println("A220_HTTP_CLEANUP schemas=" + tenants.size() + " identities=" + identities.size()
            + " mockSessionsInvalidated=" + sessions.stream().filter(MockHttpSession::isInvalid).count()
            + " redisSessionKeysCreated=0 failures=" + failures.size());
        if (!failures.isEmpty()) {
            var combined = new IllegalStateException("A220 owned HTTP fixture cleanup incomplete");
            failures.forEach(combined::addSuppressed);
            throw combined;
        }
        // SessionAutoConfiguration is excluded: no Redis session keys are created or flushed.
    }

    private void cleanup(List<Throwable> failures, Runnable operation) {
        try { operation.run(); } catch (RuntimeException | AssertionError exception) { failures.add(exception); }
    }

    private record Identity(String id, String username, String roleId, String roleCode, String password) {}
    private static final class Tenant {
        final String suffix = UUID.randomUUID().toString().replace("-", "");
        final String schema = "tenant_a220_http_" + suffix;
        final String code = "A220_HTTP_" + suffix;
        final String id = UUID.randomUUID().toString();
        final String customerId = UUID.randomUUID().toString(), customerCode = "A220_C_" + suffix;
        final String supplierId = UUID.randomUUID().toString(), supplierCode = "A220_S_" + suffix;
        final String warehouseId = UUID.randomUUID().toString(), warehouseCode = "A220_W_" + suffix;
        final String productId = UUID.randomUUID().toString(), productCode = "A220_P_" + suffix;
        final String categoryId = UUID.randomUUID().toString(), unitId = UUID.randomUUID().toString();
        final String bomId = UUID.randomUUID().toString(), taskId = UUID.randomUUID().toString();
    }
}
