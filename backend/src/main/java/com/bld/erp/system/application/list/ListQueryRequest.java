package com.bld.erp.system.application.list;

import java.util.List;
import com.bld.erp.shared.application.SearchTerms;

public record ListQueryRequest(
    String listKey,
    String keyword,
    String legacyStatus,
    int page,
    int pageSize,
    String view,
    String sortField,
    String sortOrder,
    String columnFiltersJson,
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
    String analysisMode,
    List<String> terms
) {
    public ListQueryRequest {
        terms = SearchTerms.parse(terms);
        pageSize = Math.clamp(pageSize, 1, 1000);
    }

    public ListQueryRequest(
        String listKey, String keyword, String legacyStatus, int page, int pageSize,
        String view, String sortField, String sortOrder, String columnFiltersJson,
        String module, String action, String operator, String targetType, String actorType,
        String scope, String dateFrom, String dateTo, String snapshotToken, boolean exportMode, String analysisMode
    ) {
        this(listKey, keyword, legacyStatus, page, pageSize, view, sortField, sortOrder, columnFiltersJson,
            module, action, operator, targetType, actorType, scope, dateFrom, dateTo, snapshotToken, exportMode, analysisMode, List.of());
    }

    public ListQueryRequest exportPage(int number) {
        return new ListQueryRequest(listKey, keyword, legacyStatus, number, 500, view, sortField,
            sortOrder, columnFiltersJson, module, action, operator, targetType, actorType,
            scope, dateFrom, dateTo, snapshotToken, true, analysisMode, terms);
    }

    public ListQueryRequest(
        String listKey, String keyword, String legacyStatus, int page, int pageSize,
        String view, String sortField, String sortOrder, String columnFiltersJson,
        String module, String action, String operator, String targetType, String actorType,
        String scope, String dateFrom, String dateTo, String snapshotToken, boolean exportMode
    ) {
        this(listKey, keyword, legacyStatus, page, pageSize, view, sortField, sortOrder, columnFiltersJson, module, action, operator, targetType, actorType, scope, dateFrom, dateTo, snapshotToken, exportMode, "PLAN");
    }

    public ListQueryRequest(
        String listKey,
        String keyword,
        String legacyStatus,
        int page,
        int pageSize,
        String view,
        String sortField,
        String sortOrder,
        String columnFiltersJson,
        String module,
        String action,
        String operator,
        String targetType,
        String actorType,
        String scope,
        String dateFrom,
        String dateTo,
        boolean exportMode
    ) {
        this(
            listKey, keyword, legacyStatus, page, pageSize, view, sortField, sortOrder,
            columnFiltersJson, module, action, operator, targetType, actorType, scope,
            dateFrom, dateTo, "", exportMode
        );
    }

    public String normalizedView() {
        return "detail".equalsIgnoreCase(view) ? "detail" : "header";
    }
}
