package com.bld.erp.system.application;

import com.bld.erp.system.tenant.PlatformJdbc;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

/** Runs inside the platform user mutation transaction, including employee unlink and audit. */
public final class AccountGrantRoleService {
    private final com.bld.erp.system.security.CurrentSessionService sessions;
    private final PlatformJdbc jdbcTemplate;

    public AccountGrantRoleService(PlatformJdbc jdbcTemplate, com.bld.erp.system.security.CurrentSessionService sessions) {
        this.sessions = sessions;
        this.jdbcTemplate = jdbcTemplate;
    }

    private static void require(boolean allowed) {
        if (!allowed) throw new ResponseStatusException(HttpStatus.FORBIDDEN, "超出当前授权范围");
    }

    public void checkRole(String role, List<String> permissions) {
        var actor = sessions.platformRoleCode();
        if ("ADMIN".equals(actor)) return;
        require(!"ADMIN".equals(role) && sessions.permissionCodes(actor).containsAll(permissions));
    }

    /** Global user data is visible only when every active membership is manageable. Alias u is sys_user. */
    public static final String VISIBLE_USER = """
        (? OR (EXISTS (SELECT FROM sys_user_account_set member WHERE member.enabled AND member.user_id=u.id)
              AND NOT EXISTS (SELECT FROM sys_user_role ur JOIN sys_role role ON role.id=ur.role_id
                              WHERE ur.user_id=u.id AND role.code='ADMIN')
              AND NOT EXISTS (
                  SELECT FROM sys_user_account_set member WHERE member.enabled AND member.user_id=u.id
                  AND NOT EXISTS (
                      SELECT FROM sys_user_account_set actor
                      JOIN sys_account_set a ON a.id=actor.account_set_id AND a.enabled AND a.status='READY'
                      JOIN sys_role role ON role.id=actor.role_id AND role.enabled
                      JOIN sys_permission p ON p.role_id=role.id AND p.enabled
                      WHERE actor.enabled AND actor.user_id=?::uuid AND actor.account_set_id=member.account_set_id
                        AND p.permission_code='system.account_set.manage'))))
        """;

    public void checkTarget(String userId) {
        checkTarget(userId, false);
    }

    private void checkTarget(String userId, boolean creating) {
        if(jdbcTemplate.queryForList("SELECT id FROM sys_user WHERE id=?::uuid FOR UPDATE",userId).isEmpty())
            throw new ResponseStatusException(HttpStatus.NOT_FOUND,"用户不存在");
        if ("ADMIN".equals(sessions.platformRoleCode())) return;
        require(!sessions.currentUserId().equals(userId));
        for (String code : jdbcTemplate.queryForList("""
            SELECT r.code FROM sys_user_role ur JOIN sys_role r ON r.id=ur.role_id WHERE ur.user_id=?::uuid
            """, String.class,userId)) checkRole(code,sessions.permissionCodes(code));
        var grants = jdbcTemplate.queryForList("""
            SELECT account_set_id::text AS id,r.code FROM sys_user_account_set g JOIN sys_role r ON r.id=g.role_id
            WHERE g.user_id=?::uuid AND g.enabled
            """,userId);
        require(creating || !grants.isEmpty());
        for (var grant : grants) checkAccount(grant.get("id").toString(),grant.get("code").toString());
    }

    private void checkAccount(String id, String role) {
        if ("ADMIN".equals(sessions.platformRoleCode())) return;
        var actorRoles = jdbcTemplate.queryForList("""
            SELECT r.code FROM sys_user_account_set g JOIN sys_role r ON r.id=g.role_id AND r.enabled
            JOIN sys_account_set a ON a.id=g.account_set_id AND a.enabled AND a.status='READY'
            WHERE g.user_id=?::uuid AND g.account_set_id=?::uuid AND g.enabled FOR SHARE
            """,String.class,sessions.currentUserId(),id);
        require(actorRoles.size()==1);
        var held = sessions.permissionCodes(actorRoles.getFirst());
        require(held.contains("system.account_set.manage"));
        if (role!=null) {
            var requested=sessions.permissionCodes(role);
            checkRole(role,requested);
            require(held.containsAll(requested));
        }
    }

    public void lockAdministration() {
        jdbcTemplate.queryForList("SELECT pg_advisory_xact_lock(268)");
    }

    public void requireAdministrator() {
        if(!jdbcTemplate.queryForObject("""
            SELECT EXISTS(SELECT FROM sys_user u JOIN sys_user_role ur ON ur.user_id=u.id
              JOIN sys_role r ON r.id=ur.role_id AND r.enabled AND r.code='ADMIN'
              JOIN sys_user_account_set g ON g.user_id=u.id AND g.enabled JOIN sys_role ar ON ar.id=g.role_id AND ar.enabled
              JOIN sys_account_set a ON a.id=g.account_set_id AND a.enabled AND a.status='READY'
              WHERE u.enabled AND NOT EXISTS (SELECT FROM sys_account_set_job j
                WHERE j.account_set_id=a.id AND j.job_type='ARCHIVE' AND j.status IN ('PENDING','RUNNING','RETRYING')))
            """,Boolean.class)) throw new ResponseStatusException(HttpStatus.CONFLICT,"至少保留一名可登录的系统管理员");
    }

    public void invalidate(String userId) {
        jdbcTemplate.update("UPDATE sys_user SET active_session_token=NULL,active_session_started_at=NULL,session_generation=session_generation+1 WHERE id=?::uuid",userId);
        jdbcTemplate.update("DELETE FROM sys_session_account_scope WHERE user_id=?::uuid",userId);
        sessions.disconnectUserStreams(userId);
    }

    public boolean replace(String userId, List<String> accountSetCodes, Map<String, String> knownAccountSets,
                        String defaultAccountSetCode, String defaultRole, Map<String, String> requestedRoles, boolean creating) {
        if (accountSetCodes == null || accountSetCodes.isEmpty()) throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"请至少授权一个账套");
        checkTarget(userId, creating);
        var ready = jdbcTemplate.queryForList("SELECT id::text FROM sys_account_set WHERE enabled AND status='READY' ORDER BY id FOR SHARE",String.class);
        if (!ready.containsAll(knownAccountSets.values())) throw new ResponseStatusException(HttpStatus.CONFLICT);
        var roles = requestedRoles == null ? Map.<String, String>of() : requestedRoles;
        if (!knownAccountSets.keySet().containsAll(roles.keySet())) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "角色必须对应所选账套");
        }

        var previous = jdbcTemplate.queryForList("""
            SELECT a.code, g.role_id::text AS id FROM sys_user_account_set g
            JOIN sys_account_set a ON a.id=g.account_set_id
            WHERE g.user_id=?::uuid AND g.enabled AND g.role_id IS NOT NULL AND a.enabled AND a.status='READY'
            """, userId).stream().collect(java.util.stream.Collectors.toMap(
                row -> row.get("code").toString(), row -> row.get("id").toString()));
        boolean hiddenDefault = jdbcTemplate.queryForObject("""
            SELECT EXISTS(SELECT FROM sys_user_account_set g JOIN sys_account_set a ON a.id=g.account_set_id
              WHERE g.user_id=?::uuid AND g.enabled AND g.is_default AND (a.status<>'READY' OR NOT a.enabled))
            """,Boolean.class,userId);
        var next = new java.util.HashMap<String,String>();
        // Clear only revoked rows and a displaced READY default before assigning its replacement.
        for (var code : previous.keySet()) {
            boolean keep = knownAccountSets.containsKey(code);
            if (keep && code.equals(defaultAccountSetCode)) continue;
            jdbcTemplate.update("""
                UPDATE sys_user_account_set g SET enabled=?, is_default=false,updated_at=now(),version=g.version+1
                FROM sys_account_set a WHERE g.user_id=?::uuid AND g.account_set_id=a.id AND a.code=?
                  AND a.enabled AND a.status='READY' AND g.enabled AND (g.is_default OR NOT ?)
                """,keep,userId,code,keep);
        }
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
            checkAccount(knownAccountSets.get(accountSetCode),roleCode);
            next.put(accountSetCode,matches.getFirst().get("id").toString());
            jdbcTemplate.update("""
                INSERT INTO sys_user_account_set (user_id, account_set_id, role_code, role_id, is_default, enabled)
                VALUES (?::uuid, ?::uuid, ?, ?::uuid, ?, TRUE)
                ON CONFLICT (user_id, account_set_id) DO UPDATE
                SET role_id = EXCLUDED.role_id, role_code = EXCLUDED.role_code,
                    is_default = EXCLUDED.is_default,
                    enabled = TRUE,
                    updated_at = now(),
                    version = sys_user_account_set.version + 1
                WHERE NOT sys_user_account_set.enabled OR sys_user_account_set.role_id<>excluded.role_id
                    OR sys_user_account_set.is_default<>excluded.is_default
                """, userId, knownAccountSets.get(accountSetCode), "ADMIN".equals(roleCode) ? "ADMIN" : "MEMBER", matches.get(0).get("id"), !hiddenDefault && accountSetCode.equals(defaultAccountSetCode));
        }
        return !next.equals(previous);
    }
}
