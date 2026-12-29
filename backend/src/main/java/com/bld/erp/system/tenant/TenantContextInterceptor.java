package com.bld.erp.system.tenant;

import java.util.List;
import java.util.Set;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

import com.bld.erp.system.security.CurrentSessionService;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.method.HandlerMethod;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.web.servlet.AsyncHandlerInterceptor;

@Component
public class TenantContextInterceptor implements AsyncHandlerInterceptor {
    public static void requireCurrentAccount(HttpServletRequest request, HttpServletResponse response) {
        String expected = request.getHeader("X-Account-Set-Id");
        if (expected == null || expected.isBlank() || !expected.equals(TenantContext.requireTenant().accountSetId())) {
            response.setHeader("X-Account-Conflict", "true");
            throw new ResponseStatusException(HttpStatus.CONFLICT, "账套已切换，请刷新后重试");
        }
    }

    private static final Set<String> PLATFORM_EXACT_PATHS = Set.of(
        "/api/open/v1/openapi.json",
        "/api/system/health",
        "/api/system/backup-location",
        "/api/system/session",
        "/api/system/users",
        "/api/system/login",
        "/api/system/logout",
        "/api/system/regression-request-fence",
        "/api/system/account-sets/current",
        "/api/system/account-sets"
    );
    private static final List<String> PLATFORM_PREFIXES = List.of(
        "/api/system/api-tokens",
        "/api/system/managed-users",
        "/api/system/role-permissions",
        "/api/system/roles",
        "/api/system/departments",
        "/api/system/security-settings",
        "/api/system/notification-provider-settings",
        "/api/system/notification-outbox",
        "/api/system/password",
        "/api/system/password-reset-requests"
    );

    private static final Set<String> BOM_QUERY_PATHS = Set.of(
        "/api/production/boms/{id}/diff",
        "/api/production/boms/explosion", "/api/production/boms/explosion/export.csv",
        "/api/production/boms/where-used", "/api/production/boms/where-used/export.csv"
    );

    private final TenantJdbc tenantJdbc;
    private final TenantDataSourceRegistry registry;
    private final CurrentSessionService currentSessionService;

    public TenantContextInterceptor(CurrentSessionService currentSessionService, TenantDataSourceRegistry registry, TenantJdbc tenantJdbc) {
        this.tenantJdbc = tenantJdbc;
        this.registry = registry;
        this.currentSessionService = currentSessionService;
    }

    @Override
    public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler) {
        if (request.getDispatcherType()==jakarta.servlet.DispatcherType.ASYNC
                && "/api/collaboration/stream".equals(request.getRequestURI())) return true;
        if (!(handler instanceof HandlerMethod) || !request.getRequestURI().startsWith("/api/")) {
            return true;
        }
        var open=com.bld.erp.system.security.OpenAccess.get(request);
        if (open!=null) {
            try {
                TenantContext.setTenant(open.account());
                request.setAttribute("tenant.lease",registry.acquire());
                TenantContext.bindTimeZone(tenantJdbc);
                return true;
            } catch (RuntimeException ex) {
                afterCompletion(request,response,handler,ex);
                throw new ResponseStatusException(HttpStatus.UNAUTHORIZED,"密钥无效");
            }
        }
        if (isPlatformPath(request.getRequestURI())) {
            if (request.getRequestURI().matches("/api/system/account-sets/[^/]+/name")) {
                if (!currentSessionService.isAuthenticated())
                    throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "请先登录");
                if (!currentSessionService.currentAccountSet().get("id").toString().equals(request.getHeader("X-Account-Set-Id"))) {
                    response.setHeader("X-Account-Conflict", "true");
                    throw new ResponseStatusException(HttpStatus.CONFLICT, "账套已切换，请刷新后重试");
                }
            }
            TenantContext.setPlatform();
            return true;
        }
        if (!currentSessionService.isAuthenticated()) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "请先登录");
        }
        var account = currentSessionService.currentAccountSet();
        String expected = request.getHeader("X-Account-Set-Id");
        boolean write = !Set.of("GET", "HEAD", "OPTIONS").contains(request.getMethod());
        var pattern = String.valueOf(request.getAttribute(org.springframework.web.servlet.HandlerMapping.BEST_MATCHING_PATTERN_ATTRIBUTE));
        boolean partner = pattern.startsWith("/api/sales-prices/")
            || pattern.startsWith("/api/master-data/customer-material-prices")
            || pattern.startsWith("/api/master-data/supplier-material-prices");
        boolean production = pattern.startsWith("/api/production/") || request.getRequestURI().matches(
            "/api/(?:lists|list-presets|documents|document-lifecycle|document-locks)/(?:bom-list|production|material-issue|material-return|material-scrap|materialIssue|materialReturn|materialScrap|product-in|productIn|task-track|kit-analysis).*");
        boolean print = pattern.startsWith("/api/documents/") && (request.getRequestURI().startsWith("/api/documents/outsourcing-")
            || pattern.contains("/print-template")
            || pattern.endsWith("/print.pdf") || pattern.endsWith("/print-data") || pattern.endsWith("/print-sample-data"));
        boolean scopedRead = pattern.equals("/api/documents/calendar") || pattern.startsWith("/api/inventory/in-transit") || pattern.equals("/api/production/relay-kanban")
            || pattern.equals("/api/system/business-params") || pattern.startsWith("/api/sales/") || pattern.startsWith("/api/delivery-notices/") || pattern.startsWith("/api/sales-orders/")
            || pattern.startsWith("/api/sales-returns/") || pattern.startsWith("/api/sales-quotes/")
            || (pattern.startsWith("/api/reports/") && request.getAttribute(org.springframework.web.servlet.HandlerMapping.URI_TEMPLATE_VARIABLES_ATTRIBUTE)
                    instanceof java.util.Map<?,?> params && "sales-order-tracking".equals(params.get("reportKey")))
            || pattern.startsWith("/api/quality/") || pattern.startsWith("/api/collaboration/") || pattern.startsWith("/api/workspace/")
            || pattern.startsWith("/api/workbench/") || pattern.startsWith("/api/stock-preview/")
            || pattern.equals("/api/master-data/company-departments") || pattern.equals("/api/master-data/active-employees")
            || pattern.startsWith("/api/master-data/tube-sheet-costing/")
            || pattern.startsWith("/api/outsourcing/") && pattern.endsWith("/{billNo}")
            || Set.of("/api/sales-outs/{billNo}", "/api/stock-transfers/{billNo}",
                "/api/cash-transfers/{billNo}").contains(pattern);
        if ((expected != null || scopedRead || print || production || partner || BOM_QUERY_PATHS.contains(pattern)
                || pattern.startsWith("/api/lists/purchase-order-tracking")
                || (request.getAttribute(org.springframework.web.servlet.HandlerMapping.URI_TEMPLATE_VARIABLES_ATTRIBUTE)
                    instanceof java.util.Map<?,?> variables && Set.of("purchase-order-tracking","purchase-summary-report").contains(String.valueOf(variables.get("listKey")))) || pattern.startsWith("/api/purchase-requisitions/") || pattern.startsWith("/api/purchase-legacy")
                 || pattern.startsWith("/api/purchase-plans/") || pattern.startsWith("/api/purchase-orders/")
                 || pattern.startsWith("/api/purchase-ins/") || pattern.startsWith("/api/purchase-returns/")
                 || request.getRequestURI().startsWith("/api/master-data/fitment") || request.getRequestURI().startsWith("/api/master-data/import/") || write && request.getSession(false) != null)
                && !String.valueOf(account.get("id")).equals(expected)) {
            response.setHeader("X-Account-Conflict", "true");
            throw new ResponseStatusException(HttpStatus.CONFLICT, "账套已切换，请刷新后重试");
        }
        TenantContext.setTenant(account);
        try {
            currentSessionService.prepareTenantAccess(request, account, pattern.startsWith("/api/documents/"),
                write && pattern.startsWith("/api/sales/orders/") && pattern.contains("/attachments"));
            request.setAttribute("tenant.lease", registry.acquire());
            TenantContext.bindTimeZone(tenantJdbc);
        } catch (RuntimeException e) {
            TenantContext.clear();
            CurrentSessionService.finishTransfer(request);
            if (e instanceof ResponseStatusException status) throw status;
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "账套路由无效");
        }
        if (production && (write || pattern.startsWith("/api/production/"))) {
            try {
                currentSessionService.prepareProduction();
            } catch (RuntimeException ex) {
                afterCompletion(request,response,handler,ex);
                throw ex;
            }
        }
        return true;
    }

    @Override
    public void afterConcurrentHandlingStarted(HttpServletRequest request, HttpServletResponse response, Object handler) {
        afterCompletion(request, response, handler, null);
    }

    @Override
    public void afterCompletion(HttpServletRequest request, HttpServletResponse response, Object handler, Exception ex) {
        try {
            if (request.getAttribute("tenant.lease") instanceof TenantDataSourceRegistry.Lease lease) lease.close();
        } finally {
            request.removeAttribute("tenant.lease");
            TenantContext.clear();
            CurrentSessionService.finishTransfer(request);
        }
    }

    boolean isPlatformPath(String requestUri) {
        return requestUri.equals("/api/system/account-sets/manage")
            || requestUri.matches("/api/system/account-sets/[^/]+/(enabled|name)")
            || requestUri.startsWith("/api/system/account-sets/current/backups")
            || requestUri.startsWith("/api/system/account-sets/jobs/")
            || requestUri.equals("/api/system/account-sets/maintenance")
            || PLATFORM_EXACT_PATHS.contains(requestUri) || PLATFORM_PREFIXES.stream().anyMatch(path -> requestUri.equals(path) || requestUri.startsWith(path + "/"));
    }
}
