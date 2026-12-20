package com.jdy.erp;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.jdy.erp.inventory.application.OpeningStockService;
import com.jdy.erp.reports.api.ReportQueryController;
import com.jdy.erp.reports.api.DocumentOutputController;
import com.jdy.erp.sales.application.SalesOrderAppService;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import static java.math.BigDecimal.*;
import com.jdy.erp.shared.api.ResponseStatusExceptionHandler;
import com.jdy.erp.shared.application.NumberingService;
import com.jdy.erp.system.api.AccountSetController;
import com.jdy.erp.system.application.AccountSetManagementService;
import com.jdy.erp.system.application.AccountSetManagementService.AccountSetCreateRequest;
import com.jdy.erp.system.security.CurrentSessionService;
import com.jdy.erp.system.security.PasswordHashService;
import com.jdy.erp.system.tenant.TenantContext;
import java.time.YearMonth;
import java.time.ZoneId;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.request.*;
import static org.assertj.core.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest(properties = "spring.datasource.url=${JDY_DB_URL}")
class AccountSetModernizationTest {
    @Autowired CurrentSessionService session;
    @Autowired AccountSetController api;
    @Autowired ReportQueryController reports;
    @Autowired DocumentOutputController output;
    @Autowired SalesOrderAppService orders;
    @Autowired @Qualifier("transactionManager") PlatformTransactionManager transactions;
    @Autowired ResponseStatusExceptionHandler errors;
    @Autowired AccountSetManagementService accounts;
    @Autowired NumberingService numbers;
    @Autowired OpeningStockService opening;
    @Autowired PasswordHashService hashes;
    @Autowired ObjectMapper json;
    @Autowired @Qualifier("platformJdbcTemplate") JdbcTemplate platform;
    @Autowired JdbcTemplate db;

    final String user = "acct_" + UUID.randomUUID();
    final List<Map<String, Object>> created = new CopyOnWriteArrayList<>();
    MockHttpSession login;
    MockMvc mvc;
    static final String ROOT = "/api/system/account-sets";

    void bind() {
        var request = new MockHttpServletRequest();
        request.setSession(login);
        RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(request));
    }

    @BeforeEach void start() {
        mvc = MockMvcBuilders.standaloneSetup(api, reports).setControllerAdvice(errors).build();
        var password = UUID.randomUUID().toString();
        platform.update("insert into sys_user(username,display_name,password_hash) values (?, '测试', ?)", user, hashes.encode(password));
        platform.update("""
            insert into sys_user_role(user_id,role_id)
            select u.id,r.id from sys_user u,sys_role r where u.username=? and r.code='ADMIN'
            """, user);
        login = new MockHttpSession();
        bind();
        session.login(user, password, "BLD-TEST");
        TenantContext.setTenant(session.currentAccountSet());
    }

    @AfterEach void finish() {
        TenantContext.clear();
        RequestContextHolder.resetRequestAttributes();
        platform.update("delete from sys_session_account_scope where user_id=(select id from sys_user where username=?)", user);
        for (var row : created) {
            for (var copy : platform.queryForList("delete from sys_account_set_backup where account_set_id=?::uuid returning backup_schema_name",
                String.class, row.get("id"))) {
                assertThat(copy).matches("bk_[a-z0-9_]+");
                platform.execute("drop schema " + copy + " cascade");
            }
            var schema = row.get("schemaName").toString();
            assertThat(schema).matches("tenant_[a-z0-9_]+");
            platform.update("delete from sys_user_account_set where account_set_id=?::uuid", row.get("id"));
            assertThat(platform.update("delete from sys_account_set where id=?::uuid and schema_name=?", row.get("id"), schema)).isOne();
            platform.execute("drop schema " + schema + " cascade");
        }
        platform.update("delete from sys_user_role where user_id=(select id from sys_user where username=?)", user);
        platform.update("delete from sys_user where username=?", user);
    }

    @SuppressWarnings("unchecked")
    Map<String, Object> create(String body) throws Exception {
        var result = accounts.createAccountSet(json.readValue(body, AccountSetCreateRequest.class));
        var row = (Map<String, Object>) result.get("accountSet");
        created.add(row);
        return row;
    }

    void enter(String code) {
        TenantContext.clear();
        session.switchAccountSet(code);
        TenantContext.setTenant(session.currentAccountSet());
        assertThat(session.currentAccountSetCode()).isEqualTo(code);
    }

    void checkBusiness() throws Exception {
        mvc.perform(get("/api/reports/sales-summary").session(login)
            .param("dateFrom", "2026-01-01").param("dateTo", "2026-01-31")).andExpect(status().isOk());
        new TransactionTemplate(transactions).executeWithoutResult(tx -> {
            tx.setRollbackOnly();
            var code = "AT" + UUID.randomUUID().toString().substring(0, 8);
            db.update("insert into md_customer(code,name,audit_status) values (?, ?, 'AUDITED')", code, code);
            db.update("""
                insert into md_product(code,name,unit,unit_id,product_category_id,is_purchase,is_sale,audit_status)
                select ?, ?, 'PCS', u.id, c.id, true, true, 'AUDITED'
                from md_unit u, md_product_category c where u.code='PCS' and c.code in ('RAW', 'YCL') order by c.code limit 1
                """, code, code);
            if (!"BLD-TEST".equals(session.currentAccountSetCode())) {
                opening.saveRows(List.of(new OpeningStockService.OpeningStockLineRequest(code, "CK-001", TEN, ONE, "")),
                    session.currentAccountSetId());
                assertThat(opening.rows()).hasSize(1);
            }
            var line = new SalesOrderAppService.SalesOrderLineRequest(null, code, "CK-001", null, null,
                TEN, ONE, ZERO, null, null, null, null);
            var order = orders.saveDraft(new SalesOrderAppService.SalesOrderDraftRequest(null, code,
                java.time.LocalDate.now().toString(), null, null, null, "CNY", List.of(line)));
            var bill = order.get("billNo").toString();
            assertThat(bill).startsWith("XSDD");
            assertThat(output.exportCsv("sales-order", bill).getBody()).contains(bill);
            assertThat(output.printHtml("sales-order", bill).getBody()).contains(bill).doesNotContain("会计期间", "业务期间");
            assertThat(output.printPdf("sales-order", bill).getBody()).startsWith("%PDF".getBytes());
        });
    }

    @Test void readyImmediatelyAndLegacySwitch() throws Exception {
        assertThat(session.currentAccountSetCode()).isEqualTo("BLD-TEST");
        assertThat(session.currentAccountSet()).containsEntry("canInitialize", false);
        checkBusiness();
        var row = create("{\"name\":\"新账套\",\"environment\":\"测试账套\"}");
        var code = row.get("code").toString();
        var period = YearMonth.now(ZoneId.of("Asia/Shanghai")).toString();
        assertThat(code).matches("[A-Z0-9]+");
        assertThat(row).containsEntry("initialized", true).containsEntry("enabled", true)
            .containsEntry("canInitialize", true).containsEntry("openingState", "OPEN")
            .containsEntry("accountingPeriod", period).containsEntry("businessPeriod", period)
            .containsEntry("attachmentPrefix", "account-sets/" + code).containsEntry("redisKeyPrefix", code)
            .containsEntry("schemaName", "tenant_" + code.toLowerCase(Locale.ROOT));
        enter(code);
        assertThat(db.queryForObject("select count(*) from document_number_sequence", Integer.class)).isEqualTo(28);
        checkBusiness();
        assertThat(opening.rows()).isEmpty();
        enter("BLD-TEST");
        checkBusiness();
    }

    @Test void parallelCreation() throws Exception {
        try (var pool = Executors.newFixedThreadPool(3)) {
            Callable<Object> task = () -> {
                bind();
                try {
                    return create("{\"name\":\"并发\"}").get("schemaName");
                } finally {
                    RequestContextHolder.resetRequestAttributes();
                }
            };
            var schemas = new HashSet<>();
            for (var future : pool.invokeAll(List.of(task, task, task))) schemas.add(future.get());
            assertThat(schemas).hasSize(3);
            for (var row : created) {
                enter(row.get("code").toString());
                assertThat(db.queryForObject("select current_schema()", String.class)).isEqualTo(row.get("schemaName"));
                assertThat(numbers.nextBillNo("salesOrder")).endsWith("000001");
            }
        }
    }

    @Test void invalidOverrides() throws Exception {
        for (var key : List.of("schemaName", "attachmentDir", "attachmentPrefix", "redisPrefix", "redisKeyPrefix",
            "accountingPeriod", "businessPeriod")) {
            mvc.perform(post(ROOT).session(login).contentType("application/json")
                .content(json.writeValueAsBytes(Map.of("name", "拒绝", key, "2026-13")))).andExpect(status().isBadRequest());
        }
    }

    @Test void restoreOpenAndRejectPublic() throws Exception {
        var path = ROOT + "/current/backups/";
        mvc.perform(post(path + "none/restore").session(login).contentType("application/json")
            .content(json.writeValueAsBytes(Map.of("expectedAccountSetId", session.currentAccountSetId()))))
            .andExpect(status().isBadRequest());
        var row = create("{\"name\":\"恢复\"}");
        enter(row.get("code").toString());
        var backup = (Map<?, ?>) api.backupCurrent().get("backup");
        numbers.nextBillNo("salesOrder");
        mvc.perform(post(path + backup.get("backupName") + "/restore").session(login).contentType("application/json")
            .content(json.writeValueAsBytes(Map.of("expectedAccountSetId", row.get("id")))))
            .andExpect(status().isOk());
        assertThat(numbers.nextBillNo("salesOrder")).endsWith("000001");
    }

    @Test void dangerousActions() throws Exception {
        var row = create("{\"name\":\"旧调用\",\"code\":\"AT-" + UUID.randomUUID() + "\"}");
        enter(row.get("code").toString());
        var id = row.get("id");
        for (var path : List.of("initialize", "inventory-activation", "backups/example/restore")) {
            var url = ROOT + "/current/" + path;
            mvc.perform(post(url).session(login)).andExpect(status().isBadRequest());
            mvc.perform(post(url).session(login).contentType("application/json")
                .content("{\"expectedAccountSetId\":\"stale\"}")).andExpect(status().isConflict());
        }
        assertThat(db.queryForObject("select count(*) from sys_operation_log where not success", Integer.class)).isEqualTo(6);
        var target = json.writeValueAsBytes(Map.of("expectedAccountSetId", id));
        platform.update("update sys_account_set set initialized=false where id=?::uuid", id);
        var url = ROOT + "/current/inventory-activation";
        mvc.perform(post(url).session(login).contentType("application/json").content(target)).andExpect(status().isConflict());
        mvc.perform(post(ROOT + "/current/initialize").session(login).contentType("application/json").content(target))
            .andExpect(status().isOk());
        mvc.perform(post(url).session(login).contentType("application/json").content(target)).andExpect(status().isOk());
        mvc.perform(post(ROOT + "/current/backups/example/restore").session(login).contentType("application/json")
            .content(target)).andExpect(status().isConflict());
        platform.update("update sys_account_set set initialized=false where id=?::uuid", id);
        assertThat(session.currentAccountSet().get("cannotInitializeReason").toString()).contains("历史异常");
        assertThat(accounts.managedAccountSets()).anySatisfy(account ->
            assertThat(account).containsEntry("id", id).containsEntry("canInitialize", false).containsEntry("openingState", "LOCKED"));
    }
}
