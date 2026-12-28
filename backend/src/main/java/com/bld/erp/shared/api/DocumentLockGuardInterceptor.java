package com.bld.erp.shared.api;

import java.util.Map;
import org.springframework.web.method.HandlerMethod;
import java.util.regex.Pattern;

import com.bld.erp.shared.application.DocumentLockService;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.stereotype.Component;
import org.springframework.web.servlet.HandlerInterceptor;

@Component
public class DocumentLockGuardInterceptor implements HandlerInterceptor {
    private static final Map<String, String> API_PREFIX_TO_TYPE = Map.ofEntries(
        Map.entry("/api/cash-transfers/", "cashTransfer"),
        Map.entry("/api/sales-quotes/", "salesQuote"),
        Map.entry("/api/sales-orders/", "salesOrder"),
        Map.entry("/api/delivery-notices/", "deliveryNotice"),
        Map.entry("/api/sales-outs/", "salesOut"),
        Map.entry("/api/sales-returns/", "salesReturn"),
        Map.entry("/api/purchase-orders/", "purchaseOrder"),
        Map.entry("/api/purchase-ins/", "purchaseIn"),
        Map.entry("/api/purchase-returns/", "purchaseReturn"),
        Map.entry("/api/other-stock-ins/", "otherStockIn"),
        Map.entry("/api/other-stock-outs/", "otherStockOut"),
        Map.entry("/api/stock-transfers/", "stockTransfer"),
        Map.entry("/api/stock-counts/", "stockCount"),
        Map.entry("/api/stock-count-gains/", "stockCountGain"),
        Map.entry("/api/stock-count-losses/", "stockCountLoss"),
        Map.entry("/api/production/plans/", "productionPlan"),
        Map.entry("/api/production/tasks/", "productionTask"),
        Map.entry("/api/production/material-issues/", "materialIssue"),
        Map.entry("/api/production/material-returns/", "materialReturn"),
        Map.entry("/api/production/material-scraps/", "materialScrap"),
        Map.entry("/api/production/product-ins/", "productIn")
    );
    private static final Pattern DOCUMENT_LIFECYCLE =
        Pattern.compile("^/api/document-lifecycle/([^/]+)/([^/]+)/.+$");

    private final DocumentLockService lockService;

    public DocumentLockGuardInterceptor(DocumentLockService lockService) {
        this.lockService = lockService;
    }

    @Override
    public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler) {
        if (!(handler instanceof HandlerMethod endpoint)) return true;
        if ("/api/production/plans/{id}/lines/{lineId}/watch".equals(
                request.getAttribute(org.springframework.web.servlet.HandlerMapping.BEST_MATCHING_PATTERN_ATTRIBUTE))) return true;
        var method = request.getMethod();
        if ("GET".equalsIgnoreCase(method) || "OPTIONS".equalsIgnoreCase(method)) {
            return true;
        }
        var path = request.getRequestURI();
        // Only defer these exact endpoints. execute() checks the edit lock after receipt replay.
        if ("POST".equals(method) && endpoint.getBeanType()==com.bld.erp.production.api.ProductionController.class
                && (endpoint.getMethod().getName().equals("replenish") && path.matches("/api/production/product-ins/[^/]+/lines/[^/]+/replenish")
                || endpoint.getMethod().getName().equals("pushDownPlan") && path.matches("/api/production/plans/[^/]+/push-down")
                || endpoint.getMethod().getName().equals("createTaskFromPlan") && path.matches("/api/production/plans/[^/]+/tasks")
                || endpoint.getMethod().getName().equals("generateTasks") && path.matches("/api/production/plans/[^/]+/generate-tasks")
                || endpoint.getMethod().getName().equals("generateRequisition") && path.matches("/api/production/plans/[^/]+/generate-requisition"))) return true;
        if (endpoint.getMethod().getName().equals("preview") && "POST".equals(method)
                && ("/api/production/plans/netting-preview".equals(path)
                    || "/api/production/plans/netting-preview/".equals(path))) return true;
        if (path.startsWith("/api/document-locks/")) {
            return true;
        }
        if (path.matches("^/api/document-lifecycle/[^/]+/actions/batch/.+$")) return true;
        var lifecycle = DOCUMENT_LIFECYCLE.matcher(path);
        if (lifecycle.matches()) {
            lockService.assertWritable(lifecycle.group(1), lifecycle.group(2));
            return true;
        }
        for (var entry : API_PREFIX_TO_TYPE.entrySet()) {
            if (path.startsWith(entry.getKey())) {
                var tail = path.substring(entry.getKey().length());
                var slash = tail.indexOf('/');
                var billNo = slash >= 0 ? tail.substring(0, slash) : tail;
                if (!billNo.isBlank() && !"draft".equals(billNo)) {
                    lockService.assertWritable(entry.getValue(), billNo);
                }
                return true;
            }
        }
        return true;
    }
}
