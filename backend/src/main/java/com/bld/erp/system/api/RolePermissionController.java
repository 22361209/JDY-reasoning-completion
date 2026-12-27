package com.bld.erp.system.api;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Pattern;

import com.bld.erp.shared.application.OperationLogCommand;
import com.bld.erp.shared.application.OperationLogService;
import com.bld.erp.system.security.RequirePermission;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.http.HttpStatus;
import com.bld.erp.system.tenant.PlatformJdbc;
import com.bld.erp.system.tenant.AccountSetView;
import com.bld.erp.system.application.RoleReferenceQuery;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import com.bld.erp.system.tenant.PlatformTransactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/system")
public class RolePermissionController {
    private static final Pattern ROLE_CODE = Pattern.compile("[A-Z][A-Z0-9_-]{0,79}");

    private final com.bld.erp.system.application.AccountGrantRoleService grants;
    private final com.bld.erp.system.security.CurrentSessionService sessions;
    private final PlatformJdbc jdbcTemplate;
    private final TransactionTemplate platformTx;
    private final RoleReferenceQuery references;
    private final OperationLogService operationLogService;

    public RolePermissionController(
        @Qualifier("platformJdbcTemplate") PlatformJdbc jdbcTemplate,
        @Qualifier("platformTransactionManager") PlatformTransactionManager manager, RoleReferenceQuery references,
        OperationLogService operationLogService, com.bld.erp.system.security.CurrentSessionService sessions
    ) {
        this.jdbcTemplate = jdbcTemplate;
        this.sessions = sessions;
        this.platformTx = new TransactionTemplate(manager);
        this.references = references;
        this.grants = new com.bld.erp.system.application.AccountGrantRoleService(jdbcTemplate,sessions);
        this.operationLogService = operationLogService;
    }

    @GetMapping("/print-template-roles")
    @RequirePermission("system.print_template.manage")
    public List<String> printTemplateRoles() {
        return jdbcTemplate.queryForList("SELECT code FROM sys_role WHERE enabled ORDER BY code", String.class);
    }

    @GetMapping("/print-template-role-options")
    @RequirePermission("system.print_template.manage")
    public List<Map<String, Object>> printTemplateRoleOptions() {
        return jdbcTemplate.queryForList("SELECT code, name FROM sys_role WHERE enabled ORDER BY code");
    }

    @GetMapping("/role-permissions")
    @RequirePermission("system.role_permission.manage")
    public Map<String, Object> rolePermissions() {
        var permissions = jdbcTemplate.queryForList("""
            SELECT permission_code AS "permissionCode",
                   module_name AS "moduleName",
                   permission_name AS "permissionName",
                   sort_no AS "sortNo"
            FROM sys_permission_catalog
            WHERE enabled = TRUE AND permission_code NOT IN ('finance.settle', 'finance.report.view')
            ORDER BY sort_no, permission_code
            """);
        var roleRows = jdbcTemplate.queryForList("""
            SELECT r.id::text AS id,
                   r.code,
                   r.name,
                   r.enabled,r.version,r.builtin_kind,
                   (SELECT count(DISTINCT g.user_id) FROM sys_user_account_set g
                       WHERE g.enabled AND g.role_id=r.id AND g.account_set_id::text=?) AS "memberCount"
            FROM sys_role r
            ORDER BY CASE r.code WHEN 'ADMIN' THEN 0 WHEN 'WAREHOUSE' THEN 1 WHEN 'FINANCE' THEN 2 ELSE 3 END, r.code
            """,sessions.currentAccountSetId());
        var roleByCode = new LinkedHashMap<String, Map<String, Object>>();
        for (var row : roleRows) {
            var role = new LinkedHashMap<String, Object>();
            role.put("id", row.get("id"));
            role.put("code", row.get("code"));
            role.put("name", row.get("name"));
            role.put("enabled", row.get("enabled"));
            role.put("memberCount",row.get("memberCount"));
            role.put("version",row.get("version"));
            role.put("deletable",!coreIdentity((String)row.get("code"),row));
            role.put("builtIn",row.get("builtin_kind")!=null);
            role.put("identityOnly","MEMBER".equals(row.get("builtin_kind")));
            role.put("permissionCodes", new ArrayList<String>());
            roleByCode.put(String.valueOf(row.get("code")), role);
        }
        jdbcTemplate.query("""
            SELECT r.code AS role_code,
                   p.permission_code
            FROM sys_permission p
            JOIN sys_role r ON r.id = p.role_id
            LEFT JOIN sys_permission_catalog c ON c.permission_code = p.permission_code
            WHERE p.enabled = TRUE AND p.permission_code NOT IN ('finance.settle', 'finance.report.view')
            ORDER BY r.code, c.sort_no, p.permission_code
            """, rs -> {
                var role = roleByCode.get(rs.getString("role_code"));
                if (role != null) {
                    @SuppressWarnings("unchecked")
                    var permissionCodes = (ArrayList<String>) role.get("permissionCodes");
                    permissionCodes.add(rs.getString("permission_code"));
                }
            });
        var roles = List.copyOf(roleByCode.values());
        return Map.of("permissions", permissions, "roles", roles);
    }

    @PostMapping("/roles")
    @RequirePermission("system.role_permission.manage")
    @ResponseStatus(HttpStatus.CREATED)
    @PlatformTransactional
    public Map<String, Object> createRole(@RequestBody RoleCreateRequest request) {
        if (request == null) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "角色请求不能为空");
        }
        var roleCode = required(request.code(), "角色编码", 80).toUpperCase(Locale.ROOT);
        if (roleCode.length() > 80 || !ROLE_CODE.matcher(roleCode).matches()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "角色编码须以字母开头，且只能包含大写字母、数字、下划线或连字符");
        }
        var roleName = required(request.name(), "角色名称", 120);
        var permissionCodes = normalizePermissionCodes(request.permissionCodes());
        grants.lockAdministration();
        grants.checkRole(roleCode,permissionCodes);
        var roleId = UUID.randomUUID();
        var insertedRoles = jdbcTemplate.queryForList("""
            INSERT INTO sys_role (id, code, name, enabled)
            VALUES (?::uuid, ?, ?, TRUE)
            ON CONFLICT (code) DO NOTHING
            RETURNING id::text AS id
            """, roleId.toString(), roleCode, roleName);
        if (insertedRoles.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "角色编码已存在");
        }
        savePermissions(roleId.toString(), permissionCodes);
        operationLogService.logPlatform(OperationLogCommand.success(
            "SYSTEM",
            "CREATE_ROLE",
            "sys_role",
            roleId,
            roleCode,
            OperationLogCommand.ActorMode.CURRENT_USER,
            null,
            Map.of(),
            OperationLogCommand.state(
                OperationLogCommand.StateField.ROLE_CODE, roleCode,
                OperationLogCommand.StateField.DISPLAY_NAME, roleName,
                OperationLogCommand.StateField.ENABLED, true,
                OperationLogCommand.StateField.PERMISSION_CODES, permissionCodes
            ),
            "nameLength=" + roleName.length()
        ));
        return rolePermissions();
    }

    @PutMapping("/roles/{roleCode}/permissions")
    @RequirePermission("system.role_permission.manage")
    @PlatformTransactional
    public Map<String, Object> saveRolePermissions(@PathVariable String roleCode, @RequestBody RolePermissionRequest request) {
        if (request == null) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "权限请求不能为空");
        }
        grants.lockAdministration();
        var normalizedRoleCode = roleCode == null ? "" : roleCode.trim();
        var roleRows = jdbcTemplate.queryForList("""
            SELECT id, code, name, enabled,version,builtin_kind
            FROM sys_role
            WHERE code = ? FOR UPDATE
            """, normalizedRoleCode);
        if (roleRows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "角色不存在");
        }
        requireCoreAdministrator(normalizedRoleCode,roleRows.getFirst());
        var requestedCodes = normalizePermissionCodes(request.permissionCodes);
        var roleId = String.valueOf(roleRows.get(0).get("id"));
        var beforePermissionCodes = jdbcTemplate.queryForList("""
            SELECT permission_code
            FROM sys_permission
            WHERE role_id = ?::uuid
              AND enabled = TRUE
            ORDER BY permission_code
            """, String.class, roleId);
        grants.checkRole(normalizedRoleCode,requestedCodes);
        grants.checkRole(normalizedRoleCode,beforePermissionCodes);
        if (!"ADMIN".equals(sessions.platformRoleCode()) && jdbcTemplate.queryForObject("""
            SELECT EXISTS(SELECT FROM sys_user_role WHERE role_id=?::uuid
                UNION ALL SELECT FROM sys_user_account_set WHERE role_id=?::uuid)
            """,Boolean.class,roleId,roleId)) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN,"已分配角色只能由平台管理员修改");
        }
        if("ADMIN".equals(normalizedRoleCode) && !requestedCodes.contains("system.role_permission.manage"))
            throw conflict("系统管理员须保留用户与权限组管理权");
        if("MEMBER".equals(roleRows.getFirst().get("builtin_kind"))) throw conflict("普通成员身份不可授予平台权限");
        checkRoleRevision(roleRows.getFirst(),request.expectedRoleId(),request.expectedVersion());
        jdbcTemplate.update("UPDATE sys_role SET version=version+1 WHERE id=?::uuid",roleId);
        jdbcTemplate.update("UPDATE sys_permission SET enabled = FALSE WHERE role_id = ?::uuid", roleId);
        savePermissions(roleId, requestedCodes);
        operationLogService.logPlatform(OperationLogCommand.success(
            "SYSTEM",
            "SAVE_ROLE_PERMISSION",
            "sys_role",
            UUID.fromString(roleId),
            normalizedRoleCode,
            OperationLogCommand.ActorMode.CURRENT_USER,
            null,
            OperationLogCommand.state(OperationLogCommand.StateField.PERMISSION_CODES, beforePermissionCodes),
            OperationLogCommand.state(OperationLogCommand.StateField.PERMISSION_CODES, requestedCodes),
            null
        ));
        var response=rolePermissions();
        if (!new java.util.HashSet<>(beforePermissionCodes).equals(new java.util.HashSet<>(requestedCodes))) {
            for (var id : jdbcTemplate.queryForList("""
                SELECT user_id::text FROM sys_user_role WHERE role_id=?::uuid
                UNION SELECT user_id::text FROM sys_user_account_set WHERE role_id=?::uuid AND enabled
                ORDER BY 1
                """,String.class,roleId,roleId)) grants.invalidate(id);
        }
        return response;
    }

    private static ResponseStatusException conflict(String message) {
        return new ResponseStatusException(HttpStatus.CONFLICT,message);
    }
    private static void checkVersion(Map<String,Object> row,Long expected) {
        if(expected==null || !expected.equals(row.get("version"))) throw conflict("内容已变化，请刷新");
    }
    private static boolean coreIdentity(String code,Map<String,Object> role) {
        return "ADMIN".equals(code) || "ADMIN".equals(role.get("builtin_kind")) || "MEMBER".equals(role.get("builtin_kind"));
    }
    private void requireCoreAdministrator(String code,Map<String,Object> role) {
        if(coreIdentity(code,role) && !"ADMIN".equals(sessions.platformRoleCode()))
            throw new ResponseStatusException(HttpStatus.FORBIDDEN,"系统核心组仅限平台管理员管理");
    }
    private static void checkRoleRevision(Map<String,Object> role,UUID expectedRoleId,Long version) {
        if(!role.get("id").equals(expectedRoleId)) throw conflict("该用户组已被重建或变更，请刷新后重试");
        checkVersion(role,version);
    }
    private Map<String,Object> lockedRole(String code,UUID expectedRoleId,Long version) {
        var rows=jdbcTemplate.queryForList("SELECT id,name,enabled,version,builtin_kind FROM sys_role WHERE code=? FOR UPDATE",code);
        if(rows.isEmpty()) throw conflict("用户组不存在");
        var role=rows.getFirst();
        checkRoleAccessAndRevision(code,role,expectedRoleId,version);
        return role;
    }
    private void checkRoleAccessAndRevision(String code,Map<String,Object> role,UUID expectedRoleId,Long version) {
        requireCoreAdministrator(code,role);
        grants.checkRole(code,jdbcTemplate.queryForList(
            "SELECT permission_code FROM sys_permission WHERE role_id=? AND enabled",String.class,role.get("id")));
        checkRoleRevision(role,expectedRoleId,version);
    }
    private List<String> membersOf(Object id) {
        return jdbcTemplate.queryForList("""
            SELECT user_id::text FROM sys_user_role WHERE role_id=?
            UNION SELECT user_id::text FROM sys_user_account_set WHERE role_id=? ORDER BY 1
            """,String.class,id,id);
    }
    private void checkGroupScope(long bindings) {
        if(bindings>0 && !"ADMIN".equals(sessions.platformRoleCode()))
            throw new ResponseStatusException(HttpStatus.FORBIDDEN,"已分配用户组仅限平台管理员管理");
    }
    private void log(String action,String type,UUID target,String name) {
        operationLogService.logPlatform(OperationLogCommand.success("SYSTEM",action,type,target,name,Map.of(),Map.of()));
    }
    public record GroupChange(String name,Boolean enabled,Long expectedVersion,UUID expectedRoleId,List<String> permissionCodes) {}
    @PatchMapping("/roles/{roleCode}") @PlatformTransactional
    @RequirePermission("system.role_permission.manage")
    public Object changeGroup(@PathVariable String roleCode,@RequestBody GroupChange change) {
        grants.lockAdministration();
        var role=lockedRole(roleCode,change.expectedRoleId(),change.expectedVersion());
        var members=membersOf(role.get("id"));
        checkGroupScope(members.size());
        boolean enabled=change.enabled()==null?(boolean)role.get("enabled"):change.enabled();
        if(!enabled && coreIdentity(roleCode,role)) throw conflict("系统身份不能停用");
        String name=change.name()==null?role.get("name").toString():required(change.name(),"用户组名",120);
        if(change.permissionCodes()!=null) {
            saveRolePermissions(roleCode,new RolePermissionRequest(change.permissionCodes(),change.expectedVersion(),change.expectedRoleId()));
        }
        jdbcTemplate.update("UPDATE sys_role SET name=?,enabled=?,version=version+? WHERE id=?",
            name,enabled,change.permissionCodes()==null?1:0,role.get("id"));
        if(!enabled) grants.requireAdministrator();
        log("UPDATE_GROUP","sys_role",(UUID)role.get("id"),roleCode);
        if(!role.get("enabled").equals(enabled)) members.forEach(grants::invalidate);
        return Map.of("affectedUsers",members.size());
    }
    private static ResponseStatusException unverifiedReferences() {
        return conflict("暂时无法确认该用户组可删除，请联系平台管理员核查");
    }
    private List<Map<String,Object>> readyRoutes() {
        if(jdbcTemplate.queryForObject("""
            SELECT EXISTS(SELECT FROM sys_account_set
                WHERE status NOT IN ('ARCHIVED','DELETED') AND (status<>'READY' OR NOT enabled))
            """,Boolean.class)) throw unverifiedReferences();
        return jdbcTemplate.queryForList(AccountSetView.SELECT +
            " FROM sys_account_set a WHERE a.status='READY' AND a.enabled ORDER BY a.id");
    }
    @DeleteMapping("/roles/{roleCode}")
    @RequirePermission("system.role_permission.manage")
    public Object deleteGroup(@PathVariable String roleCode,@RequestParam long expectedVersion,
                              @RequestParam(required=false) UUID expectedRoleId) {
        // Check authority before revealing account details. Repeat under 268 after releasing every tenant connection.
        var candidates=jdbcTemplate.queryForList("SELECT id,version,builtin_kind FROM sys_role WHERE code=?",roleCode);
        if(candidates.isEmpty()) throw conflict("用户组不存在");
        var candidate=candidates.getFirst();
        checkRoleAccessAndRevision(roleCode,candidate,expectedRoleId,expectedVersion);
        if(coreIdentity(roleCode,candidate)) throw conflict("系统核心组不可删除");
        requireUnbound(expectedRoleId);
        var routes=readyRoutes();
        for(var route:routes) {
            String reference;
            try {
                reference=references.find(route,roleCode);
            } catch(RuntimeException unavailable) {
                throw unverifiedReferences();
            }
            if(!reference.isEmpty()) {
                if(!"ADMIN".equals(sessions.platformRoleCode())) throw unverifiedReferences();
                throw conflict("账套「"+route.get("name")+"」仍有"+reference+"绑定该用户组，请先清理或改绑");
            }
        }
        return platformTx.execute(status->{
            grants.lockAdministration();
            if(!routes.equals(readyRoutes())) throw conflict("账套已变化，请刷新后重试");
            return deleteLocked(roleCode,expectedRoleId,expectedVersion);
        });
    }
    private void requireUnbound(UUID roleId) {
        long bindings=jdbcTemplate.queryForObject("""
            SELECT count(*) FROM (
                SELECT user_id FROM sys_user_role WHERE role_id=?
                UNION SELECT user_id FROM sys_user_account_set WHERE role_id=?
            ) bound_users
            """,Long.class,roleId,roleId);
        if(bindings>0) {
            checkGroupScope(bindings);
            throw conflict("该组仍绑定 "+bindings+" 人，请先转移平台身份及各账套授权（含停用授权）");
        }
    }
    private Object deleteLocked(String roleCode,UUID expectedRoleId,long expectedVersion) {
        var role=lockedRole(roleCode,expectedRoleId,expectedVersion);
        if(coreIdentity(roleCode,role)) throw conflict("系统核心组不可删除");
        requireUnbound(expectedRoleId);
        jdbcTemplate.update("DELETE FROM sys_permission WHERE role_id=?",role.get("id"));
        jdbcTemplate.update("DELETE FROM sys_role WHERE id=?",role.get("id"));
        log("DELETE_GROUP","sys_role",(UUID)role.get("id"),roleCode);
        return Map.of("deleted",true);
    }
    @GetMapping("/roles/{roleCode}/members")
    @RequirePermission("system.role_permission.manage")
    public Object groupMembers(@PathVariable String roleCode,@RequestParam(defaultValue="1") int page) {
        if(page<1 || page>10000) throw conflict("页码无效");
        return jdbcTemplate.queryForList("""
            SELECT u.id,u.display_name AS "displayName",d.name AS "departmentName",
                   string_agg(a.name,'、' ORDER BY a.code) AS accounts
            FROM sys_user_account_set g JOIN sys_user u ON u.id=g.user_id
            JOIN sys_role r ON r.id=g.role_id JOIN sys_account_set a ON a.id=g.account_set_id
            LEFT JOIN sys_department d ON d.id=u.department_id
            WHERE g.enabled AND r.code=? AND a.enabled AND a.status='READY' AND (? OR EXISTS(
                SELECT FROM sys_user_account_set x JOIN sys_role m ON m.id=x.role_id AND m.enabled
                JOIN sys_permission p ON p.role_id=m.id AND p.enabled AND p.permission_code='system.account_set.manage'
                WHERE x.account_set_id=a.id AND x.enabled AND x.user_id=?::uuid))
            GROUP BY u.id,d.name ORDER BY u.display_name,u.id LIMIT 100 OFFSET ?
            """,roleCode,"ADMIN".equals(sessions.platformRoleCode()),sessions.currentUserId(),(page-1)*100);
    }

    public record Department(UUID parentId,String name,int sortOrder,Boolean enabled,Long expectedVersion) {}
    @GetMapping("/departments") @RequirePermission("system.role_permission.manage")
    public Object departments() {
        return jdbcTemplate.queryForList("""
            SELECT d.id,d.name,d.parent_id AS "parentId",d.sort_order AS "sortOrder",d.enabled,d.version,
                   count(u.id) AS "memberCount" FROM sys_department d
            LEFT JOIN sys_user u ON u.department_id=d.id AND u.enabled AND (? OR EXISTS (
              SELECT FROM sys_user_account_set g JOIN sys_account_set a ON a.id=g.account_set_id AND a.status='READY' AND a.enabled
              JOIN sys_user_account_set mine ON mine.account_set_id=a.id AND mine.enabled
              JOIN sys_role r ON r.id=mine.role_id AND r.enabled
              JOIN sys_permission p ON p.role_id=r.id AND p.permission_code='system.account_set.manage' AND p.enabled
              JOIN sys_permission_catalog c ON c.permission_code=p.permission_code AND c.enabled
              WHERE g.user_id=u.id AND g.enabled AND mine.user_id=?::uuid))
            GROUP BY d.id ORDER BY d.sort_order,d.name,d.id LIMIT 500
            ""","ADMIN".equals(sessions.platformRoleCode()),sessions.currentUserId());
    }
    @PostMapping("/departments") @PlatformTransactional @RequirePermission("system.role_permission.manage")
    public Object createDepartment(@RequestBody Department body) { return storeDepartment(null,body); }
    @PutMapping("/departments/{id}") @PlatformTransactional @RequirePermission("system.role_permission.manage")
    public Object updateDepartment(@PathVariable UUID id,@RequestBody Department body) { return storeDepartment(id,body); }
    private void lockTree() {
        if(!"ADMIN".equals(sessions.platformRoleCode())) throw new ResponseStatusException(HttpStatus.FORBIDDEN);
        jdbcTemplate.execute("LOCK TABLE sys_department IN SHARE ROW EXCLUSIVE MODE");
    }
    private Object storeDepartment(UUID id,Department body) {
        lockTree();
        var rows=jdbcTemplate.queryForList("SELECT id,parent_id,version,enabled FROM sys_department ORDER BY id FOR UPDATE");
        if(id==null && rows.size()>=500) throw conflict("部门最多 500 个");
        if(id!=null) checkVersion(rows.stream().filter(x->id.equals(x.get("id"))).findFirst()
            .orElseThrow(()->conflict("部门不存在")),body.expectedVersion());
        var parents=new java.util.HashMap<UUID,UUID>();
        rows.forEach(x->parents.put((UUID)x.get("id"),(UUID)x.get("parent_id")));
        UUID key=id==null?UUID.randomUUID():id;
        parents.put(key,body.parentId());
        for(var node:parents.keySet()) {
            int depth=0;
            for(var cursor=node;cursor!=null;cursor=parents.get(cursor))
                if(!parents.containsKey(cursor) || ++depth>10) throw conflict("上级无效、存在循环或超过十级");
        }
        if(Boolean.FALSE.equals(body.enabled())) {
            if(rows.stream().anyMatch(x->key.equals(x.get("parent_id")) && Boolean.TRUE.equals(x.get("enabled")))
                || !jdbcTemplate.queryForList("SELECT id FROM sys_user WHERE department_id=? LIMIT 1",key).isEmpty())
                throw conflict("请先转移用户或停用子部门");
        } else {
            var disabled=new java.util.HashSet<Object>();
            for(var row:rows) if(Boolean.FALSE.equals(row.get("enabled"))) disabled.add(row.get("id"));
            for(var parent=body.parentId();parent!=null;parent=parents.get(parent))
                if(disabled.contains(parent)) throw conflict("上级部门已停用");
        }
        var name=required(body.name(),"部门名称",80);
        try {
            if(id==null) jdbcTemplate.update("INSERT INTO sys_department(parent_id,name,sort_order,enabled,id) VALUES(?,?,?,?,?)",
                body.parentId(),name,body.sortOrder(),!Boolean.FALSE.equals(body.enabled()),key);
            else jdbcTemplate.update("UPDATE sys_department SET parent_id=?,name=?,sort_order=?,enabled=?,updated_at=now(),version=version+1 WHERE id=?",
                body.parentId(),name,body.sortOrder(),!Boolean.FALSE.equals(body.enabled()),key);
        } catch(org.springframework.dao.DuplicateKeyException e) { throw conflict("同级部门名称重复"); }
        log(id==null?"CREATE_DEPARTMENT":"UPDATE_DEPARTMENT","sys_department",key,name);
        return Map.of("id",key);
    }
    @DeleteMapping("/departments/{id}") @PlatformTransactional @RequirePermission("system.role_permission.manage")
    public Object deleteDepartment(@PathVariable UUID id,@RequestParam long expectedVersion) {
        lockTree();
        if(jdbcTemplate.update("""
            DELETE FROM sys_department WHERE id=? AND version=?
              AND NOT EXISTS(SELECT FROM sys_department WHERE parent_id=?)
              AND NOT EXISTS(SELECT FROM sys_user WHERE department_id=?)
            """,id,expectedVersion,id,id)!=1) throw conflict("部门已变化或仍有子部门、用户，请先转移");
        log("DELETE_DEPARTMENT","sys_department",id,null);
        return Map.of("deleted",true);
    }

    public record RolePermissionRequest(List<String> permissionCodes,Long expectedVersion,UUID expectedRoleId) {
        public RolePermissionRequest(List<String> codes) { this(codes,null,null); }
    }

    public record RoleCreateRequest(String code, String name, List<String> permissionCodes) {
    }

    private List<String> normalizePermissionCodes(List<String> rawCodes) {
        var permissionCodes = rawCodes == null ? List.<String>of() : rawCodes.stream()
            .filter(code -> code != null && !code.isBlank())
            .map(String::trim)
            .distinct()
            .sorted()
            .toList();
        if (permissionCodes.isEmpty()) {
            return permissionCodes;
        }
        var placeholders = String.join(", ", permissionCodes.stream().map(code -> "?").toList());
        var knownCount = jdbcTemplate.queryForObject("""
            SELECT count(*)
            FROM sys_permission_catalog
            WHERE enabled = TRUE AND permission_code NOT IN ('finance.settle', 'finance.report.view')
              AND permission_code IN (%s)
            """.formatted(placeholders), Integer.class, permissionCodes.toArray());
        if (knownCount == null || knownCount != permissionCodes.size()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "包含未知权限码");
        }
        return permissionCodes;
    }

    private void savePermissions(String roleId, List<String> permissionCodes) {
        for (var permissionCode : permissionCodes) {
            jdbcTemplate.update("""
                INSERT INTO sys_permission (role_id, permission_code, enabled)
                VALUES (?::uuid, ?, TRUE)
                ON CONFLICT (role_id, permission_code) DO UPDATE
                SET enabled = TRUE
                """, roleId, permissionCode);
        }
    }

    private String required(String value, String label, int maxLength) {
        var normalized = value == null ? "" : value.trim();
        if (normalized.isBlank()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, label + "不能为空");
        }
        if (normalized.length() > maxLength) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, label + "不能超过" + maxLength + "个字符");
        }
        return normalized;
    }
}
