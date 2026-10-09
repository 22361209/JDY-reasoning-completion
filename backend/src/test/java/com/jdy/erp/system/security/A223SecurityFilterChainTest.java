package com.jdy.erp.system.security;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.request;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import com.jdy.erp.config.SecurityConfig;
import com.jdy.erp.shared.api.DocumentLockGuardInterceptor;
import com.jdy.erp.shared.api.ResponseStatusExceptionHandler;
import com.jdy.erp.shared.application.DocumentLockService;
import com.jdy.erp.shared.application.DocumentPermissionPolicy;
import com.jdy.erp.shared.application.OperationActorProvider;
import com.jdy.erp.shared.application.OperationLogFailureService;
import com.jdy.erp.shared.application.OperationLogService;
import com.jdy.erp.system.api.SystemShellController;
import com.jdy.erp.system.api.RegressionFixtureController;
import com.jdy.erp.system.tenant.TenantContext;
import com.jdy.erp.system.tenant.TenantContextInterceptor;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.mock.web.MockServletContext;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.test.context.support.TestPropertySourceUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.SimpleTransactionStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.support.AnnotationConfigWebApplicationContext;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.web.servlet.config.annotation.EnableWebMvc;

/**
 * Offline real SecurityFilterChain + MVC + CurrentSessionService boundary tests.
 * Only database/transaction, password hashing, and external effects use test doubles.
 * No database, Redis, credentials, HTTP server, or application runtime is started.
 */
class A223SecurityFilterChainTest {
    private AnnotationConfigWebApplicationContext context;
    private Fixture fixture;
    private MockMvc mvc;

    @AfterEach
    void close() {
        RequestContextHolder.resetRequestAttributes();
        TenantContext.clear();
        if (context != null) {
            context.close();
        }
    }

    @Test
    void loginSessionAndLogoutWorkWithDevelopmentBypassDisabled() throws Exception {
        start(false, "production");
        var result = mvc.perform(post("/api/system/login")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"username\":\"a223-user\",\"password\":\"fixture-password\",\"accountSetCode\":\"A223\"}"))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.authenticated").value(true)).andReturn();
        var session = (MockHttpSession) result.getRequest().getSession(false);
        assertThat(session).isNotNull();
        assertThat(session.getAttribute(CurrentSessionService.SESSION_TOKEN)).isEqualTo(fixture.activeToken);
        assertThat(session.getAttribute("SPRING_SECURITY_CONTEXT")).isNull();
        fixture.permissions.add("a223.read");
        mvc.perform(get("/api/a223/read").session(session)).andExpect(status().isOk());
        mvc.perform(post("/api/system/logout").session(session))
            .andExpect(status().isOk()).andExpect(jsonPath("$.ok").value(true));
        assertThat(session.isInvalid()).isTrue();
        assertThat(fixture.activeToken).isNull();
        mvc.perform(get("/api/a223/read")).andExpect(status().isUnauthorized());
    }

    @Test
    void invalidLoginAndExistingSharedAdminGuardKeepTheirOwnResponses() throws Exception {
        start(false, "production");
        mvc.perform(post("/api/system/login").contentType(MediaType.APPLICATION_JSON)
                .content("{\"username\":\"unknown\",\"password\":\"invalid\",\"accountSetCode\":\"A223\"}"))
            .andExpect(status().isUnauthorized()).andExpect(jsonPath("$.message").value("用户不存在或已停用"));
        doThrow(new ResponseStatusException(HttpStatus.LOCKED, "existing login guard"))
            .when(fixture.loginGuard).rejectSharedAdminSessionReplacement(anyString(), any());
        mvc.perform(post("/api/system/login").contentType(MediaType.APPLICATION_JSON)
                .content("{\"username\":\"a223-user\",\"password\":\"fixture-password\",\"accountSetCode\":\"A223\"}"))
            .andExpect(status().isLocked()).andExpect(jsonPath("$.message").value("existing login guard"));
    }

    @Test
    void anonymousReadAndLogoutPublicRoutesRemainReachableWithoutCreatingSession() throws Exception {
        start(false, "production");
        mvc.perform(get("/api/system/session")).andExpect(status().isOk())
            .andExpect(jsonPath("$.authenticated").value(false));
        mvc.perform(get("/api/system/account-sets")).andExpect(status().isOk())
            .andExpect(jsonPath("$.accountSets[0].code").value("A223"))
            .andExpect(jsonPath("$.accountSets[0].databaseName").doesNotExist());
        var result = mvc.perform(post("/api/system/logout")).andExpect(status().isOk()).andReturn();
        assertThat(result.getRequest().getSession(false)).isNull();
    }

    @Test
    void publicRegressionFenceStillRequiresItsExistingControlAuthorization() throws Exception {
        start(false, "production");
        doThrow(new ResponseStatusException(HttpStatus.FORBIDDEN, "existing fence guard"))
            .when(fixture.loginGuard).requireFixtureControl(any(), eq(false),
                eq("r_a223_0123456789ab"), eq(Fixture.USER_ID), eq(7L));
        mvc.perform(post("/api/system/regression-request-fence").contentType(MediaType.APPLICATION_JSON)
                .content("{\"action\":\"OPEN\",\"userId\":\"" + Fixture.USER_ID
                    + "\",\"username\":\"r_a223_0123456789ab\",\"generation\":7}"))
            .andExpect(status().isForbidden()).andExpect(jsonPath("$.message").value("existing fence guard"));
    }

    @ParameterizedTest
    @CsvSource({
        "GET,/api/a223/read", "POST,/api/a223/write", "GET,/api/unknown",
        "GET,/api/system/login", "PUT,/api/system/logout", "POST,/api/system/session",
        "POST,/api/system/account-sets", "HEAD,/api/system/session",
        "GET,/api/system/session/child", "POST,/api/system/login/child",
        "GET,/actuator/info", "POST,/actuator/health"
    })
    void anonymousRequestsFailClosedOutsideExactPublicMethodAndPath(String method, String path) throws Exception {
        start(false, "production");
        var result = mvc.perform(request(HttpMethod.valueOf(method), path))
            .andExpect(status().isUnauthorized()).andReturn();
        assertThat(result.getRequest().getSession(false)).isNull();
        assertThat(fixture.controllerCalls).isZero();
    }

    @Test
    void livePermissionChangesAndTenantGuardStillApplyAfterChainAuthentication() throws Exception {
        start(false, "production");
        var session = fixture.authenticatedSession();
        mvc.perform(get("/api/a223/read").session(session)).andExpect(status().isForbidden());
        fixture.permissions.add("a223.read");
        mvc.perform(get("/api/a223/read").session(session)).andExpect(status().isOk());
        assertThat(fixture.controllerCalls).isEqualTo(1);
        fixture.permissions.clear();
        mvc.perform(get("/api/a223/read").session(session)).andExpect(status().isForbidden());
        mvc.perform(post("/api/a223/write").session(session)).andExpect(status().isForbidden());
        assertThat(fixture.controllerCalls).isEqualTo(1);
        assertThat(TenantContext.current()).isEmpty();
    }

    @Test
    void anAuthenticatedWriteStillRunsDocumentLockGuard() throws Exception {
        start(false, "production");
        fixture.permissions.add("a223.write");
        doThrow(new ResponseStatusException(HttpStatus.LOCKED, "existing document lock"))
            .when(fixture.locks).assertWritable("salesOrder", "A223");
        mvc.perform(post("/api/sales-orders/A223/audit").session(fixture.authenticatedSession()))
            .andExpect(status().isLocked());
        assertThat(fixture.controllerCalls).isZero();
    }

    @ParameterizedTest
    @ValueSource(strings = {"missing-token", "replaced-token", "revoked-generation", "disabled-user"})
    void staleOrIncompleteSessionDoesNotBecomeAuthenticated(String invalidity) throws Exception {
        start(false, "production");
        var session = fixture.authenticatedSession();
        switch (invalidity) {
            case "missing-token" -> session.removeAttribute(CurrentSessionService.SESSION_TOKEN);
            case "replaced-token" -> fixture.activeToken = UUID.randomUUID().toString();
            case "revoked-generation" -> fixture.generation++;
            case "disabled-user" -> fixture.enabled = false;
            default -> throw new AssertionError(invalidity);
        }
        mvc.perform(get("/api/a223/read").session(session)).andExpect(status().isUnauthorized());
        assertThat(session.isInvalid()).isTrue();
        assertThat(fixture.controllerCalls).isZero();
    }

    @Test
    void enablingDevelopmentBypassDoesNotBypassMvcSessionAndPermissionGuards() throws Exception {
        start(true, "dev");
        mvc.perform(get("/api/a223/read")).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/a223/read").session(fixture.authenticatedSession()))
            .andExpect(status().isForbidden());
    }

    @ParameterizedTest
    @CsvSource({"prod", "production", "prod;dev", "test;production"})
    void productionProfilesRejectTheDevelopmentBypassAtStartup(String profiles) {
        assertThatThrownBy(() -> start(true, profiles.split(";")))
            .hasRootCauseInstanceOf(IllegalStateException.class)
            .hasStackTraceContaining("jdy.security.dev-open-api must be false in a production profile");
    }

    @Test
    void omittedDevelopmentSwitchDefaultsClosed() throws Exception {
        start(null, "production");
        assertThat(context.getBean(SecurityConfig.SecurityProperties.class).devOpenApi()).isFalse();
        mvc.perform(get("/api/a223/read")).andExpect(status().isUnauthorized());
    }

    private void start(Boolean devOpenApi, String... profiles) {
        context = new AnnotationConfigWebApplicationContext();
        context.setServletContext(new MockServletContext());
        context.getEnvironment().setActiveProfiles(profiles);
        if (devOpenApi != null) {
            TestPropertySourceUtils.addInlinedPropertiesToEnvironment(context, "jdy.security.dev-open-api=" + devOpenApi);
        }
        context.register(WebConfiguration.class);
        context.refresh();
        fixture = context.getBean(Fixture.class);
        // No RequestContextFilter is installed; authorization must bind its actual request.
        mvc = MockMvcBuilders.webAppContextSetup(context).apply(springSecurity()).build();
    }

    @Configuration
    @EnableWebMvc
    @EnableWebSecurity
    @Import({SecurityConfig.class, PermissionWebConfig.class})
    static class WebConfiguration {
        @Bean Fixture fixture() { return new Fixture(); }
        @Bean CurrentSessionService currentSessionService(Fixture f) { return f.sessions; }
        @Bean SystemShellController shell(Fixture f) {
            return new SystemShellController(f.jdbc, f.sessions, f.passwordPolicy);
        }
        @Bean RegressionFixtureController regressionFence(Fixture f) {
            return new RegressionFixtureController(f.jdbc, f.tracker, f.loginGuard);
        }
        @Bean TestController testController(Fixture f) { return new TestController(f); }
        @Bean SessionAuthInterceptor sessionInterceptor(Fixture f) {
            return new SessionAuthInterceptor(f.sessions, new OperationActorProvider(f.jdbc), f.tracker);
        }
        @Bean TenantContextInterceptor tenantInterceptor(Fixture f) {
            return new TenantContextInterceptor(f.sessions);
        }
        @Bean PermissionGuardInterceptor permissionInterceptor(Fixture f) {
            return new PermissionGuardInterceptor(new CurrentPermissionService(f.jdbc, f.sessions),
                mock(DocumentPermissionPolicy.class), f.failures);
        }
        @Bean DocumentLockGuardInterceptor lockInterceptor(Fixture f) {
            return new DocumentLockGuardInterceptor(f.locks);
        }
        @Bean ResponseStatusExceptionHandler exceptionHandler(Fixture f) {
            return new ResponseStatusExceptionHandler(f.failures, f.sessions);
        }
    }

    @RestController
    static class TestController {
        private final Fixture fixture;
        TestController(Fixture fixture) { this.fixture = fixture; }
        @GetMapping("/api/a223/read")
        @RequirePermission("a223.read")
        Map<String, Object> read() {
            assertThat(TenantContext.requireTenant().accountSetId()).isEqualTo(Fixture.ACCOUNT_ID);
            fixture.controllerCalls++;
            return Map.of("ok", true);
        }
        @PostMapping({"/api/a223/write", "/api/sales-orders/A223/audit"})
        @RequirePermission("a223.write")
        Map<String, Object> write() {
            fixture.controllerCalls++;
            return Map.of("ok", true);
        }
    }

    static class Fixture {
        static final String USER_ID = "a2230000-0000-0000-0000-000000000001";
        static final String ACCOUNT_ID = "a2230000-0000-0000-0000-000000000002";
        final Set<String> permissions = new HashSet<>();
        String activeToken = UUID.randomUUID().toString();
        int generation = 7;
        boolean enabled = true;
        int controllerCalls;
        final RegressionActiveRequestTracker tracker = new RegressionActiveRequestTracker();
        final RegressionSharedAdminLoginGuard loginGuard = mock(RegressionSharedAdminLoginGuard.class);
        final DocumentLockService locks = mock(DocumentLockService.class);
        final OperationLogFailureService failures = mock(OperationLogFailureService.class);
        final PasswordPolicy passwordPolicy = mock(PasswordPolicy.class);
        final JdbcTemplate jdbc = mock(JdbcTemplate.class, invocation -> {
            var name = invocation.getMethod().getName();
            if (name.equals("toString")) { return "A223 offline JDBC fixture"; }
            var args = invocation.getArguments();
            var sql = (String) args[0];
            if (name.equals("queryForList")) {
                if (args.length > 1 && args[1] == Integer.class) {
                    if (sql.contains("SELECT session_generation")) { return enabled ? List.of(generation) : List.of(); }
                    if (sql.contains("FROM sys_user_role")) { return List.of(0); }
                    if (sql.contains("FROM sys_user_account_set")) { return List.of(1); }
                }
                if (args.length > 1 && args[1] == String.class) {
                    if (sql.contains("SELECT active_session_token")) { return activeToken == null ? List.of() : List.of(activeToken); }
                    if (sql.contains("SELECT setting_value")) {
                        return "security.repeated_login_policy".equals(args[2]) ? List.of("SINGLE_ACTIVE") : List.of("30");
                    }
                    if (sql.contains("SELECT p.permission_code")) { return List.copyOf(permissions); }
                }
                if (sql.contains("FROM sys_account_set")) { return List.of(account()); }
                if (sql.contains("FROM sys_user")) {
                    if (args.length > 1 && "unknown".equals(args[1])) { return List.of(); }
                    return List.of(user());
                }
            }
            if (name.equals("queryForObject") && sql.contains("FROM sys_permission")) {
                return permissions.contains(args[3]) ? 1 : 0;
            }
            if (name.equals("update")) {
                if (sql.contains("active_session_token = ?")) { activeToken = (String) args[1]; }
                if (sql.contains("active_session_token = NULL")) { activeToken = null; }
                return 1;
            }
            throw new AssertionError("Unexpected offline fixture SQL: " + name + " " + sql);
        });
        final CurrentSessionService sessions;

        Fixture() {
            var transactions = mock(PlatformTransactionManager.class);
            when(transactions.getTransaction(any())).thenReturn(new SimpleTransactionStatus());
            var hashes = mock(PasswordHashService.class);
            when(hashes.matches("fixture-password", "fixture-hash")).thenReturn(true);
            when(passwordPolicy.currentPolicyMap()).thenReturn(Map.of());
            sessions = new CurrentSessionService(jdbc, mock(OperationLogService.class), failures,
                transactions, tracker, loginGuard, hashes);
        }

        MockHttpSession authenticatedSession() {
            var session = new MockHttpSession();
            session.setAttribute(CurrentSessionService.SESSION_USERNAME, "a223-user");
            session.setAttribute(CurrentSessionService.SESSION_TOKEN, activeToken);
            session.setAttribute(CurrentSessionService.SESSION_GENERATION, generation);
            session.setAttribute(CurrentSessionService.SESSION_ACCOUNT_SET_ID, ACCOUNT_ID);
            return session;
        }

        Map<String, Object> user() {
            return Map.ofEntries(Map.entry("id", USER_ID), Map.entry("username", "a223-user"),
                Map.entry("displayName", "A223 offline user"), Map.entry("roleCode", "A223"),
                Map.entry("roleName", "A223"), Map.entry("passwordHash", "fixture-hash"),
                Map.entry("failedLoginCount", 0), Map.entry("sessionGeneration", generation));
        }

        Map<String, Object> account() {
            return Map.ofEntries(Map.entry("id", ACCOUNT_ID), Map.entry("code", "A223"),
                Map.entry("name", "A223 offline account"), Map.entry("environment", "TEST"),
                Map.entry("databaseName", "offline"), Map.entry("schemaName", "public"),
                Map.entry("attachmentPrefix", "offline"), Map.entry("redisKeyPrefix", "offline"),
                Map.entry("accountingPeriod", "2026-10"), Map.entry("businessPeriod", "2026-10"),
                Map.entry("enabled", true), Map.entry("initialized", true));
        }
    }
}
