package com.jdy.erp.system.application;

import com.jdy.erp.system.tenant.PlatformJdbc;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

/** Runs inside the platform user mutation transaction, including employee unlink and audit. */
public final class AccountGrantRoleService {
    private final PlatformJdbc jdbcTemplate;

    public AccountGrantRoleService(PlatformJdbc jdbcTemplate) {
        this.jdbcTemplate = jdbcTemplate;
    }

    public void replace(String userId, List<String> accountSetCodes, Map<String, String> knownAccountSets,
                        String defaultAccountSetCode, String defaultRole, Map<String, String> requestedRoles) {
        jdbcTemplate.queryForObject("SELECT id::text FROM sys_user WHERE id=?::uuid FOR UPDATE", String.class, userId);
        var roles = requestedRoles == null ? Map.<String, String>of() : requestedRoles;
        if (!knownAccountSets.keySet().containsAll(roles.keySet())) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "角色必须对应所选账套");
        }

        var previous = jdbcTemplate.queryForList("""
            SELECT a.code, g.role_id::text AS id FROM sys_user_account_set g
            JOIN sys_account_set a ON a.id=g.account_set_id
            WHERE g.user_id=?::uuid AND g.enabled AND g.role_id IS NOT NULL
            """, userId).stream().collect(java.util.stream.Collectors.toMap(
                row -> row.get("code").toString(), row -> row.get("id").toString()));
        jdbcTemplate.update("""
            UPDATE sys_user_account_set
            SET enabled = FALSE,
                is_default = FALSE,
                updated_at = now(),
                version = version + 1
            WHERE user_id = ?::uuid
            """, userId);
        for (var accountSetCode : accountSetCodes) {
            var roleId = roles.getOrDefault(accountSetCode, previous.get(accountSetCode));
            var matches = jdbcTemplate.queryForList("""
                SELECT id::text AS id, code FROM sys_role WHERE enabled AND
                    CASE WHEN ? THEN id::text = ? ELSE code = ? END FOR SHARE
                """, roles.containsKey(accountSetCode) || roleId != null, roleId, defaultRole);
            if (matches.size() != 1) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "请选择已启用的账套角色");
            }
            var roleCode = matches.get(0).get("code").toString();
            jdbcTemplate.update("""
                INSERT INTO sys_user_account_set (user_id, account_set_id, role_code, role_id, is_default, enabled)
                VALUES (?::uuid, ?::uuid, ?, ?::uuid, ?, TRUE)
                ON CONFLICT (user_id, account_set_id) DO UPDATE
                SET role_id = EXCLUDED.role_id, role_code = EXCLUDED.role_code,
                    is_default = EXCLUDED.is_default,
                    enabled = TRUE,
                    updated_at = now(),
                    version = sys_user_account_set.version + 1
                """, userId, knownAccountSets.get(accountSetCode), "ADMIN".equals(roleCode) ? "ADMIN" : "MEMBER", matches.get(0).get("id"), accountSetCode.equals(defaultAccountSetCode));
        }
    }
}
