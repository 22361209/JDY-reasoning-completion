package com.bld.erp;

import com.bld.erp.collaboration.EventPump;
import com.bld.erp.system.tenant.TenantContext;
import com.fasterxml.jackson.databind.*;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import static org.assertj.core.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;

class CollaborationTest extends HttpSecurityFixture {
    private static final String API="/api/collaboration/";
    private final ObjectMapper json=new ObjectMapper();
    private Map<String,Object> account;
    private JdbcTemplate raw;
    private UUID me,plan,line;
    private void open() throws Exception {
        var code="TASK"+UUID.randomUUID().toString().substring(0,8);
        account=NativeFixture.create(lifecycle,platform,owner,code);
        id=account.get("id").toString();
        raw=new JdbcTemplate(new DriverManagerDataSource(NativeFixture.tenantUrl(account.get("databaseName").toString()),
            System.getenv("BLD_MAINTENANCE_DB_USERNAME"),System.getenv("BLD_MAINTENANCE_DB_PASSWORD")));
        raw.update("UPDATE tenant_runtime_state SET initialized=true");
        platform.update("UPDATE sys_account_set SET initialized=true WHERE id=?::uuid",id);
        session=loginAccount(code);
        me=platform.queryForObject("SELECT id FROM sys_user WHERE username=?",UUID.class,owner);
        raw.update("INSERT INTO purchase_order(bill_no,supplier_id,bill_date,remark) SELECT 'PO-220',id,current_date,'secret-price' FROM md_supplier LIMIT 1");
    }
    private JsonNode call(MockHttpServletRequestBuilder req,Object body,int status) throws Exception {
        var result=mvc.perform(req.session(session).header(HEADER,id).contentType("application/json")
            .content(json.writeValueAsBytes(body))).andReturn().getResponse();
        assertThat(result.getStatus()).as(result.getContentAsString(java.nio.charset.StandardCharsets.UTF_8)).isEqualTo(status);
        return json.readTree(result.getContentAsByteArray());
    }
    private void drain() {
        consume();
        assertThat(count("collab_event WHERE error_code='RETRY'")).isZero();
    }
    private void consume() {
        TenantContext.setTenant(account);
        try { context.getBean(EventPump.class).drain(); }
        finally { TenantContext.clear(); }
    }
    private void deferHead() {
        assertThat(raw.update("""
            UPDATE collab_event SET attempts=1,error_code='RETRY',next_retry_at=now()+interval '1 hour'
            WHERE processed_at IS NULL
            """)).isOne();
    }
    private void assertBlockedAndResume() {
        consume();
        assertThat(count("collab_event WHERE processed_at IS NULL")).isEqualTo(2);
        assertThat(count("collab_event WHERE processed_at IS NULL AND attempts=0")).isOne();
        assertThat(raw.update("UPDATE collab_event SET next_retry_at=now() WHERE error_code='RETRY'")).isOne();
        drain();
        assertThat(count("collab_event WHERE processed_at IS NULL")).isZero();
    }
    private int count(String what) { return raw.queryForObject("SELECT count(*) FROM "+what,Integer.class); }
    private String task(String intent) throws Exception {
        var body=Map.of("requestId",UUID.randomUUID(),"recipients",List.of(me),"taskType",intent.equals("ACK")?"NOTICE":"TODO",
            "intent",intent,"docType","purchaseOrder","docId",raw.queryForObject("SELECT id FROM purchase_order",UUID.class),"remark","private");
        var result=call(post(API+"tasks"),body,200);
        assertThat(call(post(API+"tasks"),body,200)).isEqualTo(result);
        return result.path("ids").get(0).asText();
    }
    private static final String SYSTEM="/api/system/", USERS=SYSTEM+"managed-users/", GROUPS=SYSTEM+"roles/";
    private Map<String,Object> renameBody(UUID user,String name) {
        return Map.of("newUsername",name,"expectedVersion",platform.queryForObject(
            "SELECT version FROM sys_user WHERE id=?",Long.class,user));
    }
    private int compete(UUID user,String name) throws Exception {
        return mvc.perform(put(USERS+user+"/username").session(session).header(HEADER,id).contentType("application/json")
            .content(json.writeValueAsBytes(renameBody(user,name)))).andReturn().getResponse().getStatus();
    }
    private void signIn(String name) throws Exception {
        var body=Map.of("username",name,"password",System.getenv("BLD_BOOTSTRAP_PASSWORD"),"accountSetCode",account.get("code"));
        var login=mvc.perform(post(SYSTEM+"login").contentType("application/json").content(json.writeValueAsBytes(body))).andReturn();
        assertThat(login.getResponse().getStatus()).isEqualTo(200);
        session=(org.springframework.mock.web.MockHttpSession)login.getRequest().getSession(false);
    }
    private UUID roleId(String code) {
        return platform.queryForObject("SELECT id FROM sys_role WHERE code=?",UUID.class,code);
    }
    private void recreatedFinance() throws Exception {
        var create=Map.of("code","FINANCE","name","财务员","permissionCodes",List.of("purchase.order.read"));
        String path=GROUPS+"FINANCE";
        call(post(SYSTEM+"roles"),create,201);
        var stale=roleId("FINANCE");
        String deleteUrl=path+"?expectedVersion=0&expectedRoleId="+stale;
        var filter=raw.queryForObject("""
            INSERT INTO sys_list_filter_preset(list_key,name,role_code) VALUES ('operation-log-list','角色引用','FINANCE') RETURNING id
            """,UUID.class);
        try {
            assertThat(call(delete(deleteUrl),null,409).path("message").asText())
                .contains(account.get("name").toString(),"筛选预设","改绑");
        } finally { raw.update("DELETE FROM sys_list_filter_preset WHERE id=?",filter); }
        var template=raw.queryForObject("""
            INSERT INTO sys_print_template(document_type,template_code,template_name,company_name,role_code,is_default)
            VALUES ('sales-order','FIN280','角色模板','测试','FINANCE',false) RETURNING id
            """,UUID.class);
        try {
            assertThat(call(delete(deleteUrl),null,409).path("message").asText())
                .contains(account.get("name").toString(),"打印模板","改绑");
        } finally { raw.update("DELETE FROM sys_print_template WHERE id=?",template); }
        call(delete(deleteUrl),null,200);
        call(post(SYSTEM+"roles"),create,201);
        var fresh=roleId("FINANCE");
        assertThat(fresh).isNotEqualTo(stale);
        try {
            var staleChange=Map.of("expectedVersion",0,"expectedRoleId",stale,"name","误改");
            assertThat(call(delete(path+"?expectedVersion=0&expectedRoleId="+stale),null,409)
                .path("message").asText()).contains("已被重建或变更");
            call(patch(path),staleChange,409);
            call(put(path+"/permissions"),Map.of("expectedVersion",0,"expectedRoleId",stale,"permissionCodes",List.of()),409);
            call(delete(path+"?expectedVersion=0"),null,409);
            call(patch(path),Map.of("expectedVersion",0,"name","误改"),409);
            call(put(path+"/permissions"),Map.of("expectedVersion",0,"permissionCodes",List.of()),409);
            assertThat(platform.queryForObject("""
                SELECT count(*) FROM sys_role r JOIN sys_permission p ON p.role_id=r.id
                WHERE r.id=? AND r.code='FINANCE' AND r.name='财务员' AND r.version=0 AND r.enabled
                  AND p.permission_code='purchase.order.read' AND p.enabled
                """,Integer.class,fresh)).isOne();
        } finally {
            call(delete(path+"?expectedVersion=0&expectedRoleId="+fresh),null,200);
        }
    }
    private void presetGroups(org.springframework.mock.web.MockHttpSession delegate,UUID person,UUID alternative) throws Exception {
        var admin=session;
        var codes=List.of("FINANCE","WAREHOUSE");
        // Keep existing grants from other suites on their original IDs. Exercise isolated copies of both seeds.
        var copies=new LinkedHashMap<String,UUID>();
        try {
            for(String code:codes) {
                var original=platform.queryForObject("""
                    UPDATE sys_role SET code='ORIGINAL280_'||code,builtin_kind=NULL WHERE code=? AND builtin_kind=? RETURNING id
                    """,UUID.class,code,code);
                var copy=platform.queryForObject("""
                    INSERT INTO sys_role(code,name,builtin_kind) SELECT ?,name,? FROM sys_role WHERE id=? RETURNING id
                    """,UUID.class,code,code,original);
                copies.put(code,copy);
                assertThat(platform.update("""
                    INSERT INTO sys_permission(role_id,permission_code,enabled)
                    SELECT ?,permission_code,enabled FROM sys_permission WHERE role_id=?
                    """,copy,original)).isPositive();
                var listed=call(get(SYSTEM+"role-permissions"),null,200).path("roles").findParents("code").stream()
                    .filter(r->code.equals(r.path("code").asText())).findFirst().orElseThrow();
                assertThat(listed.path("deletable").asBoolean()).isTrue();
                String url=GROUPS+code+"?expectedRoleId="+copy+"&expectedVersion=";
                session=delegate;
                call(delete(url+0),null,403);
                session=admin;
                platform.update("UPDATE sys_user_role SET role_id=? WHERE user_id=?",copy,person);
                assertThat(call(delete(url+0),null,409).path("message").asText()).contains("绑定 1 人","转移");
                platform.update("UPDATE sys_user_role SET role_id=(SELECT id FROM sys_role WHERE code='ADMIN') WHERE user_id=?",person);
                platform.update("UPDATE sys_user_account_set SET role_id=?,enabled=false WHERE user_id=?",copy,person);
                assertThat(call(delete(url+0),null,409).path("message").asText()).contains("绑定 1 人","转移");
                platform.update("UPDATE sys_user_account_set SET role_id=(SELECT id FROM sys_role WHERE code='ADMIN'),enabled=true WHERE user_id=?",person);
                call(patch(GROUPS+code),Map.of("expectedRoleId",copy,"enabled",false,"expectedVersion",0),200);
                session=delegate;
                call(delete(url+1),null,403);
                session=admin;
                call(delete(url+0),null,409);
                call(delete(url+1),null,200);
                assertThat(platform.queryForObject("SELECT count(*) FROM sys_permission WHERE role_id=?",Integer.class,copy)).isZero();
            }
            assertThat(call(get(SYSTEM+"role-permissions"),null,200).path("roles").findValuesAsText("code"))
                .doesNotContain("FINANCE","WAREHOUSE").contains("ADMIN","MEMBER");
            recreatedFinance();
            var accountCode=account.get("code").toString();
            var created=call(post(SYSTEM+"managed-users"),Map.of("username","Member280","displayName","新成员",
                "password","Safe280!"+UUID.randomUUID(),"roleCode","MEMBER","accountSetCodes",List.of(accountCode),
                "defaultAccountSetCode",accountCode,"accountSetRoleIds",Map.of(accountCode,alternative)),200);
            assertThat(created.path("createdUserId").asText()).isNotBlank();
        } finally {
            session=admin;
            for(UUID copy:copies.values()) {
                platform.update("UPDATE sys_user_role SET role_id=(SELECT id FROM sys_role WHERE code='ADMIN') WHERE user_id=? AND role_id=?",person,copy);
                platform.update("UPDATE sys_user_account_set SET role_id=(SELECT id FROM sys_role WHERE code='ADMIN'),enabled=true WHERE user_id=? AND role_id=?",person,copy);
                platform.update("DELETE FROM sys_permission WHERE role_id=?",copy);
                platform.update("DELETE FROM sys_role WHERE id=?",copy);
            }
            for(String code:codes)
                platform.update("UPDATE sys_role SET code=?,builtin_kind=? WHERE code=?",code,code,"ORIGINAL280_"+code);
        }
    }
    private void crossAccountDeletion(UUID role,org.springframework.mock.web.MockHttpSession admin) throws Exception {
        var delegate=session;
        var other=NativeFixture.create(lifecycle,platform,owner,"PRIVATE280"+UUID.randomUUID().toString().substring(0,8));
        var remote=new JdbcTemplate(new DriverManagerDataSource(NativeFixture.tenantUrl(other.get("databaseName").toString()),
            System.getenv("BLD_MAINTENANCE_DB_USERNAME"),System.getenv("BLD_MAINTENANCE_DB_PASSWORD")));
        String url=GROUPS+"BOUND280?expectedVersion=0&expectedRoleId="+role;
        String name=other.get("name").toString();
        var filter=remote.queryForObject("""
            INSERT INTO sys_list_filter_preset(list_key,name,role_code) VALUES ('operation-log-list','隐藏引用','BOUND280') RETURNING id
            """,UUID.class);
        JsonNode denied;
        try {
            denied=call(delete(url),null,409);
            assertThat(denied.toString()).doesNotContain(name,"打印模板","筛选预设");
            session=admin;
            assertThat(call(delete(url),null,409).path("message").asText()).contains(name,"筛选预设");
        } finally {
            session=delegate;
            remote.update("DELETE FROM sys_list_filter_preset WHERE id=?",filter);
        }
        var template=remote.queryForObject("""
            INSERT INTO sys_print_template(document_type,template_code,template_name,company_name,role_code,is_default)
            VALUES ('sales-order','BOUND280','隐藏模板','测试','BOUND280',false) RETURNING id
            """,UUID.class);
        try {
            var result=call(delete(url),null,409);
            assertThat(result.toString()).doesNotContain(name,"打印模板","筛选预设");
            assertThat(result.path("message")).isEqualTo(denied.path("message"));
        } finally { remote.update("DELETE FROM sys_print_template WHERE id=?",template); }
        for(String status:List.of("DISABLED","READY","MIGRATION_FAILED","FAILED")) {
            boolean enabled=status.equals("MIGRATION_FAILED");
            assertThat(platform.update("UPDATE sys_account_set SET status=?,enabled=? WHERE id=?::uuid AND status='READY' AND enabled",
                status,enabled,other.get("id"))).isOne();
            try {
                for(var actor:List.of(delegate,admin)) {
                    session=actor;
                    var result=call(delete(url),null,409);
                    assertThat(result.toString()).doesNotContain(name,"打印模板","筛选预设");
                    assertThat(result.path("message")).isEqualTo(denied.path("message"));
                }
            } finally {
                session=delegate;
                assertThat(platform.update("UPDATE sys_account_set SET status='READY',enabled=true WHERE id=?::uuid AND status=? AND enabled=?",
                    other.get("id"),status,enabled)).isOne();
            }
        }
        assertThat(roleId("BOUND280")).isEqualTo(role);
    }
    private void organization() throws Exception {
        var admin=session;
        var departments=SYSTEM+"departments";
        String root=call(post(departments),Map.of("name","事业部"),200).get("id").asText();
        String child=call(post(departments),Map.of("name","库房","parentId",root),200).get("id").asText();
        call(put(departments+"/"+root),Map.of("name","事业部","enabled",false,"expectedVersion",0),409);
        var inactive=call(post(departments),Map.of("name","停用部门","enabled",false),200).path("id").asText();
        call(post(departments),Map.of("name","无效挂接","parentId",inactive),409);
        call(delete(departments+"/"+inactive+"?expectedVersion=0"),null,200);
        call(put(USERS+me+"/username"),renameBody(me,"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"),400);
        call(put(USERS+UUID.randomUUID()),Map.of("displayName","不存在","roleCode","ADMIN"),404);
        call(put(departments+"/"+root),Map.of("name","事业部","parentId",child,"expectedVersion",0),409);
        call(delete(departments+"/"+root+"?expectedVersion=0"),null,409);
        call(delete(GROUPS+"ADMIN?expectedVersion=0&expectedRoleId="+roleId("ADMIN")),null,409);
        call(patch(GROUPS+"ADMIN"),Map.of("expectedRoleId",roleId("ADMIN"),"enabled",false,"expectedVersion",0),409);
        call(delete(GROUPS+"MEMBER?expectedVersion=0&expectedRoleId="+roleId("MEMBER")),null,409);
        call(patch(GROUPS+"MEMBER"),Map.of("expectedRoleId",roleId("MEMBER"),"enabled",false,"expectedVersion",0),409);
        var otherAdmins=platform.queryForList("""
            SELECT u.id FROM sys_user u JOIN sys_user_role ur ON ur.user_id=u.id JOIN sys_role r ON ur.role_id=r.id
            WHERE u.enabled AND r.code='ADMIN' AND u.id<>?
            """,UUID.class,me);
        try {
            otherAdmins.forEach(user->platform.update("UPDATE sys_user SET enabled=false WHERE id=?",user));
            var others=platform.queryForList("UPDATE sys_user_account_set SET enabled=false WHERE user_id=? AND enabled AND account_set_id<>?::uuid RETURNING id",UUID.class,me,id);
            try {
                var queued=platform.queryForObject("""
                    INSERT INTO sys_account_set_job(request_id,account_set_id,job_type,phase)
                    VALUES (?,?::uuid,'ARCHIVE','PENDING') RETURNING id
                    """,UUID.class,UUID.randomUUID().toString(),id);
                try {
                    var guard=new com.bld.erp.system.application.AccountGrantRoleService(platform,
                        context.getBean(com.bld.erp.system.security.CurrentSessionService.class));
                    var remaining=platform.queryForObject("SELECT id FROM sys_account_set WHERE code='FIRST'",UUID.class);
                    assertThat(platform.update("UPDATE sys_user_account_set SET enabled=true WHERE user_id=? AND account_set_id=?",me,remaining)).isOne();
                    guard.requireAdministrator();
                    assertThatThrownBy(()->lifecycle.disableRoute(remaining))
                        .isInstanceOfSatisfying(org.springframework.web.server.ResponseStatusException.class,
                            ex->assertThat(ex.getStatusCode().value()).isEqualTo(409));
                    platform.update("UPDATE sys_user_account_set SET enabled=false WHERE user_id=? AND account_set_id=?",me,remaining);
                    assertThatThrownBy(guard::requireAdministrator)
                        .isInstanceOfSatisfying(org.springframework.web.server.ResponseStatusException.class,
                            ex->assertThat(ex.getStatusCode().value()).isEqualTo(409));
                } finally { platform.update("DELETE FROM sys_account_set_job WHERE id=?",queued); }
                assertThatThrownBy(()->lifecycle.disableRoute(UUID.fromString(id)))
                    .isInstanceOfSatisfying(org.springframework.web.server.ResponseStatusException.class,
                        ex->assertThat(ex.getStatusCode().value()).isEqualTo(409));
            } finally {
                others.forEach(grant->platform.update("UPDATE sys_user_account_set SET enabled=true WHERE id=?",grant));
            }
            call(put(USERS+me),Map.of("displayName","管理员","roleCode","ADMIN","enabled",false),409);
        } finally {
            otherAdmins.forEach(user->platform.update("UPDATE sys_user SET enabled=true WHERE id=?",user));
        }
        platform.update("UPDATE sys_role SET code='MEMBER_1' WHERE builtin_kind='MEMBER'");
        call(delete(GROUPS+"MEMBER_1?expectedVersion=0&expectedRoleId="+roleId("MEMBER_1")),null,409);
        call(patch(GROUPS+"MEMBER_1"),Map.of("expectedRoleId",roleId("MEMBER_1"),"enabled",false,"expectedVersion",0),409);
        var legacy=platform.queryForObject("INSERT INTO sys_role(code,name) VALUES ('MEMBER','历史组') RETURNING id",UUID.class);
        var rights=List.of("system.role_permission.manage");
        for(var code:List.of("ORG268","COPY268"))
            call(post(SYSTEM+"roles"),Map.of("code",code,"name",code,"permissionCodes",rights),201);
        call(delete(GROUPS+"COPY268?expectedVersion=0&expectedRoleId="+roleId("COPY268")),null,200);
        var group=platform.queryForObject("SELECT id FROM sys_role WHERE code='ORG268'",UUID.class);
        var first=UUID.randomUUID();
        var second=UUID.randomUUID();
        for(var person:List.of(first,second)) {
            var role=person.equals(first)?"ORG268":"ADMIN";
            platform.update("""
                INSERT INTO sys_user(id,username,display_name,password_hash,department_id)
                SELECT ?,?,?,password_hash,?::uuid FROM sys_user WHERE username=?
                """,person,"U"+person,"员工"+person.toString().substring(0,5),child,owner);
            platform.update("INSERT INTO sys_user_role(user_id,role_id) SELECT ?,id FROM sys_role WHERE code=?",person,role);
            platform.update("""
                INSERT INTO sys_user_account_set(user_id,account_set_id,role_id,role_code,is_default)
                SELECT ?,?::uuid,id,?,true FROM sys_role WHERE code=?
                """,person,id,role.equals("ADMIN")?"ADMIN":"MEMBER",role);
        }
        call(delete(departments+"/"+child+"?expectedVersion=0"),null,409);
        var resetId=platform.queryForObject("""
            INSERT INTO sys_password_reset_request(username,contact_note,requested_user_id) VALUES (?,'',?) RETURNING id
            """,UUID.class,"U"+first,first);
        call(put(SYSTEM+"password-reset-requests/"+resetId),Map.of("userId",second,"status","REJECTED"),409);
        call(put(SYSTEM+"password-reset-requests/"+resetId),Map.of("userId",first,"status","REJECTED"),200);
        assertThat(call(get(SYSTEM+"managed-users?departmentId="+child+"&roleId="+group+"&enabled=true"),null,200)
            .get("users").toString()).contains(first.toString()).doesNotContain(second.toString());
        call(delete(GROUPS+"ORG268?expectedVersion=0&expectedRoleId="+roleId("ORG268")),null,409);
        platform.update("UPDATE sys_user_role SET role_id=? WHERE user_id=?",legacy,first);
        call(put(USERS+first),Map.of("displayName","历史成员","roleCode","MEMBER","departmentId",child),200);
        assertThat(platform.queryForObject("SELECT role_id FROM sys_user_role WHERE user_id=?",UUID.class,first)).isEqualTo(legacy);
        platform.update("UPDATE sys_user_role SET role_id=? WHERE user_id=?",group,first);
        platform.update("DELETE FROM sys_role WHERE id=?",legacy);
        platform.update("UPDATE sys_role SET code='MEMBER' WHERE builtin_kind='MEMBER'");
        var people=API+"recipients?departmentId="+child;
        assertThat(call(get(people+"&roleId="+group),null,200).toString()).contains(first.toString(),"ORG268","库房").doesNotContain(second.toString());
        assertThat(call(get(people+"&docType=purchaseOrder&intent=AUDIT"),null,200).toString()).contains(second.toString()).doesNotContain(first.toString());
        call(put(departments+"/"+child),Map.of("name","库房","enabled",false,"expectedVersion",0),409);
        call(post(SYSTEM+"roles"),Map.of("code","HIGH268","name","高权限","permissionCodes",List.of("purchase.order.read")),201);
        call(patch(GROUPS+"HIGH268"),Map.of("expectedRoleId",roleId("HIGH268"),"enabled",false,"expectedVersion",0),200);
        call(post(SYSTEM+"roles"),Map.of("code","BOUND280","name","跨账套停用授权","permissionCodes",rights),201);
        var boundRole=roleId("BOUND280");
        var disabledGrant=platform.queryForObject("""
            INSERT INTO sys_user_account_set(user_id,account_set_id,role_id,enabled)
            SELECT ?,id,?,false FROM sys_account_set WHERE code='FIRST' RETURNING id
            """,UUID.class,second,boundRole);
        signIn("U"+first);
        try {
            call(patch(GROUPS+"MEMBER"),Map.of("expectedRoleId",roleId("MEMBER"),"name","改名","expectedVersion",0),403);
            call(put(GROUPS+"BOUND280/permissions"),Map.of("expectedRoleId",boundRole,
                "expectedVersion",0,"permissionCodes",List.of()),403);
        } finally { platform.update("DELETE FROM sys_user_account_set WHERE id=?",disabledGrant); }
        call(delete(GROUPS+"MEMBER?expectedVersion=77&expectedRoleId="+roleId("MEMBER")),null,403);
        call(delete(GROUPS+"HIGH268?expectedVersion=0&expectedRoleId="+roleId("HIGH268")),null,403);
        call(delete(GROUPS+"HIGH268?expectedVersion=1&expectedRoleId="+boundRole),null,403);
        crossAccountDeletion(boundRole,admin);
        call(post(departments),Map.of("name","禁止创建"),403);
        call(put(departments+"/"+child),Map.of("name","禁止改名","expectedVersion",0),403);
        call(delete(departments+"/"+child+"?expectedVersion=0"),null,403);
        assertThat(call(get(departments),null,200).findValuesAsText("memberCount")).containsOnly("0");
        call(patch(GROUPS+"HIGH268"),Map.of("expectedRoleId",roleId("HIGH268"),"enabled",true,"expectedVersion",1),403);
        call(delete(GROUPS+"HIGH268?expectedVersion=1&expectedRoleId="+roleId("HIGH268")),null,403);
        call(put(USERS+first+"/username"),renameBody(first,"Other268"),403);
        var sub=session;
        session=admin;
        call(delete(GROUPS+"BOUND280?expectedVersion=0&expectedRoleId="+boundRole),null,200);
        presetGroups(sub,second,group);
        call(delete(GROUPS+"HIGH268?expectedVersion=1&expectedRoleId="+roleId("HIGH268")),null,200);
        call(put(GROUPS+"ORG268/permissions"),Map.of("expectedRoleId",roleId("ORG268"),"expectedVersion",0,"permissionCodes",List.of("system.role_permission.manage","purchase.order.read","master.product.read")),200);
        session=sub;
        call(get(API+"recipients"),null,200);
        call(get("/api/lists/product-master-list"),null,200);
        call(get("/api/lists/inventory-query-list"),null,403);
        call(post("/api/master-data/product"),Map.of(),403);
        var grants=List.of("master.product.read","master.product.write","master.product.audit");
        session=admin;
        call(put(GROUPS+"ORG268/permissions"),Map.of("expectedRoleId",group,"expectedVersion",1,"permissionCodes",grants),200);
        session=sub;
        assertThat(call(get(SYSTEM+"session"),null,200).path("user").path("permissionCodes").toString())
            .contains("master.product.write","master.product.audit").doesNotContain("master.product.delete");
        call(post("/api/master-data/product"),Map.of(),400);
        session=admin;
        call(put(GROUPS+"ORG268/permissions"),Map.of("expectedRoleId",group,"expectedVersion",2,"permissionCodes",List.of("purchase.order.read")),200);
        session=sub;
        call(post("/api/master-data/product"),Map.of(),403);
        call(get("/api/lists/product-master-list"),null,403);
        assertThat(call(get(SYSTEM+"session"),null,200).path("user").path("permissionCodes").toString())
            .doesNotContain("master.product.");
        session=admin;
        call(patch(GROUPS+"ORG268"),Map.of("expectedRoleId",roleId("ORG268"),"name","库管","enabled",false,"expectedVersion",3),200);
        call(patch(GROUPS+"ORG268"),Map.of("expectedRoleId",roleId("ORG268"),"enabled",true,"expectedVersion",4,"permissionCodes",List.of("invalid.permission")),400);
        assertThat(platform.queryForObject("SELECT enabled FROM sys_role WHERE id=?",Boolean.class,group)).isFalse();
        var warehouse=platform.queryForObject("SELECT id FROM sys_role WHERE code='WAREHOUSE'",UUID.class);
        call(put(USERS+first),Map.of("roleCode","ORG268","displayName","仓管268","departmentId",child,
            "accountSetCodes",List.of(account.get("code")),"accountSetRoleIds",Map.of(account.get("code"),warehouse)),200);
        assertThat(platform.queryForObject("""
            SELECT r.builtin_kind FROM sys_user_role u JOIN sys_role r ON r.id=u.role_id WHERE u.user_id=?
            """,String.class,first)).isEqualTo("MEMBER");
        call(patch(GROUPS+"ORG268"),Map.of("expectedRoleId",roleId("ORG268"),"enabled",true,"expectedVersion",4,"permissionCodes",rights),200);
        assertThat(platform.queryForObject("SELECT count(*) FROM sys_permission WHERE role_id=? AND enabled",Integer.class,group)).isOne();
        String links=SYSTEM+"current-account-employee-links";
        var row=call(get(links),null,200).get("employeeLinks").findParents("userId").stream()
            .filter(x->x.get("userId").asText().equals(first.toString())).findFirst().orElseThrow();
        // Simulate recovery finishing after prepare, before the delayed tenant insert.
        // A second pool checkout inside either transaction fails this test immediately.
        var tenantOpens=new java.util.concurrent.atomic.AtomicInteger();
        var failActivation=new java.util.concurrent.atomic.AtomicBoolean();
        class GuardedSource extends org.springframework.jdbc.datasource.DelegatingDataSource {
            final boolean tenant;
            GuardedSource(javax.sql.DataSource source,boolean tenant) { super(source); this.tenant=tenant; }
            @Override public java.sql.Connection getConnection() throws java.sql.SQLException {
                assertThat(org.springframework.transaction.support.TransactionSynchronizationManager
                    .isActualTransactionActive()).as("cross-pool checkout").isFalse();
                if(tenant && tenantOpens.incrementAndGet()==1)
                    assertThat(platform.update("DELETE FROM employee_creation_pending WHERE account_set_id=?::uuid",id)).isOne();
                if(tenant && failActivation.getAndSet(false)) throw new java.sql.SQLTransientConnectionException("activation unavailable");
                return super.getConnection();
            }
        }
        var mainSource=new GuardedSource(platform.getDataSource(),false);
        var localSource=new GuardedSource(raw.getDataSource(),true);
        var guardedPlatform=new com.bld.erp.system.tenant.PlatformJdbc(mainSource);
        var guarded=new com.bld.erp.system.application.EmployeeAccountLinkService(
            guardedPlatform,new com.bld.erp.system.tenant.TenantJdbc(localSource),
            context.getBean(com.bld.erp.system.security.CurrentSessionService.class),
            context.getBean(com.bld.erp.shared.application.OperationLogService.class),
            new org.springframework.jdbc.datasource.DataSourceTransactionManager(localSource),
            new org.springframework.jdbc.datasource.DataSourceTransactionManager(mainSource));
        var request=new org.springframework.mock.web.MockHttpServletRequest();
        request.setSession(session);
        var previous=org.springframework.web.context.request.RequestContextHolder.getRequestAttributes();
        TenantContext.setTenant(account);
        try {
            org.springframework.web.context.request.RequestContextHolder.setRequestAttributes(
                new org.springframework.web.context.request.ServletRequestAttributes(request));
            assertThatThrownBy(()->guarded.createAndBind(first,row.get("grantVersion").asLong(),row.get("scopeToken").asText()))
                .isInstanceOfSatisfying(org.springframework.web.server.ResponseStatusException.class,
                    ex->assertThat(ex.getStatusCode().value()).isEqualTo(409));
            assertThat(tenantOpens.get()).isEqualTo(2);
            assertThat(count("md_employee WHERE name='仓管268'")).isZero();
            assertThat(platform.queryForObject("SELECT count(*) FROM employee_creation_pending WHERE account_set_id=?::uuid",Integer.class,id)).isZero();
            // Fail the next tenant checkout after the platform binding has been written.
            var saved=Map.of("createdUserId",second);
            var recovered=guarded.withEmployee(row.get("scopeToken").asText(),()->"恢复268",code->{
                assertThat(guardedPlatform.update("""
                    UPDATE sys_user_account_set SET employee_code=? WHERE user_id=? AND account_set_id=?::uuid
                    """,code,second,id)).isOne();
                failActivation.set(true);
                return saved;
            });
            assertThat(recovered).isSameAs(saved);
            assertThat(tenantOpens.get()).isEqualTo(5);
            assertThat(count("md_employee WHERE name='恢复268' AND enabled AND audit_status='AUDITED' AND version=1")).isOne();
            assertThat(platform.queryForObject("SELECT count(*) FROM employee_creation_pending WHERE account_set_id=?::uuid",Integer.class,id)).isZero();
        } finally {
            TenantContext.clear();
            org.springframework.web.context.request.RequestContextHolder.setRequestAttributes(previous);
        }
        var replay=context.getBean(com.bld.erp.system.tenant.TenantReconciliation.class);
        var late=UUID.randomUUID();
        platform.update("""
            INSERT INTO employee_creation_pending(employee_id,employee_code,account_set_id,database_id,created_at)
            SELECT ?,'LATE268',id,database_id,now()-interval '1 minute' FROM sys_account_set WHERE id=?::uuid
            """,late,id);
        replay.retry();
        assertThat(platform.queryForObject("SELECT count(*) FROM employee_creation_pending WHERE employee_id=?",Integer.class,late)).isOne();
        raw.update("INSERT INTO md_employee(id,code,name,version,enabled,audit_status) VALUES(?,'LATE268','迟到建档',0,false,'DRAFT')",late);
        assertThat(call(get(links+"/candidates"),null,200).toString()).doesNotContain("LATE268");
        call(put(links+"/"+first),Map.of("version",row.get("grantVersion"),"scopeToken",row.get("scopeToken"),"employeeCode","LATE268"),409);
        assertThat(platform.queryForObject("SELECT count(*) FROM sys_user_account_set WHERE employee_code='LATE268'",Integer.class)).isZero();
        replay.retry();
        assertThat(count("md_employee WHERE code='LATE268'")).isZero();
        assertThat(platform.queryForObject("SELECT count(*) FROM employee_creation_pending WHERE employee_id=?",Integer.class,late)).isZero();
        var bound=call(post(links+"/"+first+"/create"),Map.of("version",row.get("grantVersion"),"scopeToken",row.get("scopeToken")),200);
        var created=bound.get("employeeLinks").findParents("userId").stream().filter(x->x.get("userId").asText().equals(first.toString())).findFirst().orElseThrow();
        assertThat(created.get("employeeCode").asText()).startsWith("YG");
        var boundCode=created.get("employeeCode").asText();
        assertThat(raw.queryForObject("""
            SELECT count(*) FROM md_employee WHERE code=? AND version=1 AND enabled AND audit_status='AUDITED'
            """,Integer.class,boundCode)).isOne();
        // Reconstruct the committed platform binding immediately before tenant activation.
        raw.update("UPDATE md_employee SET enabled=false,audit_status='DRAFT',version=0 WHERE code=?",boundCode);
        raw.update("INSERT INTO md_employee(code,name,version,enabled) VALUES('PENDING268','孤立',0,false),('EDIT268','已改',1,false)");
        for(var code:List.of("PENDING268","EDIT268",created.get("employeeCode").asText())) {
            var employee=raw.queryForObject("SELECT id FROM md_employee WHERE code=?",UUID.class,code);
            platform.update("""
                INSERT INTO employee_creation_pending(employee_id,employee_code,account_set_id,database_id,created_at)
                SELECT ?,?,id,database_id,now()-CASE WHEN ?='EDIT268' THEN interval '16 minutes' ELSE interval '1 minute' END
                FROM sys_account_set WHERE id=?::uuid
                """,employee,code,code,id);
        }
        var slow=new org.springframework.transaction.support.TransactionTemplate(
            new org.springframework.jdbc.datasource.DataSourceTransactionManager(raw.getDataSource()));
        slow.executeWithoutResult(tx->{
            raw.queryForList("SELECT pg_advisory_xact_lock(hashtextextended(id::text,269)) FROM md_employee WHERE code='PENDING268'");
            replay.retry();
            assertThat(count("md_employee WHERE code='PENDING268'")).isOne();
            assertThat(platform.queryForObject("SELECT count(*) FROM employee_creation_pending WHERE employee_code='PENDING268'",Integer.class)).isOne();
        });
        replay.retry();
        replay.retry();
        assertThat(count("md_employee WHERE code='PENDING268'")).isZero();
        assertThat(count("md_employee WHERE code='EDIT268'")).isOne();
        assertThat(raw.queryForObject("""
            SELECT count(*) FROM md_employee WHERE code=? AND version=1 AND enabled AND audit_status='AUDITED'
            """,Integer.class,boundCode)).isOne();
        assertThat(platform.queryForObject("SELECT count(*) FROM employee_creation_pending WHERE account_set_id=?::uuid",Integer.class,id)).isZero();
        assertThat(call(get(links+"/candidates"),null,200).toString()).doesNotContain(created.get("employeeCode").asText());
        var user=Map.of("username","Linked268","displayName","员工268","roleCode","MEMBER",
            "password","Aa1!"+UUID.randomUUID(),"departmentId",child,
            "accountSetCodes",List.of(account.get("code")),"accountSetRoleIds",Map.of(account.get("code"),group));
        var save=links+"/save-user";
        var invalid=new HashMap<String,Object>(user);
        invalid.put("accountSetRoleIds",Map.of(account.get("code"),UUID.randomUUID()));
        call(post(save),Map.of("user",invalid,"scopeToken",row.get("scopeToken"),"createEmployee",true),400);
        assertThat(count("md_employee WHERE name='员工268'")).isZero();
        assertThat(platform.queryForObject("SELECT count(*) FROM employee_creation_pending WHERE account_set_id=?::uuid",Integer.class,id)).isZero();
        call(post(save),Map.of("user",user,"scopeToken",row.get("scopeToken"),"employeeCode","NO268"),404);
        assertThat(platform.queryForObject("SELECT count(*) FROM sys_user WHERE username='Linked268'",Integer.class)).isZero();
        raw.update("INSERT INTO md_employee(code,name,enabled,audit_status) VALUES('YG268','员工268',true,'AUDITED')");
        call(post(save),Map.of("user",user,"scopeToken",row.get("scopeToken"),"createEmployee",true),409);
        assertThat(platform.queryForObject("SELECT count(*) FROM employee_creation_pending WHERE account_set_id=?::uuid",Integer.class,id)).isZero();
        var joint=new HashMap<String,Object>(user);
        joint.put("username","Joint268");
        joint.put("displayName","联建268");
        call(post(save),Map.of("user",joint,"scopeToken",row.get("scopeToken"),"createEmployee",true),200);
        assertThat(count("md_employee WHERE name='联建268' AND enabled AND audit_status='AUDITED' AND version=1")).isOne();
        assertThat(platform.queryForObject("SELECT count(*) FROM employee_creation_pending WHERE account_set_id=?::uuid",Integer.class,id)).isZero();
        var linked=call(post(save),Map.of("user",user,"scopeToken",row.get("scopeToken"),"employeeCode","YG268"),200);
        assertThat(call(get(links),null,200).toString()).contains(linked.get("createdUserId").asText(),"YG268");
        assertThat(call(get(GROUPS+"ORG268/members"),null,200).toString()).contains("员工268");
        call(put(departments+"/"+child),Map.of("name","库房二","expectedVersion",0),200);
        call(put(departments+"/"+child),Map.of("name","库房三","expectedVersion",0),409);
        call(delete(departments+"/"+root+"?expectedVersion=0"),null,200);
        String preset="/api/list-presets/production-plan-list",jobs="/api/master-data/import/jobs/";
        signIn("U"+second);
        call(post(preset),Map.of("scope","PERSONAL","name","我的筛选268"),200);
        var bytes=BomHardeningTest.workbook(sheet -> BomHardeningTest.importLine(sheet,2,"CP-001","PJ-014","1",""));
        var file=new org.springframework.mock.web.MockMultipartFile("file","test.xlsx","application/octet-stream",bytes);
        var preview=mvc.perform(multipart(jobs+"bom/preview").file(file).session(session).header(HEADER,id)).andReturn().getResponse();
        assertThat(preview.getStatus()).isEqualTo(201);
        var job=jobs+json.readTree(preview.getContentAsByteArray()).get("id").asText();
        var rename=USERS+second+"/username";
        assertThat(call(put(rename),renameBody(second,"Renamed268"),200).path("selfRenamed").asBoolean()).isTrue();
        call(get(API+"recipients"),null,401);
        signIn("Renamed268");
        assertThat(call(get(preset),null,200).toString()).contains("我的筛选268");
        call(get(job),null,200);
        session=admin;
        assertThat(call(get(preset),null,200).toString()).doesNotContain("我的筛选268");
        call(get(job),null,404);
        call(put(USERS+first+"/username"),renameBody(first,"u"+second),409);
        call(put(rename),renameBody(second,"U"+second),200);
        try(var pool=java.util.concurrent.Executors.newFixedThreadPool(2)) {
            var one=pool.submit(()->compete(first,"Racer268"));
            var two=pool.submit(()->compete(second,"racer268"));
            assertThat(List.of(one.get(),two.get())).containsExactlyInAnyOrder(200,409);
        }
    }
    @Test void personalAndAudit() throws Exception {
        open();
        checkStreamAndAccess();
        // Other serial methods leave disposable TEST routes disabled. Isolate the all-ready scenario.
        var prior=platform.queryForList("""
            UPDATE sys_account_set SET status='ARCHIVED'
            WHERE environment='TEST' AND code<>'FIRST' AND status='DISABLED' AND NOT enabled RETURNING id
            """,UUID.class);
        try { organization(); }
        finally {
            for(UUID route:prior) assertThat(platform.update("""
                UPDATE sys_account_set SET status='DISABLED' WHERE id=? AND status='ARCHIVED' AND NOT enabled
                """,route)).isOne();
        }
        var recipients=call(get(API+"recipients?docType=purchaseOrder&intent=AUDIT"),null,200);
        assertThat(recipients.toString()).contains(me.toString()).doesNotContain("username","rights","email");
        String audit=task("AUDIT"),cancelled=task("AUDIT"),notice=task("ACK"),handle=task("HANDLE");
        var version=Map.of("expectedVersion",0);
        call(post(API+"tasks/"+audit+"/complete"),version,409);
        call(post(API+"tasks/"+cancelled+"/cancel"),version,200);
        assertThat(call(post(API+"tasks/"+notice+"/read"),version,200).path("status").asText()).isEqualTo("OPEN");
        assertThat(call(post(API+"tasks/"+notice+"/read"),version,200).path("version").asInt()).isOne();
        call(post(API+"tasks/"+notice+"/complete"),Map.of(),400);
        call(post(API+"tasks/"+notice+"/complete"),Map.of("expectedVersion",1),200);
        raw.update("UPDATE purchase_order SET status='AUDITED',version=version+1");
        drain();
        assertThat(count("collab_task WHERE completion_reason='AUTO_AUDIT'")).isOne();
        assertThat(call(get(API+"tasks/"+handle),null,200).toString()).contains("private","PO-220").doesNotContain("secret-price","amount","supplier");
        raw.update("UPDATE purchase_order SET frozen_status='FROZEN',version=version+1");
        raw.update("UPDATE purchase_order SET frozen_status='NORMAL',version=version+1");
        raw.update("UPDATE purchase_order SET status='DRAFT',version=version+1");
        drain();
        assertThat(count("collab_task WHERE intent='AUDIT' AND status='OPEN'")).isOne();
        assertThat(count("collab_task WHERE status='CANCELLED'")).isOne();
        call(post(API+"tasks/"+handle+"/complete"),version,200);
        assertThat(call(get(API+"tasks/summary"),null,200).path("todo").asInt()).isOne();
        raw.update("UPDATE purchase_order SET status='AUDITED',version=version+1");
        drain();
        var auditRight="UPDATE sys_permission SET enabled=? WHERE role_id=(SELECT id FROM sys_role WHERE code='ADMIN') AND permission_code='purchase.order.audit'";
        try {
            platform.update(auditRight,false);
            raw.update("UPDATE purchase_order SET status='DRAFT',version=version+1");
            drain();
        } finally { platform.update(auditRight,true); }
        var second=task("AUDIT");
        raw.update("UPDATE purchase_order SET status='AUDITED',version=version+1");
        raw.update("UPDATE purchase_order SET status='DRAFT',version=version+1");
        drain();
        assertThat(call(get(API+"tasks/"+audit),null,200).path("status").asText()).isEqualTo("DONE");
        assertThat(call(get(API+"tasks/"+second),null,200).path("status").asText()).isEqualTo("OPEN");
        raw.update("UPDATE purchase_order SET status='AUDITED',version=version+1");
        assertThat(raw.update("""
            UPDATE collab_event SET next_retry_at=now()+interval '1 hour',attempts=1
            WHERE processed_at IS NULL AND source_type='purchase_order'
            """)).isOne();
        raw.update("UPDATE purchase_order SET status='DRAFT',version=version+1");
        drain();
        assertThat(count("collab_event WHERE processed_at IS NULL")).isEqualTo(2);
        assertThat(raw.update("UPDATE collab_event SET next_retry_at=now() WHERE processed_at IS NULL AND attempts=1")).isOne();
        drain();
        assertThat(call(get(API+"tasks/"+second),null,200).path("status").asText()).isEqualTo("OPEN");
        assertThat(count("collab_event WHERE processed_at IS NULL")).isZero();
        raw.update("UPDATE purchase_order SET status='AUDITED',version=version+1");
        drain();
        raw.update("UPDATE purchase_order SET status='DRAFT',version=version+1");
        deferHead();
        raw.update("UPDATE purchase_order SET status='AUDITED',version=version+1");
        assertBlockedAndResume();
        assertThat(count("collab_task WHERE id='"+second+"' AND status='DONE' AND source_version=(SELECT version FROM purchase_order)")).isOne();
        raw.update("UPDATE purchase_order SET status='DRAFT',version=version+1");
        drain();
        assertThat(call(get(API+"tasks/"+second),null,200).path("status").asText()).isEqualTo("OPEN");
        raw.update("UPDATE purchase_order SET status='VOID',version=version+1");
        drain();
        assertThat(count("collab_task WHERE doc_type='purchaseOrder' AND status='OPEN'")).isZero();
        var history=call(get(API+"tasks?section=assigned&status=CANCELLED"),null,200);
        assertThat(history.path("rows").toString()).contains(second,"INVALIDATED","提醒已失效");
        var free=Map.of("requestId",UUID.randomUUID(),"recipients",List.of(me),"taskType","NOTICE","intent","ACK","remark","independent");
        call(post(API+"tasks"),free,200);
        assertThat(call(get(API+"tasks?box=notices"),null,200).toString()).contains("independent");
    }
    @Test void sectionsAndValidation() throws Exception {
        open();
        for(String blank:List.of("","   ","\t　","\u0000","\u001B","\u00A0","\u200B","\u2007\u202F\u200C\u200D\uFEFF","正文\u001B")) {
            var error=call(post(API+"tasks"),Map.of("requestId",UUID.randomUUID(),"recipients",List.of(me),
                "taskType","TODO","intent","HANDLE","remark",blank),400);
            assertThat(error.path("message").asText()).contains("事项内容");
        }
        raw.update("""
            INSERT INTO collab_task(assignee_user_id,assignee_display_name,task_type,intent,summary_code,dedup_key)
            VALUES(?,'接收人','TODO','READY','READY','system')
            """,me);
        raw.update("""
            INSERT INTO collab_task(issuer_user_id,issuer_display_name,assignee_user_id,assignee_display_name,
                task_type,intent,summary_code,dedup_key)
            SELECT ?,'旧名',?,'接收人','TODO','HANDLE','HANDLE','manual-'||i FROM generate_series(1,35)i
            """,me,me);
        call(post(API+"tasks"),Map.of("requestId",UUID.randomUUID(),"recipients",List.of(me),
            "taskType","NOTICE","intent","ACK","remark","新知会"),200);
        var assigned=call(get(API+"tasks?section=assigned"),null,200);
        assertThat(assigned.path("total").asInt()).isEqualTo(35);
        assertThat(assigned.path("rows").size()).isEqualTo(30);
        assertThat(call(get(API+"tasks?section=assigned&page=2"),null,200).path("rows").size()).isEqualTo(5);
        assertThat(call(get(API+"tasks?section=assigned&page=3"),null,200).path("total").asInt()).isEqualTo(35);
        var notices=call(get(API+"tasks?section=notices"),null,200);
        assertThat(notices.path("total").asInt()).isEqualTo(2);
        assertThat(notices.at("/rows/0/remark").asText()).isEqualTo("新知会");
        assertThat(notices.at("/rows/1/intent").asText()).isEqualTo("READY");
        assertThat(call(get(API+"tasks?section=sent"),null,200).path("total").asInt()).isEqualTo(36);
        assertThat(call(get(API+"tasks?box=notices"),null,200).size()).isOne();
        call(get(API+"tasks?section=unknown"),null,400);
        call(post(API+"tasks/"+notices.at("/rows/1/id").asText()+"/read"),Map.of("expectedVersion",0),200);
        var reply=new HashMap<String,Object>(Map.of("requestId",UUID.randomUUID(),"recipients",List.of(me),
            "taskType","NOTICE","intent","ACK","remark","已收\r\n\t到"));
        var first=assigned.at("/rows/0/id").asText();
        var second=assigned.at("/rows/1/id").asText();
        var plain=call(post(API+"tasks"),reply,200);
        assertThat(call(post(API+"tasks"),reply,200)).isEqualTo(plain);
        reply.put("replyToTaskId",first);
        call(post(API+"tasks"),reply,409);
        reply.put("requestId",UUID.randomUUID());
        var created=call(post(API+"tasks"),reply,200);
        assertThat(call(post(API+"tasks"),reply,200)).isEqualTo(created);
        reply.put("replyToTaskId",second);
        call(post(API+"tasks"),reply,409);
        reply.remove("replyToTaskId");
        call(post(API+"tasks"),reply,409);
        assertThat(raw.queryForObject("SELECT summary_params->>'replyToTaskId' FROM collab_task WHERE id=?::uuid",
            String.class,created.at("/ids/0").asText())).isEqualTo(first);
    }

    private void legacySalesReview(String no) throws Exception {
        var key="legacy/"+UUID.randomUUID();
        var task=raw.queryForObject("""
            INSERT INTO collab_task(assignee_user_id,assignee_display_name,task_type,intent,summary_code,summary_params,dedup_key)
            VALUES(?,'历史审核员','TODO','HANDLE','OPEN_SALES_REVIEW',
                jsonb_build_object('source','OPEN_API','billNo',?::text,'digest','original'),?) RETURNING id
            """,UUID.class,me,no,key);
        assertThat(call(get(API+"tasks?section=notices&status=OPEN"),null,200).path("total").asInt()).isZero();
        assertThat(call(get(API+"tasks/summary"),null,200).path("total").asInt()).isZero();
        call(get(API+"tasks/"+task),null,404);
        call(post(API+"tasks/"+task+"/read"),Map.of("expectedVersion",0),404);
        assertThat(raw.queryForObject("SELECT summary_params->>'digest' FROM collab_task WHERE dedup_key=?",String.class,key))
            .isEqualTo("original");
    }

    @Test void salesReviewLifecycle() throws Exception {
        open();
        raw.execute("""
            INSERT INTO md_customer(code,name,audit_status) VALUES('C-TASK','客户甲','AUDITED');
            UPDATE md_product SET enabled=true,is_sale=true,audit_status='AUDITED' WHERE code='CP-001';
            UPDATE md_warehouse SET enabled=true,audit_status='AUDITED';
            """);
        var draft=Map.of("customerCode","C-TASK","billDate",com.bld.erp.shared.application.AccountTimeZone.today().toString(),
            "currency","CNY","exchangeRate",1,"lines",List.of(Map.of("customerPoNo","","productCode","CP-001",
            "warehouseCode","CK-001","qty",1,"unitPrice",12,"taxRate",13)));
        for(boolean remove:List.of(false,true)) {
            var no=call(post("/api/sales-orders/draft"),draft,201).path("billNo").asText();
            var taskId=raw.queryForObject("""
                INSERT INTO collab_task(assignee_user_id,assignee_display_name,task_type,intent,summary_code,summary_params,dedup_key)
                VALUES(?,'审核员','TODO','HANDLE','OPEN_SALES_REVIEW',jsonb_build_object('source','OPEN_API','billNo',?::text),?)
                RETURNING id
                """,UUID.class,me,no,"api/"+no);
            var path=API+"tasks/"+taskId;
            var row=call(get(path),null,200);
            assertThat(row.path("docType").asText()).isEqualTo("salesOrder");
            assertThat(row.path("docNo").asText()).isEqualTo(no);
            call(post(path+"/complete"),Map.of("expectedVersion",0),409);
            var order="/api/sales-orders/"+no;
            call(post(order+"/audit"),Map.of("expectedVersion",0),200);
            assertThat(call(get(path),null,200).path("completionReason").asText()).isEqualTo("AUTO_AUDIT");
            legacySalesReview(no);
            call(post(order+"/reverse"),Map.of("expectedVersion",1),200);
            assertThat(call(get(path),null,200).path("status").asText()).isEqualTo("OPEN");
            if(remove)call(delete(order),Map.of("expectedVersion",2),200);
            else call(post("/api/document-lifecycle/salesOrder/"+no+"/void"),
                Map.of("reason","协同测试","username",owner,"password",System.getenv("BLD_BOOTSTRAP_PASSWORD")),200);
            var cancelled=call(get(API+"tasks?section=notices&status=CANCELLED"),null,200);
            assertThat(cancelled.path("rows").toString()).contains(taskId.toString(),"INVALIDATED","提醒已失效");
            legacySalesReview(no);
            var grant="UPDATE sys_permission SET enabled=? WHERE role_id=(SELECT id FROM sys_role WHERE code='ADMIN') AND permission_code=?";
            try {
                assertThat(platform.update(grant,false,"sales.order.audit")).isOne();
                var history=API+"tasks?section=notices&status=CANCELLED";
                assertThat(call(get(history),null,200).path("rows").toString()).contains(taskId.toString());
                assertThat(call(get(path),null,200).path("status").asText()).isEqualTo("CANCELLED");
                assertThat(platform.update(grant,false,"sales.order.read")).isOne();
                assertThat(call(get(history),null,200).path("total").asInt()).isZero();
                call(get(path),null,404);
            } finally {
                platform.update(grant,true,"sales.order.read");
                platform.update(grant,true,"sales.order.audit");
            }
        }
    }

    @Test void accountBoundaries() throws Exception {
        open();
        var self=task("AUDIT");
        var auditGrant="UPDATE sys_permission SET enabled=? WHERE role_id=(SELECT id FROM sys_role WHERE code='ADMIN') AND permission_code='purchase.order.audit'";
        try {
            assertThat(platform.update(auditGrant,false)).isOne();
            var path=API+"tasks/"+self;
            var version=Map.of("expectedVersion",0);
            call(get(path),null,404);
            call(post(path+"/read"),version,404);
            call(post(path+"/complete"),version,404);
            assertThat(call(get(API+"tasks?section=sent&status=OPEN"),null,200).path("total").asInt()).isOne();
            assertThat(call(post(path+"/cancel"),version,200).path("status").asText()).isEqualTo("CANCELLED");
        } finally { platform.update(auditGrant,true); }
        String task=task("HANDLE");
        var sender=platform.queryForObject("""
            INSERT INTO sys_user(username,display_name,password_hash)
            SELECT ?,'协同发起人',password_hash FROM sys_user WHERE username=? RETURNING id
            """,UUID.class,"sender_"+UUID.randomUUID(),owner);
        assertThat(call(get(API+"recipients"),null,200).toString()).doesNotContain(sender.toString());
        platform.update("""
            INSERT INTO sys_user_account_set(user_id,account_set_id,role_id,role_code)
            SELECT ?,?::uuid,id,code FROM sys_role WHERE code='ADMIN'
            """,sender,id);
        raw.update("UPDATE collab_task SET issuer_user_id=?,issuer_display_name='协同发起人' WHERE id=?::uuid",sender,task);
        assertThat(call(get(API+"tasks/"+task),null,200).toString()).contains("PO-220")
            .doesNotContain("private","secret-price","unitPrice","supplier","amount");
        call(post(API+"tasks/"+task+"/cancel"),Map.of("expectedVersion",0),404);
        platform.update("UPDATE sys_user_account_set SET enabled=false WHERE user_id=?",sender);
        assertThat(call(get(API+"recipients"),null,200).toString()).doesNotContain(sender.toString());
        var disabled=call(get(API+"tasks/"+task),null,200);
        assertThat(disabled.path("issuerEnabled").asBoolean()).isFalse();
        assertThat(disabled.path("issuerUserId").asText()).isEqualTo(sender.toString());
        var assigned=call(get(API+"tasks?section=assigned&status=OPEN"),null,200);
        assertThat(assigned.path("total").asInt()).isOne();
        assertThat(assigned.at("/rows/0/id").asText()).isEqualTo(task);
        assertThat(call(get(API+"tasks?section=assigned&status=CANCELLED"),null,200).at("/rows/0/id").asText()).isEqualTo(self);
        assertThat(call(get(API+"tasks/summary"),null,200).path("todo").asInt()).isOne();
        var reply=Map.of("requestId",UUID.randomUUID(),"recipients",List.of(sender),"taskType","NOTICE",
            "intent","ACK","remark","收到","replyToTaskId",task);
        call(post(API+"tasks"),reply,409);
        platform.update("UPDATE sys_user SET display_name='改名后' WHERE id=?",sender);
        platform.update("UPDATE sys_user_account_set SET enabled=true WHERE user_id=?",sender);
        var renamed=call(get(API+"tasks/"+task),null,200);
        assertThat(renamed.path("issuerDisplayName").asText()).isEqualTo("改名后");
        assertThat(renamed.path("issuerUserId").asText()).isEqualTo(sender.toString());
        var wrong=new HashMap<String,Object>(reply);
        wrong.put("recipients",List.of(me));
        call(post(API+"tasks"),wrong,409);
        var sent=call(post(API+"tasks"),reply,200).at("/ids/0").asText();
        assertThat(raw.queryForObject("SELECT assignee_user_id FROM collab_task WHERE id=?::uuid",UUID.class,sent)).isEqualTo(sender);
        var delegated=task("AUDIT");
        raw.update("UPDATE collab_task SET assignee_user_id=? WHERE id=?::uuid",sender,delegated);
        platform.update("UPDATE sys_user_account_set SET enabled=false WHERE user_id=?",sender);
        var outgoing=call(get(API+"tasks?section=sent&status=OPEN"),null,200);
        assertThat(outgoing.path("total").asInt()).isEqualTo(2);
        assertThat(outgoing.at("/rows/0/assigneeEnabled").asBoolean(true)).isFalse();
        call(post(API+"tasks/"+delegated+"/cancel"),Map.of("expectedVersion",0),200);
        platform.update("UPDATE sys_user_account_set SET enabled=true WHERE user_id=?",sender);
        var permission="UPDATE sys_permission SET enabled=? WHERE role_id=(SELECT id FROM sys_role WHERE code='ADMIN') AND permission_code='purchase.order.read'";
        try {
            platform.update(permission,false);
            call(get(API+"tasks/"+task),null,404);
            assertThat(call(get(API+"tasks"),null,200).size()).isZero();
            assertThat(call(get(API+"tasks/summary"),null,200).path("todo").asInt()).isZero();
        } finally { platform.update(permission,true); }
        platform.update("DELETE FROM sys_user_account_set WHERE user_id=?",sender);
        platform.update("DELETE FROM sys_user WHERE id=?",sender);
        var old=id;
        open();
        assertThat(count("purchase_order WHERE bill_no='PO-220'")).isOne();
        assertThat(call(get(API+"tasks"),null,200).size()).isZero();
        call(get(API+"tasks/"+task),null,404);
        id=old;
        call(get(API+"tasks"),null,409);
    }
    private void seed() throws Exception {
        open();
        raw.update("INSERT INTO prod_bom(code,product_id,audit_status,enabled) SELECT 'B220',id,'AUDITED',true FROM md_product WHERE code='CP-001'");
        raw.update("""
            INSERT INTO prod_bom_line(bom_id,line_no,material_id,qty,material_qty,product_qty,issue_warehouse_id)
            SELECT b.id,1,m.id,1,1,1,w.id FROM prod_bom b,md_product m,md_warehouse w
            WHERE b.code='B220' AND m.code='PJ-014' AND w.code='CK-001'
            """);
        plan=raw.queryForObject("""
            INSERT INTO production_plan(bill_no,bom_id,product_id,warehouse_id,planned_qty,status)
            SELECT 'PLAN220',b.id,b.product_id,w.id,10,'AUDITED' FROM prod_bom b,md_warehouse w WHERE b.code='B220' AND w.code='CK-001'
            RETURNING id
            """,UUID.class);
        raw.update("""
            INSERT INTO production_plan_line(plan_id,line_no,bom_id,product_id,warehouse_id,planned_qty,
                product_code_snapshot,product_name_snapshot,bom_code_snapshot,bom_version_no)
            SELECT id,n,bom_id,product_id,warehouse_id,planned_qty,'P','P','B220',1 FROM production_plan,generate_series(1,2)n
            """);
        line=raw.queryForObject("SELECT id FROM production_plan_line WHERE line_no=1",UUID.class);
        balance(0);
        assertThat(count("collab_event")).isZero();
    }
    private void balance(int qty) {
        raw.update("""
            INSERT INTO inv_stock_balance(product_id,warehouse_id,qty_available,qty_on_hand)
            SELECT m.id,w.id,?,? FROM md_product m,md_warehouse w WHERE m.code='PJ-014' AND w.code='CK-001'
            ON CONFLICT(product_id,warehouse_id) DO UPDATE SET qty_available=excluded.qty_available,qty_on_hand=excluded.qty_on_hand
            """,qty,qty);
    }
    private JsonNode watch(UUID key,boolean enabled) throws Exception {
        var version=raw.queryForObject("SELECT version FROM production_plan",Long.class);
        return call(put("/api/production/plans/"+plan+"/lines/"+key+"/watch"),
            Map.of("enabled",enabled,"expectedVersion",version),200);
    }
    @Test void arrivalAndReadiness() throws Exception {
        seed();
        raw.update("INSERT INTO purchase_in(bill_no,supplier_id,bill_date) SELECT 'IN220',id,current_date FROM md_supplier LIMIT 1");
        raw.update("""
            INSERT INTO purchase_in_line(bill_id,line_no,product_id,warehouse_id,qty,unit_price,amount)
            SELECT h.id,1,m.id,w.id,10,1,10 FROM purchase_in h,md_product m,md_warehouse w WHERE m.code='PJ-014' AND w.code='CK-002'
            """);
        var readRight="UPDATE sys_permission SET enabled=? WHERE role_id=(SELECT id FROM sys_role WHERE code='ADMIN') AND permission_code IN ('production.task.read','purchase.in.read')";
        try {
            platform.update(readRight,false);
            call(get(API+"plan-lines?planId="+plan),null,403);
            call(put("/api/production/plans/"+plan+"/lines/"+line+"/watch"),Map.of("enabled",true,"expectedVersion",0),404);
            call(post(API+"priority"),Map.of("type","purchase-in","ids",List.of(UUID.randomUUID())),404);
        } finally { platform.update(readRight,true); }
        var snapshot=watch(line,true);
        assertThat(snapshot.path("watchState").asText()).isEqualTo("SHORT");
        assertThat(snapshot.toString()).doesNotContain("amount","supplier","unitPrice","watcher","assignee");
        var group=raw.queryForObject("""
            SELECT encode(sha256(convert_to(concat_ws(':',current_database(),?,material_id,issue_warehouse_id),'UTF8')),'hex')
            FROM prod_bom_line WHERE bom_id=(SELECT id FROM prod_bom WHERE code='B220')
            """,String.class,plan);
        var mapped=call(get(API+"plan-lines?groupId="+group),null,200);
        assertThat(mapped.toString()).doesNotContain("amount","price","assignee","watcher","supplier");
        assertThat(mapped.size()).isEqualTo(2);
        assertThat(mapped.get(0).path("planLineId").asText()).isEqualTo(line.toString());
        assertThat(mapped.get(0).path("watching").asBoolean()).isTrue();
        raw.update("UPDATE purchase_in_line SET warehouse_id=(SELECT id FROM md_warehouse WHERE code='CK-001')");
        drain();
        assertThat(count("urgent_watch WHERE watch_state='ARRIVED'")).isOne();
        task("AUDIT");
        String permission="UPDATE sys_permission_catalog SET enabled=? WHERE permission_code='quality.inspection.view'";
        try {
            assertThat(platform.update(permission,false)).isOne();
            // Commit both events together so the pump sees the unassignable notification first.
            new org.springframework.transaction.support.TransactionTemplate(
                new org.springframework.jdbc.datasource.DataSourceTransactionManager(raw.getDataSource()))
                .executeWithoutResult(tx->{
                    raw.update("""
                        INSERT INTO collab_event(kind,source_type,source_id,event_key)
                        VALUES('QUALITY_FAILED','qualityInspection',gen_random_uuid(),'quality/missing')
                        """);
                    raw.update("UPDATE purchase_order SET status='AUDITED',version=version+1");
                });
            drain();
            assertThat(count("collab_event WHERE error_code='NO_QUALITY_RECIPIENT' AND processed_at IS NULL AND next_retry_at IS NULL AND attempts=0")).isOne();
            assertThat(count("collab_task WHERE summary_code='QUALITY_FAILED'")).isZero();
            assertThat(count("collab_task WHERE completion_reason='AUTO_AUDIT'")).isOne();
        } finally { platform.update(permission,true); }
        balance(1);
        drain();
        assertThat(count("collab_event WHERE error_code='UNASSIGNED'")).isOne();
        assertThat(count("collab_event WHERE kind NOT IN ('UNASSIGNED','QUALITY_FAILED') AND processed_at IS NULL")).isZero();
        assertThat(count("collab_task WHERE completion_reason='AUTO_AUDIT'")).isOne();
        assertThat(count("collab_task WHERE intent='ARRIVAL'")).isZero();
        raw.update("INSERT INTO md_employee(code,name,audit_status) VALUES ('WH220','仓管甲','AUDITED')");
        raw.update("UPDATE md_warehouse SET manager='仓管甲' WHERE code='CK-001'");
        platform.update("UPDATE sys_user_account_set SET employee_code='WH220' WHERE user_id=? AND account_set_id=?::uuid",me,id);
        // Replay the warehouse event and the parked notification together. Arrival must be delivered
        // even while the account still has nobody with permission to see quality failures.
        try {
            platform.update(permission,false);
            call(post(API+"events/replay"),Map.of(),200);
            assertThat(count("sys_operation_log WHERE module_code='COLLAB' AND action_code='REPLAY'")).isOne();
            drain();
            assertThat(count("collab_event WHERE error_code='NO_QUALITY_RECIPIENT' AND next_retry_at IS NULL")).isOne();
            assertThat(count("collab_task WHERE intent='ARRIVAL' AND status='OPEN'")).isOne();
            assertThat(count("collab_task WHERE summary_code='QUALITY_FAILED'")).isZero();
        } finally { platform.update(permission,true); }
        call(post(API+"events/replay"),Map.of(),200);
        drain();
        assertThat(count("collab_event WHERE kind='QUALITY_FAILED' AND processed_at IS NOT NULL AND error_code IS NULL")).isOne();
        assertThat(count("collab_task WHERE summary_code='QUALITY_FAILED'")).isPositive();
        assertThat(call(get(API+"tasks?status=OPEN"),null,200).toString()).contains("ARRIVAL");
        var body=Map.of("type","purchase-in","ids",List.of(raw.queryForObject("SELECT id FROM purchase_in",UUID.class)));
        var priority=call(post(API+"priority"),body,200);
        assertThat(priority.get(0).path("urgentPriority").asBoolean()).isTrue();
        assertThat(priority.get(0).has("verifyWarehouse")).isTrue();
        assertThat(priority.toString()).doesNotContain("PLAN220","planId","productName","customer","amount","price");
        assertThat(count("collab_task WHERE intent='ARRIVAL' AND status='OPEN'")).isPositive();
        var arrival=raw.queryForObject("SELECT id FROM collab_task WHERE intent='ARRIVAL' AND status='OPEN'",UUID.class);
        call(post(API+"tasks/"+arrival+"/complete"),Map.of("expectedVersion",0),200);
        raw.update("UPDATE purchase_in SET status='AUDITED',version=version+1");
        drain();
        assertThat(count("collab_task WHERE intent='ARRIVAL' AND status='OPEN'")).isZero();
        assertThat(call(get(API+"tasks/"+arrival),null,200).path("completionReason").asText()).isEqualTo("COMPLETE");
        assertThat(call(get(API+"tasks?status=DONE"),null,200).toString()).contains(arrival.toString());
        raw.update("UPDATE purchase_in SET status='DRAFT',version=version+1");
        drain();
        assertThat(count("collab_task WHERE intent='ARRIVAL' AND status='OPEN'")).isOne();
        raw.update("DELETE FROM purchase_in_line");
        raw.update("DELETE FROM purchase_in");
        drain();
        assertThat(count("collab_task WHERE intent='ARRIVAL' AND status='OPEN'")).isZero();
        raw.update("DELETE FROM purchase_in_line");
        drain();
        assertThat(count("collab_task WHERE intent='ARRIVAL' AND status='OPEN'")).isZero();
        raw.update("INSERT INTO outsourcing_work_order(bill_no,supplier_id) SELECT 'WO220',id FROM md_supplier LIMIT 1");
        raw.update("INSERT INTO outsourcing_receipt(bill_no,source_work_order_id,supplier_id) SELECT 'OR220',id,supplier_id FROM outsourcing_work_order");
        raw.update("""
            INSERT INTO outsourcing_receipt_line(receipt_id,line_no,product_id,warehouse_id,qty)
            SELECT h.id,1,m.id,w.id,10 FROM outsourcing_receipt h,md_product m,md_warehouse w WHERE m.code='PJ-014' AND w.code='CK-001'
            """);
        drain();
        assertThat(count("urgent_watch WHERE watch_state='ARRIVED'")).isOne();
        raw.update("UPDATE outsourcing_receipt_line SET warehouse_id=(SELECT id FROM md_warehouse WHERE code='CK-002')");
        drain();
        assertThat(count("urgent_watch WHERE watch_state='SHORT'")).isOne();
        raw.update("UPDATE outsourcing_receipt_line SET warehouse_id=(SELECT id FROM md_warehouse WHERE code='CK-001')");
        drain();
        assertThat(count("urgent_watch WHERE watch_state='ARRIVED'")).isOne();
        raw.update("UPDATE outsourcing_receipt SET status='AUDITED',version=version+1");
        balance(10);
        drain();
        assertThat(count("collab_task WHERE intent='READY' AND status='OPEN'")).isOne();
        var other=raw.queryForObject("SELECT id FROM production_plan_line WHERE line_no=2",UUID.class);
        assertThat(watch(other,true).path("sharedMaterialWarning").asBoolean()).isTrue();
        assertThat(count("collab_task WHERE intent='READY'")).isOne();
        raw.update("UPDATE outsourcing_receipt SET status='DRAFT',version=version+1");
        balance(0);drain();
        assertThat(count("collab_task WHERE intent='READY' AND status='OPEN'")).isZero();
        raw.update("UPDATE outsourcing_receipt SET status='VOID',version=version+1");
        drain();
        assertThat(count("collab_task WHERE intent='ARRIVAL' AND status='OPEN'")).isZero();
        raw.update("DELETE FROM outsourcing_receipt_line");
        balance(20);drain();drain();
        assertThat(count("collab_task WHERE intent='READY' AND status='OPEN'")).isEqualTo(2);
        assertThat(count("urgent_watch WHERE epoch=2")).isOne();
        watch(line,false);
        assertThat(count("urgent_watch WHERE active")).isOne();
        raw.update("UPDATE production_plan SET close_status='CLOSED',version=version+1");
        raw.update("UPDATE production_plan SET close_status='OPEN',version=version+1");
        drain();
        assertThat(count("urgent_watch WHERE active")).isZero();
    }
    @Test void lifecycleAndRollback() throws Exception {
        seed();
        concurrentSubscribe();
        raw.update("UPDATE prod_bom SET enabled=false WHERE code='B220'");
        assertThat(watch(line,true).path("watchState").asText()).isEqualTo("UNAVAILABLE");
        drain();
        int before=count("collab_event");
        raw.execute("BEGIN; UPDATE inv_stock_balance SET version=version+1; ROLLBACK");
        assertThat(count("collab_event")).isEqualTo(before);
        raw.update("UPDATE prod_bom SET enabled=true WHERE code='B220'");
        raw.update("""
            INSERT INTO production_task(bill_no,plan_id,plan_line_id,bom_id,product_id,warehouse_id,qty,source_kind)
            SELECT 'T220',plan_id,id,bom_id,product_id,warehouse_id,3,'PLAN_ROOT' FROM production_plan_line WHERE line_no=1
            """);
        drain();
        assertThat(call(get(API+"plan-lines?planId="+plan),null,200).get(0).path("remainingQty").asInt()).isEqualTo(7);
        int start=count("collab_event");
        TenantContext.setTenant(account);
        try {
            var tx=new org.springframework.transaction.support.TransactionTemplate(context.getBean(
                "tenantTransactionManager",org.springframework.transaction.PlatformTransactionManager.class));
            tx.executeWithoutResult(state->{
                tenant.update("UPDATE production_plan SET frozen_status='FROZEN'");
                tenant.update("UPDATE production_plan_line SET priority=priority+1");
                assertThat(count("collab_event")).isEqualTo(start);
            });
        } finally { TenantContext.clear(); }
        for(int i=0;i<100 && count("urgent_watch WHERE suspended")==0;i++) Thread.sleep(50);
        assertThat(count("collab_event")).isEqualTo(start+1);
        assertThat(count("urgent_watch WHERE suspended")).isOne();
        balance(10);
        drain();
        assertThat(count("collab_task WHERE intent='READY'")).isZero();
        raw.update("UPDATE production_plan SET frozen_status='NORMAL'");
        drain();
        assertThat(count("urgent_watch WHERE suspended")).isZero();
        assertThat(count("collab_task WHERE intent='READY' AND status='OPEN'")).isOne();
        raw.update("UPDATE production_plan SET frozen_status='FROZEN'");
        drain();
        assertThat(count("urgent_watch WHERE suspended AND watch_state='UNAVAILABLE'")).isOne();
        raw.update("UPDATE production_plan SET frozen_status='NORMAL'");
        drain();
        assertThat(count("urgent_watch WHERE epoch=2 AND watch_state='READY'")).isOne();
        balance(0);
        balance(10);
        drain();
        var low=new org.springframework.transaction.support.TransactionTemplate(
            new org.springframework.jdbc.datasource.DataSourceTransactionManager(raw.getDataSource()));
        low.executeWithoutResult(tx->{
            balance(2);
            var firstDrop=raw.queryForObject("SELECT max(drop_seq) FROM collab_event",Long.class);
            balance(9);
            assertThat(raw.queryForObject("SELECT max(drop_seq) FROM collab_event",Long.class)).isEqualTo(firstDrop);
            balance(7);
            assertThat(raw.queryForObject("SELECT max(drop_seq) FROM collab_event",Long.class)).isGreaterThan(firstDrop);
            assertThat(count("collab_event WHERE processed_at IS NULL AND drop_seq>0")).isOne();
            assertThat(raw.queryForObject("""
                SELECT min(value::numeric) FROM collab_event CROSS JOIN LATERAL jsonb_each(affected_keys)
                WHERE processed_at IS NULL AND key LIKE 'drop/%'
                """,Integer.class)).isEqualTo(2);
            tx.setRollbackOnly();
        });
        assertThat(count("urgent_watch WHERE epoch=3 AND watch_state='READY'")).isOne();
        assertThat(count("collab_task WHERE intent='READY' AND status='OPEN'")).isOne();
        assertThat(count("collab_task WHERE intent='READY' AND status='CANCELLED'")).isEqualTo(2);
        raw.update("UPDATE production_plan SET frozen_status='FROZEN',version=version+1");
        raw.update("UPDATE production_plan SET frozen_status='NORMAL',version=version+1");
        drain();
        assertThat(count("urgent_watch WHERE epoch=4 AND watch_state='READY'")).isOne();
        assertThat(count("collab_task WHERE intent='READY' AND status='CANCELLED'")).isEqualTo(3);
        assertThat(count("collab_task WHERE intent='READY' AND status='OPEN'")).isOne();
        balance(5);
        drain();
        assertThat(count("urgent_watch WHERE active AND watch_state='SHORT'")).isOne();
        raw.update("UPDATE production_plan_line SET priority=priority+1 WHERE line_no=1");
        balance(0);
        assertThat(raw.update("""
            UPDATE collab_event SET attempts=1,error_code='RETRY',next_retry_at=now()+interval '1 hour'
            WHERE processed_at IS NULL AND source_type='inv_stock_balance'
            """)).isOne();
        balance(10);
        consume();
        assertThat(count("collab_event WHERE processed_at IS NULL")).isEqualTo(3);
        var alternate=raw.queryForObject("SELECT id FROM production_plan_line WHERE line_no=2",UUID.class);
        watch(alternate,true);
        watch(alternate,false);
        assertThat(count("urgent_watch WHERE active AND epoch=4 AND watch_state='SHORT'")).isOne();
        assertThat(count("collab_task WHERE intent='READY'")).isEqualTo(4);
        raw.update("UPDATE collab_event SET next_retry_at=now() WHERE error_code='RETRY'");
        drain();
        assertThat(count("urgent_watch WHERE epoch=5 AND watch_state='READY'")).isOne();
        assertThat(count("collab_task WHERE intent='READY'")).isEqualTo(5);
        assertThat(count("collab_task WHERE intent='READY' AND status='OPEN'")).isOne();
        balance(0);
        deferHead();
        balance(10);
        assertBlockedAndResume();
        assertThat(count("urgent_watch WHERE active AND epoch=6 AND watch_state='READY'")).isOne();
        assertThat(count("collab_task WHERE intent='READY' AND status='OPEN'")).isOne();
        assertThat(count("collab_task WHERE intent='READY'")).isEqualTo(6);
        raw.update("UPDATE md_warehouse SET enabled=false WHERE code='CK-001'");

        context.getBean(EventPump.class).recover();
        for(int i=0;i<100 && count("urgent_watch WHERE active AND watch_state='UNAVAILABLE'")==0;i++) Thread.sleep(50);
        assertThat(count("urgent_watch WHERE active AND watch_state='UNAVAILABLE'")).isOne();
        raw.update("UPDATE production_task SET qty=10");
        drain();
        assertThat(count("urgent_watch WHERE active")).isZero();
        call(put("/api/production/plans/"+plan+"/lines/"+line+"/watch"),Map.of("enabled",false,"expectedVersion",-1),404);
        task("HANDLE");
        raw.update("UPDATE tenant_runtime_state SET initialized=false");
        platform.update("UPDATE sys_account_set SET initialized=false WHERE id=?::uuid",id);
        call(post("/api/system/account-sets/current/initialize"),Map.of("clearBusinessData",true,"expectedAccountSetId",id),200);
        for(var table:List.of("collab_task","urgent_watch","collab_event")) assertThat(count(table)).isZero();
    }

    private void concurrentSubscribe() throws Exception {
        var manager=new org.springframework.jdbc.datasource.DataSourceTransactionManager(raw.getDataSource());
        try(var worker=java.util.concurrent.Executors.newSingleThreadExecutor()) {
            var subscription=new org.springframework.transaction.support.TransactionTemplate(manager).execute(tx->{
                balance(3);
                var future=worker.submit(()->watch(line,true));
                for(int i=0;i<100;i++) {
                    if(count("pg_locks WHERE database=(SELECT oid FROM pg_database WHERE datname=current_database()) AND locktype='advisory' AND NOT granted")>0)
                        return future;
                    try { Thread.sleep(50); } catch(InterruptedException ex) { throw new AssertionError(ex); }
                }
                throw new AssertionError("subscription did not wait for concurrent stock writer");
            });
            assertThat(subscription.get().path("watchState").asText()).isEqualTo("SHORT");
        }
        watch(line,false);
        drain();
        balance(0);
    }

    private void checkStreamAndAccess() throws Exception {
        assertThat(mvc.perform(get(API+"tasks")).andReturn().getResponse().getStatus()).isEqualTo(401);
        for(var request:List.of(get(API+"tasks"),get(API+"tasks").header(HEADER,UUID.randomUUID()))) {
            var response=mvc.perform(request.session(session)).andReturn().getResponse();
            assertThat(response.getStatus()).isEqualTo(409);
            assertThat(response.getHeader("X-Account-Conflict")).isEqualTo("true");
        }
        call(get(API+"tasks?page=201"),null,400);
        call(get(API+"recipients?intent=INVALID"),null,400);
        call(get(API+"plan-lines?planId="+UUID.randomUUID()+"&groupId=invalid"),null,400);
        call(post(API+"priority"),Map.of("type","invalid","ids",List.of(UUID.randomUUID())),400);
        var permission="UPDATE sys_permission SET enabled=? WHERE role_id=(SELECT id FROM sys_role WHERE code='ADMIN') AND permission_code='system.account_set.manage'";
        try {
            platform.update(permission,false);
            call(post(API+"events/replay"),Map.of(),403);
        } finally { platform.update(permission,true); }
        var first=mvc.perform(get(API+"stream").session(session).header(HEADER,id)).andReturn();
        assertThat(first.getRequest().isAsyncStarted()).isTrue();
        assertThat(first.getResponse().getContentAsString()).isEqualTo("event:refresh\ndata:refresh\n\n");
        var refresh=first.getResponse().getContentAsString();
        var tx=new org.springframework.transaction.support.TransactionTemplate(context.getBean(
            "tenantTransactionManager",org.springframework.transaction.PlatformTransactionManager.class));
        var other=context.getBean(com.bld.erp.system.tenant.TenantDataSourceRegistry.class).readyAccounts().stream()
            .filter(a->"FIRST".equals(a.get("code"))).findFirst().orElseThrow();
        for(var route:List.of(other,account)) {
            TenantContext.setTenant(route);
            try {
                tx.executeWithoutResult(state->{
                    for(int i=0;i<2;i++) org.springframework.test.util.ReflectionTestUtils.invokeMethod(
                        context.getBean("refreshSignals"),"notifyAfterCommit",Set.of(me));
                });
            } finally { TenantContext.clear(); }
        }
        for(int i=0;i<100 && first.getResponse().getContentAsString().equals(refresh);i++) Thread.sleep(10);
        assertThat(first.getResponse().getContentAsString()).isEqualTo(refresh.repeat(2));
        var last=first;
        for(int i=0;i<3;i++) last=mvc.perform(get(API+"stream").session(session).header(HEADER,id)).andReturn();
        TenantContext.setTenant(account);
        try {
            var service=context.getBean("refreshSignals");
            var pending=(Map<?,?>)org.springframework.test.util.ReflectionTestUtils.getField(service,"checking");
            Runnable fatal=()->{throw new AssertionError("复核失败");};
            assertThatThrownBy(()->org.springframework.test.util.ReflectionTestUtils.invokeMethod(
                service,"open",me,"broken",fatal)).isInstanceOf(AssertionError.class);
            assertThat(pending).isEmpty();
            Runnable reject=()->{throw new IllegalStateException("失效");};
            assertThatThrownBy(()->org.springframework.test.util.ReflectionTestUtils.invokeMethod(
                context.getBean("refreshSignals"),"open",me,"invalid",reject)).hasMessageContaining("失效");
            assertThat(first.getResponse().getContentAsString()).isEqualTo(refresh.repeat(2));
        } finally { TenantContext.clear(); }
        last=mvc.perform(get(API+"stream").session(session).header(HEADER,id)).andReturn();
        assertThat(first.getResponse().getContentAsString()).endsWith("event:evicted\ndata:MAX_CONNECTIONS\n\n");
        assertThat(first.getAsyncResult(2000)).isNull();
        call(post("/api/system/account-sets/current"),Map.of("accountSetCode","FIRST"),200);
        assertThat(last.getAsyncResult(2000)).isNull();
        mvc.perform(asyncDispatch(last)).andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.status().isOk());
        session=loginAccount(account.get("code").toString());
        var stream=mvc.perform(get(API+"stream").session(session).header(HEADER,id)).andReturn();
        call(post("/api/system/logout"),Map.of(),200);
        assertThat(stream.getAsyncResult(2000)).isNull();
        session=loginAccount(account.get("code").toString());
        var signals=context.getBean("refreshSignals");
        TenantContext.setTenant(account);
        try {
            Runnable check=()->{};
            for(int i=0;i<64;i++)
                org.springframework.test.util.ReflectionTestUtils.invokeMethod(signals,"open",UUID.randomUUID(),"test",check);
            assertThatThrownBy(()->org.springframework.test.util.ReflectionTestUtils.invokeMethod(signals,"open",UUID.randomUUID(),"test",check))
                .isInstanceOf(org.springframework.web.server.ResponseStatusException.class).hasMessageContaining("429");
        } finally {
            context.publishEvent(new TenantContext.Revoked(id,null,null));
            TenantContext.clear();
        }
    }
}
