package com.bld.erp;

import com.bld.erp.system.api.UserManagementController;
import java.util.*;
import java.math.BigDecimal;
import java.time.LocalDate;
import com.bld.erp.system.tenant.*;
import com.bld.erp.system.security.*;
import com.bld.erp.system.application.list.StubListSeedRowsProvider;
import com.bld.erp.finance.application.CashTransferAppService;
import com.bld.erp.sales.application.*;
import com.bld.erp.production.application.ProductionTaskAppService;
import com.bld.erp.production.application.ProductionTaskAppService.*;
import com.bld.erp.outsourcing.application.OutsourcingDocumentAppService;
import com.bld.erp.inventory.application.*;
import com.bld.erp.shared.application.*;
import com.zaxxer.hikari.HikariDataSource;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.actuate.health.Status;
import org.springframework.boot.actuate.jdbc.DataSourceHealthIndicator;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.web.context.request.*;
import static org.assertj.core.api.Assertions.*;

@SpringBootTest(properties={"spring.session.store-type=none","spring.flyway.enabled=false"})
class DbPerTenantIsolationTest {
    @org.springframework.test.context.DynamicPropertySource
    static void isolatedDatabase(org.springframework.test.context.DynamicPropertyRegistry registry) {
        NativeFixture.requirePlatform();
        registry.add("spring.datasource.url", () -> System.getenv("BLD_DB_URL"));
    }

    @Autowired com.bld.erp.system.application.AccountSetInitializationService initialization;
    @Autowired PlatformJdbc platform;
    @Autowired TenantJdbc db;
    @Autowired TenantDataSourceRegistry routes;
    @Autowired TenantCredentialCipher cipher;
    @Autowired UserManagementController users;
    @Autowired AccountLifecycle lifecycle;
    @Autowired com.bld.erp.system.api.RolePermissionController roles;
    @Autowired com.bld.erp.system.application.AccountSetManagementService management;
    @Autowired DocumentLockService locks;
    @Autowired CurrentPermissionService permissions;
    @Autowired CurrentSessionService sessions;
    @Autowired NumberingService numbers;
    @Autowired CashTransferAppService transfers;
    @Autowired OpeningStockService openings;
    @Autowired InventoryPostingService inventory;
    @Autowired OperationLogService logs;
    @Autowired ProductionTaskAppService production;
    @Autowired OutsourcingDocumentAppService outsourcing;
    @Autowired SalesOrderAppService orders;
    @Autowired SalesQuoteAppService quotes;
    @Autowired SalesOutAppService outs;
    @Autowired DeliveryNoticeAppService notices;
    @Autowired StubListSeedRowsProvider lists;
    @Autowired HikariDataSource platformPool;
    private final MockHttpServletRequest request = new MockHttpServletRequest();
    private final String token = UUID.randomUUID().toString();

    @Test void platformHealthDoesNotRequireTenantContext(
        @Autowired @Qualifier("dbHealthContributor") DataSourceHealthIndicator health,
        @Autowired @Qualifier("dataSource") javax.sql.DataSource routing
    ) {
        assertThat(health.health().getStatus()).isEqualTo(Status.UP);
        assertThatThrownBy(() -> routing.getConnection()).isInstanceOf(IllegalStateException.class);
    }

    @Test void isolation() throws Exception {
        assertThat(platformPool.getMaximumPoolSize()).isEqualTo(5);
        assertThat(platformPool.getMinimumIdle()).isZero();
        assertThatThrownBy(() -> new TenantCredentialCipher("")).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(routes::acquire).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> db.queryForObject("SELECT 1", Integer.class))
            .isInstanceOf(org.springframework.jdbc.CannotGetJdbcConnectionException.class)
            .hasRootCauseInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> new TenantResourceLocator().redisKey("test")).isInstanceOf(IllegalStateException.class);
        platform.update("""
            INSERT INTO sys_user(username,display_name,password_hash,active_session_token)
            VALUES ('tester','测试员',?,?)
            """, new PasswordHashService().encode(UUID.randomUUID().toString()), token);
        platform.update("""
            INSERT INTO sys_user_role(user_id,role_id)
            SELECT u.id,r.id FROM sys_user u,sys_role r WHERE u.username='tester' AND r.code='ADMIN'
            """);
        var session = request.getSession();
        session.setAttribute(CurrentSessionService.SESSION_USERNAME,"tester");
        session.setAttribute(CurrentSessionService.SESSION_TOKEN,token);
        session.setAttribute(CurrentSessionService.SESSION_GENERATION,0);
        RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(request));
        try (var isolated = new OwnedTenantCleanup.Scope(platform)) {
            var a = setup("a","ADMIN", isolated);
            var b = setup("BB","WAREHOUSE", isolated);
            exercise(a, true);
            exercise(b, false);
            verifyAccountRoles(a, b);
            delegation(a,b);
            expiry(a,b);
            bind(a);
            assertThat(db.queryForObject("SELECT remark FROM prod_bom WHERE code='BOM000001'",String.class)).isEqualTo("a");
            assertThat(platform.queryForObject("SELECT to_regclass('sys_operation_log') IS NULL",Boolean.class)).isTrue();
            logs.logPlatform(OperationLogCommand.success("SYSTEM","CHECK","sys_user",null,null,
                OperationLogCommand.ActorMode.SYSTEM,null,Map.of(),Map.of(),"check"));
            assertThat(platform.queryForObject("SELECT count(*) FROM sys_platform_operation_log WHERE action_code='CHECK'",Integer.class)).isOne();
            platform.update("UPDATE sys_user_account_set SET enabled=false WHERE account_set_id=?::uuid",a.get("id"));
            assertThatThrownBy(sessions::currentAccountSet).isInstanceOf(RuntimeException.class);
            assertThatThrownBy(permissions::currentRoleCode).isInstanceOf(RuntimeException.class);
            platform.update("UPDATE sys_user_account_set SET enabled=true WHERE account_set_id=?::uuid",a.get("id"));
            TenantContext.clear();
            SweepBarrier.drain(() -> {
                var disposable = NativeFixture.create(lifecycle,platform,"tester","DRAIN_TEST");
                bind(disposable);
                try (var lease = routes.acquire()) {
                    var drain = java.util.concurrent.CompletableFuture.runAsync(() -> routes.evictAndClose(disposable.get("id").toString()));
                    org.awaitility.Awaitility.await().atMost(java.time.Duration.ofSeconds(5)).until(() ->
                        platform.queryForObject("SELECT status='DRAINING' FROM sys_account_set WHERE code='DRAIN_TEST'",Boolean.class));
                    assertThat(drain.isDone()).isFalse();
                    assertThatThrownBy(routes::acquire).isInstanceOf(RuntimeException.class);
                    lease.close();
                    drain.orTimeout(10, java.util.concurrent.TimeUnit.SECONDS).join();
                    assertThat(sessions.isAuthenticated()).isFalse();
                }
                assertThatThrownBy(routes::acquire).isInstanceOf(RuntimeException.class);
                OwnedTenantCleanup.closeAll(platform, disposable.get("id").toString(),
                    new java.util.HashSet<>(List.of(disposable.get("databaseName").toString())));
                assertThat(platform.queryForObject("SELECT route_version FROM sys_account_set WHERE code='DRAIN_TEST'",
                    Long.class)).isEqualTo(((Number)disposable.get("routeVersion")).longValue()+1);
            });
            assertThat(platform.queryForObject("SELECT count(*) FROM sys_account_set WHERE code IN ('a','BB') AND enabled AND status='READY'",
                Integer.class)).isEqualTo(2);
        } finally {
            TenantContext.clear();
            RequestContextHolder.resetRequestAttributes();
        }
    }

    private static void rejected(int status, org.assertj.core.api.ThrowableAssert.ThrowingCallable call) {
        assertThatThrownBy(call).isInstanceOfSatisfying(org.springframework.web.server.ResponseStatusException.class,
            error -> assertThat(error.getStatusCode().value()).isEqualTo(status));
    }

    private void delegation(Map<String,Object> a, Map<String,Object> b) {
        var role = platform.queryForObject("INSERT INTO sys_role(code,name) VALUES ('DELEGATE','代理') RETURNING id",UUID.class);
        for (var code : List.of("system.role_permission.manage","system.account_set.manage"))
            platform.update("INSERT INTO sys_permission(role_id,permission_code) VALUES (?,?)",role,code);
        var key=UUID.randomUUID().toString();
        var actor=platform.queryForObject("""
            INSERT INTO sys_user(username,display_name,password_hash,active_session_token)
            VALUES ('delegate','代理','{disabled}',?) RETURNING id
            """,UUID.class,key);
        platform.update("INSERT INTO sys_user_role(user_id,role_id) VALUES (?,?)",actor,role);
        platform.update("INSERT INTO sys_user_account_set(user_id,account_set_id,role_id) VALUES (?,?::uuid,?)",actor,a.get("id"),role);
        bind(a,"delegate",key);
        TenantContext.setPlatform();
        permissions.requirePermission("system.role_permission.manage");
        permissions.requirePermission("system.account_set.manage");
        var elevated=new UserManagementController.UserRequest("delegate","代理","ADMIN",null,true,null,null,null);
        rejected(403,()->users.updateUser("delegate",elevated));
        rejected(403,()->users.updateUser("clerk",elevated));
        rejected(403,()->users.saveUserAccountSets("delegate",new UserManagementController.AccountSetGrantRequest(List.of("BB"),"BB",null)));
        for (var code : List.of("DELEGATE","ADMIN"))
            rejected(403,()->roles.saveRolePermissions(code,new com.bld.erp.system.api.RolePermissionController.RolePermissionRequest(List.of())));
        rejected(403,()->roles.createRole(new com.bld.erp.system.api.RolePermissionController.RoleCreateRequest(
            "BIGGER","超限",List.of("inventory.stock.view"))));
        var limited=platform.queryForObject("""
            INSERT INTO sys_user(username,display_name,password_hash) VALUES ('limited','受限','{disabled}') RETURNING id
            """,UUID.class);
        platform.update("INSERT INTO sys_user_role(user_id,role_id) VALUES (?,?)",limited,role);
        rejected(403,()->users.updateUser("limited",elevated));
        var admin=platform.queryForObject("SELECT id::text FROM sys_role WHERE code='ADMIN'",String.class);
        rejected(403,()->users.saveUserAccountSets("limited",new UserManagementController.AccountSetGrantRequest(
            List.of("a"),"a",Map.of("a",admin))));
        rejected(403,()->users.saveUserAccountSets("limited",new UserManagementController.AccountSetGrantRequest(
            List.of("BB"),"BB",Map.of("BB",role.toString()))));
        platform.update("""
            INSERT INTO sys_user_account_set(user_id,account_set_id,role_id)
            SELECT ?,?::uuid,id FROM sys_role WHERE code='WAREHOUSE'
            """,actor,b.get("id"));
        assertThat(sessions.availableAccountSets()).extracting(row->row.get("code")).containsExactly("a");
        var delegated = users.managedUsers();
        assertThat(delegated.get("accountSets").toString()).doesNotContain("code=b");
        assertThat(delegated.get("users").toString()).doesNotContain("accountSetCode=b");
        rejected(403,management::managedAccountSets);
        rejected(403,()->sessions.switchAccountSet("BB"));
        rejected(403,()->lifecycle.takeover(actor));
        rejected(403,()->lifecycle.create(actor,key,"EVIL","EVIL","TEST","2026-01","2026-01"));
        var target=UUID.fromString(b.get("id").toString());
        for (var action : List.of("BACKUP","RESTORE","ARCHIVE","DELETE"))
            rejected(403,()->lifecycle.maintain(actor,key,target,action,null));
        for (boolean enabled : List.of(true,false))
            rejected(403,()->management.setEnabled("BB",enabled,""));
    }

    private void assertExpired(jakarta.servlet.http.HttpSession original) {
        // A failed request invalidates its HTTP session. Replay independent copies on both paths.
        for (var action : List.of("business","switch")) {
            var copy=new org.springframework.mock.web.MockHttpSession();
            Collections.list(original.getAttributeNames()).forEach(name -> copy.setAttribute(name,original.getAttribute(name)));
            request.setSession(copy);
            if (action.equals("switch")) rejected(401,()->sessions.switchAccountSet("a"));
            else rejected(401,()->locks.acquire("salesOrder","OLD"));
        }
    }

    private final String clerkPassword=UUID.randomUUID().toString();

    private void loginClerk(Map<String,Object> account) {
        request.setSession(null);
        TenantContext.setPlatform();
        sessions.login("clerk",clerkPassword,account.get("code").toString());
        TenantContext.setTenant(sessions.currentAccountSet());
    }

    private void expiry(Map<String,Object> a, Map<String,Object> b) {
        var clerk=platform.queryForObject("SELECT active_session_token FROM sys_user WHERE username='clerk'",String.class);
        bind(a,"clerk",clerk);
        locks.acquire("salesOrder","OLD");
        var generation=sessions.currentSessionGeneration();
        var old=request.getSession();
        request.setSession(null);
        bind(a);
        var finance=platform.queryForObject("SELECT id::text FROM sys_role WHERE code='FINANCE'",String.class);
        users.saveUserAccountSets("clerk",new UserManagementController.AccountSetGrantRequest(List.of("a","BB"),"a",Map.of("a",finance)));
        assertThat(locks.status("salesOrder","OLD")).containsEntry("locked",false);
        assertExpired(old);
        loginClerk(a);
        assertThat(sessions.currentSessionGeneration()).isGreaterThan(generation);
        old=request.getSession();
        request.setSession(null);
        bind(a);
        users.saveUserAccountSets("clerk",new UserManagementController.AccountSetGrantRequest(List.of("BB"),"BB",null));
        users.saveUserAccountSets("clerk",new UserManagementController.AccountSetGrantRequest(List.of("a","BB"),"a",null));
        assertExpired(old);
        bind(a);
        var stale=request.getSession().getAttribute(CurrentSessionService.SESSION_ACCOUNT_SET_SCOPE_TOKEN);
        sessions.switchAccountSet("BB");
        request.getSession().setAttribute(CurrentSessionService.SESSION_ACCOUNT_SET_SCOPE_TOKEN,stale);
        assertExpired(request.getSession());
        bind(a);
        request.getSession().setAttribute(CurrentSessionService.ROUTE_VERSION,-1L);
        assertExpired(request.getSession());
        bind(b);
        old=request.getSession();
        request.setSession(null);
        bind(a);
        platform.update("""
            UPDATE sys_user_account_set SET role_id=(SELECT id FROM sys_role WHERE code='ADMIN')
            WHERE account_set_id=?::uuid AND user_id=(SELECT id FROM sys_user WHERE username='tester')
            """,b.get("id"));
        management.setEnabled("BB",false,"test");
        var snapshot=platform.queryForObject("SELECT jsonb_agg(to_jsonb(g) ORDER BY id)::text FROM sys_user_account_set g WHERE account_set_id=?::uuid",String.class,b.get("id"));
        for (var state:List.of("ARCHIVED","DISABLED")) {
            platform.update("UPDATE sys_account_set SET status=? WHERE code='BB'",state);
            users.saveUserAccountSets("clerk",new UserManagementController.AccountSetGrantRequest(List.of("a"),"a",null));
            assertThat(platform.queryForObject("SELECT jsonb_agg(to_jsonb(g) ORDER BY id)::text FROM sys_user_account_set g WHERE account_set_id=?::uuid",String.class,b.get("id"))).isEqualTo(snapshot);
        }
        management.setEnabled("BB",true,"test");
        assertExpired(old);
    }

    private void verifyAccountRoles(Map<String,Object> a, Map<String,Object> b) {
        bind(a);
        var warehouse = platform.queryForObject("SELECT id::text FROM sys_role WHERE code='WAREHOUSE'", String.class);
        var finance = platform.queryForObject("SELECT id::text FROM sys_role WHERE code='FINANCE'", String.class);
        var clerkToken = UUID.randomUUID().toString();
        platform.update("""
            INSERT INTO sys_user(username,display_name,password_hash,active_session_token)
            VALUES ('clerk','仓管',?,?)
            """, new PasswordHashService().encode(clerkPassword), clerkToken);
        platform.update("INSERT INTO sys_user_role(user_id,role_id) SELECT id,?::uuid FROM sys_user WHERE username='clerk'", warehouse);
        users.saveUserAccountSets("clerk", new UserManagementController.AccountSetGrantRequest(
            List.of("a", "BB"), "a", Map.of("a", warehouse, "BB", finance)));
        users.saveUserAccountSets("clerk", new UserManagementController.AccountSetGrantRequest(
            List.of("a", "BB"), "a", null));
        assertThatThrownBy(() -> users.saveUserAccountSets("clerk", new UserManagementController.AccountSetGrantRequest(
            List.of("a","BB"), "a", Map.of("BB", UUID.randomUUID().toString()))))
            .isInstanceOfSatisfying(org.springframework.web.server.ResponseStatusException.class,
                error -> assertThat(error.getStatusCode().value()).isEqualTo(400));
        // Grant changes invalidate the original token even with a newly bound scope.
        rejected(401,()->bind(a, "clerk", clerkToken));
        loginClerk(a);
        assertThat(request.getSession().getAttribute(CurrentSessionService.SESSION_TOKEN)).isNotEqualTo(clerkToken);
        permissions.requirePermission("inventory.stock.view");
        sessions.switchAccountSet(b.get("code").toString());
        TenantContext.setTenant(sessions.currentAccountSet());
        assertThatThrownBy(() -> permissions.requirePermission("inventory.stock.view"))
            .isInstanceOfSatisfying(org.springframework.web.server.ResponseStatusException.class,
                error -> assertThat(error.getStatusCode().value()).isEqualTo(403));
    }

    private Map<String,Object> setup(String code,String role, OwnedTenantCleanup.Scope isolated) {
        String suffix = code.substring(0,1).toLowerCase(Locale.ROOT);
        String name = "erp_t_"+suffix.repeat(32);
        String secret = System.getenv("DBPT_"+suffix.toUpperCase(Locale.ROOT));
        var raw = new TenantJdbc(new DriverManagerDataSource(NativeFixture.tenantUrl(name),name+"_rt",secret));
        UUID id = UUID.randomUUID(), database = UUID.randomUUID();
        platform.update("""
            INSERT INTO sys_account_set(id,code,name,database_name,database_id,status,attachment_prefix,redis_key_prefix)
            VALUES (?,?,?,?,?,'READY',?,?)
            """,id,code,code,name,database,code,code);
        isolated.register(id);
        platform.update("""
            INSERT INTO sys_account_set_db_credential(account_set_id,database_id,runtime_username,password_ciphertext,key_version)
            VALUES (?,?,?,?,1)
            """,id,database,name+"_rt",cipher.encrypt(secret,database.toString()));
        platform.update("""
            INSERT INTO sys_user_account_set(user_id,account_set_id,role_id)
            SELECT u.id,?,r.id FROM sys_user u,sys_role r WHERE u.username='tester' AND r.code=?
            """,id,role);
        raw.update("INSERT INTO tenant_runtime_state(database_id,account_set_id,account_set_code,initialized) VALUES (?,?,?,TRUE)",
            UUID.randomUUID(),id,code);
        var row = platform.queryForMap(AccountSetView.SELECT+" FROM sys_account_set a WHERE id=?",id);
        TenantContext.setTenant(row);
        assertThatThrownBy(routes::acquire).isInstanceOf(IllegalStateException.class);
        raw.update("UPDATE tenant_runtime_state SET database_id=?",database);
        for (String state: List.of("PROVISIONING","DRAINING","DISABLED")) {
            platform.update("UPDATE sys_account_set SET status=? WHERE id=?",state,id);
            assertThatThrownBy(routes::acquire).isInstanceOf(RuntimeException.class);
        }
        platform.update("UPDATE sys_account_set SET status='READY' WHERE id=?",id);
        var stale = new HashMap<>(row);
        stale.put("routeVersion", 2);
        TenantContext.setTenant(stale);
        assertThatThrownBy(routes::acquire).isInstanceOf(RuntimeException.class);
        return row;
    }

    private void bind(Map<String,Object> row) {
        bind(row, "tester", token);
    }

    private void bind(Map<String,Object> row, String username, String sessionToken) {
        request.getSession().setAttribute(CurrentSessionService.SESSION_USERNAME, username);
        request.getSession().setAttribute(CurrentSessionService.ROUTE_VERSION,row.get("routeVersion"));
        request.getSession().setAttribute(CurrentSessionService.SESSION_GENERATION,
            platform.queryForObject("SELECT session_generation FROM sys_user WHERE username=?",Integer.class,username));
        request.getSession().setAttribute(CurrentSessionService.SESSION_TOKEN, sessionToken);
        var scope=UUID.randomUUID();
        platform.update("""
            INSERT INTO sys_session_account_scope(session_token,user_id,account_set_id,scope_token)
            SELECT ?::uuid,id,?::uuid,? FROM sys_user WHERE username=?
            ON CONFLICT(session_token) DO UPDATE SET account_set_id=excluded.account_set_id,scope_token=excluded.scope_token
            """,sessionToken,row.get("id"),scope,username);
        request.getSession().setAttribute(CurrentSessionService.SESSION_ACCOUNT_SET_SCOPE_TOKEN,scope.toString());
        request.getSession().setAttribute(CurrentSessionService.SESSION_ACCOUNT_SET_ID,row.get("id"));
        TenantContext.setTenant(sessions.currentAccountSet());
    }

    private void exercise(Map<String,Object> row,boolean admin) {
        bind(row);
        String code = row.get("code").toString();
        try (var lease = routes.acquire()) {
            assertThat(lease.maximumPoolSize()).isEqualTo(4);
            assertThat(lease.minimumIdle()).isZero();
        }
        assertThat(permissions.currentRoleCode()).isEqualTo(admin?"ADMIN":"WAREHOUSE");
        assertThat(permissions.hasPermission("system.account_set.manage")).isEqualTo(admin);
        assertThat(db.queryForObject("SELECT current_database()",String.class)).isEqualTo(row.get("databaseName"));
        assertThat(db.queryForObject("SELECT to_regclass('sys_platform_operation_log') IS NULL",Boolean.class)).isTrue();
        for (var table : ArchitectureTest.RETIRED) {
            assertThat(db.queryForObject("SELECT to_regclass(?) IS NULL",Boolean.class,table)).isTrue();
            assertThat(platform.queryForObject("SELECT to_regclass(?) IS NULL",Boolean.class,table)).isTrue();
        }
        assertThat(db.queryForObject("SELECT count(*) FROM inv_stock_balance",Integer.class)).isZero();
        db.update("UPDATE md_product SET is_produce=true,is_subcontract=true,default_warehouse_id=w.id,default_warehouse_code=w.code FROM md_warehouse w WHERE md_product.code='CP-001' AND w.code='CK-001'");
        var component = new BomLineRequest("PJ-014",BigDecimal.ONE,BigDecimal.ONE,BigDecimal.ONE,null,
            null,"CK-001",BigDecimal.ZERO,BigDecimal.ZERO,null);
        var bom = production.saveBom(new BomRequest(null,null,null,"CP-001",BigDecimal.ONE,null,code,List.of(component)));
        var bomId = bom.get("id").toString();
        var audited = production.auditBom(bomId,new BomAuditRequest(bom.get("revision").toString(),false,null,null));
        production.reverseBom(bomId,audited.get("revision").toString());
        assertThat(lists.seedRows("bom-list","",10).toString()).contains("updatedBy=测试员");
        outsourcing.saveWorkOrder(new OutsourcingDocumentAppService.WorkOrderRequest(null,"GYS-001","CP-001",
            BigDecimal.ONE,null,code,null,null,null,"VENDOR_SUPPLIED"));
        String work = db.queryForObject("SELECT bill_no FROM outsourcing_work_order",String.class);
        outsourcing.auditWorkOrder(work,0L);
        outsourcing.reverseWorkOrder(work,1L);
        assertThat(db.queryForObject("SELECT remark FROM outsourcing_work_order WHERE status='DRAFT'",String.class)).isEqualTo(code);
        for (var table : List.of("sales_quote","sales_order","sales_out","delivery_notice")) {
            boolean quote = table.equals("sales_quote");
            db.update("INSERT INTO "+table+"(bill_no,customer_id,bill_date,created_by_name"+(quote?",valid_until":"")+
                ") SELECT 'S1',id,current_date,?"+(quote?",current_date":"")+" FROM md_customer LIMIT 1","姓名"+code);
        }
        for (var result : List.of(quotes.detail("S1"),orders.detail("S1"),outs.detail("S1"),notices.detail("S1"))) {
            assertThat(result.toString()).contains("createdByName=姓名"+code);
        }
        String warehouse = db.queryForObject("SELECT code FROM md_warehouse WHERE enabled LIMIT 1",String.class);
        var bill = UUID.randomUUID();
        var line = UUID.randomUUID();
        for (int sign: List.of(1,-1)) {
            inventory.post(InventoryPostingCommand.test("CP-001",warehouse,BigDecimal.valueOf(sign),
                "TEST","TEST",bill,line,"X1",LocalDate.now(),sign==1?InventoryPostingCommand.PostingAction.AUDIT:InventoryPostingCommand.PostingAction.REVERSE));
        }
        assertThat(db.queryForObject("SELECT qty_on_hand FROM inv_stock_balance",BigDecimal.class)).isZero();
        assertThat(db.queryForObject("SELECT count(*) FROM inv_stock_txn",Integer.class)).isEqualTo(2);
        openings.saveRows(List.of(new OpeningStockService.OpeningStockLineRequest(
            "CP-001",warehouse,BigDecimal.ONE,BigDecimal.ONE,"test")),row.get("id").toString());
        assertThat(db.queryForObject("SELECT updated_by_name FROM inv_stock_opening",String.class)).isEqualTo("测试员");
        String no = numbers.nextBillNo("cashTransfer");
        assertThat(no).endsWith("000001");
        db.update("INSERT INTO md_financial_account(code,name,account_type,audit_status) VALUES ('F1','one','CASH','AUDITED'),('F2','two','CASH','AUDITED')");
        db.update("""
            INSERT INTO cash_transfer(bill_no,bill_date,source_account_id,target_account_id,currency,amount)
            SELECT ?,current_date,a.id,b.id,'CNY',10 FROM md_financial_account a,md_financial_account b
            WHERE a.code='F1' AND b.code='F2'
            """,no);
        transfers.audit(no, com.fasterxml.jackson.databind.node.IntNode.valueOf(0));
        transfers.reverse(no, com.fasterxml.jackson.databind.node.IntNode.valueOf(1));
        assertThat(db.queryForList("SELECT sum(amount_delta) FROM cash_transfer_fact GROUP BY account_id",BigDecimal.class))
            .hasSize(2).allMatch(value -> value.signum()==0);
        if (admin) {
            for (int sign : List.of(1,-1)) {
                inventory.post(InventoryPostingCommand.document("CP-001",warehouse,BigDecimal.valueOf(sign),
                    sign==1?"OTHER_STOCK_IN":"OTHER_STOCK_IN_REVERSE","OTHER_STOCK_IN",bill,line,"X2",LocalDate.now(),
                    sign==1?InventoryPostingCommand.PostingAction.AUDIT:InventoryPostingCommand.PostingAction.REVERSE));
            }
            assertThat(db.queryForObject("SELECT qty_on_hand FROM inv_stock_balance",BigDecimal.class)).isEqualByComparingTo(BigDecimal.ONE);
            assertThat(platform.queryForObject("SELECT inventory_opening_locked FROM sys_account_set WHERE code='a'",Boolean.class)).isTrue();
        } else {
            db.update("UPDATE document_number_sequence SET prefix='KEEP' WHERE document_type='cashTransfer'");
            initialization.initializeCurrentAccountSet(true,row.get("id").toString());
            assertThat(db.queryForObject("SELECT prefix FROM document_number_sequence WHERE document_type='cashTransfer'",String.class)).isEqualTo("KEEP");
            assertThat(db.queryForObject("SELECT count(*) FROM cash_transfer_fact",Integer.class)).isZero();
            assertThat(db.queryForObject("SELECT count(*) FROM cash_transfer",Integer.class)).isZero();
            assertThat(platform.queryForObject("SELECT initialized FROM sys_account_set WHERE code='BB'",Boolean.class)).isTrue();
        }
        assertThat(db.queryForObject("SELECT count(*) FROM sys_operation_log WHERE account_set_code=?",Integer.class,code)).isGreaterThanOrEqualTo(2);
    }
}
