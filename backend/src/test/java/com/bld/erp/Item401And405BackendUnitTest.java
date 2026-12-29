package com.bld.erp;

import com.bld.erp.reports.application.ReportQueryParser;
import com.bld.erp.reports.application.ReportQueryPlanner;
import com.bld.erp.reports.application.ReportQueryService;
import com.bld.erp.reports.application.ReportQuerySpec;
import com.bld.erp.reports.application.ReportQuerySpecRegistry;
import com.bld.erp.reports.application.SqlReportQueryExecutor;
import com.bld.erp.shared.application.AccountTimeZone;
import com.bld.erp.shared.application.BillLifecycleService;
import com.bld.erp.shared.application.DuplicateKeyMessages;
import com.bld.erp.shared.application.OperationLogService;
import com.bld.erp.system.application.list.ListExportColumn;
import com.bld.erp.system.application.list.ListExportColumnProvider;
import com.bld.erp.system.application.list.ListQueryRequest;
import com.bld.erp.system.security.CurrentPermissionService;
import com.bld.erp.system.security.CurrentSessionService;
import com.bld.erp.system.tenant.TenantDataScopeService;
import com.bld.erp.system.tenant.TenantDataSourceRegistry;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.web.server.ResponseStatusException;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class Item401And405BackendUnitTest {
    private static final ObjectMapper JSON = new ObjectMapper();

    @Test
    void duplicateKeyMessagesSanitizeKnownAndUnknownConstraints() {
        var gradeDup = psqlDuplicate("md_cost_grade_code_key");
        assertThat(DuplicateKeyMessages.isUniqueViolation(gradeDup)).isTrue();
        assertThat(DuplicateKeyMessages.resolve(gradeDup)).isEqualTo("材质牌号编码已存在，请更换编码");

        var kitDup = psqlDuplicate("sales_kit_code_key");
        assertThat(DuplicateKeyMessages.resolve(kitDup)).isEqualTo("套装编码已存在，请更换编码");

        var branchDup = psqlDuplicate("sales_export_consignee_customer_id_code_key");
        assertThat(DuplicateKeyMessages.resolve(branchDup)).isEqualTo("该客户下分店编码已存在，请更换编码");

        var unknown = new DataIntegrityViolationException("raw SQL details", new SQLException("duplicate key value", "23505"));
        assertThat(DuplicateKeyMessages.isUniqueViolation(unknown)).isTrue();
        assertThat(DuplicateKeyMessages.resolve(unknown))
            .isEqualTo("编码或唯一记录已存在，请勿重复提交")
            .doesNotContain("SQL", "duplicate key");

        var checkFailure = new DataIntegrityViolationException("check constraint", new SQLException("check failed", "23514"));
        assertThat(DuplicateKeyMessages.isUniqueViolation(checkFailure)).isFalse();
    }

    private static DuplicateKeyException psqlDuplicate(String constraint) {
        var sql = new SQLException("ERROR: duplicate key value violates unique constraint \"" + constraint + "\"", "23505");
        return new DuplicateKeyException("duplicate", sql);
    }

    @Test
    void listExportColumnProviderDefinesStaticChineseHeadersForAllListsAndEmptyRows() {
        var permissions = mock(CurrentPermissionService.class);
        when(permissions.hasPermission(Mockito.anyString())).thenReturn(true);
        var provider = new ListExportColumnProvider(permissions);

        var allKeys = List.of(
            "product-master-list", "product-category-list", "product-name-list", "unit-master-list",
            "customer-master-list", "supplier-master-list", "warehouse-master-list",
            "production-department-list", "employee-master-list", "financial-account-master-list",
            "bom-list", "operation-log-list", "role-list", "user-role-list",
            "sales-quote-form-list", "sales-order-form-list", "delivery-notice-form-list",
            "sales-out-list", "sales-out-form-list", "sales-return-form-list",
            "purchase-requisition-list", "purchase-order-form-list",
            "purchase-in-list", "purchase-in-form-list", "purchase-return-list", "purchase-return-form-list",
            "other-in-list", "other-in-form-list", "other-out-list", "other-out-form-list",
            "stock-transfer-list", "stock-transfer-form-list",
            "stock-count-list", "stock-count-form-list",
            "stock-count-gain-list", "stock-count-gain-form-list",
            "stock-count-loss-list", "stock-count-loss-form-list",
            "production-plan-list", "production-task-list", "production-task-form-list",
            "material-issue-list", "material-issue-form-list",
            "material-return-form-list", "material-scrap-form-list",
            "product-in-list", "product-in-form-list",
            "outsourcing-work-order-list", "outsourcing-issue-list",
            "outsourcing-receipt-list", "outsourcing-return-list", "outsourcing-scrap-list",
            "inventory-query-list", "stock-alert-list", "purchase-order-tracking",
            "purchase-summary-report", "kit-analysis-list", "task-track-report"
        );
        var forbiddenKeys = Set.of("version", "documentId", "partnerMappingId", "statusCode", "pendingTodo", "categoryIds", "fxStatus");

        for (String key : allKeys) {
            for (String view : List.of("header", "detail")) {
                var req = new ListQueryRequest(key, "", "", 1, 100, view, "", "asc", "", "", "", "", "", "", "current", "", "", "", true, "PLAN");
                List<ListExportColumn> cols = provider.columnsFor(key, List.of(), req);
                assertThat(cols).as("%s (%s) empty export must have static headers", key, view).isNotEmpty();
                assertThat(cols).noneMatch(c -> c.title().contains("现名") || c.field().matches(
                    "current(Product|Material|Warehouse|TargetWarehouse|Workshop|Department|Customer|Supplier)(Name)?"));
                if (key.equals("production-plan-list") && view.equals("header"))
                    assertThat(cols).extracting(ListExportColumn::field).contains("productName","warehouse","departmentName");
                if (key.equals("purchase-order-tracking") || key.equals("purchase-summary-report"))
                    assertThat(cols).extracting(ListExportColumn::field).contains("supplier","productName");
                assertThat(cols.stream().map(ListExportColumn::field).toList())
                    .as("%s (%s) must not expose internal technical fields", key, view)
                    .doesNotContainAnyElementsOf(forbiddenKeys);
                assertThat(cols.stream().map(ListExportColumn::title).toList())
                    .as("%s (%s) headers must be Chinese business labels", key, view)
                    .allMatch(title -> "BOM".equals(title) || title.codePoints().anyMatch(cp -> cp >= 0x4E00 && cp <= 0x9FFF));
            }
        }
    }

    @Test
    void accountTimeZoneFormatsInstantsInAsiaShanghai() {
        Instant utc = Instant.parse("2026-12-27T23:36:53.283961Z");
        assertThat(AccountTimeZone.formatDateTime(utc)).isEqualTo("2026-12-28 07:36:53");
        assertThat(AccountTimeZone.formatIfInstant(utc)).isEqualTo("2026-12-28 07:36:53");
        assertThat(AccountTimeZone.formatIfInstant(OffsetDateTime.parse("2026-12-27T23:36:53Z"))).isEqualTo("2026-12-28 07:36:53");
        assertThat(AccountTimeZone.formatIfInstant(Timestamp.from(utc))).isEqualTo("2026-12-28 07:36:53");
        assertThat(AccountTimeZone.formatIfInstant("2026-12-28")).isEqualTo("2026-12-28");
        assertThat(AccountTimeZone.formatDateTime((Instant) null)).isEmpty();
    }

    @Test
    void reportQueryServiceChecksPermissionBeforeParameterParsing() {
        var registry = mock(ReportQuerySpecRegistry.class);
        var spec = mock(ReportQuerySpec.class);
        when(spec.requiredPermission()).thenReturn("sales.report.view");
        when(registry.require("sales-detail")).thenReturn(spec);
        var parser = mock(ReportQueryParser.class);
        var permissions = mock(CurrentPermissionService.class);
        Mockito.doThrow(new ResponseStatusException(HttpStatus.FORBIDDEN, "无权限"))
            .when(permissions).requirePermission("sales.report.view");

        var service = new ReportQueryService(
            registry, parser, mock(ReportQueryPlanner.class), mock(SqlReportQueryExecutor.class),
            permissions, mock(OperationLogService.class), mock(PlatformTransactionManager.class),
            mock(CurrentSessionService.class), mock(TenantDataScopeService.class), mock(TenantDataSourceRegistry.class)
        );

        assertThatThrownBy(() -> service.prepareExport("sales-detail", Map.of()))
            .isInstanceOfSatisfying(ResponseStatusException.class,
                ex -> assertThat(ex.getStatusCode().value()).isEqualTo(403));
        verify(parser, never()).parse(any(), any());
    }

    @Test
    void parseExpectedVersionEnforcesValidNonNegativeInteger() throws Exception {
        assertThat(BillLifecycleService.parseExpectedVersion(null, "0")).isEqualTo(0L);
        assertThat(BillLifecycleService.parseExpectedVersion(JSON.readTree("{\"expectedVersion\":7}"), null)).isEqualTo(7L);
        assertThat(BillLifecycleService.parseExpectedVersion(JSON.readTree("{\"expectedVersion\":\"12\"}"), null)).isEqualTo(12L);
        for (var bad : List.of("", " ", "-1", "abc")) {
            assertThatThrownBy(() -> BillLifecycleService.parseExpectedVersion(null, bad))
                .isInstanceOfSatisfying(ResponseStatusException.class,
                    ex -> assertThat(ex.getStatusCode().value()).isEqualTo(400));
        }
        assertThatThrownBy(() -> BillLifecycleService.parseExpectedVersion(null, null))
            .isInstanceOfSatisfying(ResponseStatusException.class,
                ex -> assertThat(ex.getStatusCode().value()).isEqualTo(400));
        assertThatThrownBy(() -> BillLifecycleService.parseExpectedVersion(JSON.readTree("{\"expectedVersion\":1}"), "1"))
            .isInstanceOfSatisfying(ResponseStatusException.class,
                ex -> assertThat(ex.getStatusCode().value()).isEqualTo(400));
    }

    @Test
    void inquiryDrawingsSafeSegmentNeutralizesTraversalAndPunctuation() throws Exception {
        var data=new java.io.ByteArrayOutputStream();
        try (var doc=new org.apache.poi.xwpf.usermodel.XWPFDocument()) {
            doc.createParagraph().createRun().setText("订单");
            doc.write(data);
        }
        var bytes=data.toByteArray();
        assertThat(com.bld.erp.shared.application.PrivateAttachmentStore.identify("订单.docx",bytes).type())
            .endsWith("wordprocessingml.document");
        for(String name:java.util.List.of("/order.docx","../order.docx","order.xlsx")) {
            assertThatThrownBy(()->com.bld.erp.shared.application.PrivateAttachmentStore.identify(name,bytes))
                .isInstanceOfSatisfying(ResponseStatusException.class,e->assertThat(e.getStatusCode().value()).isEqualTo(400));
        }
        assertThat(com.bld.erp.quality.InquiryDrawings.safeSegment("../FG401/a:b*c?", "ITEM", 64))
            .isEqualTo("FG401_a_b_c");
        assertThat(com.bld.erp.quality.InquiryDrawings.safeSegment("...", "ITEM", 64))
            .isEqualTo("ITEM");
        assertThat(com.bld.erp.quality.InquiryDrawings.safeSegment("控制臂总成", "drawing", 64))
            .isEqualTo("控制臂总成");
    }

    @Test
    void micrometerMaxUriTagsConfiguredInBothProfiles() throws Exception {
        var dev = Files.readString(Path.of("src/main/resources/application.yml"));
        var prod = Files.readString(Path.of("src/main/resources/application-prod.yml"));
        assertThat(dev).contains("max-uri-tags: 512");
        assertThat(prod).contains("max-uri-tags: 512");
    }
}
