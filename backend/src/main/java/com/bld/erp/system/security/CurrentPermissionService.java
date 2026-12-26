package com.bld.erp.system.security;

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

    public String currentRoleCode() {
        return currentSessionService.currentRoleCode();
    }

    boolean accountManager() {
        return hasPermission(currentSessionService.accountUser().get("roleCode").toString(), "system.account_set.manage");
    }

    public boolean platformAdmin() {
        return "ADMIN".equals(currentSessionService.platformRoleCode());
    }

    public boolean hasPermission(String permissionCode) {
        return hasPermission(currentRoleCode(), permissionCode)
            || (permissionCode.equals("system.businessParams.manage") || permissionCode.equals("system.businessParams.read"))
               && platformAdmin() && hasPermission("ADMIN", permissionCode);
    }

    public void requireTenantAdmin(String permissionCode) {
        var target = com.bld.erp.system.tenant.TenantContext.requireTenant().accountSetId();
        if (!target.equals(currentSessionService.currentAccountSetId()))
            throw new ResponseStatusException(HttpStatus.CONFLICT,"账套已切换，请刷新后重试");
        requirePermission(permissionCode);
        if (!"ADMIN".equals(currentRoleCode()) && !platformAdmin())
            throw new ResponseStatusException(HttpStatus.FORBIDDEN,"仅管理员可以维护账套业务规则");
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
