package com.bld.erp.system.security;

import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import jakarta.servlet.http.HttpServletRequest;

import com.bld.erp.shared.application.OperationLogCommand;
import com.bld.erp.shared.application.OperationLogFailureService;
import com.bld.erp.shared.application.OperationLogService;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.dao.EmptyResultDataAccessException;
import org.springframework.http.HttpStatus;
import com.bld.erp.system.tenant.AccountSetView;
import com.bld.erp.system.tenant.PlatformJdbc;
import com.bld.erp.system.tenant.PlatformTransactional;
import com.bld.erp.system.tenant.TenantContext;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;
import org.springframework.web.server.ResponseStatusException;

@Service
public class CurrentSessionService {
    @org.springframework.beans.factory.annotation.Autowired
    private org.springframework.context.ApplicationEventPublisher lifecycleEvents;

    public static final String ROUTE_VERSION = "bld.routeVersion";
    public static final String SESSION_USERNAME = "bld.username";
    public static final String SESSION_TOKEN = "bld.sessionToken";
    public static final String SESSION_GENERATION = "bld.sessionGeneration";
    public static final String SESSION_ACCOUNT_SET_ID = "bld.accountSetId";
    public static final String SESSION_ACCOUNT_SET_CODE = "bld.accountSetCode";
    public static final String SESSION_ACCOUNT_SET_SCOPE_TOKEN = "bld.accountSetScopeToken";
    private static final int MAX_FAILED_LOGIN = 5;
    private static final int DEFAULT_SESSION_TIMEOUT_MINUTES = 30;
    private static final int MIN_SESSION_TIMEOUT_MINUTES = 5;
    private static final int MAX_SESSION_TIMEOUT_MINUTES = 480;
    private static final String REPEATED_LOGIN_POLICY_KEY = "security.repeated_login_policy";
    private static final String SESSION_TIMEOUT_MINUTES_KEY = "security.session_timeout_minutes";
    private static final String REPEATED_LOGIN_POLICY_SINGLE_ACTIVE = "SINGLE_ACTIVE";
    private static final String REPEATED_LOGIN_POLICY_ALLOW_CONCURRENT = "ALLOW_CONCURRENT";

    private final PlatformJdbc jdbcTemplate;
    private final PasswordHashService passwordHashService;
    private final OperationLogService operationLogService;
    private final OperationLogFailureService operationLogFailureService;
    private final TransactionTemplate platformTransactions;
    private final RegressionActiveRequestTracker regressionActiveRequestTracker;
    private final RegressionSharedAdminLoginGuard regressionSharedAdminLoginGuard;

    public CurrentSessionService(
        @Qualifier("platformJdbcTemplate") PlatformJdbc jdbcTemplate,
        OperationLogService operationLogService,
        OperationLogFailureService operationLogFailureService,
        @Qualifier("platformTransactionManager") PlatformTransactionManager platformTransactionManager,
        RegressionActiveRequestTracker regressionActiveRequestTracker,
        RegressionSharedAdminLoginGuard regressionSharedAdminLoginGuard,
        PasswordHashService passwordHashService
    ) {
        this.jdbcTemplate = jdbcTemplate;
        this.passwordHashService = passwordHashService;
        this.operationLogService = operationLogService;
        this.operationLogFailureService = operationLogFailureService;
        this.platformTransactions = new TransactionTemplate(platformTransactionManager);
        this.regressionActiveRequestTracker = regressionActiveRequestTracker;
        this.regressionSharedAdminLoginGuard = regressionSharedAdminLoginGuard;
    }

    // Prepared once by the transfer controller, before obtaining a tenant connection.
    private static final String TRANSFER = CurrentSessionService.class.getName()+".transfer";
    private record Prepared(TenantContext.Snapshot tenant, Object token, Object scope, String username,
                            String id, String name, String employee, boolean builtinAdmin, java.util.Set<String> rights,
                            LockSnapshot locks) {}

    public void prepareProduction() {
        prepare(true);
    }

    public void prepareTransfer(String... permissions) {
        prepare(false,permissions);
    }

    private void prepare(boolean production,String... permissions) {
        var route=TenantContext.requireTenant();
        var request=currentRequest();
        if (request==null || org.springframework.transaction.support.TransactionSynchronizationManager.isActualTransactionActive())
            throw new IllegalStateException("须在租户事务外核对调拨权限");
        var session=request.getSession(false);
        if(session==null || session.getAttribute(SESSION_ACCOUNT_SET_SCOPE_TOKEN)==null) throw changedScope();
        var scope=session.getAttribute(SESSION_ACCOUNT_SET_SCOPE_TOKEN);
        if (!route.accountSetId().equals(currentAccountSetId())) throw changedScope();
        var id=currentUserId();
        var directory=accountRecipients(route.accountSetId());
        var me=directory.stream().filter(r->id.equals(r.get("id").toString())).findFirst()
            .orElseThrow(()->new ResponseStatusException(HttpStatus.FORBIDDEN,"缺少账套授权"));
        var rights=new java.util.HashSet<>(List.of(me.get("rights").toString().split(",")));
        if (!rights.containsAll(List.of(permissions))) throw new ResponseStatusException(HttpStatus.FORBIDDEN,"缺少调拨权限");
        String employee=(String)me.get("employee_code");
        boolean unique=employee!=null && !employee.isBlank()
            && directory.stream().filter(r->employee.equals(r.get("employee_code"))).count()==1;
        var locks=production || List.of(permissions).contains("production.document.audit")
            ? lockSnapshot(route.accountSetId()) : null;
        request.setAttribute(TRANSFER,new Prepared(route,session.getAttribute(SESSION_TOKEN),scope,currentUsername(),
            id,me.get("display_name").toString(),unique?employee:null,
            "ADMIN".equals(me.get("role_code")) && "ADMIN".equals(me.get("builtin_kind")),
            rights,locks));
        prepared();
    }

    // Spring's afterCommit still holds the tenant connection. For prepared transfer requests
    // the first-posting mirror can only use the platform pool after the MVC handler returns.
    public static boolean deferTransferMirror(Runnable mirror) {
        if (!(RequestContextHolder.getRequestAttributes() instanceof ServletRequestAttributes attrs)
                || !(attrs.getRequest().getAttribute(TRANSFER) instanceof Prepared)) return false;
        attrs.getRequest().setAttribute(TRANSFER+".mirror",mirror);
        return true;
    }

    public static void finishTransfer(HttpServletRequest request) {
        request.removeAttribute(TENANT_ACCESS);
        request.removeAttribute(TRANSFER);
        if (request.getAttribute(TRANSFER+".mirror") instanceof Runnable mirror) {
            request.removeAttribute(TRANSFER+".mirror");
            mirror.run();
        }
    }

    private static ResponseStatusException changedScope() {
        return new ResponseStatusException(HttpStatus.CONFLICT,"账套已切换，请刷新");
    }

    private static Prepared prepared() {
        if (!(RequestContextHolder.getRequestAttributes() instanceof ServletRequestAttributes attrs)
                || !(attrs.getRequest().getAttribute(TRANSFER) instanceof Prepared p)) return null;
        var s=attrs.getRequest().getSession(false);
        if (s==null || !p.tenant.equals(TenantContext.requireTenant()) || !p.username.equals(s.getAttribute(SESSION_USERNAME))
                || !p.tenant.accountSetId().equals(s.getAttribute(SESSION_ACCOUNT_SET_ID))
                || !p.scope.equals(s.getAttribute(SESSION_ACCOUNT_SET_SCOPE_TOKEN)) || !p.token.equals(s.getAttribute(SESSION_TOKEN)))
            throw changedScope();
        return p;
    }

    public static UUID transferActor(String permission) {
        var p=prepared();
        if (p==null || !p.rights.contains(permission)) throw new ResponseStatusException(HttpStatus.FORBIDDEN,"缺少调拨授权");
        return UUID.fromString(p.id);
    }

    public static boolean transferAdministrator() {
        var p=prepared();
        return p!=null && p.builtinAdmin;
    }

    public static java.util.Optional<String> transferEmployee() {
        var p=prepared();
        return java.util.Optional.ofNullable(p==null ? null : p.employee);
    }

    private static final String TENANT_ACCESS = CurrentSessionService.class.getName() + ".tenantAccess";
    private record TenantAccess(TenantContext.Snapshot route, Object token, Object scope, Object generation,
                                String id, String username, String name, String department, List<Department> directory, String role, String platformRole, java.util.Set<String> permissions,
                                Map<String,Object> account, java.util.Set<String> printRoles, LockSnapshot locks, boolean platformParamsRead) {
        @Override public String toString() { return "TenantAccess[redacted]"; }
    }

    // A missing generation proves expiry only for a lock acquired before this platform snapshot.
    private record LockSnapshot(java.time.Instant lockSnapshotAt, java.util.Set<String> generations) {
        boolean valid(String userId,int generation,java.time.Instant acquiredAt) {
            return generations.contains(userId+"/"+generation) || acquiredAt==null || !acquiredAt.isBefore(lockSnapshotAt);
        }
    }

    private LockSnapshot lockSnapshot(String accountId) {
        var row=jdbcTemplate.queryForMap("""
            SELECT now() AS captured, string_agg(DISTINCT u.id::text||'/'||u.session_generation, ',') AS holders
            FROM sys_user u JOIN sys_session_account_scope s ON s.user_id=u.id
            WHERE u.enabled AND s.account_set_id=?::uuid
            """,accountId);
        return new LockSnapshot(((java.sql.Timestamp)row.get("captured")).toInstant(),
            row.get("holders") instanceof String holders ? java.util.Set.of(holders.split(",")) : java.util.Set.of());
    }

    public void refreshAttachmentLocks() {
        var request=currentRequest();
        var access=checkedAccess(request);
        if(access==null || access.locks==null) throw changedScope();
        prepareTenantAccess(request,access.account,false,true);
        var refreshed=checkedAccess(request);
        if(!access.id.equals(refreshed.id) || !access.permissions.equals(refreshed.permissions)) throw changedScope();
    }

    // One immutable snapshot per MVC invocation. Never share it across requests or sessions.
    public void prepareTenantAccess(HttpServletRequest request, Map<String,Object> account, boolean printing) {
        prepareTenantAccess(request,account,printing,false);
    }

    public void prepareTenantAccess(HttpServletRequest request,Map<String,Object> account,boolean printing,boolean checkLocks) {
        request.removeAttribute(TENANT_ACCESS);
        if (org.springframework.transaction.support.TransactionSynchronizationManager.isActualTransactionActive())
            throw new IllegalStateException("须在租户事务外核对用户");
        var route = TenantContext.requireTenant();
        var session = request.getSession(false);
        if (session == null) throw changedScope();
        var token = session.getAttribute(SESSION_TOKEN);
        var scope = session.getAttribute(SESSION_ACCOUNT_SET_SCOPE_TOKEN);
        var generation = session.getAttribute(SESSION_GENERATION);
        if (token == null || scope == null || !(generation instanceof Number)) throw changedScope();
        if (!route.accountSetId().equals(String.valueOf(account.get("id")))) throw changedScope();
        var username = currentUsername();
        var rows = jdbcTemplate.queryForList("""
            SELECT u.id::text id,u.display_name,r.code,p.permission_code,pr.code AS platform_role,
                   coalesce(d.name,'') department
            FROM sys_user u
            LEFT JOIN sys_department d ON d.id=u.department_id
            LEFT JOIN LATERAL (
                SELECT role.code FROM sys_user_role ur JOIN sys_role role ON role.id=ur.role_id AND role.enabled
                WHERE ur.user_id=u.id ORDER BY CASE role.code WHEN 'ADMIN' THEN 0 ELSE 1 END LIMIT 1
            ) pr ON true
            JOIN sys_user_account_set g ON g.user_id=u.id AND g.enabled
            JOIN sys_account_set a ON a.id=g.account_set_id AND a.enabled AND a.status='READY'
            JOIN sys_role r ON r.id=g.role_id AND r.enabled
            JOIN sys_session_account_scope s ON s.user_id=u.id AND s.account_set_id=a.id
            LEFT JOIN sys_permission p ON p.role_id=r.id AND p.enabled AND EXISTS
                (SELECT FROM sys_permission_catalog c WHERE c.permission_code=p.permission_code AND c.enabled)
            WHERE u.enabled AND u.username=? AND a.id=?::uuid AND a.route_version=? AND u.session_generation=?
              AND s.session_token::text=? AND s.scope_token::text=?
            """, username, route.accountSetId(), route.routeVersion(), generation, token.toString(), scope.toString());
        if (rows.isEmpty()) throw changedScope();
        var first = rows.getFirst();
        var codes = new java.util.HashSet<String>();
        for (var row : rows) {
            if (!first.get("code").equals(row.get("code"))) throw changedScope();
            if (row.get("permission_code") instanceof String code) codes.add(code);
        }
        var roles = printing ? java.util.Set.copyOf(jdbcTemplate.queryForList(
            "SELECT code FROM sys_role WHERE enabled", String.class)) : null;
        request.setAttribute(TENANT_ACCESS, new TenantAccess(route, token, scope, generation,
            first.get("id").toString(), username, first.get("display_name").toString(),
            (String) first.get("department"), departmentDirectory(request,codes),
            first.get("code").toString(), (String)first.get("platform_role"), java.util.Set.copyOf(codes),
            java.util.Collections.unmodifiableMap(new java.util.LinkedHashMap<>(account)), roles,
            checkLocks ? lockSnapshot(route.accountSetId()) : null,
            "ADMIN".equals(first.get("platform_role")) && !"ADMIN".equals(first.get("code"))
                && permissionCodes("ADMIN").contains("system.businessParams.read")));
        checkedAccess(request);
    }

    private static TenantAccess checkedAccess(HttpServletRequest request) {
        if (!(request.getAttribute(TENANT_ACCESS) instanceof TenantAccess access)) return null;
        var session = request.getSession(false);
        if (session == null || !access.route.equals(TenantContext.requireTenant())
                || !access.username.equals(session.getAttribute(SESSION_USERNAME))
                || !access.route.accountSetId().equals(session.getAttribute(SESSION_ACCOUNT_SET_ID))
                || !access.generation.equals(session.getAttribute(SESSION_GENERATION))
                || !access.scope.equals(session.getAttribute(SESSION_ACCOUNT_SET_SCOPE_TOKEN))
                || !access.token.equals(session.getAttribute(SESSION_TOKEN))) throw changedScope();
        return access;
    }

    private static TenantAccess transactionAccess() {
        if (!org.springframework.transaction.support.TransactionSynchronizationManager.isActualTransactionActive()
                || !(RequestContextHolder.getRequestAttributes() instanceof ServletRequestAttributes attrs)) return null;
        return checkedAccess(attrs.getRequest());
    }

    /** Only the request-bound actor. Never borrow a platform connection from a business transaction. */
    public static String tenantActorName() {
        var open=OpenAccess.current();
        if (open!=null) return open.actor();
        if (!(RequestContextHolder.getRequestAttributes() instanceof ServletRequestAttributes attrs)) return null;
        var access = checkedAccess(attrs.getRequest());
        return access == null ? null : access.name;
    }

    public static String tenantActorDepartment() {
        if (!(RequestContextHolder.getRequestAttributes() instanceof ServletRequestAttributes attrs)) return "";
        var access=checkedAccess(attrs.getRequest());
        return access==null ? "" : access.department;
    }

    public record Department(String code,String name,String path,String snapshot) {
        // Reversible base-36 avoids collisions and stays stable when the tree is moved or renamed.
        public static Department of(UUID id,String name,String path,boolean uniqueName,boolean uniquePath) {
            String code="BM-"+new java.math.BigInteger(id.toString().replace("-",""),16)
                .toString(36).toUpperCase(java.util.Locale.ROOT);
            String snapshot=uniqueName ? name : path;
            if (snapshot.length()>160 || !uniqueName && !uniquePath) {
                int end=name.offsetByCodePoints(0,Math.min(64,name.codePointCount(0,name.length())));
                snapshot=name.substring(0,end)+"（"+code+"）";
            }
            return new Department(code,name,path,snapshot);
        }
    }

    // Employee forms and workbook preview/commit share a single platform read before the tenant lease.
    private List<Department> departmentDirectory(HttpServletRequest request,java.util.Set<String> permissions) {
        var path=request.getRequestURI();
        if (!permissions.contains("master.data.manage") || !(path.equals("/api/master-data/company-departments")
                || path.equals("/api/master-data/employee") || path.startsWith("/api/master-data/employee/")
                || path.startsWith("/api/master-data/import/") && "POST".equals(request.getMethod()))) return List.of();
        return jdbcTemplate.query("""
            WITH RECURSIVE tree AS (
                SELECT id,name,'公司 / ' || name AS path FROM sys_department WHERE parent_id IS NULL AND enabled
                UNION ALL
                SELECT d.id,d.name,t.path || ' / ' || d.name FROM tree t
                JOIN sys_department d ON d.parent_id=t.id WHERE d.enabled
            ) SELECT id,name,path,count(*) OVER (PARTITION BY name)=1 AS unique_name,
                     count(*) OVER (PARTITION BY path)=1 AS unique_path FROM tree ORDER BY path,id
            """,(rs,i)->Department.of(rs.getObject("id",UUID.class),rs.getString("name"),rs.getString("path"),
                rs.getBoolean("unique_name"),rs.getBoolean("unique_path")));
    }

    public static List<Department> companyDepartments() {
        if (!(RequestContextHolder.getRequestAttributes() instanceof ServletRequestAttributes attrs)) throw changedScope();
        var access=checkedAccess(attrs.getRequest());
        if (access==null || !access.permissions.contains("master.data.manage")) throw changedScope();
        return access.directory;
    }

    // Match the shell menu without extending the account grants used for business writes.
    static boolean transactionMenuPermission(String code) {
        var access = transactionAccess();
        return access != null && (access.permissions.contains(code)
            || access.platformParamsRead && "system.businessParams.read".equals(code));
    }

    static Boolean transactionPermission(String code) {
        var access = transactionAccess();
        return access == null ? null : code != null && access.permissions.contains(code);
    }

    public String currentUsername() {
        var username = optionalCurrentUsername();
        if (username == null) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "请先登录");
        }
        return username;
    }

    static Boolean preparedPermission(String permission) {
        var p=prepared();
        return p==null ? null : permission != null && p.rights.contains(permission);
    }

    public String optionalCurrentUsername() {
        var actor=prepared();
        if (actor!=null) return actor.username;
        var access = transactionAccess();
        if (access != null) return access.username;
        var request = currentRequest();
        if (request == null) {
            return null;
        }
        var session = request.getSession(false);
        if (session == null) {
            return null;
        }
        var username = session.getAttribute(SESSION_USERNAME);
        if (username == null || String.valueOf(username).isBlank()) {
            return null;
        }
        var sessionToken = session.getAttribute(SESSION_TOKEN);
        if (sessionToken == null || String.valueOf(sessionToken).isBlank()) {
            disconnectStreams(session);
            session.invalidate();
            return null;
        }
        var sessionGeneration = session.getAttribute(SESSION_GENERATION);
        if (sessionGeneration == null || !isCurrentSessionGeneration(String.valueOf(username), Number.class.cast(sessionGeneration).intValue())) {
            disconnectStreams(session);
            session.invalidate();
            return null;
        }
        var normalizedUsername = String.valueOf(username);
        if (isSingleActiveSessionPolicy() && !isActiveSessionToken(normalizedUsername, String.valueOf(sessionToken))) {
            disconnectStreams(session);
            session.invalidate();
            return null;
        }
        if (!Boolean.TRUE.equals(jdbcTemplate.queryForObject("""
            SELECT EXISTS(SELECT FROM sys_session_account_scope s JOIN sys_user u ON u.id=s.user_id
              JOIN sys_account_set a ON a.id=s.account_set_id AND a.enabled AND a.status='READY'
              WHERE s.session_token::text=? AND u.username=? AND u.enabled AND u.session_generation=?
                AND s.scope_token::text=? AND a.id::text=? AND a.route_version=?)
            """,Boolean.class,sessionToken.toString(),normalizedUsername,sessionGeneration,
                session.getAttribute(SESSION_ACCOUNT_SET_SCOPE_TOKEN),session.getAttribute(SESSION_ACCOUNT_SET_ID),
                session.getAttribute(ROUTE_VERSION)))) {
            disconnectStreams(session);
            session.invalidate();
            return null;
        }
        applySessionTimeout(session);
        return normalizedUsername;
    }

    public boolean isAuthenticated() {
        return optionalCurrentUsername() != null;
    }

    public boolean validLockGeneration(String userId, int generation, java.time.Instant acquiredAt) {
        var access=transactionAccess();
        if(access!=null && access.locks!=null) return access.locks.valid(userId,generation,acquiredAt);
        var p=prepared();
        if (p!=null) return p.locks==null || p.locks.valid(userId,generation,acquiredAt);
        return Boolean.TRUE.equals(jdbcTemplate.queryForObject("""
            SELECT EXISTS(SELECT FROM sys_user u JOIN sys_session_account_scope s ON s.user_id=u.id
                WHERE u.id=?::uuid AND u.enabled AND u.session_generation=? AND s.account_set_id=?::uuid)
            """,Boolean.class,userId,generation,currentAccountSetId()));
    }

    public int currentSessionGeneration() {
        var access = transactionAccess();
        if (access != null) return ((Number) access.generation).intValue();
        var username = currentUsername();
        var request = currentRequest();
        var session = request == null ? null : request.getSession(false);
        var generation = session == null ? null : session.getAttribute(SESSION_GENERATION);
        if (!(generation instanceof Number number)
            || (prepared()==null && !isCurrentSessionGeneration(username, number.intValue()))) {
            invalidateCurrentRequestSession();
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "会话代际已失效，请重新登录");
        }
        return number.intValue();
    }

    public Map<String, Object> currentUser() {
        var route = TenantContext.current().orElseThrow(() -> new IllegalStateException("缺少访问范围"));
        return userFor(route.isTenant() ? route.accountSetId() : null);
    }

    public Map<String,Object> accountUser() {
        return userFor(currentAccountSetId());
    }

    public String platformRoleCode() {
        var access = transactionAccess();
        // The controller checks the same request snapshot before opening the tenant transaction.
        if (access == null && RequestContextHolder.getRequestAttributes() instanceof ServletRequestAttributes attrs)
            access = checkedAccess(attrs.getRequest());
        return access == null ? userFor(null).get("roleCode").toString() : access.platformRole;
    }

    private Map<String,Object> userFor(String accountId) {
        var currentUsername = currentUsername();
        var userRows = jdbcTemplate.queryForList("""
            SELECT u.username,
                   u.display_name AS "displayName",
                   coalesce((SELECT name FROM sys_department WHERE id=u.department_id),'') AS department,
                   r.code AS "roleCode",
                   r.name AS "roleName"
            FROM sys_user u
            %s
            JOIN sys_role r ON r.id = ur.role_id
            WHERE u.username = ?
              AND u.enabled = TRUE
              AND r.enabled = TRUE
            ORDER BY CASE r.code WHEN 'ADMIN' THEN 0 ELSE 1 END
            LIMIT 1
            """.formatted(accountId != null
                ? "JOIN sys_user_account_set ur ON ur.user_id=u.id AND ur.enabled AND ur.account_set_id=?::uuid "
                    + "JOIN sys_account_set a ON a.id=ur.account_set_id AND a.enabled AND a.status='READY'"
                : "JOIN sys_user_role ur ON ur.user_id=u.id"),
                accountId != null ? new Object[]{accountId, currentUsername} : new Object[]{currentUsername});
        if (userRows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "当前用户不存在或已停用");
        }
        var roleCode = String.valueOf(userRows.get(0).get("roleCode"));
        var permissionCodes = permissionCodes(roleCode);
        return Map.of(
            "name", String.valueOf(userRows.get(0).get("displayName")),
            "department", userRows.getFirst().get("department"),
            "username", String.valueOf(userRows.get(0).get("username")),
            "role", String.valueOf(userRows.get(0).get("roleName")),
            "roleCode", roleCode,
            "permissionCodes", permissionCodes
        );
    }

    public List<String> permissionCodes(String roleCode) {
        return jdbcTemplate.queryForList("""
            SELECT p.permission_code
            FROM sys_permission p
            JOIN sys_role r ON r.id = p.role_id
            LEFT JOIN sys_permission_catalog c ON c.permission_code = p.permission_code
            WHERE r.code = ?
              AND r.enabled = TRUE
              AND p.enabled = TRUE
              AND COALESCE(c.enabled, TRUE) = TRUE
              AND p.permission_code NOT IN ('finance.settle', 'finance.report.view')
            ORDER BY c.sort_no, p.permission_code
            """, String.class, roleCode);
    }

    /** Account grants only. Never fall back to the platform role for business recipients. */
    public List<Map<String,Object>> accountRecipients(String accountId) {
        return jdbcTemplate.queryForList("""
            SELECT u.id,u.display_name,g.employee_code,d.id department_id,d.name department_name,r.id role_id,r.name role_name,r.code role_code,r.builtin_kind,coalesce(string_agg(c.permission_code,','),'') AS rights
            FROM sys_user_account_set g JOIN sys_user u ON u.id=g.user_id AND u.enabled
            JOIN sys_account_set a ON a.id=g.account_set_id AND a.enabled AND a.status='READY'
            JOIN sys_role r ON r.id=g.role_id AND r.enabled
            LEFT JOIN sys_permission p ON p.role_id=r.id AND p.enabled
            LEFT JOIN sys_permission_catalog c ON c.permission_code=p.permission_code AND c.enabled
            LEFT JOIN sys_department d ON d.id=u.department_id
            WHERE g.enabled AND a.id=?::uuid GROUP BY u.id,u.display_name,g.employee_code,d.id,r.id ORDER BY u.display_name,u.id
            """,accountId);
    }

    public boolean enabledRole(String code) {
        var access = transactionAccess();
        if (access != null && access.printRoles != null) return code != null && access.printRoles.contains(code);
        return Boolean.TRUE.equals(jdbcTemplate.queryForObject(
            "SELECT EXISTS(SELECT 1 FROM sys_role WHERE code=? AND enabled)",Boolean.class,code));
    }

    public String currentRoleCode() {
        var access = transactionAccess();
        if (access != null) return access.role;
        return String.valueOf(currentUser().get("roleCode"));
    }

    public String currentUserId() {
        if (OpenAccess.current()!=null) return OpenAccess.current().id().toString();
        var access = transactionAccess();
        if (access != null) return access.id;
        var p=prepared();
        if (p!=null) return p.id;
        return userIdByUsername(currentUsername());
    }

    public List<Map<String, Object>> availableAccountSets() {
        var username = optionalCurrentUsername();
        if (username == null) {
            return enabledAccountSets();
        }
        var userId = userIdByUsername(username);
        return authorizedAccountSets(userId);
    }

    private List<Map<String, Object>> enabledAccountSets() {
        var rows = jdbcTemplate.queryForList(AccountSetView.SELECT + """
            FROM sys_account_set a
            WHERE enabled = TRUE AND a.status='READY'
            ORDER BY created_at, code
            """);
        rows.forEach(AccountSetView::describe);
        return rows;
    }

    public Map<String, Object> currentAccountSet() {
        var access = transactionAccess();
        if (access != null) return new java.util.LinkedHashMap<>(access.account);
        return accountSetById(currentAccountSetId());
    }

    public String currentAccountSetId() {
        var access = transactionAccess();
        if (access != null) return access.route.accountSetId();
        var p=prepared();
        if (p!=null) return p.tenant.accountSetId();
        var accountSetId = optionalCurrentAccountSetId();
        if (accountSetId == null || accountSetId.isBlank()) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "未选择账套");
        }
        assertCanAccessAccountSet(userIdByUsername(currentUsername()), accountSetId);
        return accountSetId;
    }

    public String currentAccountSetCode() {
        return String.valueOf(currentAccountSet().get("code"));
    }

    public void switchAccountSet(String accountSetCode) {
        var userId = currentUserId();
        var accountSet = accountSetByCode(accountSetCode);
        assertCanAccessAccountSet(userId, String.valueOf(accountSet.get("id")));
        var request = currentRequest();
        if (request == null) {
            throw new ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR, "无法切换当前账套");
        }
        var session = request.getSession(false);
        if (session == null) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "请先登录");
        }
        var scopeToken = platformTransactions.execute(ignored -> {
            lockReadyRoute(accountSet);
            assertCanAccessAccountSet(userId, accountSet.get("id").toString());
            logSetting("SWITCH_ACCOUNT_SET", "account_set=" + accountSet.get("code"));
            return rotatePersistedAccountScope(session, userId, accountSet);
        });
        if (scopeToken == null) {
            throw new IllegalStateException("账套作用域事务没有返回令牌");
        }
        disconnectStreams(session);
        // The database row is the security authority. Publish the request snapshot only after commit.
        setSessionAccountSet(session, accountSet, scopeToken);
    }

    private void lockReadyRoute(Map<String,Object> account) {
        if (jdbcTemplate.queryForList("""
            SELECT id FROM sys_account_set WHERE id=?::uuid AND database_id=?::uuid AND route_version=?
              AND status='READY' AND enabled FOR SHARE
            """,account.get("id"),account.get("databaseId"),account.get("routeVersion")).isEmpty())
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED,"账套状态已变化，请重新登录");
    }

    private String optionalCurrentAccountSetId() {
        var request = currentRequest();
        if (request == null) {
            return null;
        }
        var session = request.getSession(false);
        if (session == null) {
            return null;
        }
        var accountSetId = session.getAttribute(SESSION_ACCOUNT_SET_ID);
        return accountSetId == null ? null : String.valueOf(accountSetId);
    }

    public String currentDisplayName() {
        if (OpenAccess.current()!=null) return OpenAccess.current().actor();
        var access = transactionAccess();
        if (access != null) return access.name;
        var p=prepared();
        if (p!=null) return p.name;
        return String.valueOf(currentUser().get("name"));
    }

    public boolean requiresRegressionFixtureFence(HttpServletRequest request) {
        return regressionSharedAdminLoginGuard.isSharedAdminLoginGuardActive(request);
    }

    public void login(String username) {
        login(username, null, null);
    }

    public void login(String username, String password) {
        login(username, password, null);
    }

    public void login(String username, String password, String accountSetCode) {
        var normalizedUsername = username == null ? "" : username.trim();
        var request = currentRequest();
        regressionSharedAdminLoginGuard.rejectSharedAdminSessionReplacement(
            normalizedUsername,
            request
        );
        var sharedAdminLoginLease = regressionSharedAdminLoginGuard.beginSharedAdminLogin(
            normalizedUsername,
            request
        );
        if (sharedAdminLoginLease != null) {
            regressionActiveRequestTracker.trackRequiredLease(request, sharedAdminLoginLease);
        }
        var rows = jdbcTemplate.queryForList("""
            SELECT id::text AS id,
                   username,
                   COALESCE(password_hash, '') AS "passwordHash",
                   failed_login_count AS "failedLoginCount",
                   locked_until AS "lockedUntil",
                   active_session_token AS "activeSessionToken",
                   session_generation AS "sessionGeneration"
            FROM sys_user
            WHERE username = ?
              AND enabled = TRUE
            """, normalizedUsername);
        if (rows.isEmpty()) {
            logAnonymousLogin("LOGIN", null, "用户不存在或已停用");
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "用户不存在或已停用");
        }
        var userId = String.valueOf(rows.get(0).get("id"));
        if (request != null) {
            try {
                regressionActiveRequestTracker.trackRegisteredIdentity(
                    request,
                    UUID.fromString(userId),
                    RegressionActiveRequestTracker.isFixtureUsername(normalizedUsername)
                        && regressionSharedAdminLoginGuard.isSharedAdminLoginGuardActive(request),
                    Number.class.cast(rows.getFirst().get("sessionGeneration")).longValue()
                );
            } catch (RuntimeException | Error exception) {
                invalidateCurrentRequestSessionIfFixture(normalizedUsername);
                throw exception;
            }
        }
        completeLogin(rows.getFirst(), normalizedUsername, password, accountSetCode, userId);
    }

    private void completeLogin(
        Map<String, Object> user,
        String normalizedUsername,
        String password,
        String accountSetCode,
        String userId
    ) {
        if (isLocked(user.get("lockedUntil"))) {
            logAnonymousLogin("LOGIN_LOCKED", userId, "账号已锁定");
            throw new ResponseStatusException(HttpStatus.LOCKED, "账号已锁定，请稍后再试");
        }
        var passwordHash = String.valueOf(user.get("passwordHash"));
        if (!passwordHashService.matches(password, passwordHash)) {
            // Increment under PostgreSQL's row lock, not the earlier credential snapshot.
            // Already-locked requests do not extend the lock or lose concurrent increments.
            final Boolean locked;
            try {
                locked = jdbcTemplate.queryForObject("""
                    UPDATE sys_user
                    SET failed_login_count = CASE WHEN locked_until > now() THEN failed_login_count
                                                  ELSE failed_login_count + 1 END,
                        locked_until = CASE WHEN locked_until > now() THEN locked_until
                                            WHEN failed_login_count + 1 >= ? THEN now() + interval '15 minutes'
                                            ELSE NULL END,
                        updated_at = now(),
                        version = version + 1
                    WHERE id = ?::uuid AND enabled = TRUE
                      AND session_generation = ? AND password_hash = ?
                    RETURNING COALESCE(locked_until > now(), FALSE)
                    """, Boolean.class, MAX_FAILED_LOGIN, userId, user.get("sessionGeneration"), passwordHash);
            } catch (EmptyResultDataAccessException staleCredentials) {
                throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "登录身份已变化，请重试");
            }
            if (Boolean.TRUE.equals(locked)) {
                logAnonymousLogin("LOGIN_LOCKED", userId, "连续登录失败，账号锁定 15 分钟");
                throw new ResponseStatusException(HttpStatus.LOCKED, "连续登录失败，账号已锁定 15 分钟");
            }
            logAnonymousLogin("LOGIN", userId, "用户名或密码错误");
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "用户名或密码错误");
        }
        var request = currentRequest();
        if (request == null) {
            throw new ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR, "无法创建本地会话");
        }
        var newSessionToken = UUID.randomUUID().toString();
        var oldSessionToken = user.get("activeSessionToken");
        var sessionGeneration = Number.class.cast(user.get("sessionGeneration")).intValue();
        var singleActiveSession = isSingleActiveSessionPolicy();
        var accountSet = resolveLoginAccountSet(accountSetCode, userId);
        var scopeToken = UUID.randomUUID().toString();
        platformTransactions.executeWithoutResult(ignored -> {
            lockReadyRoute(accountSet);
            if (singleActiveSession) {
                var updated = jdbcTemplate.update("""
                    UPDATE sys_user
                    SET failed_login_count = 0,
                        locked_until = NULL,
                        last_login_at = now(),
                        active_session_token = ?,
                        active_session_started_at = now(),
                        last_session_replaced_at = CASE
                            WHEN active_session_token IS NOT NULL AND active_session_token <> ? THEN now()
                            ELSE last_session_replaced_at
                        END,
                        updated_at = now(),
                        version = version + 1
                    WHERE id = ?::uuid
                      AND enabled = TRUE
                      AND session_generation = ?
                      AND (locked_until IS NULL OR locked_until <= now())
                    """, newSessionToken, newSessionToken, userId, sessionGeneration);
                if (updated != 1) {
                    throw new ResponseStatusException(HttpStatus.LOCKED, "用户已停用或会话代际已失效");
                }
                jdbcTemplate.update("DELETE FROM sys_session_account_scope WHERE user_id = ?::uuid", userId);
                disconnectUserStreams(String.valueOf(userId));
            } else {
                var updated = jdbcTemplate.update("""
                    UPDATE sys_user
                    SET failed_login_count = 0,
                        locked_until = NULL,
                        last_login_at = now(),
                        active_session_token = ?,
                        active_session_started_at = now(),
                        updated_at = now(),
                        version = version + 1
                    WHERE id = ?::uuid
                      AND enabled = TRUE
                      AND session_generation = ?
                      AND (locked_until IS NULL OR locked_until <= now())
                    """, newSessionToken, userId, sessionGeneration);
                if (updated != 1) {
                    throw new ResponseStatusException(HttpStatus.LOCKED, "用户已停用或会话代际已失效");
                }
            }
            jdbcTemplate.update("""
                INSERT INTO sys_session_account_scope (
                    session_token, user_id, account_set_id, scope_token
                )
                VALUES (?::uuid, ?::uuid, ?::uuid, ?::uuid)
                """, newSessionToken, userId, accountSet.get("id"), scopeToken);
        });
        var session = request.getSession(true);
        applySessionTimeout(session);
        session.setAttribute(SESSION_USERNAME, normalizedUsername);
        session.setAttribute(SESSION_TOKEN, newSessionToken);
        session.setAttribute(SESSION_GENERATION, sessionGeneration);
        setSessionAccountSet(session, accountSet, scopeToken);
        if (singleActiveSession && oldSessionToken != null && !String.valueOf(oldSessionToken).isBlank()) {
            lifecycleEvents.publishEvent(new com.bld.erp.system.tenant.TenantContext.Revoked(null,null,String.valueOf(oldSessionToken)));
            logUserLogin("LOGIN_REPLACED", userId, "重复登录，新会话已替换旧会话");
        }
        logUserLogin("LOGIN", userId, null);
    }

    public void verifyCurrentPassword(String password) {
        verifyPassword(currentUsername(), password);
    }

    public void verifyPassword(String username, String password) {
        var request = currentRequest();
        var sharedAdminCredentialLease = regressionSharedAdminLoginGuard.beginSharedAdminLogin(username, request);
        if (sharedAdminCredentialLease != null) {
            regressionActiveRequestTracker.trackRequiredLease(request, sharedAdminCredentialLease);
        }
        var rows = jdbcTemplate.queryForList("""
            SELECT COALESCE(password_hash, '') AS "passwordHash"
            FROM sys_user
            WHERE username = ?
              AND enabled = TRUE
            """, username);
        if (rows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "当前用户不存在或已停用");
        }
        var passwordHash = String.valueOf(rows.get(0).get("passwordHash"));
        if (!passwordHashService.matches(password, passwordHash)) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "当前密码不正确");
        }
    }

    @PlatformTransactional
    public void changeCurrentPassword(String currentPassword, String newPassword) {
        var username = currentUsername();
        var userId = currentUserId();
        var passwordHash = passwordHashService.encode(newPassword);
        var user = jdbcTemplate.queryForMap("""
            SELECT password_hash AS "passwordHash", session_generation AS "sessionGeneration", enabled
            FROM sys_user WHERE id = ?::uuid FOR UPDATE
            """, userId);
        var beforeGeneration = Number.class.cast(user.get("sessionGeneration")).intValue();
        var requestSession = currentRequest().getSession(false);
        if (!Boolean.TRUE.equals(user.get("enabled")) || requestSession == null
            || !Integer.valueOf(beforeGeneration).equals(requestSession.getAttribute(SESSION_GENERATION))) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "登录已失效，请重新登录");
        }
        // Keep the regression credential lease and verify again while the user row is locked.
        verifyPassword(username, currentPassword);
        if (currentPassword.equals(newPassword)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "新密码不能与当前密码相同");
        }
        var updated = jdbcTemplate.update("""
            UPDATE sys_user
            SET password_hash = ?,
                active_session_token = NULL,
                active_session_started_at = NULL,
                last_session_replaced_at = now(),
                session_generation = session_generation + 1,
                updated_at = now(),
                version = version + 1
            WHERE id = ?::uuid AND enabled = TRUE AND session_generation = ?
            """, passwordHash, userId, beforeGeneration);
        if (updated == 0) {
            operationLogFailureService.logPlatformOnce(OperationLogCommand.failure(
                "SYSTEM",
                "CHANGE_OWN_PASSWORD",
                "sys_user",
                UUID.fromString(userId),
                username,
                OperationLogCommand.ActorMode.CURRENT_USER,
                null,
                OperationLogCommand.state(OperationLogCommand.StateField.SESSION_GENERATION, beforeGeneration),
                Map.of(),
                "当前用户不存在或已停用"
            ));
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "当前用户不存在或已停用");
        }
        jdbcTemplate.update("DELETE FROM sys_session_account_scope WHERE user_id = ?::uuid", userId);
        disconnectUserStreams(String.valueOf(userId));
        operationLogService.logPlatform(OperationLogCommand.success(
            "SYSTEM",
            "CHANGE_OWN_PASSWORD",
            "sys_user",
            UUID.fromString(userId),
            username,
            OperationLogCommand.ActorMode.CURRENT_USER,
            null,
            OperationLogCommand.state(OperationLogCommand.StateField.SESSION_GENERATION, beforeGeneration),
            OperationLogCommand.state(OperationLogCommand.StateField.SESSION_GENERATION, beforeGeneration + 1),
            null
        ));
    }

    public void logCurrentPasswordChangeFailure(String reason) {
        var username = currentUsername();
        var userId = currentUserId();
        var before = jdbcTemplate.queryForMap("""
            SELECT session_generation AS "sessionGeneration",
                   (locked_until IS NOT NULL AND locked_until > now()) AS locked
            FROM sys_user
            WHERE id = ?::uuid
            """, userId);
        operationLogFailureService.logPlatformOnce(OperationLogCommand.failure(
            "SYSTEM",
            "CHANGE_OWN_PASSWORD",
            "sys_user",
            UUID.fromString(userId),
            username,
            OperationLogCommand.ActorMode.CURRENT_USER,
            null,
            OperationLogCommand.state(
                OperationLogCommand.StateField.SESSION_GENERATION, before.get("sessionGeneration"),
                OperationLogCommand.StateField.LOCKED, before.get("locked")
            ),
            Map.of(),
            reason == null || reason.isBlank() ? "修改本人密码失败" : reason
        ));
    }

    public void disconnectUserStreams(String userId) {
        lifecycleEvents.publishEvent(new com.bld.erp.system.tenant.TenantContext.Revoked(null,userId,null));
    }

    private void disconnectStreams(jakarta.servlet.http.HttpSession session) {
        lifecycleEvents.publishEvent(new com.bld.erp.system.tenant.TenantContext.Revoked(
            null,null,String.valueOf(session.getAttribute(SESSION_TOKEN))));
    }

    public void logout() {
        var request = currentRequest();
        if (request == null) {
            return;
        }
        var session = request.getSession(false);
        if (session != null) {
            var username = session.getAttribute(SESSION_USERNAME);
            var sessionToken = session.getAttribute(SESSION_TOKEN);
            if (username != null && sessionToken != null) {
                jdbcTemplate.update("""
                    UPDATE sys_user
                    SET active_session_token = NULL,
                        active_session_started_at = NULL,
                        updated_at = now(),
                        version = version + 1
                    WHERE username = ?
                      AND active_session_token = ?
                    """, String.valueOf(username), String.valueOf(sessionToken));
                deletePersistedAccountScope(String.valueOf(sessionToken));
            }
            disconnectStreams(session);
            session.invalidate();
        }
    }

    void invalidateCurrentRequestSession() {
        var request = currentRequest();
        if (request == null) {
            return;
        }
        try {
            var session = request.getSession(false);
            if (session != null) {
                disconnectStreams(session);
                session.invalidate();
            }
        } catch (IllegalStateException ignored) {
            // The session is already invalid and SessionRepositoryFilter will persist its deletion.
        }
    }

    void invalidateCurrentRequestSessionIfFixture(String expectedUsername) {
        if (!RegressionActiveRequestTracker.isFixtureUsername(expectedUsername)) {
            return;
        }
        var request = currentRequest();
        if (request == null) {
            return;
        }
        try {
            var session = request.getSession(false);
            if (session == null) {
                return;
            }
            var loadedUsername = session.getAttribute(SESSION_USERNAME);
            if (loadedUsername != null
                && expectedUsername.equalsIgnoreCase(String.valueOf(loadedUsername).trim())) {
                disconnectStreams(session);
                session.invalidate();
            }
        } catch (IllegalStateException ignored) {
            // The matching fixture session was already invalidated by the fence path.
        }
    }

    private HttpServletRequest currentRequest() {
        var attributes = RequestContextHolder.getRequestAttributes();
        if (attributes instanceof ServletRequestAttributes servletAttributes) {
            return servletAttributes.getRequest();
        }
        return null;
    }

    private boolean isLocked(Object lockedUntil) {
        if (lockedUntil == null) {
            return false;
        }
        if (lockedUntil instanceof OffsetDateTime offsetDateTime) {
            return offsetDateTime.toInstant().isAfter(Instant.now());
        }
        if (lockedUntil instanceof java.sql.Timestamp timestamp) {
            return timestamp.toInstant().isAfter(Instant.now());
        }
        return false;
    }

    private boolean isActiveSessionToken(String username, String sessionToken) {
        var activeTokens = jdbcTemplate.queryForList("""
            SELECT active_session_token
            FROM sys_user
            WHERE username = ?
              AND enabled = TRUE
            """, String.class, username);
        return !activeTokens.isEmpty() && sessionToken.equals(activeTokens.get(0));
    }

    private boolean isCurrentSessionGeneration(String username, int sessionGeneration) {
        var generations = jdbcTemplate.queryForList("""
            SELECT session_generation
            FROM sys_user
            WHERE username = ?
              AND enabled = TRUE
            """, Integer.class, username);
        return !generations.isEmpty() && generations.get(0) == sessionGeneration;
    }

    private boolean isSingleActiveSessionPolicy() {
        return REPEATED_LOGIN_POLICY_SINGLE_ACTIVE.equals(repeatedLoginPolicy());
    }

    public String repeatedLoginPolicy() {
        var policies = jdbcTemplate.queryForList("""
            SELECT setting_value
            FROM sys_setting
            WHERE setting_key = ?
            """, String.class, REPEATED_LOGIN_POLICY_KEY);
        if (policies.isEmpty()) {
            return REPEATED_LOGIN_POLICY_SINGLE_ACTIVE;
        }
        var policy = policies.get(0);
        if (REPEATED_LOGIN_POLICY_ALLOW_CONCURRENT.equals(policy)) {
            return REPEATED_LOGIN_POLICY_ALLOW_CONCURRENT;
        }
        return REPEATED_LOGIN_POLICY_SINGLE_ACTIVE;
    }

    public void updateRepeatedLoginPolicy(String policy) {
        var normalizedPolicy = policy == null ? "" : policy.trim().toUpperCase();
        if (!List.of(REPEATED_LOGIN_POLICY_SINGLE_ACTIVE, REPEATED_LOGIN_POLICY_ALLOW_CONCURRENT).contains(normalizedPolicy)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "重复登录策略不正确");
        }
        jdbcTemplate.update("""
            INSERT INTO sys_setting (setting_key, setting_value, updated_by)
            VALUES (?, ?, (SELECT id FROM sys_user WHERE username = ?))
            ON CONFLICT (setting_key) DO UPDATE
            SET setting_value = EXCLUDED.setting_value,
                updated_at = now(),
                updated_by = EXCLUDED.updated_by,
                version = sys_setting.version + 1
            """, REPEATED_LOGIN_POLICY_KEY, normalizedPolicy, currentUsername());
        logSetting("UPDATE_SECURITY_SETTING", "repeated_login_policy=" + normalizedPolicy);
    }

    public int sessionTimeoutMinutes() {
        var values = jdbcTemplate.queryForList("""
            SELECT setting_value
            FROM sys_setting
            WHERE setting_key = ?
            """, String.class, SESSION_TIMEOUT_MINUTES_KEY);
        if (values.isEmpty()) {
            return DEFAULT_SESSION_TIMEOUT_MINUTES;
        }
        return normalizeSessionTimeoutMinutes(values.get(0));
    }

    public int currentSessionMaxInactiveIntervalSeconds() {
        var request = currentRequest();
        if (request == null) {
            return sessionTimeoutMinutes() * 60;
        }
        var session = request.getSession(false);
        if (session == null) {
            return sessionTimeoutMinutes() * 60;
        }
        return session.getMaxInactiveInterval();
    }

    public void updateSessionTimeoutMinutes(Integer minutes) {
        var normalizedMinutes = normalizeSessionTimeoutMinutes(minutes);
        jdbcTemplate.update("""
            INSERT INTO sys_setting (setting_key, setting_value, updated_by)
            VALUES (?, ?, (SELECT id FROM sys_user WHERE username = ?))
            ON CONFLICT (setting_key) DO UPDATE
            SET setting_value = EXCLUDED.setting_value,
                updated_at = now(),
                updated_by = EXCLUDED.updated_by,
                version = sys_setting.version + 1
            """, SESSION_TIMEOUT_MINUTES_KEY, String.valueOf(normalizedMinutes), currentUsername());
        applySessionTimeoutToCurrentSession(normalizedMinutes);
        logSetting("UPDATE_SECURITY_SETTING", "session_timeout_minutes=" + normalizedMinutes);
    }

    private void applySessionTimeoutToCurrentSession(int minutes) {
        var request = currentRequest();
        if (request == null) {
            return;
        }
        var session = request.getSession(false);
        if (session != null) {
            session.setMaxInactiveInterval(minutes * 60);
        }
    }

    private void applySessionTimeout(jakarta.servlet.http.HttpSession session) {
        session.setMaxInactiveInterval(sessionTimeoutMinutes() * 60);
    }

    void setSessionAccountSet(jakarta.servlet.http.HttpSession session, Map<String, Object> accountSet) {
        setSessionAccountSet(session, accountSet, UUID.randomUUID().toString());
    }

    private void setSessionAccountSet(
        jakarta.servlet.http.HttpSession session,
        Map<String, Object> accountSet,
        String scopeToken
    ) {
        synchronized (session) {
            session.setAttribute(SESSION_ACCOUNT_SET_ID, String.valueOf(accountSet.get("id")));
            session.setAttribute(ROUTE_VERSION, accountSet.get("routeVersion"));
            session.setAttribute(SESSION_ACCOUNT_SET_CODE, String.valueOf(accountSet.get("code")));
            session.setAttribute(SESSION_ACCOUNT_SET_SCOPE_TOKEN, scopeToken);
        }
    }

    private String rotatePersistedAccountScope(
        jakarta.servlet.http.HttpSession session,
        String userId,
        Map<String, Object> accountSet
    ) {
        var sessionToken = requiredSessionUuid(session, SESSION_TOKEN, "当前会话令牌已失效");
        var scopeToken = UUID.randomUUID().toString();
        var updated = jdbcTemplate.update("""
            UPDATE sys_session_account_scope
            SET account_set_id = ?::uuid,
                scope_token = ?::uuid,
                updated_at = now(),
                version = version + 1
            WHERE session_token = ?::uuid
              AND user_id = ?::uuid AND scope_token::text=? AND account_set_id::text=?
              AND EXISTS (SELECT FROM sys_user u WHERE u.id=user_id AND u.enabled AND u.session_generation=?)
              AND EXISTS (SELECT FROM sys_account_set a WHERE a.id=account_set_id AND a.route_version=? AND a.status='READY')
            """, accountSet.get("id"), scopeToken, sessionToken, userId,
                session.getAttribute(SESSION_ACCOUNT_SET_SCOPE_TOKEN),session.getAttribute(SESSION_ACCOUNT_SET_ID),
                session.getAttribute(SESSION_GENERATION),session.getAttribute(ROUTE_VERSION));
        if (updated != 1) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "当前会话账套作用域已失效，请重新登录");
        }
        return scopeToken;
    }

    private String requiredSessionUuid(
        jakarta.servlet.http.HttpSession session,
        String attributeName,
        String message
    ) {
        var value = session.getAttribute(attributeName);
        if (value == null || String.valueOf(value).isBlank()) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, message);
        }
        try {
            return UUID.fromString(String.valueOf(value)).toString();
        } catch (IllegalArgumentException exception) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, message, exception);
        }
    }

    private void deletePersistedAccountScope(String sessionToken) {
        try {
            jdbcTemplate.update(
                "DELETE FROM sys_session_account_scope WHERE session_token = ?::uuid",
                UUID.fromString(sessionToken).toString()
            );
        } catch (IllegalArgumentException ignored) {
            // A malformed legacy session is invalidated below and must not select another row.
        }
    }

    private Map<String, Object> resolveLoginAccountSet(String accountSetCode, String userId) {
        var normalizedCode = accountSetCode == null ? "" : accountSetCode.trim();
        if (normalizedCode.isBlank()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "请选择账套");
        }
        var accountSet = accountSetByCode(normalizedCode);
        assertCanAccessAccountSet(userId, String.valueOf(accountSet.get("id")));
        return accountSet;
    }

    private Map<String, Object> accountSetByCode(String accountSetCode) {
        var normalizedCode = accountSetCode == null ? "" : accountSetCode.trim();
        if (normalizedCode.isBlank()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "请选择账套");
        }
        var rows = jdbcTemplate.queryForList(AccountSetView.SELECT + """
            FROM sys_account_set a
            WHERE code = ?
              AND enabled = TRUE AND a.status='READY'
            LIMIT 1
            """, normalizedCode);
        if (rows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "账套不存在或已停用");
        }
        return AccountSetView.describe(rows.get(0));
    }

    private Map<String, Object> accountSetById(String accountSetId) {
        var rows = jdbcTemplate.queryForList(AccountSetView.SELECT + """
            FROM sys_account_set a
            WHERE id = ?::uuid
              AND enabled = TRUE AND a.status='READY'
            LIMIT 1
            """, accountSetId);
        if (rows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "账套不可用");
        }
        return AccountSetView.describe(rows.get(0));
    }

    private String userIdByUsername(String username) {
        var rows = jdbcTemplate.queryForList("""
            SELECT id::text AS id
            FROM sys_user
            WHERE username = ?
              AND enabled = TRUE
            """, username);
        if (rows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "当前用户不存在或已停用");
        }
        return String.valueOf(rows.get(0).get("id"));
    }

    // Delegated platform managers may only enter accounts they also manage locally.
    private static final String MANAGER_SCOPE = """
        AND (NOT EXISTS (
            SELECT FROM sys_user_role ur JOIN sys_role r ON r.id=ur.role_id AND r.enabled
            JOIN sys_permission p ON p.role_id=r.id AND p.enabled
            WHERE ur.user_id=uas.user_id AND r.code<>'ADMIN' AND p.permission_code='system.account_set.manage'
        ) OR EXISTS (
            SELECT FROM sys_permission p JOIN sys_permission_catalog c ON c.permission_code=p.permission_code AND c.enabled
            WHERE p.role_id=uas.role_id AND p.enabled AND p.permission_code='system.account_set.manage'
        ) OR EXISTS (
            SELECT FROM sys_user_role ur JOIN sys_role r ON r.id=ur.role_id AND r.enabled
            WHERE ur.user_id=uas.user_id AND r.code='ADMIN'
        ))
        """;

    private List<Map<String, Object>> authorizedAccountSets(String userId) {
        var rows = jdbcTemplate.queryForList(AccountSetView.SELECT + """
            FROM sys_user_account_set uas
            JOIN sys_account_set a ON a.id = uas.account_set_id
            JOIN sys_role granted ON granted.id=uas.role_id AND granted.enabled
            LEFT JOIN sys_user u ON u.id = uas.user_id
            WHERE uas.user_id = ?::uuid
              AND uas.enabled = TRUE
              AND a.enabled = TRUE AND a.status='READY'
            """ + MANAGER_SCOPE + """
            ORDER BY CASE WHEN uas.is_default = TRUE THEN 0 ELSE 1 END,
                     CASE WHEN u.default_account_set_id = a.id THEN 0 ELSE 1 END,
                     a.created_at,
                     a.code
            """, userId);
        rows.forEach(AccountSetView::describe);
        return rows;
    }

    private void assertCanAccessAccountSet(String userId, String accountSetId) {
        if (!canAccessAccountSetId(userId, accountSetId)) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "无权进入该账套");
        }
    }

    private boolean canAccessAccountSetId(String userId, String accountSetId) {
        var counts = jdbcTemplate.queryForList("""
            SELECT count(*)::int
            FROM sys_user_account_set uas
            JOIN sys_account_set a ON a.id = uas.account_set_id
            JOIN sys_role granted ON granted.id=uas.role_id AND granted.enabled
            WHERE uas.user_id = ?::uuid
              AND uas.account_set_id = ?::uuid
              AND uas.enabled = TRUE
              AND a.enabled = TRUE AND a.status='READY'
            """ + MANAGER_SCOPE, Integer.class, userId, accountSetId);
        return !counts.isEmpty() && counts.get(0) > 0;
    }

    private int normalizeSessionTimeoutMinutes(Object rawMinutes) {
        int minutes;
        try {
            if (rawMinutes instanceof Number number) {
                minutes = number.intValue();
            } else {
                minutes = Integer.parseInt(String.valueOf(rawMinutes).trim());
            }
        } catch (RuntimeException exception) {
            minutes = DEFAULT_SESSION_TIMEOUT_MINUTES;
        }
        if (minutes < MIN_SESSION_TIMEOUT_MINUTES || minutes > MAX_SESSION_TIMEOUT_MINUTES) {
            throw new ResponseStatusException(
                HttpStatus.BAD_REQUEST,
                "会话超时分钟数需在 " + MIN_SESSION_TIMEOUT_MINUTES + "-" + MAX_SESSION_TIMEOUT_MINUTES + " 之间"
            );
        }
        return minutes;
    }

    private void logSetting(String action, String reason) {
        operationLogService.logPlatform(OperationLogCommand.success(
            "SYSTEM",
            action,
            "sys_setting",
            null,
            null,
            OperationLogCommand.ActorMode.CURRENT_USER,
            null,
            Map.of(),
            Map.of(),
            reason
        ));
    }

    private void logAnonymousLogin(String action, String targetUserId, String reason) {
        operationLogFailureService.logPlatformOnce(OperationLogCommand.failure(
            "SYSTEM",
            action,
            "sys_user",
            targetUserId == null ? null : UUID.fromString(targetUserId),
            null,
            OperationLogCommand.ActorMode.ANONYMOUS,
            null,
            Map.of(),
            Map.of(),
            reason
        ));
    }

    private void logUserLogin(String action, String targetUserId, String reason) {
        operationLogService.logPlatform(OperationLogCommand.success(
            "SYSTEM",
            action,
            "sys_user",
            UUID.fromString(targetUserId),
            null,
            OperationLogCommand.ActorMode.CURRENT_USER,
            null,
            Map.of(),
            Map.of(),
            reason
        ));
    }
}
