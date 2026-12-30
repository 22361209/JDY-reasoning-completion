package com.bld.erp.system.api;

import com.bld.erp.shared.application.SearchTerms;
import org.springframework.util.MultiValueMap;
import static com.bld.erp.system.application.AccountGrantRoleService.VISIBLE_USER;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import com.fasterxml.jackson.databind.JsonNode;
import com.bld.erp.shared.application.OperationLogCommand;
import com.bld.erp.shared.application.OperationLogService;
import com.bld.erp.system.application.AccountGrantRoleService;
import com.bld.erp.system.application.EmployeeAccountLinkService;
import com.bld.erp.system.application.NotificationProviderService;
import com.bld.erp.system.application.PasswordResetRequestService;
import com.bld.erp.system.security.CurrentSessionService;
import com.bld.erp.system.security.PasswordPolicy;
import com.bld.erp.system.security.PasswordHashService;
import com.bld.erp.system.security.RequirePermission;
import com.bld.erp.system.security.WriteAccess;
import com.bld.erp.system.security.WriteAccess.Policy;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import com.bld.erp.system.tenant.PlatformJdbc;
import com.bld.erp.system.tenant.PlatformTransactional;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/system")
public class UserManagementController {
    private static final Map<String, Object> PASSWORD_RESET_REQUEST_RESPONSE = Map.of(
        "ok", true,
        "message", "已提交找回申请，请联系管理员完成身份核验和密码重置。"
    );

    private final PlatformJdbc jdbcTemplate;
    private final AccountGrantRoleService accountRoles;
    private final CurrentSessionService currentSessionService;
    private final PasswordPolicy passwordPolicy;
    private final PasswordHashService passwordHashService;
    private final NotificationProviderService notificationProviderService;
    private final PasswordResetRequestService passwordResetRequestService;
    private final OperationLogService operationLogService;
    private final EmployeeAccountLinkService employeeAccountLinkService;

    @Autowired
    public UserManagementController(
        @Qualifier("platformJdbcTemplate") PlatformJdbc jdbcTemplate,
        CurrentSessionService currentSessionService,
        PasswordPolicy passwordPolicy,
        NotificationProviderService notificationProviderService,
        PasswordResetRequestService passwordResetRequestService,
        OperationLogService operationLogService,
        EmployeeAccountLinkService employeeAccountLinkService,
        PasswordHashService passwordHashService
    ) {
        this.jdbcTemplate = jdbcTemplate;
        this.accountRoles = new AccountGrantRoleService(jdbcTemplate,currentSessionService);
        this.currentSessionService = currentSessionService;
        this.passwordPolicy = passwordPolicy;
        this.passwordHashService = passwordHashService;
        this.notificationProviderService = notificationProviderService;
        this.passwordResetRequestService = passwordResetRequestService;
        this.operationLogService = operationLogService;
        this.employeeAccountLinkService = employeeAccountLinkService;
    }

    UserManagementController(
        PlatformJdbc jdbcTemplate,
        CurrentSessionService currentSessionService,
        PasswordPolicy passwordPolicy,
        NotificationProviderService notificationProviderService,
        PasswordResetRequestService passwordResetRequestService,
        OperationLogService operationLogService
    ) {
        this(
            jdbcTemplate,
            currentSessionService,
            passwordPolicy,
            notificationProviderService,
            passwordResetRequestService,
            operationLogService,
            null,
            new PasswordHashService()
        );
    }

    @RequirePermission("system.role_permission.manage")
    public Map<String, Object> managedUsers() { return managedUsers(1,"",null,false,null,null,new org.springframework.util.LinkedMultiValueMap<>()); }

    @GetMapping("/managed-users")
    @RequirePermission("system.role_permission.manage")
    public Map<String,Object> managedUsers(@RequestParam(defaultValue="1") int page,@RequestParam(defaultValue="") String q,
        @RequestParam(required=false) UUID departmentId,@RequestParam(defaultValue="false") boolean unassigned,
        @RequestParam(required=false) Boolean enabled,@RequestParam(required=false) UUID roleId, @RequestParam MultiValueMap<String,String> params) {
        if(page<1 || page>10000 || q.length()>100) throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"查询条件无效");
        var accounts = accountSetRows();
        var visible = accounts.stream().map(row -> row.get("code")).collect(java.util.stream.Collectors.toSet());
        return Map.of(
            "users", userRows(visible,page,SearchTerms.whole(params.get("terms"), q),departmentId,unassigned,enabled,roleId),
            "platformAdmin","ADMIN".equals(currentSessionService.platformRoleCode()),
            "currentUserId",currentSessionService.currentUserId(),
            "roles", roleRows(),
            "accountSets", accounts,
            "passwordResetRequests", passwordResetRequestRows(),
            "notificationOutbox", notificationRows("")
        );
    }

    @GetMapping("/current-account-employee-links/candidates")
    @RequirePermission("system.role_permission.manage")
    public Object employeeCandidates(@RequestParam(defaultValue="") String q, @RequestParam MultiValueMap<String,String> params, @RequestParam(defaultValue="1") int page) {
        return employeeAccountLinkService.candidates(SearchTerms.whole(params.get("terms"), q),page);
    }
    public record EmployeeCreate(Long version,String scopeToken) {}
    public record LinkedUser(UUID userId,UserRequest user,String scopeToken,Long grantVersion,
                             boolean createEmployee,String employeeCode) {}

    @PostMapping("/current-account-employee-links/save-user")
    @RequirePermission("system.role_permission.manage")
    public Object saveLinkedUser(@RequestBody LinkedUser input) {
        if(input.user()==null) throw conflict("请填写用户资料");
        return employeeAccountLinkService.withEmployee(input.scopeToken(),input.createEmployee()?()->{
            requireUserManagement();
            var request=input.user();
            checkDepartment(request.departmentId());
            var role=platformIdentity(request.roleCode());
            roleId(role);
            accountRoles.checkRole(role,currentSessionService.permissionCodes(role));
            if(input.userId()==null) {
                var login=loginName(request.username());
                passwordPolicy.validate(passwordHashService.requireInput(request.password()));
                if(jdbcTemplate.queryForObject("SELECT EXISTS(SELECT FROM sys_user WHERE lower(username)=lower(?))",Boolean.class,login))
                    throw conflict("登录名已被使用");
            } else {
                checkLinkTarget(input,currentSessionService.currentAccountSetId());
                if(request.expectedVersion()!=null && !request.expectedVersion().equals(jdbcTemplate.queryForObject(
                    "SELECT version FROM sys_user WHERE id=?",Long.class,input.userId()))) throw conflict("用户已变化，请刷新");
            }
            if(input.user().accountSetCodes()==null ||
                !input.user().accountSetCodes().contains(currentSessionService.currentAccountSetCode()))
                throw conflict("关联员工须授权当前账套");
            return required(input.user().displayName(),"姓名");
        }:null,code->saveLinkedUser(input,code));
    }
    private void checkLinkTarget(LinkedUser input,String account) {
        var target=input.userId();
        accountRoles.checkTarget(target.toString());
        var versions=jdbcTemplate.queryForList("""
            SELECT version FROM sys_user_account_set WHERE user_id=? AND account_set_id=?::uuid AND enabled FOR UPDATE
            """,Long.class,target,account);
        if(!java.util.Objects.equals(versions.isEmpty()?null:versions.getFirst(),input.grantVersion()))
            throw conflict("员工授权已变化，请刷新");
        if(input.createEmployee() && jdbcTemplate.queryForObject(
            "SELECT EXISTS(SELECT FROM sys_user_account_set WHERE user_id=? AND account_set_id=?::uuid AND nullif(employee_code,'') IS NOT NULL)",
            Boolean.class,target,account)) throw conflict("已关联员工");
    }
    private void requireUserManagement() {
        if(!currentSessionService.permissionCodes(currentSessionService.platformRoleCode()).contains("system.role_permission.manage"))
            throw new ResponseStatusException(HttpStatus.FORBIDDEN,"无平台用户管理权限");
    }
    private Object saveLinkedUser(LinkedUser input,String code) {
        accountRoles.lockAdministration();
        requireUserManagement();
        String account=currentSessionService.currentAccountSetId();
        UUID target=input.userId();
        if(input.user()==null) throw conflict("请填写用户资料");
        if(target!=null) {
            checkLinkTarget(input,account);
            updateUser(target.toString(),input.user(),false);
        } else target=UUID.fromString(createUser(input.user()).get("createdUserId").toString());
        var grants=jdbcTemplate.queryForList("""
            SELECT version FROM sys_user_account_set WHERE user_id=? AND account_set_id=?::uuid AND enabled FOR UPDATE
            """,Long.class,target,account);
        if(grants.isEmpty()) throw conflict("关联员工须授权当前账套");
        employeeAccountLinkService.saveCurrentAccountLink(target.toString(),input.createEmployee()?code:input.employeeCode(),grants.getFirst(),input.scopeToken());
        if(input.userId()!=null) accountRoles.invalidate(target.toString());
        return Map.of("createdUserId",target);
    }

    @PostMapping("/current-account-employee-links/{userId}/create")
    @RequirePermission("system.role_permission.manage")
    public Object createEmployee(@PathVariable UUID userId,@RequestBody EmployeeCreate body) {
        if(body.version()==null) throw conflict("请刷新授权版本");
        return Map.of("employeeLinks",employeeAccountLinkService.createAndBind(userId,body.version(),body.scopeToken()));
    }

    @GetMapping("/current-account-employee-links")
    @RequirePermission("system.role_permission.manage")
    public Map<String, Object> currentAccountEmployeeLinks() {
        return Map.of("employeeLinks", employeeAccountLinkService.currentAccountLinks());
    }

    @PutMapping("/current-account-employee-links/{username}")
    @RequirePermission("system.role_permission.manage")
    public Map<String, Object> saveCurrentAccountEmployeeLink(
        @PathVariable String username,
        @RequestBody JsonNode request
    ) {
        if (request == null || !request.isObject() || request.size() != 3
            || !request.has("employeeCode") || !request.has("version") || !request.has("scopeToken")) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "员工关联请求必须且只能包含 employeeCode、version 和 scopeToken");
        }
        var versionNode = request.get("version");
        if (!versionNode.isIntegralNumber() || !versionNode.canConvertToLong() || versionNode.longValue() < 0) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "授权版本不正确");
        }
        var numericVersion = versionNode.longValue();
        var employeeCodeNode = request.get("employeeCode");
        if (!employeeCodeNode.isNull() && !employeeCodeNode.isTextual()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "员工编码必须是字符串或 null");
        }
        var employeeCode = employeeCodeNode.isNull() ? null : employeeCodeNode.textValue();
        if (employeeCode != null && employeeCode.isBlank()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "解除关联必须显式提交 employeeCode: null");
        }
        var scopeTokenNode = request.get("scopeToken");
        if (!scopeTokenNode.isTextual() || scopeTokenNode.textValue().isBlank()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "账套作用域令牌不正确");
        }
        var scopeToken = scopeTokenNode.textValue();
        return Map.of(
            "employeeLinks",
            employeeAccountLinkService.saveCurrentAccountLink(username, employeeCode, numericVersion, scopeToken)
        );
    }

    @GetMapping("/notification-outbox")
    @RequirePermission("system.role_permission.manage")
    public Map<String, Object> notificationOutbox(@RequestParam(name = "status", required = false) String status) {
        return Map.of("notificationOutbox", notificationRows(status));
    }

    @PutMapping("/notification-outbox/{notificationId}/resend")
    @RequirePermission("system.role_permission.manage")
    @PlatformTransactional
    public Map<String, Object> resendNotification(@PathVariable String notificationId) {
        if (!"ADMIN".equals(currentSessionService.platformRoleCode()))
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "仅平台管理员可操作通知");
        var normalizedNotificationId = required(notificationId, "通知ID");
        var rows = jdbcTemplate.queryForList("""
            SELECT id::text AS id,
                   recipient_username AS "recipientUsername",
                   status,
                   COALESCE(provider, '') AS provider,
                   retry_count AS "retryCount"
            FROM sys_notification_outbox
            WHERE id = ?::uuid
            """, normalizedNotificationId);
        if (rows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "通知不存在");
        }
        var providerCode = notificationProviderService.currentProviderCode();
        jdbcTemplate.update("""
            UPDATE sys_notification_outbox
            SET status = 'SENT',
                provider = ?,
                retry_count = retry_count + 1,
                last_attempt_at = now(),
                sent_at = now(),
                failure_reason = NULL,
                provider_receipt_status = NULL,
                provider_receipt_at = NULL,
                provider_message_id = ? || '-' || replace(id::text, '-', '')
            WHERE id = ?::uuid
            """, providerCode, providerCode, normalizedNotificationId);
        var before = rows.get(0);
        logSuccess(
            "SYSTEM",
            "RESEND_NOTIFICATION",
            "sys_notification_outbox",
            normalizedNotificationId,
            null,
            OperationLogCommand.state(
                OperationLogCommand.StateField.STATUS, before.get("status"),
                OperationLogCommand.StateField.PROVIDER, before.get("provider"),
                OperationLogCommand.StateField.RETRY_COUNT, before.get("retryCount")
            ),
            OperationLogCommand.state(
                OperationLogCommand.StateField.STATUS, "SENT",
                OperationLogCommand.StateField.PROVIDER, providerCode,
                OperationLogCommand.StateField.RETRY_COUNT, Number.class.cast(before.get("retryCount")).intValue() + 1
            ),
            null
        );
        return Map.of("notificationOutbox", notificationRows(""));
    }

    @PutMapping("/notification-outbox/{notificationId}/receipt")
    @RequirePermission("system.role_permission.manage")
    @PlatformTransactional
    public Map<String, Object> syncNotificationReceipt(@PathVariable String notificationId, @RequestBody NotificationReceiptRequest request) {
        if (!"ADMIN".equals(currentSessionService.platformRoleCode()))
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "仅平台管理员可操作通知");
        var normalizedNotificationId = required(notificationId, "通知ID");
        var receiptStatus = required(request.providerReceiptStatus(), "回执状态").toUpperCase();
        if (!List.of("DELIVERED", "FAILED", "BOUNCED").contains(receiptStatus)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "回执状态只能是 DELIVERED、FAILED 或 BOUNCED");
        }
        var rows = jdbcTemplate.queryForList("""
            SELECT id::text AS id,
                   recipient_username AS "recipientUsername",
                   status,
                   COALESCE(provider, '') AS provider,
                   retry_count AS "retryCount",
                   COALESCE(provider_receipt_status, '') AS "receiptStatus"
            FROM sys_notification_outbox
            WHERE id = ?::uuid
            """, normalizedNotificationId);
        if (rows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "通知不存在");
        }
        var nextStatus = "DELIVERED".equals(receiptStatus) ? "SENT" : "FAILED";
        var providerMessageId = optionalLimited(request.providerMessageId(), 160);
        var failureReason = "DELIVERED".equals(receiptStatus)
            ? null
            : optionalLimited(request.failureReason(), 240);
        if (!"DELIVERED".equals(receiptStatus) && (failureReason == null || failureReason.isBlank())) {
            failureReason = "供应商回执：" + receiptStatus;
        }
        jdbcTemplate.update("""
            UPDATE sys_notification_outbox
            SET status = ?,
                provider_message_id = COALESCE(NULLIF(?, ''), provider_message_id, provider || '-' || replace(id::text, '-', '')),
                provider_receipt_status = ?,
                provider_receipt_at = now(),
                failure_reason = ?,
                sent_at = CASE WHEN ? = 'SENT' THEN COALESCE(sent_at, now()) ELSE sent_at END
            WHERE id = ?::uuid
            """, nextStatus, providerMessageId, receiptStatus, failureReason, nextStatus, normalizedNotificationId);
        var before = rows.get(0);
        logSuccess(
            "SYSTEM",
            "SYNC_NOTIFICATION_RECEIPT",
            "sys_notification_outbox",
            normalizedNotificationId,
            null,
            OperationLogCommand.state(
                OperationLogCommand.StateField.STATUS, before.get("status"),
                OperationLogCommand.StateField.PROVIDER, before.get("provider"),
                OperationLogCommand.StateField.RETRY_COUNT, before.get("retryCount"),
                OperationLogCommand.StateField.RECEIPT_STATUS, before.get("receiptStatus")
            ),
            OperationLogCommand.state(
                OperationLogCommand.StateField.STATUS, nextStatus,
                OperationLogCommand.StateField.PROVIDER, before.get("provider"),
                OperationLogCommand.StateField.RETRY_COUNT, before.get("retryCount"),
                OperationLogCommand.StateField.RECEIPT_STATUS, receiptStatus
            ),
            null
        );
        return Map.of("notificationOutbox", notificationRows(""));
    }

    @PostMapping("/password-reset-requests")
    @WriteAccess(Policy.REQUEST_PASSWORD_RESET)
    public Map<String, Object> requestPasswordReset(
        @RequestBody PasswordResetRequest request,
        HttpServletRequest servletRequest
    ) {
        var username = requiredLimited(request.username(), "用户名", 80);
        var contactNote = optionalStrictLimited(request.contactNote(), "联系方式/说明", 240);
        passwordResetRequestService.submit(username, contactNote, servletRequest.getRemoteAddr());
        return PASSWORD_RESET_REQUEST_RESPONSE;
    }

    private static ResponseStatusException conflict(String message) {
        return new ResponseStatusException(HttpStatus.CONFLICT,message);
    }
    private static String loginName(String value) {
        if(value==null || value.matches("^[0-9a-fA-F]{8}-[0-9a-fA-F-]{27}$") || !value.matches("[A-Za-z][A-Za-z0-9_-]{3,63}"))
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"登录名须以字母开头，4 至 64 位，仅限字母、数字、下划线和短横线");
        return value;
    }
    private void checkDepartment(UUID id) {
        if(id!=null && jdbcTemplate.queryForList("SELECT id FROM sys_department WHERE id=? AND enabled FOR SHARE",id).isEmpty())
            throw conflict("部门不存在或已停用");
    }
    private String resolveLogin(String key) {
        var rows=jdbcTemplate.queryForList("""
            SELECT username FROM sys_user WHERE CASE WHEN ? THEN id::text=? ELSE username=? END FOR UPDATE
            """,String.class,key.matches("[0-9a-fA-F]{8}-[0-9a-fA-F-]{27}"),key,key);
        if(rows.isEmpty()) throw new ResponseStatusException(HttpStatus.NOT_FOUND,"用户不存在");
        return rows.getFirst();
    }
    public record Rename(String newUsername,Long expectedVersion) {}
    @PutMapping("/managed-users/{userId}/username") @PlatformTransactional
    @RequirePermission("system.role_permission.manage")
    public Object rename(@PathVariable UUID userId,@RequestBody Rename body) {
        if(!"ADMIN".equals(currentSessionService.platformRoleCode()))
            throw new ResponseStatusException(HttpStatus.FORBIDDEN,"仅平台系统管理员可修改登录名");
        var actor=currentSessionService.currentUserId();
        String next=loginName(body.newUsername());
        var old=resolveLogin(userId.toString());
        if(old.equalsIgnoreCase(next)) throw conflict("新登录名与原名相同");
        if(!jdbcTemplate.queryForObject("SELECT EXISTS(SELECT FROM sys_account_set WHERE enabled AND status='READY')",Boolean.class))
            throw conflict("首次建账完成前不可修改登录名");
        logSuccess("SYSTEM","RENAME_LOGIN","sys_user",userId.toString(),old,
            OperationLogCommand.state(OperationLogCommand.StateField.USERNAME,old),
            OperationLogCommand.state(OperationLogCommand.StateField.USERNAME,next),null);
        try {
            if(jdbcTemplate.update("""
                UPDATE sys_user SET username=?,active_session_token=NULL,active_session_started_at=NULL,
                    updated_at=now(),version=version+1 WHERE id=? AND version=?
                """,next,userId,body.expectedVersion())!=1) throw conflict("用户版本已变化，请刷新");
        } catch(DuplicateKeyException ex) { throw conflict("该登录名已被占用或保留"); }
        accountRoles.invalidate(userId.toString());
        return Map.of("selfRenamed",actor.equals(userId.toString()),"username",next);
    }
    @PutMapping("/managed-users/{userId}/disconnect") @PlatformTransactional
    @RequirePermission("system.role_permission.manage")
    public Object disconnect(@PathVariable UUID userId) {
        accountRoles.checkTarget(userId.toString());
        logSuccess("SYSTEM","DISCONNECT_USER","sys_user",userId.toString(),null,Map.of(),Map.of(),null);
        accountRoles.invalidate(userId.toString());
        return Map.of("ok",true);
    }

    @PostMapping("/managed-users")
    @RequirePermission("system.role_permission.manage")
    @PlatformTransactional
    public Map<String, Object> createUser(@RequestBody UserRequest request) {
        accountRoles.lockAdministration();
        var username = loginName(request.username());
        checkDepartment(request.departmentId());
        var displayName = required(request.displayName(), "姓名");
        var roleCode = platformIdentity(request.roleCode());
        var password = passwordHashService.requireInput(request.password());
        passwordPolicy.validate(password);
        var roleId = roleId(roleCode);
        accountRoles.checkRole(roleCode,currentSessionService.permissionCodes(roleCode));
        String userId;
        try {
            var user = jdbcTemplate.queryForMap("""
                INSERT INTO sys_user (username, display_name, password_hash, enabled,department_id)
                VALUES (?, ?, ?, ?,?)
                RETURNING id::text AS id
                """, username, displayName, passwordHashService.encode(password), request.enabled() == null || request.enabled(),request.departmentId());
            jdbcTemplate.update("""
                INSERT INTO sys_user_role (user_id, role_id)
                VALUES (?::uuid, ?::uuid)
                """, user.get("id"), roleId);
            userId = String.valueOf(user.get("id"));
            saveUserAccountSetGrants(userId, username, request.accountSetCodes(), request.defaultAccountSetCode(), request.accountSetRoleIds(), true);
        } catch (DuplicateKeyException ex) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "用户名已存在");
        }
        logUserChange("CREATE_USER", userId, username, Map.of(), userAuditState(userId));
        var response=new java.util.LinkedHashMap<>(managedUsers());
        response.put("createdUserId",userId);
        return response;
    }

    @PutMapping("/managed-users/{username}")
    @RequirePermission("system.role_permission.manage")
    @PlatformTransactional
    public Map<String, Object> updateUser(@PathVariable String username, @RequestBody UserRequest request) {
        return updateUser(username,request,true);
    }

    private Map<String,Object> updateUser(String username,UserRequest request,boolean disconnect) {
        accountRoles.lockAdministration();
        var normalizedUsername = resolveLogin(username);
        var displayName = required(request.displayName(), "姓名");
        var roleCode = platformIdentity(request.roleCode());
        var userId = userId(normalizedUsername);
        accountRoles.checkTarget(userId);
        checkDepartment(request.departmentId());
        if(request.expectedVersion()!=null && !request.expectedVersion().equals(jdbcTemplate.queryForObject(
            "SELECT version FROM sys_user WHERE id=?::uuid",Long.class,userId))) throw conflict("用户已变化，请刷新");
        var beforeState = userAuditState(userId);
        var roleId = roleId(roleCode);
        accountRoles.checkRole(roleCode,currentSessionService.permissionCodes(roleCode));
        jdbcTemplate.update("""
            UPDATE sys_user
            SET display_name = ?,department_id=?,
                enabled = ?,
                updated_at = now(),
                version = version + 1
            WHERE id = ?::uuid
            """, displayName,request.departmentId(), request.enabled() == null || request.enabled(), userId);
        jdbcTemplate.update("DELETE FROM sys_user_role WHERE user_id = ?::uuid", userId);
        jdbcTemplate.update("""
            INSERT INTO sys_user_role (user_id, role_id)
            VALUES (?::uuid, ?::uuid)
            """, userId, roleId);
        if (request.accountSetCodes() != null || request.defaultAccountSetCode() != null || request.accountSetRoleIds() != null) {
            saveUserAccountSetGrants(userId, normalizedUsername, request.accountSetCodes(), request.defaultAccountSetCode(), request.accountSetRoleIds(), false);
        }
        accountRoles.requireAdministrator();
        logUserChange("UPDATE_USER", userId, normalizedUsername, beforeState, userAuditState(userId));
        var response = managedUsers();
        if(disconnect) accountRoles.invalidate(userId);
        return response;
    }

    @PutMapping("/managed-users/{username}/account-sets")
    @RequirePermission("system.role_permission.manage")
    @PlatformTransactional
    public Map<String, Object> saveUserAccountSets(@PathVariable String username, @RequestBody AccountSetGrantRequest request) {
        accountRoles.lockAdministration();
        var normalizedUsername = resolveLogin(username);
        var userId = userId(normalizedUsername);
        accountRoles.checkTarget(userId);
        var beforeState = userAuditState(userId);
        var changed = saveUserAccountSetGrants(userId, normalizedUsername, request.accountSetCodes(), request.defaultAccountSetCode(), request.accountSetRoleIds(), false);
        logSuccess(
            "SYSTEM", "SAVE_USER_ACCOUNT_SETS", "sys_user", userId, normalizedUsername,
            beforeState, userAuditState(userId), null
        );
        var response = managedUsers();
        accountRoles.requireAdministrator();
        if (changed) accountRoles.invalidate(userId);
        return response;
    }

    @PutMapping("/managed-users/{username}/password")
    @RequirePermission("system.role_permission.manage")
    @PlatformTransactional
    public Map<String, Object> resetPassword(@PathVariable String username, @RequestBody PasswordRequest request) {
        var normalizedUsername = resolveLogin(username);
        var password = passwordHashService.requireInput(request.password());
        passwordPolicy.validate(password);
        var userId = userId(normalizedUsername);
        accountRoles.checkTarget(userId);
        var beforePasswordState = jdbcTemplate.queryForMap("""
            SELECT session_generation AS "sessionGeneration",
                   (locked_until IS NOT NULL AND locked_until > now()) AS locked
            FROM sys_user
            WHERE id = ?::uuid
            """, userId);
        var updated = jdbcTemplate.update("""
            UPDATE sys_user
            SET password_hash = ?,
                failed_login_count = 0,
                locked_until = NULL,
                active_session_token = NULL,
                active_session_started_at = NULL,
                last_session_replaced_at = now(),
                session_generation = session_generation + 1,
                updated_at = now(),
                version = version + 1
            WHERE id = ?::uuid
            """, passwordHashService.encode(password), userId);
        if (updated == 0) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "用户不存在");
        }
        jdbcTemplate.update("DELETE FROM sys_session_account_scope WHERE user_id = ?::uuid", userId);
        currentSessionService.disconnectUserStreams(userId);
        var pendingRequests = jdbcTemplate.queryForList("""
            UPDATE sys_password_reset_request
            SET status = 'DONE',
                handled_at = now(),
                handled_by = (SELECT id FROM sys_user WHERE username = ?),
                handle_note = '管理员已重置密码',
                version = version + 1
            WHERE requested_user_id = ?::uuid
              AND status = 'PENDING'
            RETURNING id::text AS id,
                      COALESCE(contact_note, '') AS "contactNote"
            """, currentSessionService.currentUsername(), userId);
        if (!pendingRequests.isEmpty()) {
            var resetRequest = pendingRequests.get(0);
            createNotification(
                userId,
                normalizedUsername,
                String.valueOf(resetRequest.get("contactNote")),
                "PASSWORD_RESET_DONE",
                "密码已重置",
                "管理员已完成身份核验并重置密码，请使用新密码登录后及时修改。",
                "sys_password_reset_request",
                String.valueOf(resetRequest.get("id"))
            );
        }
        logSuccess(
            "SYSTEM",
            "RESET_PASSWORD",
            "sys_user",
            userId,
            normalizedUsername,
            OperationLogCommand.state(
                OperationLogCommand.StateField.SESSION_GENERATION, beforePasswordState.get("sessionGeneration"),
                OperationLogCommand.StateField.LOCKED, beforePasswordState.get("locked")
            ),
            OperationLogCommand.state(
                OperationLogCommand.StateField.SESSION_GENERATION,
                Number.class.cast(beforePasswordState.get("sessionGeneration")).intValue() + 1,
                OperationLogCommand.StateField.LOCKED, false
            ),
            null
        );
        return Map.of("ok", true);
    }

    @PutMapping("/password-reset-requests/{requestId}")
    @RequirePermission("system.role_permission.manage")
    @PlatformTransactional
    public Map<String, Object> handlePasswordResetRequest(@PathVariable String requestId, @RequestBody PasswordResetHandleRequest request) {
        var normalizedRequestId = required(requestId, "申请ID");
        if(request.userId()==null) throw conflict("请核对申请用户");
        accountRoles.checkTarget(request.userId().toString());
        if(!jdbcTemplate.queryForObject("SELECT EXISTS(SELECT FROM sys_password_reset_request WHERE id=?::uuid AND requested_user_id=?)",
            Boolean.class,normalizedRequestId,request.userId())) throw conflict("找回申请与目标用户不匹配");
        var status = required(request.status(), "处理状态").toUpperCase();
        if (!List.of("DONE", "REJECTED").contains(status)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "处理状态只能是 DONE 或 REJECTED");
        }
        var note = optionalLimited(request.note(), 240);
        var rows = jdbcTemplate.queryForList("""
            UPDATE sys_password_reset_request
            SET status = ?,
                handled_at = now(),
                handled_by = (SELECT id FROM sys_user WHERE username = ?),
                handle_note = ?,
                version = version + 1
            WHERE id = ?::uuid
              AND status = 'PENDING'
            RETURNING requested_user_id::text AS "requestedUserId",
                      username,
                      COALESCE(contact_note, '') AS "contactNote"
            """, status, currentSessionService.currentUsername(), note, normalizedRequestId);
        if (rows.isEmpty()) {
            var exists = jdbcTemplate.queryForObject(
                "SELECT EXISTS (SELECT 1 FROM sys_password_reset_request WHERE id = ?::uuid)",
                Boolean.class,
                normalizedRequestId
            );
            if (Boolean.TRUE.equals(exists)) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "找回申请已处理");
            }
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "找回申请不存在");
        }
        var targetUserId = rows.get(0).get("requestedUserId") == null ? null : String.valueOf(rows.get(0).get("requestedUserId"));
        if ("REJECTED".equals(status) && targetUserId != null) {
            createNotification(
                targetUserId,
                String.valueOf(rows.get(0).get("username")),
                String.valueOf(rows.get(0).get("contactNote")),
                "PASSWORD_RESET_REJECTED",
                "找回申请已驳回",
                "管理员未通过本次身份核验，请核对资料后重新提交找回申请。",
                "sys_password_reset_request",
                normalizedRequestId
            );
        }
        logSuccess(
            "SYSTEM",
            "HANDLE_PASSWORD_RESET_REQUEST",
            "sys_user",
            targetUserId,
            normalizedRequestId,
            OperationLogCommand.state(OperationLogCommand.StateField.REQUEST_STATUS, "PENDING"),
            OperationLogCommand.state(OperationLogCommand.StateField.REQUEST_STATUS, status),
            null
        );
        return managedUsers();
    }

    @PlatformTransactional
    @PutMapping("/managed-users/{username}/unlock")
    @RequirePermission("system.role_permission.manage")
    public Map<String, Object> unlockUser(@PathVariable String username) {
        var normalizedUsername = resolveLogin(username);
        var userId = userId(normalizedUsername);
        accountRoles.checkTarget(userId);
        var wasLocked = jdbcTemplate.queryForObject(
            "SELECT locked_until IS NOT NULL AND locked_until > now() FROM sys_user WHERE id = ?::uuid",
            Boolean.class,
            userId
        );
        jdbcTemplate.update("""
            UPDATE sys_user
            SET failed_login_count = 0,
                locked_until = NULL,
                updated_at = now(),
                version = version + 1
            WHERE id = ?::uuid
            """, userId);
        logSuccess(
            "SYSTEM",
            "UNLOCK_USER",
            "sys_user",
            userId,
            normalizedUsername,
            OperationLogCommand.state(OperationLogCommand.StateField.LOCKED, wasLocked),
            OperationLogCommand.state(OperationLogCommand.StateField.LOCKED, false),
            null
        );
        return managedUsers();
    }

    @PutMapping("/password")
    @WriteAccess(Policy.CHANGE_OWN_PASSWORD)
    public Map<String, Object> changePassword(@RequestBody ChangePasswordRequest request) {
        String currentPassword;
        String newPassword;
        try {
            currentPassword = passwordHashService.requireInput(request.currentPassword());
            newPassword = passwordHashService.requireInput(request.newPassword());
            passwordPolicy.validate(newPassword);
            currentSessionService.changeCurrentPassword(currentPassword, newPassword);
        } catch (ResponseStatusException exception) {
            currentSessionService.logCurrentPasswordChangeFailure(exception.getReason());
            throw exception;
        }
        return Map.of("ok", true);
    }

    private List<Map<String, Object>> userRows(java.util.Set<Object> visible,int page,String[] terms,
        UUID departmentId,boolean unassigned,Boolean enabled,UUID roleId) {
        var users = jdbcTemplate.queryForList("""
            SELECT u.id::text AS id,
                   u.username,u.version,u.department_id AS "departmentId",
                   (SELECT d.name FROM sys_department d WHERE d.id=u.department_id) AS "departmentName",
                   u.display_name AS "displayName",
                   r.code AS "roleCode",
                   r.name AS "roleName",
                   u.enabled,
                   u.failed_login_count AS "failedLoginCount",
                   CASE WHEN u.locked_until IS NOT NULL AND u.locked_until > now() THEN TRUE ELSE FALSE END AS locked,
                   COALESCE(to_char(u.locked_until, 'YYYY-MM-DD HH24:MI:SS'), '') AS "lockedUntil",
                   COALESCE(to_char(u.last_login_at, 'YYYY-MM-DD HH24:MI:SS'), '') AS "lastLoginAt",
                   CASE WHEN u.active_session_token IS NULL THEN FALSE ELSE TRUE END AS "activeSession",
                   COALESCE(to_char(u.active_session_started_at, 'YYYY-MM-DD HH24:MI:SS'), '') AS "activeSessionStartedAt",
                   COALESCE(to_char(u.last_session_replaced_at, 'YYYY-MM-DD HH24:MI:SS'), '') AS "lastSessionReplacedAt",
                   COALESCE(default_account_set.code, '') AS "defaultAccountSetCode",
                   COALESCE(string_agg(account_set.code, ',' ORDER BY account_set.created_at, account_set.code) FILTER (WHERE account_set.code IS NOT NULL), '') AS "accountSetCodes",
                   CASE WHEN EXISTS (
                       SELECT 1
                       FROM sys_password_reset_request pr
                       WHERE pr.requested_user_id = u.id
                         AND pr.status = 'PENDING'
                   ) THEN TRUE ELSE FALSE END AS "pendingPasswordReset"
            FROM sys_user u
            LEFT JOIN sys_user_role ur ON ur.user_id = u.id
            LEFT JOIN sys_role r ON r.id = ur.role_id
            LEFT JOIN sys_account_set default_account_set ON default_account_set.id = u.default_account_set_id
            LEFT JOIN sys_user_account_set uas ON uas.user_id = u.id AND uas.enabled = TRUE
            LEFT JOIN sys_account_set account_set ON account_set.id = uas.account_set_id AND account_set.enabled = TRUE AND account_set.status='READY'
            WHERE NOT EXISTS (SELECT FROM unnest(?::text[]) AS search(term)
                WHERE strpos(lower(u.username),lower(search.term))=0 AND strpos(lower(coalesce(u.display_name,'')),lower(search.term))=0)
              AND (?::uuid IS NULL OR u.department_id=?) AND (NOT ? OR u.department_id IS NULL)
              AND (?::boolean IS NULL OR u.enabled=?)
              AND (?::uuid IS NULL OR EXISTS(SELECT FROM sys_user_account_set membership
                  WHERE membership.user_id=u.id AND membership.enabled AND membership.account_set_id=?::uuid
                    AND membership.role_id=?))
              AND %s
            GROUP BY u.id, u.username, u.display_name, r.code, r.name, u.enabled, u.failed_login_count,
                     u.locked_until, u.last_login_at, u.active_session_token, u.active_session_started_at,
                     u.last_session_replaced_at, default_account_set.code
            ORDER BY CASE r.code WHEN 'ADMIN' THEN 0 WHEN 'WAREHOUSE' THEN 1 WHEN 'FINANCE' THEN 2 ELSE 3 END, u.username LIMIT 100 OFFSET ?
            """.formatted(VISIBLE_USER),terms,departmentId,departmentId,unassigned,enabled,enabled,roleId,
            currentSessionService.currentAccountSetId(),roleId,"ADMIN".equals(currentSessionService.platformRoleCode()),
            currentSessionService.currentUserId(),(page-1)*100);
        var grants = jdbcTemplate.queryForList("""
            SELECT g.user_id::text AS "userId", a.code AS "accountSetCode",
                   r.id::text AS "roleId", r.code AS "roleCode", r.name AS "roleName"
            FROM sys_user_account_set g
            JOIN sys_account_set a ON a.id=g.account_set_id AND a.enabled AND a.status='READY'
            JOIN sys_role r ON r.id=g.role_id
            WHERE g.enabled AND g.user_id::text=ANY(?::text[]) ORDER BY a.code
            """,(Object)users.stream().map(u->u.get("id").toString()).toArray(String[]::new)).stream().collect(java.util.stream.Collectors.groupingBy(row -> row.get("userId")));
        for (var user : users) {
            if (!visible.contains(user.get("defaultAccountSetCode"))) user.put("defaultAccountSetCode","");
            user.put("accountSetCodes",java.util.Arrays.stream(user.get("accountSetCodes").toString().split(","))
                .filter(visible::contains).collect(java.util.stream.Collectors.joining(",")));
            user.put("accountSetRoles",grants.getOrDefault(user.get("id"),List.of()).stream()
                .filter(grant -> visible.contains(grant.get("accountSetCode"))).toList());
        }
        return users;
    }

    private List<Map<String, Object>> passwordResetRequestRows() {
        return jdbcTemplate.queryForList("""
            SELECT pr.id::text AS id,
                   pr.username,pr.requested_user_id::text AS "userId",
                   COALESCE(u.display_name, '') AS "displayName",
                   COALESCE(pr.contact_note, '') AS "contactNote",
                   pr.status,
                   COALESCE(to_char(pr.requested_at, 'YYYY-MM-DD HH24:MI:SS'), '') AS "requestedAt",
                   COALESCE(to_char(pr.handled_at, 'YYYY-MM-DD HH24:MI:SS'), '') AS "handledAt",
                   COALESCE(handler.display_name, '') AS "handledBy",
                   COALESCE(pr.handle_note, '') AS "handleNote"
            FROM sys_password_reset_request pr
            LEFT JOIN sys_user u ON u.id = pr.requested_user_id
            LEFT JOIN sys_user handler ON handler.id = pr.handled_by
            WHERE %s
            ORDER BY CASE pr.status WHEN 'PENDING' THEN 0 ELSE 1 END, pr.requested_at DESC
            LIMIT 50
            """.formatted(VISIBLE_USER), "ADMIN".equals(currentSessionService.platformRoleCode()), currentSessionService.currentUserId());
    }

    private List<Map<String, Object>> notificationRows(String status) {
        var normalizedStatus = status == null ? "" : status.trim().toUpperCase();
        if (!normalizedStatus.isBlank() && !List.of("PENDING", "SENT", "FAILED").contains(normalizedStatus)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "通知状态不正确");
        }
        var sql = """
            SELECT id::text AS id,
                   channel,
                   template_code AS "templateCode",
                   recipient_username AS "recipientUsername",
                   COALESCE(recipient_contact, '') AS "recipientContact",
                   title,
                   body,
                   COALESCE(source_type, '') AS "sourceType",
                   COALESCE(source_id::text, '') AS "sourceId",
                   status,
                   provider,
                   retry_count AS "retryCount",
                   COALESCE(to_char(last_attempt_at, 'YYYY-MM-DD HH24:MI:SS'), '') AS "lastAttemptAt",
                   COALESCE(failure_reason, '') AS "failureReason",
                   COALESCE(provider_receipt_status, '') AS "providerReceiptStatus",
                   COALESCE(to_char(provider_receipt_at, 'YYYY-MM-DD HH24:MI:SS'), '') AS "providerReceiptAt",
                   COALESCE(to_char(created_at, 'YYYY-MM-DD HH24:MI:SS'), '') AS "createdAt",
                   COALESCE(to_char(sent_at, 'YYYY-MM-DD HH24:MI:SS'), '') AS "sentAt"
            FROM sys_notification_outbox
            WHERE template_code LIKE 'PASSWORD_RESET_%%'
              AND (? = '' OR status = ?)
              AND (? OR EXISTS (SELECT FROM sys_user u WHERE u.id=recipient_user_id AND u.username=recipient_username AND %s))
            ORDER BY created_at DESC
            LIMIT 50
            """;
        return jdbcTemplate.queryForList(sql.formatted(VISIBLE_USER), normalizedStatus, normalizedStatus,
            "ADMIN".equals(currentSessionService.platformRoleCode()), false, currentSessionService.currentUserId());
    }

    private List<Map<String, Object>> roleRows() {
        return jdbcTemplate.queryForList("""
            SELECT id::text AS id, code, name, enabled
            FROM sys_role
            WHERE enabled = TRUE
            ORDER BY CASE code WHEN 'ADMIN' THEN 0 WHEN 'WAREHOUSE' THEN 1 WHEN 'FINANCE' THEN 2 ELSE 3 END, code
            """);
    }

    private List<Map<String, Object>> accountSetRows() {
        return jdbcTemplate.queryForList("""
            SELECT id::text AS id,
                   code,
                   name,
                   environment,
                   enabled,
                   initialized
            FROM sys_account_set a
            WHERE enabled = TRUE AND status='READY' AND (? OR EXISTS (
              SELECT FROM sys_user_account_set g JOIN sys_role r ON r.id=g.role_id AND r.enabled
              JOIN sys_permission p ON p.role_id=r.id AND p.enabled
              WHERE g.account_set_id=a.id AND g.user_id=?::uuid AND g.enabled
                AND p.permission_code='system.account_set.manage'))
            ORDER BY created_at, code
            ""","ADMIN".equals(currentSessionService.platformRoleCode()),currentSessionService.currentUserId());
    }

    private boolean saveUserAccountSetGrants(
        String userId,
        String username,
        List<String> requestedAccountSetCodes,
        String requestedDefaultAccountSetCode, Map<String, String> requestedRoles, boolean creating
    ) {
        var accountSetCodes = normalizeCodes(requestedAccountSetCodes);
        var defaultAccountSetCode = requestedDefaultAccountSetCode == null ? "" : requestedDefaultAccountSetCode.trim();
        if (accountSetCodes.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"请至少授权一个账套");
        }
        if (defaultAccountSetCode.isBlank() || !accountSetCodes.contains(defaultAccountSetCode)) {
            defaultAccountSetCode = accountSetCodes.get(0);
        }
        var knownAccountSets = accountSetIdsByCode(accountSetCodes);
        if (knownAccountSets.size() != accountSetCodes.size()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "包含不存在或已停用的账套");
        }
        var defaultAccountSetId = knownAccountSets.get(defaultAccountSetCode);
        if (defaultAccountSetId == null) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "默认账套必须在授权账套范围内");
        }
        boolean changed = accountRoles.replace(userId, accountSetCodes, knownAccountSets, defaultAccountSetCode,
            roleCodeOfUser(userId), requestedRoles, creating);
        unlinkEmployeesFromRevokedGrants(userId, username);
        jdbcTemplate.update("""
            UPDATE sys_user
            SET default_account_set_id = ?::uuid,
                updated_at = now(),
                version = version + 1
            WHERE id = ?::uuid
            """, defaultAccountSetId, userId);
        return changed;
    }

    private void unlinkEmployeesFromRevokedGrants(String userId, String username) {
        var revokedLinks = jdbcTemplate.queryForList("""
            SELECT uas.id::text AS "grantId",
                   uas.employee_code AS "employeeCode",
                   a.id::text AS "accountSetId",
                   a.code AS "accountSetCode",
                   a.name AS "accountSetName"
            FROM sys_user_account_set uas
            JOIN sys_account_set a ON a.id = uas.account_set_id
            WHERE uas.user_id = ?::uuid
              AND a.enabled AND a.status='READY' AND uas.enabled = FALSE
              AND uas.employee_code IS NOT NULL
            ORDER BY a.code
            FOR UPDATE OF uas
            """, userId);
        for (var revokedLink : revokedLinks) {
            var employeeCode = String.valueOf(revokedLink.get("employeeCode"));
            var updated = jdbcTemplate.update("""
                UPDATE sys_user_account_set
                SET employee_code = NULL,
                    updated_at = now(),
                    version = version + 1
                WHERE id = ?::uuid
                  AND enabled = FALSE
                  AND employee_code = ?
                """, revokedLink.get("grantId"), employeeCode);
            if (updated != 1) {
                throw new IllegalStateException("撤销账套授权时解除员工关联失败");
            }
            operationLogService.logPlatform(OperationLogCommand.success(
                "SYSTEM",
                "UNLINK_EMPLOYEE_ACCOUNT",
                "sys_user_account_set",
                UUID.fromString(String.valueOf(revokedLink.get("grantId"))),
                username + ":" + employeeCode,
                OperationLogCommand.ActorMode.CURRENT_USER,
                null,
                Map.of(),
                Map.of(),
                "employeeCode=" + employeeCode + ";source=grant_revoked"
            ));
        }
    }

    private ArrayList<String> normalizeCodes(List<String> rawCodes) {
        var normalized = new LinkedHashSet<String>();
        if (rawCodes != null) {
            for (var code : rawCodes) {
                if (code != null && !code.isBlank()) {
                    normalized.add(code.trim());
                }
            }
        }
        return new ArrayList<>(normalized);
    }

    private Map<String, String> accountSetIdsByCode(List<String> accountSetCodes) {
        var placeholders = String.join(", ", accountSetCodes.stream().map(code -> "?").toList());
        var rows = jdbcTemplate.queryForList("""
            SELECT code, id::text AS id
            FROM sys_account_set
            WHERE enabled = TRUE AND status='READY'
              AND code IN (%s)
            """.formatted(placeholders), accountSetCodes.toArray());
        return rows.stream().collect(java.util.stream.Collectors.toMap(
            row -> String.valueOf(row.get("code")),
            row -> String.valueOf(row.get("id"))
        ));
    }

    private String defaultAccountSetCode(String userId) {
        var rows = jdbcTemplate.queryForList("""
            SELECT a.code
            FROM sys_account_set a
            LEFT JOIN sys_user u ON u.default_account_set_id = a.id AND u.id = ?::uuid
            WHERE a.enabled = TRUE AND a.status='READY'
            ORDER BY CASE WHEN u.id IS NULL THEN 1 ELSE 0 END, a.created_at, a.code
            LIMIT 1
            """, userId);
        if (rows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR, "未配置可用账套");
        }
        return String.valueOf(rows.get(0).get("code"));
    }

    private String roleCodeOfUser(String userId) {
        var rows = jdbcTemplate.queryForList("""
            SELECT r.code
            FROM sys_user_role ur
            JOIN sys_role r ON r.id = ur.role_id
            WHERE ur.user_id = ?::uuid
              AND r.enabled = TRUE
            ORDER BY CASE r.code WHEN 'ADMIN' THEN 0 ELSE 1 END, r.code
            LIMIT 1
            """, userId);
        return rows.isEmpty() ? platformIdentity(null) : String.valueOf(rows.get(0).get("code"));
    }

    private String userId(String username) {
        var rows = jdbcTemplate.queryForList("SELECT id::text AS id FROM sys_user WHERE username = ?", username);
        if (rows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "用户不存在");
        }
        return String.valueOf(rows.get(0).get("id"));
    }

    private String platformIdentity(String code) {
        if(code==null || jdbcTemplate.queryForObject(
            "SELECT EXISTS(SELECT FROM sys_role WHERE code=? AND NOT enabled AND code<>'ADMIN')",Boolean.class,code))
            return jdbcTemplate.queryForObject("SELECT code FROM sys_role WHERE builtin_kind='MEMBER'",String.class);
        return required(code,"角色");
    }

    private String roleId(String roleCode) {
        var rows = jdbcTemplate.queryForList("SELECT id::text AS id FROM sys_role WHERE code = ? AND enabled = TRUE FOR SHARE", roleCode);
        if (rows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "角色不存在或已停用");
        }
        return String.valueOf(rows.get(0).get("id"));
    }

    private String required(String value, String label) {
        if (value == null || value.isBlank()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, label + "不能为空");
        }
        return value.trim();
    }

    private String requiredLimited(String value, String label, int maxLength) {
        var normalized = required(value, label);
        if (normalized.length() > maxLength) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, label + "不能超过" + maxLength + "个字符");
        }
        return normalized;
    }

    private String optionalStrictLimited(String value, String label, int maxLength) {
        if (value == null || value.isBlank()) {
            return "";
        }
        var normalized = value.trim();
        if (normalized.length() > maxLength) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, label + "不能超过" + maxLength + "个字符");
        }
        return normalized;
    }

    private String optionalLimited(String value, int maxLength) {
        if (value == null || value.isBlank()) {
            return "";
        }
        var normalized = value.trim();
        return normalized.length() > maxLength ? normalized.substring(0, maxLength) : normalized;
    }

    private void logSuccess(
        String module,
        String action,
        String targetType,
        String targetId,
        String targetNo,
        Map<OperationLogCommand.StateField, Object> beforeState,
        Map<OperationLogCommand.StateField, Object> afterState,
        String reason
    ) {
        operationLogService.logPlatform(OperationLogCommand.success(
            module,
            action,
            targetType,
            targetId == null ? null : UUID.fromString(targetId),
            targetNo,
            OperationLogCommand.ActorMode.CURRENT_USER,
            null,
            beforeState,
            afterState,
            reason
        ));
    }

    private void logUserChange(
        String action,
        String userId,
        String username,
        Map<OperationLogCommand.StateField, Object> beforeState,
        Map<OperationLogCommand.StateField, Object> afterState
    ) {
        operationLogService.logPlatform(OperationLogCommand.success(
            "SYSTEM",
            action,
            "sys_user",
            UUID.fromString(userId),
            username,
            OperationLogCommand.ActorMode.CURRENT_USER,
            null,
            beforeState,
            afterState,
            null
        ));
    }

    private Map<OperationLogCommand.StateField, Object> userAuditState(String userId) {
        var user = jdbcTemplate.queryForMap("""
            SELECT display_name AS "displayName", enabled
            FROM sys_user
            WHERE id = ?::uuid
            """, userId);
        var accountSetCodes = jdbcTemplate.queryForList("""
            SELECT a.code
            FROM sys_user_account_set uas
            JOIN sys_account_set a ON a.id = uas.account_set_id
            WHERE uas.user_id = ?::uuid
              AND uas.enabled = TRUE
            ORDER BY a.created_at, a.code
            """, String.class, userId);
        return OperationLogCommand.state(
            OperationLogCommand.StateField.DISPLAY_NAME, user.get("displayName"),
            OperationLogCommand.StateField.ENABLED, user.get("enabled"),
            OperationLogCommand.StateField.ROLE_CODE, roleCodeOfUser(userId),
            OperationLogCommand.StateField.ACCOUNT_SET_CODES, accountSetCodes,
            OperationLogCommand.StateField.DEFAULT_ACCOUNT_SET_CODE, defaultAccountSetCode(userId)
        );
    }

    private void createNotification(
        String recipientUserId,
        String recipientUsername,
        String recipientContact,
        String templateCode,
        String title,
        String body,
        String sourceType,
        String sourceId
    ) {
        var providerCode = notificationProviderService.currentProviderCode();
        var notificationId = jdbcTemplate.queryForObject("""
            INSERT INTO sys_notification_outbox (
                channel,
                template_code,
                recipient_user_id,
                recipient_username,
                recipient_contact,
                title,
                body,
                source_type,
                source_id,
                status,
                provider,
                provider_message_id,
                retry_count,
                last_attempt_at,
                sent_at
            )
            VALUES ('IN_APP', ?, ?::uuid, ?, ?, ?, ?, ?, ?::uuid, 'SENT', ?, ? || '-' || replace(gen_random_uuid()::text, '-', ''), 0, now(), now())
            RETURNING id::text
            """,
            String.class,
            templateCode,
            recipientUserId,
            recipientUsername,
            optionalLimited(recipientContact, 240),
            title,
            body,
            sourceType,
            sourceId,
            providerCode,
            providerCode
        );
        logSuccess(
            "SYSTEM",
            "SEND_PASSWORD_RESET_NOTICE",
            "sys_notification_outbox",
            notificationId,
            templateCode,
            Map.of(),
            OperationLogCommand.state(
                OperationLogCommand.StateField.STATUS, "SENT",
                OperationLogCommand.StateField.PROVIDER, providerCode,
                OperationLogCommand.StateField.RETRY_COUNT, 0
            ),
            null
        );
    }

    public record UserRequest(
        String username,
        String displayName,
        String roleCode,
        String password,
        Boolean enabled,
        List<String> accountSetCodes,
        String defaultAccountSetCode, Map<String, String> accountSetRoleIds, UUID departmentId, Long expectedVersion
    ) {
        public UserRequest(String username,String displayName,String roleCode,String password,Boolean enabled,
            List<String> codes,String defaultCode,Map<String,String> roles) {
            this(username,displayName,roleCode,password,enabled,codes,defaultCode,roles,null,null);
        }
    }

    public record AccountSetGrantRequest(List<String> accountSetCodes, String defaultAccountSetCode, Map<String, String> accountSetRoleIds) {
    }

    public record PasswordRequest(String password) {
    }

    public record ChangePasswordRequest(String currentPassword, String newPassword) {
    }

    public record PasswordResetRequest(String username, String contactNote) {
    }

    public record PasswordResetHandleRequest(String status, String note,UUID userId) {
    }

    public record NotificationReceiptRequest(String providerReceiptStatus, String providerMessageId, String failureReason) {
    }
}
