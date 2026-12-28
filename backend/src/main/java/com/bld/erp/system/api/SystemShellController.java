package com.bld.erp.system.api;

import static com.bld.erp.system.application.AccountGrantRoleService.VISIBLE_USER;
import java.util.List;
import java.util.Map;
import com.bld.erp.system.tenant.AccountSetView;

import com.bld.erp.system.security.CurrentSessionService;
import com.bld.erp.system.security.PasswordPolicy;
import com.bld.erp.system.security.RequirePermission;
import com.bld.erp.system.security.WriteAccess;
import com.bld.erp.system.security.WriteAccess.Policy;
import com.bld.erp.system.tenant.PlatformJdbc;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/system")
public class SystemShellController {
    private final PlatformJdbc jdbcTemplate;
    private final CurrentSessionService currentSessionService;
    private final PasswordPolicy passwordPolicy;

    public SystemShellController(PlatformJdbc jdbcTemplate, CurrentSessionService currentSessionService, PasswordPolicy passwordPolicy) {
        this.jdbcTemplate = jdbcTemplate;
        this.currentSessionService = currentSessionService;
        this.passwordPolicy = passwordPolicy;
    }

    @GetMapping("/session")
    public Map<String, Object> session() {
        if (!currentSessionService.isAuthenticated()) {
            return Map.of("authenticated", false);
        }
        var accountSet = AccountSetView.external(currentSessionService.currentAccountSet());
        var tenant = Map.of(
            "id", accountSet.get("id"),
            "code", accountSet.get("code"),
            "name", accountSet.get("name"),
            "environment", accountSet.get("environment"),
            "initialized", accountSet.get("initialized")
        );
        var period = Map.of(
            "accounting", accountSet.get("accountingPeriod"),
            "business", accountSet.get("businessPeriod")
        );
        String platformRole = currentSessionService.platformRoleCode();
        var user = new java.util.LinkedHashMap<>(currentSessionService.accountUser());
        if ("ADMIN".equals(platformRole) && !"ADMIN".equals(user.get("roleCode"))) {
            var effective = new java.util.LinkedHashSet<>(currentSessionService.permissionCodes(user.get("roleCode").toString()));
            currentSessionService.permissionCodes("ADMIN").stream()
                .filter(code -> code.equals("system.businessParams.read") || code.equals("system.businessParams.manage"))
                .forEach(effective::add);
            user.put("permissionCodes",List.copyOf(effective));
        }
        return Map.of(
            "authenticated", true,
            "platformRoleCode", platformRole,
            "isPlatformAdmin", "ADMIN".equals(platformRole),
            "user", user,
            "tenant", tenant,
            "period", period,
            "security", sessionSecurity()
        );
    }

    private Map<String, Object> sessionSecurity() {
        return Map.of(
            "sessionTimeoutMinutes", currentSessionService.sessionTimeoutMinutes(),
            "sessionMaxInactiveSeconds", currentSessionService.currentSessionMaxInactiveIntervalSeconds(),
            "passwordPolicy", passwordPolicy.currentPolicyMap()
        );
    }

    @GetMapping("/users")
    @RequirePermission("system.role_permission.manage")
    public Map<String, Object> users() {
        var users = jdbcTemplate.queryForList("""
            SELECT u.username,
                   u.display_name AS "displayName",
                   r.code AS "roleCode",
                   r.name AS "roleName"
            FROM sys_user u
            JOIN sys_user_role ur ON ur.user_id = u.id
            JOIN sys_role r ON r.id = ur.role_id
            WHERE u.enabled = TRUE
              AND r.enabled = TRUE AND %s
            ORDER BY CASE r.code WHEN 'ADMIN' THEN 0 WHEN 'WAREHOUSE' THEN 1 WHEN 'FINANCE' THEN 2 ELSE 3 END, u.username
            """.formatted(VISIBLE_USER), "ADMIN".equals(currentSessionService.platformRoleCode()), currentSessionService.currentUserId());
        return Map.of("users", users);
    }

    @GetMapping("/account-sets")
    public Map<String, Object> accountSets() {
        if (!currentSessionService.isAuthenticated()) {
            var publicChoices = currentSessionService.availableAccountSets().stream()
                .map(accountSet -> Map.of(
                    "code", accountSet.get("code"),
                    "name", accountSet.get("name")
                ))
                .toList();
            return Map.of("accountSets", publicChoices);
        }
        return Map.of(
            "accountSets", currentSessionService.availableAccountSets().stream().map(AccountSetView::external).toList(),
            "current", AccountSetView.external(currentSessionService.currentAccountSet())
        );
    }

    @PostMapping("/login")
    @WriteAccess(Policy.LOGIN)
    public Map<String, Object> login(@RequestBody LoginRequest request) {
        currentSessionService.login(request.username(), request.password(), request.accountSetCode());
        return session();
    }

    @PostMapping("/logout")
    @WriteAccess(Policy.LOGOUT)
    public Map<String, Object> logout() {
        currentSessionService.logout();
        return Map.of("ok", true);
    }

    @RequirePermission(read = RequirePermission.Read.SESSION)
    @GetMapping("/period")
    public Map<String, Object> period() {
        var account = AccountSetView.external(currentSessionService.currentAccountSet());
        return Map.of(
            "accountingPeriod", account.get("accountingPeriod"),
            "businessPeriod", account.get("businessPeriod"),
            "locked", false
        );
    }

    @RequirePermission(read = RequirePermission.Read.SESSION)
    @GetMapping("/navigation")
    public Map<String, Object> navigation() {
        return Map.of(
            "modules", List.of(
                "销售管理",
                "采购管理",
                "库存管理",
                "资金管理",
                "生产管理",
                "委外管理",
                "基础资料",
                "系统设置"
            ),
            "excluded", List.of("老板参谋", "客户经营", "协同助手", "自定义中心")
        );
    }

    public record LoginRequest(String username, String password, String accountSetCode) {
    }
}
