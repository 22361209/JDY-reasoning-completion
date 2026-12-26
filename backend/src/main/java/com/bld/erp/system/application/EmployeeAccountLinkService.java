package com.bld.erp.system.application;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;

import com.bld.erp.shared.application.OperationLogCommand;
import com.bld.erp.shared.application.OperationLogService;
import com.bld.erp.system.security.CurrentSessionService;
import jakarta.servlet.http.HttpSession;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import com.bld.erp.system.tenant.PlatformJdbc;
import com.bld.erp.system.tenant.TenantContext;
import com.bld.erp.system.tenant.TenantJdbc;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;
import org.springframework.web.server.ResponseStatusException;

@Service
public class EmployeeAccountLinkService {
    private final PlatformJdbc platformJdbcTemplate;
    private final TenantJdbc tenantJdbcTemplate;
    private final CurrentSessionService currentSessionService;
    private final OperationLogService operationLogService;
    private final TransactionTemplate platformTransactions,tenantTransactions;

    public EmployeeAccountLinkService(
        @Qualifier("platformJdbcTemplate") PlatformJdbc platformJdbcTemplate,
        TenantJdbc tenantJdbcTemplate,
        CurrentSessionService currentSessionService,
        OperationLogService operationLogService,
        @Qualifier("tenantTransactionManager") PlatformTransactionManager tenantManager,
        @Qualifier("platformTransactionManager") PlatformTransactionManager platformTransactionManager
    ) {
        this.platformJdbcTemplate = platformJdbcTemplate;
        this.tenantJdbcTemplate = tenantJdbcTemplate;
        this.currentSessionService = currentSessionService;
        this.operationLogService = operationLogService;
        this.tenantTransactions=new TransactionTemplate(tenantManager);
        this.platformTransactions = new TransactionTemplate(platformTransactionManager);
    }

    public List<Map<String, Object>> currentAccountLinks() {
        var tenant = requireCurrentSessionTenant();
        var session = requireCurrentSession();
        var scopeToken = currentScopeToken(tenant, session, false);
        return currentAccountLinks(tenant, scopeToken);
    }

    private List<Map<String, Object>> currentAccountLinks(TenantContext.Snapshot tenant, String scopeToken) {
        var grants = platformJdbcTemplate.queryForList("""
            SELECT uas.id::text AS "grantId",
                   u.username,u.id AS "userId",
                   COALESCE(uas.employee_code, '') AS "employeeCode",
                   uas.version AS "grantVersion"
            FROM sys_user_account_set uas
            JOIN sys_user u ON u.id = uas.user_id
            WHERE uas.account_set_id = ?::uuid
              AND uas.enabled = TRUE
            ORDER BY u.username
            """, tenant.accountSetId());
        var employeeCodes = grants.stream()
            .map(row -> String.valueOf(row.get("employeeCode")))
            .filter(code -> !code.isBlank())
            .distinct()
            .toList();
        var employees = employeesByCode(employeeCodes);
        var result = new ArrayList<Map<String, Object>>(grants.size());
        for (var grant : grants) {
            var employeeCode = String.valueOf(grant.get("employeeCode"));
            var employee = employees.get(employeeCode);
            var row = new LinkedHashMap<String, Object>();
            row.put("grantId", grant.get("grantId"));
            row.put("userId",grant.get("userId"));
            row.put("username", grant.get("username"));
            row.put("grantVersion", grant.get("grantVersion"));
            row.put("scopeToken", scopeToken);
            row.put("employeeCode", employeeCode);
            row.put("employeeName", employee == null ? "" : employee.get("name"));
            row.put("employeeEnabled", employee != null && Boolean.TRUE.equals(employee.get("enabled")));
            row.put("employeeAuditStatus", employee == null ? "" : employee.get("auditStatus"));
            result.add(row);
        }
        return List.copyOf(result);
    }

    public List<Map<String,Object>> candidates(String q,int page) {
        var route=requireCurrentSessionTenant();
        if(q.length()>100 || page<1 || page>10000) throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"查询条件无效");
        var used=platformJdbcTemplate.queryForList("""
            SELECT employee_code FROM sys_user_account_set WHERE account_set_id=?::uuid
              AND enabled AND employee_code IS NOT NULL
            """,String.class,route.accountSetId());
        return tenantJdbcTemplate.queryForList("""
            SELECT code,name FROM md_employee WHERE enabled AND audit_status='AUDITED'
              AND NOT (code=ANY(?::text[])) AND strpos(lower(code||' '||name),lower(?))>0
            ORDER BY name,code LIMIT 100 OFFSET ?
            """,used.toArray(String[]::new),q,(page-1)*100);
    }

    private String unboundName(UUID userId,long version,TenantContext.Snapshot route) {
        new AccountGrantRoleService(platformJdbcTemplate,currentSessionService).checkTarget(userId.toString());
        var users=platformJdbcTemplate.queryForList("""
            SELECT u.display_name FROM sys_user u JOIN sys_user_account_set g ON g.user_id=u.id
            WHERE u.id=? AND g.account_set_id=?::uuid AND g.enabled AND g.version=?
            AND nullif(g.employee_code,'') IS NULL FOR UPDATE OF g
            """,String.class,userId,route.accountSetId(),version);
        if(users.isEmpty()) throw new ResponseStatusException(HttpStatus.CONFLICT,"授权已变化或已关联员工");
        return users.getFirst();
    }

    public Object createAndBind(UUID userId,long version,String scopeToken) {
        var route=requireCurrentSessionTenant();
        return withEmployee(scopeToken,()->unboundName(userId,version,route),code->{
            unboundName(userId,version,route);
            return saveCurrentAccountLink(route,userId.toString(),code,version,scopeToken);
        });
    }

    // Both entry points finish user changes and binding in the same final platform transaction.
    public Object withEmployee(String scopeToken,java.util.function.Supplier<String> prepare,
                               java.util.function.Function<String,Object> finish) {
        if(prepare==null) return platformTransactions.execute(tx->finish.apply(null));
        var route=requireCurrentSessionTenant();
        var session=requireCurrentSession();
        var id=UUID.randomUUID();
        var code="YG"+id.toString().replace("-","").substring(0,16).toUpperCase(java.util.Locale.ROOT);
        Runnable fence=()->{
            new AccountGrantRoleService(platformJdbcTemplate,currentSessionService).lockAdministration();
            if(!currentScopeToken(route,session,true).equals(scopeToken))
                throw new ResponseStatusException(HttpStatus.CONFLICT,"账套已变化");
        };
        var name=platformTransactions.execute(tx->{
            fence.run();
            var display=prepare.get();
            platformJdbcTemplate.update("""
                INSERT INTO employee_creation_pending(employee_id,employee_code,account_set_id,database_id)
                VALUES(?,?,?::uuid,?::uuid)
                """,id,code,route.accountSetId(),route.databaseId());
            return display;
        });
        try {
            tenantTransactions.executeWithoutResult(tx->{
                tenantJdbcTemplate.queryForList("SELECT pg_advisory_xact_lock(hashtextextended(?,269))",id.toString());
                platformTransactions.executeWithoutResult(check->{
                    lockIntent(id);
                    if(!pending(route,id,code))
                        throw new ResponseStatusException(HttpStatus.CONFLICT,"员工建档已超时，请刷新");
                });
                tenantJdbcTemplate.queryForList("SELECT pg_advisory_xact_lock(hashtextextended(?,268))",route.accountSetId()+name);
                if(!tenantJdbcTemplate.queryForList("SELECT id FROM md_employee WHERE name=? LIMIT 1",name).isEmpty())
                    throw new ResponseStatusException(HttpStatus.CONFLICT,"已有同名员工，请核实后手动选择");
                tenantJdbcTemplate.update("INSERT INTO md_employee(id,code,name,enabled,audit_status) VALUES(?,?,?,true,'AUDITED')",id,code,name);
            });
            return platformTransactions.execute(tx->{
                fence.run();
                if(platformJdbcTemplate.update("DELETE FROM employee_creation_pending WHERE employee_id=?",id)!=1)
                    throw new ResponseStatusException(HttpStatus.CONFLICT,"员工建档已超时，请刷新");
                return finish.apply(code);
            });
        } catch(RuntimeException failure) {
            try { compensate(route,id,code,false); }
            catch(RuntimeException cleanup) { failure.addSuppressed(cleanup); }
            throw failure;
        }
    }

    private void lockIntent(UUID id) {
        // Fence the interval between the tenant cleanup commit and the platform intent deletion.
        platformJdbcTemplate.queryForList("SELECT pg_advisory_xact_lock(hashtextextended(?,269))",id.toString());
    }

    private boolean pending(TenantContext.Snapshot route,UUID id,String code) {
        return platformJdbcTemplate.queryForObject("""
            SELECT EXISTS(SELECT FROM employee_creation_pending WHERE employee_id=? AND employee_code=?
              AND account_set_id=?::uuid AND database_id=?::uuid)
            """,Boolean.class,id,code,route.accountSetId(),route.databaseId());
    }

    public void compensate(TenantContext.Snapshot route,UUID id,String code,boolean retry) {
        platformTransactions.executeWithoutResult(tx->{
            if(retry) {
                if(!platformJdbcTemplate.queryForObject("SELECT pg_try_advisory_xact_lock(268)",Boolean.class)) return;
                if(!pending(route,id,code)) return;
            } else new AccountGrantRoleService(platformJdbcTemplate,currentSessionService).lockAdministration();
            lockIntent(id);
            // Never wait for a writer holding the tenant lock while we own the platform fence.
            boolean cleaned=Boolean.TRUE.equals(tenantTransactions.execute(local->{
                if(!tenantJdbcTemplate.queryForObject("SELECT pg_try_advisory_xact_lock(hashtextextended(?,269))",
                    Boolean.class,id.toString())) return false;
                if(!platformJdbcTemplate.queryForObject("""
                    SELECT EXISTS(SELECT FROM sys_user_account_set WHERE account_set_id=?::uuid AND employee_code=?)
                    """,Boolean.class,route.accountSetId(),code))
                    tenantJdbcTemplate.update("DELETE FROM md_employee WHERE id=? AND code=? AND version=0",id,code);
                return true;
            }));
            if(cleaned) platformJdbcTemplate.update("DELETE FROM employee_creation_pending WHERE employee_id=?",id);
        });
    }

    public List<Map<String, Object>> saveCurrentAccountLink(
        String username,
        String employeeCode,
        long version,
        String scopeToken
    ) {
        var normalizedUsername = required(username, "用户名", 80);
        if (version < 0) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "授权版本不正确");
        }
        var tenant = requireCurrentSessionTenant();
        var session = requireCurrentSession();
        var normalizedScopeToken = required(scopeToken, "账套作用域令牌", 80);
        return platformTransactions.execute(ignored -> {
            new AccountGrantRoleService(platformJdbcTemplate,currentSessionService).lockAdministration();
            var currentScopeToken = currentScopeToken(tenant, session, true);
            if (!currentScopeToken.equals(normalizedScopeToken)) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "当前会话账套已变化，请刷新后重试");
            }
            return saveCurrentAccountLink(
                tenant,
                normalizedUsername,
                employeeCode,
                version,
                currentScopeToken
            );
        });
    }

    private List<Map<String, Object>> saveCurrentAccountLink(
        TenantContext.Snapshot tenant,
        String normalizedUsername,
        String employeeCode,
        long version,
        String scopeToken
    ) {
        var normalizedEmployeeCode = normalizedEmployeeCode(employeeCode);
        var grants = platformJdbcTemplate.queryForList("""
            SELECT uas.id::text AS id,uas.user_id::text AS target,
                   COALESCE(uas.employee_code, '') AS "employeeCode",
                   uas.version
            FROM sys_user_account_set uas
            JOIN sys_user u ON u.id = uas.user_id
            WHERE CASE WHEN ? THEN u.id::text=? ELSE u.username=? END
              AND uas.account_set_id = ?::uuid
              AND uas.enabled = TRUE
            FOR UPDATE OF uas
            """,normalizedUsername.matches("[0-9a-fA-F]{8}-[0-9a-fA-F-]{27}"),normalizedUsername,normalizedUsername,tenant.accountSetId());
        if (grants.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "目标用户没有当前账套授权");
        }
        var grant = grants.getFirst();
        new AccountGrantRoleService(platformJdbcTemplate,currentSessionService).checkTarget(grant.get("target").toString());
        var currentVersion = Number.class.cast(grant.get("version")).longValue();
        if (currentVersion != version) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "账套授权版本已变化，请刷新后重试");
        }
        var previousEmployeeCode = String.valueOf(grant.get("employeeCode"));
        if (normalizedEmployeeCode != null) {
            requireLinkableEmployee(normalizedEmployeeCode);
        }
        var nextEmployeeCode = normalizedEmployeeCode == null ? "" : normalizedEmployeeCode;
        if (previousEmployeeCode.equals(nextEmployeeCode)) {
            return currentAccountLinks(tenant, scopeToken);
        }
        int updated;
        try {
            updated = platformJdbcTemplate.update("""
                UPDATE sys_user_account_set
                SET employee_code = ?,
                    updated_at = now(),
                    version = version + 1
                WHERE id = ?::uuid
                  AND account_set_id = ?::uuid
                  AND enabled = TRUE
                  AND version = ?
                """, normalizedEmployeeCode, grant.get("id"), tenant.accountSetId(), version);
        } catch (DataIntegrityViolationException exception) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "该员工已关联当前账套中的其他账号", exception);
        }
        if (updated != 1) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "账套授权版本已变化，请刷新后重试");
        }
        var action = normalizedEmployeeCode == null ? "UNLINK_EMPLOYEE_ACCOUNT" : "LINK_EMPLOYEE_ACCOUNT";
        var loggedEmployeeCode = normalizedEmployeeCode == null ? previousEmployeeCode : normalizedEmployeeCode;
        var command = OperationLogCommand.success(
            "SYSTEM",
            action,
            "sys_user_account_set",
            UUID.fromString(String.valueOf(grant.get("id"))),
            normalizedUsername + ":" + loggedEmployeeCode,
            OperationLogCommand.ActorMode.CURRENT_USER,
            null,
            Map.of(),
            Map.of(),
            "employeeCode=" + loggedEmployeeCode
        );
        UUID logId = operationLogService.logPlatform(command);
        platformJdbcTemplate.update("""
            INSERT INTO employee_audit_pending(log_id,account_set_id,database_id) VALUES (?,?::uuid,?::uuid)
            """,logId,tenant.accountSetId(),tenant.databaseId());
        return currentAccountLinks(tenant, scopeToken);
    }

    private TenantContext.Snapshot requireCurrentSessionTenant() {
        final TenantContext.Snapshot tenant;
        try {
            tenant = TenantContext.requireTenant();
        } catch (IllegalStateException exception) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "员工关联必须在当前账套上下文执行", exception);
        }
        var sessionAccountSetId = currentSessionService.currentAccountSetId();
        if (!tenant.accountSetId().equals(sessionAccountSetId)) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "当前会话账套已变化，请刷新后重试");
        }
        return tenant;
    }

    private HttpSession requireCurrentSession() {
        var attributes = RequestContextHolder.getRequestAttributes();
        if (!(attributes instanceof ServletRequestAttributes servletAttributes)) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "请先登录");
        }
        var session = servletAttributes.getRequest().getSession(false);
        if (session == null) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "请先登录");
        }
        return session;
    }

    private String currentScopeToken(TenantContext.Snapshot tenant, HttpSession session, boolean lock) {
        var sessionAccountSetId = sessionAttribute(session, CurrentSessionService.SESSION_ACCOUNT_SET_ID);
        var sessionAccountSetCode = sessionAttribute(session, CurrentSessionService.SESSION_ACCOUNT_SET_CODE);
        var sessionUsername = sessionAttribute(session, CurrentSessionService.SESSION_USERNAME);
        if (!tenant.accountSetId().equals(sessionAccountSetId)
            || !tenant.accountSetCode().equals(sessionAccountSetCode)) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "当前会话账套已变化，请刷新后重试");
        }
        var sessionToken = requiredSessionUuid(
            sessionAttribute(session, CurrentSessionService.SESSION_TOKEN),
            "当前会话账套作用域已失效，请重新登录"
        );
        var sessionScopeToken = requiredSessionUuid(
            sessionAttribute(session, CurrentSessionService.SESSION_ACCOUNT_SET_SCOPE_TOKEN),
            "当前会话账套作用域已失效，请重新登录"
        );
        var rows = platformJdbcTemplate.queryForList("""
            SELECT scope.account_set_id::text AS "accountSetId",
                   account_set.code AS "accountSetCode",
                   scope.scope_token::text AS "scopeToken",
                   account_user.username
            FROM sys_session_account_scope scope
            JOIN sys_user account_user ON account_user.id = scope.user_id
            JOIN sys_account_set account_set ON account_set.id = scope.account_set_id
            WHERE scope.session_token = ?::uuid
            %s
            """.formatted(lock ? "FOR UPDATE OF scope" : ""), sessionToken);
        if (rows.size() != 1) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "当前会话账套作用域已失效，请重新登录");
        }
        var authority = rows.getFirst();
        if (!tenant.accountSetId().equals(String.valueOf(authority.get("accountSetId")))
            || !tenant.accountSetCode().equals(String.valueOf(authority.get("accountSetCode")))
            || !sessionScopeToken.equals(String.valueOf(authority.get("scopeToken")))
            || sessionUsername == null
            || !sessionUsername.equals(String.valueOf(authority.get("username")))) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "当前会话账套已变化，请刷新后重试");
        }
        return sessionScopeToken;
    }

    private String requiredSessionUuid(String value, String message) {
        if (value == null || value.isBlank()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, message);
        }
        try {
            return UUID.fromString(value).toString();
        } catch (IllegalArgumentException exception) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, message, exception);
        }
    }

    private String sessionAttribute(HttpSession session, String name) {
        var value = session.getAttribute(name);
        return value == null ? null : String.valueOf(value);
    }

    private void requireLinkableEmployee(String employeeCode) {
        var rows = tenantJdbcTemplate.queryForList("""
            SELECT enabled, audit_status AS "auditStatus"
            FROM md_employee
            WHERE code = ?
            """, employeeCode);
        if (rows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "当前账套员工不存在");
        }
        var employee = rows.getFirst();
        if (!Boolean.TRUE.equals(employee.get("enabled")) || !"AUDITED".equals(employee.get("auditStatus"))) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "只能关联已审核且启用的员工");
        }
    }

    private Map<String, Map<String, Object>> employeesByCode(List<String> employeeCodes) {
        if (employeeCodes.isEmpty()) {
            return Map.of();
        }
        var placeholders = String.join(", ", employeeCodes.stream().map(ignored -> "?").toList());
        return tenantJdbcTemplate.queryForList("""
            SELECT code,
                   name,
                   enabled,
                   audit_status AS "auditStatus"
            FROM md_employee
            WHERE code IN (%s)
            """.formatted(placeholders), employeeCodes.toArray()).stream().collect(Collectors.toMap(
                row -> String.valueOf(row.get("code")),
                Function.identity()
            ));
    }

    private String required(String value, String label, int maxLength) {
        var normalized = optional(value, label, maxLength);
        if (normalized == null) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, label + "不能为空");
        }
        return normalized;
    }

    private String optional(String value, String label, int maxLength) {
        if (value == null || value.isBlank()) {
            return null;
        }
        var normalized = value.trim();
        if (normalized.length() > maxLength) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, label + "不能超过" + maxLength + "个字符");
        }
        return normalized;
    }

    private String normalizedEmployeeCode(String value) {
        if (value == null) {
            return null;
        }
        if (value.isBlank()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "解除关联必须显式提交 employeeCode: null");
        }
        return optional(value, "员工编码", 80);
    }
}
