package com.jdy.erp.system.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.doNothing;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import org.mockito.ArgumentCaptor;

import java.util.List;
import java.util.Map;
import java.util.ArrayList;

import com.jdy.erp.system.application.list.ListExportColumnProvider;
import com.jdy.erp.system.application.list.ListQueryContractRegistry;
import com.jdy.erp.system.application.list.ListQueryService;
import com.jdy.erp.system.application.list.ListQueryResult;
import com.jdy.erp.system.application.list.ListQueryRequest;
import com.jdy.erp.system.application.list.ListSeedRowsProvider;
import com.jdy.erp.system.application.list.ListStubStateGuard;
import com.jdy.erp.system.application.list.OperationLogListQueryAdapter;
import com.jdy.erp.system.security.CurrentPermissionService;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

class ListStubControllerTest {
    private final ListQueryService listQueryService = mock(ListQueryService.class);
    private final ListSeedRowsProvider seedRowsProvider = mock(ListSeedRowsProvider.class);
    private final CurrentPermissionService currentPermissionService = mock(CurrentPermissionService.class);
    private final OperationLogListQueryAdapter operationLogListQueryAdapter = mock(OperationLogListQueryAdapter.class);
    private final ListStubController controller = new ListStubController(
        listQueryService,
        seedRowsProvider,
        new ListExportColumnProvider(),
        new ListStubStateGuard(new ListQueryContractRegistry(), currentPermissionService),
        operationLogListQueryAdapter
    );

    @Test
    void rowsAndExportRejectUnknownKeysBeforePermissionsOrQueries() {
        for (var listKey : List.of(
            "random-list",
            "random-master-list",
            "random-source-selector",
            "standard-list",
            "error-list",
            "permission-denied-list"
        )) {
            assertNotFound(() -> controller.rows(
                listKey,
                "",
                "",
                1,
                200,
                "header",
                "",
                "asc",
                "",
                "",
                "",
                "",
                "",
                "",
                "current",
                "",
                ""
            ));

            assertNotFound(() -> controller.exportCsv(
                listKey,
                "",
                "",
                1000,
                "header",
                "",
                "asc",
                "",
                "",
                "",
                "",
                "",
                "",
                "current",
                "",
                ""
            ));
        }

        verifyNoInteractions(currentPermissionService, listQueryService, seedRowsProvider);
    }

    @Test
    void realListPermissionsCoverPublicKeysAndEquivalentAliases() {
        when(currentPermissionService.hasPermission(org.mockito.ArgumentMatchers.anyString())).thenReturn(true);
        var guard = new ListStubStateGuard(new ListQueryContractRegistry(), currentPermissionService);

        List.of(
            "purchase-summary-report",
            "task-track-report",
            "production-task-list",
            "production-task-form-list",
            "stock-count-list",
            "stock-count-form-list",
            "stock-count-gain-list",
            "stock-count-gain-form-list",
            "stock-count-loss-list",
            "stock-count-loss-form-list",
            "sales-return-form-list",
            "sales-out-return-source-selector"
        ).forEach(guard::assertReadable);

        verify(currentPermissionService).requirePermission("purchase.order.read");
        verify(currentPermissionService).requirePermission("production.task.read");
        verify(currentPermissionService, times(2)).hasPermission("production.task.read");
        verify(currentPermissionService, times(2)).hasPermission("inventory.stock_count.read");
        verify(currentPermissionService, times(2)).hasPermission("inventory.stock_count_gain.read");
        verify(currentPermissionService, times(2)).hasPermission("inventory.stock_count_loss.read");
        verify(currentPermissionService, times(2)).hasPermission("sales.out.read");
        verify(currentPermissionService).hasPermission("sales.out.create");
    }

    @Test
    void salesReturnListAndSelectorCannotBypassSalesOutPermission() {
        var guard = new ListStubStateGuard(new ListQueryContractRegistry(), currentPermissionService);
        when(currentPermissionService.hasPermission("sales.out.read")).thenReturn(false);

        assertForbidden(() -> guard.assertReadable("sales-return-form-list"));
        assertForbidden(() -> guard.assertReadable("sales-out-return-source-selector"));
    }

    @Test
    void stockCountAliasesCannotBypassTheFormListPermission() {
        var guard = new ListStubStateGuard(new ListQueryContractRegistry(), currentPermissionService);
        when(currentPermissionService.hasPermission("inventory.stock_count.read")).thenReturn(false);

        assertForbidden(() -> guard.assertReadable("stock-count-form-list"));
        assertForbidden(() -> guard.assertReadable("stock-count-list"));
    }

    @Test
    void productionTaskAliasesCannotBypassTheReportPermission() {
        var guard = new ListStubStateGuard(new ListQueryContractRegistry(), currentPermissionService);
        doThrow(new ResponseStatusException(HttpStatus.FORBIDDEN, "Missing permission"))
            .when(currentPermissionService).requirePermission("production.task.read");

        assertForbidden(() -> guard.assertReadable("task-track-report"));
        assertForbidden(() -> guard.assertReadable("production-task-list"));
        assertForbidden(() -> guard.assertReadable("production-task-form-list"));
    }

    @Test
    void kitHeaderSourcesAndExportCannotBypassProductionReadPermission() {
        doThrow(new ResponseStatusException(HttpStatus.FORBIDDEN, "Missing permission"))
            .when(currentPermissionService).requirePermission("production.task.read");
        for (var mode : List.of("PLAN", "TASK")) for (var view : List.of("header", "detail")) {
            assertForbidden(() -> controller.rows("kit-analysis-list", "", "", 1, 20, view, "", "asc", "",
                "", "", "", "", "", "current", "", "", "", mode));
            assertForbidden(() -> controller.exportCsv("kit-analysis-list", "", "", 1000, view, "", "asc", "",
                "", "", "", "", "", "current", "", "", mode));
        }
        verifyNoInteractions(listQueryService, seedRowsProvider);
    }

    @Test
    void kitModesAreForwardedAndOldCallersKeepPlanDefault() {
        when(listQueryService.query(any(), eq(seedRowsProvider))).thenReturn(new ListQueryResult(1, 20, "header", "", "asc", 0, List.of()));
        controller.rows("kit-analysis-list", "", "", 1, 20, "header", "", "asc", "", "", "", "", "", "", "current", "", "", "", " task ");
        controller.rows("kit-analysis-list", "", "", 1, 20, "header", "", "asc", "", "", "", "", "", "", "current", "", "", "");
        var request = ArgumentCaptor.forClass(ListQueryRequest.class);
        verify(listQueryService, times(2)).query(request.capture(), eq(seedRowsProvider));
        assertThat(request.getAllValues()).extracting(ListQueryRequest::analysisMode).containsExactly("TASK", "PLAN");
    }

    @Test
    void kitCsvUsesModeSpecificChineseHeadersWithoutInternalOrDuplicatedStockColumns() {
        when(listQueryService.query(any(), eq(seedRowsProvider))).thenReturn(new ListQueryResult(1, 1000, "header", "", "asc", 1,
            List.<Map<String, ?>>of(Map.of("materialCode", "M1", "requiredQty", "9999999999999.9999", "netIssuedQty", "9999999999999.0000", "unissuedQty", "0.9999", "id", "internal-source-id", "groupId", "internal-group-id"))));
        var header = controller.exportCsv("kit-analysis-list", "", "", 1000, "header", "", "asc", "", "", "", "", "", "", "current", "", "", "TASK").getBody();
        assertThat(header).contains("冻结总需求,净已领数量,净未领数量,可用库存,缺料数量", "9999999999999.9999,9999999999999.0000,0.9999")
            .doesNotContain("internal-source-id", "internal-group-id");
        var detail = controller.exportCsv("kit-analysis-list", "", "", 1000, "detail", "", "asc", "", "", "", "", "", "", "current", "", "", "TASK").getBody();
        assertThat(detail).startsWith("\ufeff任务单号,来源计划,用料行号").contains("冻结总需求,净已领数量,净未领数量").doesNotContain("可用库存", "缺料数量");
        when(listQueryService.query(any(), eq(seedRowsProvider))).thenReturn(new ListQueryResult(1, 1000, "header", "", "asc", 0, List.of()));
        var empty = controller.exportCsv("kit-analysis-list", "", "", 1000, "header", "", "asc", "", "", "", "", "", "", "current", "", "", "TASK").getBody();
        assertThat(empty).contains("冻结总需求,净已领数量,净未领数量").endsWith("\n");
        var plan = controller.exportCsv("kit-analysis-list", "", "", 1000, "header", "", "asc", "", "", "", "", "", "", "current", "", "").getBody();
        assertThat(plan).startsWith("\ufeff计划单号,BOM,成品编码,成品名称").contains("需求数量").doesNotContain("净未领", "冻结总需求");
    }

    @Test
    void operationLogScopesEnforceRoleAndPermissionMatrix() {
        var guard = new ListStubStateGuard(new ListQueryContractRegistry(), currentPermissionService);
        when(currentPermissionService.currentRoleCode()).thenReturn("FINANCE");
        doNothing().when(currentPermissionService).requirePermission("system.audit_log.view");
        guard.assertReadable("operation-log-list", "current");
        assertForbidden(() -> guard.assertReadable("operation-log-list", "platform"));
        assertForbidden(() -> guard.assertReadable("operation-log-list", "historical"));

        when(currentPermissionService.currentRoleCode()).thenReturn("ADMIN");
        doThrow(new ResponseStatusException(HttpStatus.FORBIDDEN, "Missing permission"))
            .when(currentPermissionService).requirePermission("system.account_set.manage");
        assertForbidden(() -> guard.assertReadable("operation-log-list", "platform"));

        doNothing().when(currentPermissionService).requirePermission("system.account_set.manage");
        guard.assertReadable("operation-log-list", "platform");
        guard.assertReadable("operation-log-list", "historical");

        when(currentPermissionService.currentRoleCode()).thenReturn("WAREHOUSE");
        doThrow(new ResponseStatusException(HttpStatus.FORBIDDEN, "Missing permission"))
            .when(currentPermissionService).requirePermission("system.audit_log.view");
        assertForbidden(() -> guard.assertReadable("operation-log-list", "current"));
    }

    @Test
    void operationLogCsvIncludesStableIdentityColumn() {
        when(currentPermissionService.hasPermission("system.audit_log.view")).thenReturn(true);
        when(listQueryService.query(any(), eq(seedRowsProvider))).thenReturn(new ListQueryResult(
            1, 1000, "header", "operatedAt", "desc", 1,
            List.<Map<String, ?>>of(Map.of("id", "00000000-0000-0000-0000-000000000123", "operatedAt", "2026-07-13 10:00:00"))
        ));

        var response = controller.exportCsv(
            "operation-log-list", "", "", 1000, "header", "", "asc", "",
            "", "", "", "", "", "current", "", ""
        );

        assertThat(response.getBody())
            .contains("日志ID,操作时间,模块,动作,主体类型")
            .contains("00000000-0000-0000-0000-000000000123");
    }

    @Test
    void productCsvHasFixedChineseHeadersEvenWhenEmpty() {
        when(listQueryService.query(any(), eq(seedRowsProvider))).thenReturn(new ListQueryResult(
            1, 1000, "header", "code", "asc", 0, List.of()
        ));
        var csv = productExport("不存在", "", "code", "asc").getBody();
        assertThat(csv).isEqualTo("\ufeff系统编号,物料编码,物料名称,物料简称,条码,品牌,规格型号,物料类别,物料类型,计量单位,净重,毛重,表面处理,可采购,可销售,可库存,可自制,可委外,采购价,参考成本,最低销售价,进项/销项税率(%),默认仓库编码,默认供应商编码,默认生产车间,状态,审核状态,备注,更新时间\n");
    }

    @Test
    void productCsvKeepsAllFilteredRowsExactPricesAndSafeTextWithoutInternalColumns() {
        var rows = new ArrayList<Map<String, ?>>();
        for (var index = 0; index < 1005; index++) {
            rows.add(Map.ofEntries(
                Map.entry("code", "00123-" + index), Map.entry("name", "中文,\"物料\"\n第二行"),
                Map.entry("purchasePrice", "0.123456"), Map.entry("costPrice", "999999999999.999999"),
                Map.entry("minSalePrice", "0.000001"), Map.entry("defaultSupplierCode", "000007"),
                Map.entry("remark", "备注"), Map.entry("id", "forbidden-uuid"), Map.entry("version", 9988),
                Map.entry("minStockQty", "forbidden-threshold"), Map.entry("defaultSalePrice", "forbidden-price")
            ));
        }
        when(listQueryService.query(any(), eq(seedRowsProvider))).thenReturn(new ListQueryResult(
            1, 1000, "header", "code", "desc", rows.size(), rows
        ));
        var filter = "{\"name\":{\"operator\":\"包含\",\"value\":\"中文\"}}";
        var response = productExport("00123", filter, "code", "desc");
        var records = csvRecords(response.getBody());
        assertThat(records).hasSize(1006);
        var header = records.getFirst();
        assertThat(header).hasSize(29).doesNotContain("id", "version", "最低库存数量", "默认销售价");
        assertThat(response.getBody()).startsWith("\ufeff").doesNotContain("forbidden-").contains("\"\t00123-0\"");
        assertThat(response.getHeaders().getContentType().getCharset()).isEqualTo(java.nio.charset.StandardCharsets.UTF_8);
        assertThat(response.getHeaders().getFirst("Content-Disposition")).contains("product-master-list-export.csv");
        assertThat(records.subList(1, records.size())).allSatisfy(record -> {
            assertThat(record).hasSize(header.size());
            assertThat(record.get(header.indexOf("物料名称"))).isEqualTo("中文,\"物料\"\n第二行");
            assertThat(record.get(header.indexOf("物料编码"))).startsWith("\t00123-");
            assertThat(record.get(header.indexOf("默认供应商编码"))).isEqualTo("\t000007");
            assertThat(record.get(header.indexOf("采购价"))).isEqualTo("0.123456");
            assertThat(record.get(header.indexOf("参考成本"))).isEqualTo("999999999999.999999");
            assertThat(record.get(header.indexOf("最低销售价"))).isEqualTo("0.000001");
        });
        var request = ArgumentCaptor.forClass(ListQueryRequest.class);
        verify(listQueryService).query(request.capture(), eq(seedRowsProvider));
        assertThat(request.getValue().exportMode()).isTrue();
        assertThat(request.getValue().keyword()).isEqualTo("00123");
        assertThat(request.getValue().columnFiltersJson()).isEqualTo(filter);
        assertThat(request.getValue().sortField()).isEqualTo("code");
        assertThat(request.getValue().sortOrder()).isEqualTo("desc");
    }

    @Test
    void productCsvNeutralizesFormulaPrefixesIncludingLeadingWhitespaceAndControls() {
        for (var attack : List.of("=1+1", "+1+1", "-1+1", "@SUM(A1)", "  =1+1", "\t=1+1", "\r=1+1", "\n=1+1", "\u0001=1+1", "\u00a0=1+1", "\ufeff=1+1")) {
            when(listQueryService.query(any(), eq(seedRowsProvider))).thenReturn(new ListQueryResult(
                1, 1000, "header", "code", "asc", 1,
                List.of(Map.of("code", attack, "name", attack, "remark", attack, "purchasePrice", attack, "costPrice", "0.123456"))
            ));
            var records = csvRecords(productExport("", "", "code", "asc").getBody());
            var header = records.getFirst(); var data = records.get(1);
            assertThat(data.get(header.indexOf("物料编码"))).isEqualTo("'\t" + attack);
            for (var title : List.of("物料名称", "备注", "采购价")) {
                assertThat(data.get(header.indexOf(title))).as(title + " formula protection").isEqualTo("'" + attack);
            }
            assertThat(data.get(header.indexOf("参考成本"))).isEqualTo("0.123456");
        }
    }

    private org.springframework.http.ResponseEntity<String> productExport(String keyword, String filters, String sortField, String sortOrder) {
        return controller.exportCsv("product-master-list", keyword, "", 1000, "header", sortField, sortOrder, filters,
            "", "", "", "", "", "current", "", "");
    }

    // Decode CSV independently to assert cell values even when one value spans lines.
    private List<List<String>> csvRecords(String csv) {
        var records = new ArrayList<List<String>>();
        var record = new ArrayList<String>(); var cell = new StringBuilder(); var quoted = false;
        for (var index = 1; index < csv.length(); index++) {
            var character = csv.charAt(index);
            if (character == '"') {
                if (quoted && index + 1 < csv.length() && csv.charAt(index + 1) == '"') {
                    cell.append('"'); index++;
                } else { quoted = !quoted; }
            } else if (!quoted && (character == ',' || character == '\n')) {
                record.add(cell.toString()); cell.setLength(0);
                if (character == '\n') { records.add(record); record = new ArrayList<>(); }
            } else { cell.append(character); }
        }
        assertThat(quoted).isFalse();
        assertThat(cell.toString()).isEmpty();
        return records;
    }

    @Test
    void settlementAccountSnapshotTokenIsPassedThroughWithoutWeakeningTheGuard() {
        when(currentPermissionService.hasPermission("finance.settle")).thenReturn(true);
        when(listQueryService.query(any(), eq(seedRowsProvider))).thenReturn(new ListQueryResult(
            2,
            2,
            "header",
            "",
            "asc",
            3,
            "server-snapshot-token",
            List.<Map<String, ?>>of(Map.of("id", "00000000-0000-0000-0000-000000000003", "code", "C"))
        ));

        var response = controller.rows(
            "financial-account-settlement-selector",
            "",
            "",
            2,
            2,
            "header",
            "",
            "asc",
            "",
            "",
            "",
            "",
            "",
            "",
            "current",
            "",
            "",
            "client-snapshot-token"
        );

        assertThat(response.get("snapshotToken")).isEqualTo("server-snapshot-token");
        var request = ArgumentCaptor.forClass(ListQueryRequest.class);
        verify(listQueryService).query(request.capture(), eq(seedRowsProvider));
        assertThat(request.getValue().snapshotToken()).isEqualTo("client-snapshot-token");
        verify(currentPermissionService).hasPermission("finance.settle");
    }

    private void assertForbidden(Runnable action) {
        assertThatThrownBy(action::run)
            .isInstanceOf(ResponseStatusException.class)
            .satisfies(error -> assertThat(((ResponseStatusException) error).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN));
    }

    private void assertNotFound(Runnable action) {
        assertThatThrownBy(action::run)
            .isInstanceOf(ResponseStatusException.class)
            .satisfies(error -> assertThat(((ResponseStatusException) error).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND));
    }
}
