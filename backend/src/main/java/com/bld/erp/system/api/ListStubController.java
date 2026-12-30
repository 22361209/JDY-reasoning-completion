package com.bld.erp.system.api;

import com.bld.erp.system.security.RequirePermission;
import java.util.List;
import java.util.Map;
import java.util.Set;

import com.bld.erp.system.application.list.ListQueryRequest;
import com.bld.erp.system.application.list.ListQueryService;
import com.bld.erp.system.application.list.StubListSeedRowsProvider;
import com.bld.erp.system.application.list.ListExportColumnProvider;
import com.bld.erp.system.application.list.ListStubStateGuard;
import com.bld.erp.system.application.list.OperationLogListQueryAdapter;
import com.bld.erp.system.application.list.OperationLogRow;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api")
public class ListStubController {
    private static final Set<String> PRODUCT_TEXT_COLUMNS = Set.of(
        "systemNo", "code", "barcode", "defaultWarehouseCode", "defaultSupplierCode"
    );
    private static final Set<String> PRODUCT_NUMERIC_COLUMNS = Set.of(
        "netWeight", "grossWeight", "purchasePrice", "costPrice", "minSalePrice", "taxRate"
    );
    private final ListQueryService listQueryService;
    private final StubListSeedRowsProvider seedRowsProvider;
    private final ListExportColumnProvider exportColumnProvider;
    private final ListStubStateGuard stateGuard;
    private final OperationLogListQueryAdapter operationLogListQueryAdapter;

    private final com.bld.erp.reports.application.ReportExportCleanupManager cleanup;

    public ListStubController(
        com.bld.erp.reports.application.ReportExportCleanupManager cleanup,
        ListQueryService listQueryService,
        StubListSeedRowsProvider seedRowsProvider,
        ListExportColumnProvider exportColumnProvider,
        ListStubStateGuard stateGuard,
        OperationLogListQueryAdapter operationLogListQueryAdapter
    ) {
        this.cleanup = cleanup;
        this.listQueryService = listQueryService;
        this.seedRowsProvider = seedRowsProvider;
        this.exportColumnProvider = exportColumnProvider;
        this.stateGuard = stateGuard;
        this.operationLogListQueryAdapter = operationLogListQueryAdapter;
    }

    // Read raw values so that a single phrase containing commas is never split by Spring.
    private java.util.List<String> searchTerms(String key) {
        if (org.springframework.web.context.request.RequestContextHolder.getRequestAttributes()
                instanceof org.springframework.web.context.request.ServletRequestAttributes attrs) {
            com.bld.erp.system.application.list.ListQuerySupport.validateReportParameters(key, attrs.getRequest().getParameterMap());
            var values = attrs.getRequest().getParameterValues("terms");
            if (values != null) return java.util.Arrays.asList(values);
        }
        return java.util.List.of();
    }

    @RequirePermission(read = RequirePermission.Read.LIST)
    @GetMapping("/system/operation-logs")
    public Map<String,Object> operationLogs(@RequestParam(defaultValue="current") String scope) {
        return rows("operation-log-list","","",1,200,"header","","asc","","","","","","",scope,"","","","PLAN");
    }

    @RequirePermission(read = RequirePermission.Read.LIST)
    @GetMapping("/lists/{listKey}")
    public Map<String, Object> rows(
        @PathVariable String listKey,
        @RequestParam(defaultValue = "") String keyword,
        @RequestParam(defaultValue = "") String status,
        @RequestParam(defaultValue = "1") int page,
        @RequestParam(defaultValue = "200") int pageSize,
        @RequestParam(defaultValue = "header") String view,
        @RequestParam(defaultValue = "") String sortField,
        @RequestParam(defaultValue = "asc") String sortOrder,
        @RequestParam(defaultValue = "") String columnFilters,
        @RequestParam(defaultValue = "") String module,
        @RequestParam(defaultValue = "") String action,
        @RequestParam(defaultValue = "") String operator,
        @RequestParam(defaultValue = "") String targetType,
        @RequestParam(defaultValue = "") String actorType,
        @RequestParam(defaultValue = "current") String scope,
        @RequestParam(defaultValue = "") String dateFrom,
        @RequestParam(defaultValue = "") String dateTo,
        @RequestParam(defaultValue = "") String snapshotToken,
        @RequestParam(defaultValue = "PLAN") String analysisMode
    ) {
        stateGuard.assertReadable(listKey, scope);

        var request = listQueryRequest(listKey, keyword, status, page, pageSize, view, sortField, sortOrder, columnFilters, module, action, operator, targetType, actorType, scope, dateFrom, dateTo, snapshotToken, false, analysisMode);
        var result = listQueryService.query(request, seedRowsProvider);
        var response = new java.util.LinkedHashMap<String, Object>();
        response.put("page", result.page());
        response.put("pageSize", result.pageSize());
        response.put("view", result.view());
        response.put("sortField", result.sortField());
        response.put("sortOrder", result.sortOrder());
        response.put("scope", scope == null || scope.isBlank() ? "current" : scope.trim().toLowerCase(java.util.Locale.ROOT));
        response.put("total", result.total());
        response.put("rows", result.rows());
        if (!ListExportColumnProvider.reportColumns(listKey).isEmpty()) response.put("totals", result.totals());
        if (result.snapshotToken() != null && !result.snapshotToken().isBlank()) {
            response.put("snapshotToken", result.snapshotToken());
        }
        return response;
    }

    public Map<String, Object> rows(
        String listKey,
        String keyword,
        String status,
        int page,
        int pageSize,
        String view,
        String sortField,
        String sortOrder,
        String columnFilters,
        String module,
        String action,
        String operator,
        String targetType,
        String actorType,
        String scope,
        String dateFrom,
        String dateTo,
        String snapshotToken
    ) {
        return rows(listKey, keyword, status, page, pageSize, view, sortField, sortOrder, columnFilters, module, action, operator, targetType, actorType, scope, dateFrom, dateTo, snapshotToken, "PLAN");
    }

    public Map<String, Object> rows(
        String listKey,
        String keyword,
        String status,
        int page,
        int pageSize,
        String view,
        String sortField,
        String sortOrder,
        String columnFilters,
        String module,
        String action,
        String operator,
        String targetType,
        String actorType,
        String scope,
        String dateFrom,
        String dateTo
    ) {
        return rows(
            listKey, keyword, status, page, pageSize, view, sortField, sortOrder, columnFilters,
            module, action, operator, targetType, actorType, scope, dateFrom, dateTo, ""
        );
    }

    public Map<String, Object> rows(
        String listKey,
        String keyword,
        String status,
        int page,
        int pageSize,
        String view,
        String sortField,
        String sortOrder,
        String columnFilters,
        String module,
        String action,
        String operator,
        String targetType,
        String dateFrom,
        String dateTo
    ) {
        return rows(
            listKey, keyword, status, page, pageSize, view, sortField, sortOrder, columnFilters,
            module, action, operator, targetType, "", "current", dateFrom, dateTo, ""
        );
    }

    @RequirePermission(read = RequirePermission.Read.LIST)
    @GetMapping("/lists/purchase-order-tracking/export.csv")
    public void trackingCsv(@RequestParam(defaultValue="") String keyword,
            @RequestParam(defaultValue="") String status,
            @RequestParam(defaultValue="") String columnFilters,
            @RequestParam(defaultValue="") String sortField,
            @RequestParam(defaultValue="asc") String sortOrder,
            @RequestParam(defaultValue="BOTH") String displayMode,
            jakarta.servlet.http.HttpServletResponse response) throws java.io.IOException {
        var key = "purchase-order-tracking";
        stateGuard.assertExportable(key, "current");
        var request = listQueryRequest(key,keyword,status,1,1,"header",sortField,sortOrder,columnFilters,
            "","","","","","current","","","",true,"PLAN");
        var writer = listQueryService.prepareTrackingExport(request,displayMode);
        response.setContentType("text/csv;charset=UTF-8");
        response.setHeader(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=purchase-order-tracking.csv");
        try {
            writer.accept(response.getOutputStream());
        } catch (java.io.UncheckedIOException | java.io.IOException failure) {
            if (!response.isCommitted()) {
                response.reset();
                throw failure;
            }
            // A disconnected client cannot receive a second response.
        }
    }

    @RequirePermission(read = RequirePermission.Read.LIST)
    @GetMapping("/lists/{listKey}/export.csv")
    public void exportCsv(
        @PathVariable String listKey,
        @RequestParam(defaultValue = "") String keyword,
        @RequestParam(defaultValue = "") String status,
        @RequestParam(defaultValue = "1000") int pageSize,
        @RequestParam(defaultValue = "header") String view,
        @RequestParam(defaultValue = "") String sortField,
        @RequestParam(defaultValue = "asc") String sortOrder,
        @RequestParam(defaultValue = "") String columnFilters,
        @RequestParam(defaultValue = "") String module,
        @RequestParam(defaultValue = "") String action,
        @RequestParam(defaultValue = "") String operator,
        @RequestParam(defaultValue = "") String targetType,
        @RequestParam(defaultValue = "") String actorType,
        @RequestParam(defaultValue = "current") String scope,
        @RequestParam(defaultValue = "") String dateFrom,
        @RequestParam(defaultValue = "") String dateTo,
        @RequestParam(defaultValue = "PLAN") String analysisMode,
        jakarta.servlet.http.HttpServletResponse response
    ) throws java.io.IOException {
        stateGuard.assertExportable(listKey, scope);

        var request = listQueryRequest(listKey, keyword, status, 1, pageSize, view, sortField, sortOrder, columnFilters, module, action, operator, targetType, actorType, scope, dateFrom, dateTo, "", true, analysisMode);
        var path = cleanup.createOwnedFile(listKey);
        try {
            try (var writer = java.nio.file.Files.newBufferedWriter(path, java.nio.charset.StandardCharsets.UTF_8)) {
                ListQueryService.BatchWriter writeBatch = batch -> {
                    var columns = exportColumnProvider.columnsFor(listKey, batch.rows(), request);
                    if (batch.page() == 1) {
                        writer.write('\ufeff');
                        writer.write(columns.stream().map(column -> escapeCsv(column.title()))
                            .collect(java.util.stream.Collectors.joining(",")));
                        writer.write('\n');
                    }
                    for (var row : batch.rows()) {
                        writer.write(columns.stream()
                            .map(column -> "product-master-list".equals(listKey) || forceTextIdentifier(column.field())
                                ? escapeProductCsv(column.field(), row.get(column.field()))
                                : escapeCell(column.field(), row.get(column.field())))
                            .collect(java.util.stream.Collectors.joining(",")));
                        writer.write('\n');
                    }
                };
                boolean platformLog = "operation-log-list".equals(listKey) && operationLogListQueryAdapter.platformScope(scope);
                // Resolve TenantContext's lazy request cache before opening the platform snapshot.
                if (platformLog) com.bld.erp.shared.application.AccountTimeZone.currentZone();
                if (seedRowsProvider.platformList(listKey) || platformLog) {
                    seedRowsProvider.exportPlatform(listQueryService, request, writeBatch);
                } else {
                    listQueryService.export(request, seedRowsProvider, writeBatch);
                }
            }
            response.setContentType("text/csv;charset=UTF-8");
            response.setHeader(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"" + listKey + "-export.csv\"");
            try {
                java.nio.file.Files.copy(path, response.getOutputStream());
            } catch (java.io.IOException failure) {
                if (!response.isCommitted()) throw failure;
            }
        } finally {
            cleanup.abandonGeneration(path, listKey);
        }
    }

    @RequirePermission(read = RequirePermission.Read.LIST)
    @GetMapping("/lists/operation-log-list/rows/{id}")
    public OperationLogRow operationLogDetail(
        @PathVariable String id,
        @RequestParam(defaultValue = "current") String scope
    ) {
        stateGuard.assertReadable("operation-log-list", scope);
        return operationLogListQueryAdapter.detail(id, scope);
    }

    private ListQueryRequest listQueryRequest(
        String listKey,
        String keyword,
        String status,
        int page,
        int pageSize,
        String view,
        String sortField,
        String sortOrder,
        String columnFilters,
        String module,
        String action,
        String operator,
        String targetType,
        String actorType,
        String scope,
        String dateFrom,
        String dateTo,
        String snapshotToken,
        boolean exportMode,
        String analysisMode
    ) {
        return new ListQueryRequest(
            listKey,
            keyword == null ? "" : keyword,
            status == null ? "" : status,
            Math.max(1, page),
            pageSize,
            normalizedView(view),
            sortField == null ? "" : sortField,
            sortOrder == null ? "asc" : sortOrder,
            columnFilters == null ? "" : columnFilters,
            module == null ? "" : module,
            action == null ? "" : action,
            operator == null ? "" : operator,
            targetType == null ? "" : targetType,
            actorType == null ? "" : actorType,
            scope == null || scope.isBlank() ? "current" : scope,
            dateFrom == null ? "" : dateFrom,
            dateTo == null ? "" : dateTo,
            snapshotToken == null ? "" : snapshotToken,
            exportMode,
            analysisMode == null || analysisMode.isBlank() ? "PLAN" : analysisMode.trim().toUpperCase(java.util.Locale.ROOT),
            searchTerms(listKey)
        );
    }

    private String normalizedView(String view) {
        return "detail".equalsIgnoreCase(view) ? "detail" : "header";
    }

    private String escapeCell(String field, Object raw) {
        var value = raw instanceof java.math.BigDecimal d ? d.stripTrailingZeros().toPlainString()
            : com.bld.erp.shared.application.AccountTimeZone.formatIfInstant(raw);
        boolean numeric = raw instanceof Number;
        if (!numeric && com.bld.erp.shared.application.CsvSafety.startsFormula(value)) value = "'" + value;
        return escapeCsv(value);
    }

    private String escapeCsv(String value) {
        if (value == null) {
            return "";
        }
        if (value.contains(",") || value.contains("\"") || value.contains("\n") || value.contains("\r")) {
            return "\"" + value.replace("\"", "\"\"") + "\"";
        }
        return value;
    }

    private boolean forceTextIdentifier(String field) {
        return "heatLotNo".equals(field) || "moldNo".equals(field);
    }

    private String escapeProductCsv(String field, Object rawValue) {
        var value = rawValue == null ? "" : rawValue instanceof java.math.BigDecimal decimal
            ? decimal.toPlainString() : String.valueOf(rawValue);
        var forceText = forceTextIdentifier(field) || PRODUCT_TEXT_COLUMNS.contains(field);
        var numeric = PRODUCT_NUMERIC_COLUMNS.contains(field) && value.matches("[+-]?[0-9]+(?:\\.[0-9]+)?");
        var neutralizeFormula = !numeric && com.bld.erp.shared.application.CsvSafety.startsFormula(value);
        // Same text/apostrophe ordering as ReportCsvWriter: the apostrophe must
        // be first so trimming the force-text tab cannot reactivate a formula.
        if (forceText && !value.isEmpty()) {
            value = "\t" + value;
        }
        if (neutralizeFormula) {
            value = "'" + value;
        }
        if (forceText || value.indexOf(',') >= 0 || value.indexOf('"') >= 0
            || value.codePoints().anyMatch(Character::isISOControl)) {
            return "\"" + value.replace("\"", "\"\"") + "\"";
        }
        return value;
    }
}
