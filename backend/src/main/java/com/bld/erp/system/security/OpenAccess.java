package com.bld.erp.system.security;

import com.bld.erp.system.tenant.TenantContext;
import jakarta.servlet.http.HttpServletRequest;
import java.time.Instant;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.web.context.request.*;
import org.springframework.web.server.ResponseStatusException;

/** Request only. Never a session identity or a platform admin. */
public record OpenAccess(UUID id, String name, String prefix, Map<String,Object> account,
                         Set<String> scopes, boolean allowWriteDraft, Instant expiresAt) {
    public static final String ROOT="/api/open/v1";
    public static final String SALES="sales.order.create", PURCHASE="purchase.order.create";
    public static final Set<String> WRITES=Set.of(SALES,PURCHASE);
    private static final Map<String,String> ANALYTICS=Map.of(
        "analytics/sales-trends","sales.order.read","analytics/inventory","inventory.stock.view",
        "analytics/inventory-movements","inventory.stock.view","analytics/bom-kitting","inventory.stock.view");
    public static final Map<String,String> ROUTES=Map.of(
        "shortage","inventory.stock.view", "analytics/sales","sales.order.read",
        "stock","inventory.stock.view", "materials","master.product.read",
        "sales-orders","sales.order.read", "purchase-orders","purchase.order.read",
        "production-tasks","production.task.read", "drafts/sales-orders",SALES,
        "drafts/purchase-orders",PURCHASE);
    public static final Map<String,String> LABELS=Map.ofEntries(
        Map.entry("inventory.stock.view","库存"),
        Map.entry("master.product.read","物料"),
        Map.entry("sales.order.read","销售订单"),
        Map.entry("purchase.order.read","采购订单"),
        Map.entry("production.task.read","生产任务"),
        Map.entry(SALES,"建销售草稿"),
        Map.entry(PURCHASE,"建采购草稿"),
        Map.entry("master.customerMaterialPrice.read","客户价格"),
        Map.entry("master.supplierMaterialPrice.read","供应商价格"),
        Map.entry("sales.out.read","销售出库（统计及成交价）"),
        Map.entry("purchase.return.read","采购退货（往来净额扣减）"),
        Map.entry("purchase.in.read","采购入库（统计及成交价）"));
    public static final String ATTRIBUTE=OpenAccess.class.getName();

    public static String digest(String input) {
        try {
            return HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256").digest(input.getBytes(java.nio.charset.StandardCharsets.UTF_8)));
        } catch (java.security.NoSuchAlgorithmException ex) { throw new IllegalStateException(ex); }
    }

    public static OpenAccess get(HttpServletRequest request) {
        return (OpenAccess)request.getAttribute(ATTRIBUTE);
    }

    public static OpenAccess current() {
        if (!(RequestContextHolder.getRequestAttributes() instanceof ServletRequestAttributes attrs)) return null;
        var access=get(attrs.getRequest());
        if (access!=null && !TenantContext.requireTenant().accountSetId().equals(access.account.get("id")))
            throw forbidden();
        return access;
    }

    public static OpenAccess require() {
        var access=current();
        if (access==null) throw forbidden();
        return access;
    }

    public static ResponseStatusException forbidden() {
        return new ResponseStatusException(HttpStatus.FORBIDDEN,"密钥无权访问");
    }

    public String actor() { return "API Token: "+name+" ("+prefix+")"; }

    public void check(String permission) {
        if (!scopes.contains(permission) || WRITES.contains(permission) && !allowWriteDraft) throw forbidden();
    }

    public void checkRoute(String path) {
        String permission=ROUTES.getOrDefault(path,ANALYTICS.get(path));
        if ("analytics/bom-kitting".equals(path)) check("production.task.read");
        if ("analytics/trade-and-margin".equals(path) && !scopes.contains("sales.out.read")) check("purchase.in.read");
        if (permission!=null) check(permission);
        if ("shortage".equals(path)) check("sales.order.read");
    }

    public static boolean allowed(String method,String path) {
        if (!path.startsWith(ROOT+"/")) return false;
        String key=path.substring(ROOT.length()+1);
        if (ANALYTICS.containsKey(key) || Set.of("whoami","openapi.json","prices/history","analytics/trade-and-margin").contains(key)) return method.equals("GET");
        return ROUTES.containsKey(key) && method.equals(key.startsWith("drafts/")?"POST":"GET");
    }
}
