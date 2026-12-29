package com.bld.erp.system.security;

import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

@Target({ElementType.METHOD, ElementType.TYPE})
@Retention(RetentionPolicy.RUNTIME)
public @interface RequirePermission {
    boolean anyOf() default false;
    String product() default "";
    String[] value() default {};
    Read read() default Read.NONE;

    // Authenticated reads with resource-specific checks in the handler or service.
    // A policy cannot be reused on a new URL or on a write.
    enum Read {
        NONE(),
        API_TOKENS("/api/system/api-tokens"),
        OPEN("/api/open/v1/whoami","/api/open/v1/openapi.json","/api/open/v1/stock",
             "/api/open/v1/materials","/api/open/v1/sales-orders","/api/open/v1/purchase-orders",
             "/api/open/v1/production-tasks","/api/open/v1/prices/history",
             "/api/open/v1/shortage","/api/open/v1/analytics/sales",
             "/api/open/v1/analytics/sales-trends","/api/open/v1/analytics/inventory",
             "/api/open/v1/analytics/inventory-movements","/api/open/v1/analytics/bom-kitting",
             "/api/open/v1/analytics/trade-and-margin","/api/open/v1/analytics/purchase",
             "/api/open/v1/analytics/production","/api/open/v1/analytics/outsourcing",
             "/api/open/v1/analytics/quality","/api/open/v1/analytics/boss-brief"),
        COLLABORATION(
            "/api/collaboration/recipients",
            "/api/collaboration/tasks",
            "/api/collaboration/tasks/summary",
            "/api/collaboration/tasks/{id}",
            "/api/collaboration/stream"),
        IMPORT_TYPE(
            "/api/master-data/import/templates",
            "/api/master-data/import/templates/{type}",
            "/api/master-data/import/jobs",
            "/api/master-data/import/jobs/{jobId}",
            "/api/master-data/import/jobs/{jobId}/error-receipt"),
        PRINT_DOCUMENT(
            "/api/documents/print-capabilities",
            "/api/documents/{documentType}/{billNo}/print-data",
            "/api/documents/{documentType}/{billNo}/export.csv",
            "/api/documents/{documentType}/{billNo}/print.html",
            "/api/documents/{documentType}/print-template",
            "/api/documents/print-templates",
            "/api/documents/{documentType}/{billNo}/print.pdf"),
        REPORT(
            "/api/reports/{reportKey}",
            "/api/reports/{reportKey}/export.csv"),
        WORKBENCH("/api/workbench/summary", "/api/workbench/preferences"),
        WORKSPACE(
            "/api/workspace/line-context",
            "/api/workspace/quick-search"),
        RETIRED(
            "/api/numbering/{documentType}/next"),
        LIST(
            "/api/system/operation-logs",
            "/api/lists/{listKey}",
            "/api/lists/purchase-order-tracking/export.csv",
            "/api/lists/{listKey}/export.csv",
            "/api/lists/operation-log-list/rows/{id}"),
        PERSONAL_PRESET(
            "/api/list-presets/{listKey}"),
        SESSION(
            "/api/documents/calendar",
            "/api/system/account-sets/current",
            "/api/system/period",
            "/api/system/navigation");

        public final java.util.Set<String> paths;
        Read(String... paths) { this.paths = java.util.Set.of(paths); }
    }
}
