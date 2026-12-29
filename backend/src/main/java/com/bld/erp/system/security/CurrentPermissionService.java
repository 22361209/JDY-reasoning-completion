package com.bld.erp.system.security;

import com.bld.erp.system.tenant.TenantContext;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;
import org.springframework.beans.factory.annotation.Qualifier;
import com.bld.erp.system.tenant.PlatformJdbc;
import org.springframework.stereotype.Service;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

@Service
public class CurrentPermissionService {
    private final PlatformJdbc jdbcTemplate;
    private final CurrentSessionService currentSessionService;

    public CurrentPermissionService(@Qualifier("platformJdbcTemplate") PlatformJdbc jdbcTemplate, CurrentSessionService currentSessionService) {
        this.jdbcTemplate = jdbcTemplate;
        this.currentSessionService = currentSessionService;
    }

    public static final String BACKDATE = "document.date.backdate";

    public String currentRoleCode() {
        return currentSessionService.currentRoleCode();
    }

    boolean accountManager() {
        return hasPermission(currentSessionService.accountUser().get("roleCode").toString(), "system.account_set.manage");
    }

    public boolean platformAdmin() {
        return "ADMIN".equals(currentSessionService.platformRoleCode());
    }

    /** Menu visibility from the prepared shell snapshot, including the platform settings exception. */
    public boolean hasAccountMenuPermission(String code) {
        return CurrentSessionService.transactionMenuPermission(code);
    }

    public boolean hasPermission(String permissionCode) {
        if (permissionCode == null || permissionCode.isBlank()) return false;
        if (OpenAccess.current()!=null) return OpenAccess.current().scopes().contains(permissionCode);
        var scoped=CurrentSessionService.preparedPermission(permissionCode);
        if (scoped!=null) return scoped;
        var granted = CurrentSessionService.transactionPermission(permissionCode);
        if (granted != null && !permissionCode.startsWith("system.businessParams."))
            return granted && !"finance.settle".equals(permissionCode) && !"finance.report.view".equals(permissionCode);
        return hasPermission(currentRoleCode(), permissionCode)
            || (permissionCode.equals("system.businessParams.manage") || permissionCode.equals("system.businessParams.read"))
               && platformAdmin() && hasPermission("ADMIN", permissionCode);
    }

    private static final String GRANT = CurrentPermissionService.class.getName()+".adminGrant";
    private record AdminGrant(TenantContext.Snapshot target, String permission, String username) {}

    // Called by the MVC guard only after checking the specific write permission.
    void prepareTenantAdmin(HttpServletRequest request, String permission) {
        request.removeAttribute(GRANT);
        var target = TenantContext.requireTenant();
        if (!target.accountSetId().equals(currentSessionService.currentAccountSetId()))
            throw new ResponseStatusException(HttpStatus.CONFLICT,"账套已切换，请刷新后重试");
        if ("ADMIN".equals(currentRoleCode()) || platformAdmin())
            request.setAttribute(GRANT,new AdminGrant(target,permission,currentSessionService.currentUsername()));
        else if (permission.equals("system.businessParams.manage"))
            throw new ResponseStatusException(HttpStatus.FORBIDDEN,"仅管理员可以维护账套业务规则");
    }

    // No platform I/O while holding a tenant connection. Internal callers fail closed.
    public static String requirePreparedAdmin(String permission) {
        if (!(RequestContextHolder.getRequestAttributes() instanceof ServletRequestAttributes attrs)
                || !(attrs.getRequest().getAttribute(GRANT) instanceof AdminGrant grant)
                || !permission.equals(grant.permission()))
            throw new ResponseStatusException(HttpStatus.FORBIDDEN,"仅管理员可以维护账套业务规则");
        if (!grant.target().equals(TenantContext.requireTenant()))
            throw new ResponseStatusException(HttpStatus.CONFLICT,"账套已切换，请刷新后重试");
        return grant.username();
    }

    public void requirePlatformPermission(String permissionCode) {
        if (!hasPermission(currentSessionService.platformRoleCode(), permissionCode)) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Missing platform permission");
        }
    }

    private boolean hasPermission(String roleCode, String permissionCode) {
        if ("finance.settle".equals(permissionCode) || "finance.report.view".equals(permissionCode)) {
            return false;
        }
        var count = jdbcTemplate.queryForObject("""
            SELECT count(*)
            FROM sys_permission p
            JOIN sys_role r ON r.id = p.role_id
            JOIN sys_permission_catalog c ON c.permission_code = p.permission_code
            WHERE r.code = ?
              AND r.enabled = TRUE
              AND p.permission_code = ?
              AND p.enabled = TRUE
              AND c.enabled = TRUE
            """, Integer.class, roleCode, permissionCode);
        return count != null && count > 0;
    }

    public void requirePermission(String permissionCode) {
        if (!hasPermission(permissionCode)) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Missing permission: " + permissionCode);
        }
    }
}
