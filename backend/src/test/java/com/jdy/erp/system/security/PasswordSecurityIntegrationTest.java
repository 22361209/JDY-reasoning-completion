package com.jdy.erp.system.security;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.reset;

import java.util.List;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import com.jdy.erp.system.api.UserManagementController;
import com.jdy.erp.testsupport.IsolatedAdminFixture;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;
import org.springframework.web.server.ResponseStatusException;

@SpringBootTest
class PasswordSecurityIntegrationTest {
    @Autowired @Qualifier("platformJdbcTemplate") private JdbcTemplate jdbc;
    @Autowired private CurrentSessionService sessions;
    @Autowired private UserManagementController users;
    @MockitoSpyBean private PasswordHashService passwords;
    private IsolatedAdminFixture.Identity admin;
    private IsolatedAdminFixture.Identity employee;
    private MockHttpSession adminSession;
    private String oldPolicy;
    private final String initial = "  A196!Initial密码  ";
    private final String changed = "  A196!Changed密码  ";
    private final String resetPassword = "  A196!Reset密码  ";

    @BeforeEach
    void prepareOwnedIdentities() {
        var database = jdbc.queryForObject("SELECT current_database()", String.class);
        assertThat(database).startsWith("jdy_a196_");
        oldPolicy = jdbc.queryForObject("SELECT setting_value FROM sys_setting WHERE setting_key='security.repeated_login_policy'", String.class);
        admin = IsolatedAdminFixture.create(jdbc, "a196");
        adminSession = login(admin.username(), IsolatedAdminFixture.PASSWORD);
        var username = "a196_" + UUID.randomUUID().toString().replace("-", "");
        users.createUser(new UserManagementController.UserRequest(username, "A196 password fixture", "WAREHOUSE", initial, true, List.of("BLD-TEST"), "BLD-TEST"));
        employee = new IsolatedAdminFixture.Identity(username, jdbc.queryForObject("SELECT id::text FROM sys_user WHERE username=?", String.class, username));
    }

    @AfterEach
    void cleanupOwnedIdentities() {
        reset(passwords);
        RequestContextHolder.resetRequestAttributes();
        if (employee != null) IsolatedAdminFixture.remove(jdbc, employee);
        if (admin != null) IsolatedAdminFixture.remove(jdbc, admin);
        if (oldPolicy != null) jdbc.update("UPDATE sys_setting SET setting_value=? WHERE setting_key='security.repeated_login_policy'", oldPolicy);
    }

    @ParameterizedTest
    @ValueSource(strings = {"SINGLE_ACTIVE", "ALLOW_CONCURRENT"})
    void createChangeAndResetInvalidateOldSessionsWithoutExposingCredentials(String policy) {
        policy(policy);
        var initialHash = hash();
        assertThat(passwords.matches(initial, initialHash)).isTrue();
        var first = login(employee.username(), initial);
        var second = login(employee.username(), initial);
        sessions.verifyCurrentPassword(initial);
        assertThatThrownBy(() -> sessions.verifyCurrentPassword(initial.strip())).isInstanceOf(ResponseStatusException.class);
        users.changePassword(new UserManagementController.ChangePasswordRequest(initial, changed));
        assertExpired(first);
        assertExpired(second);
        assertThat(passwords.matches(changed, hash())).isTrue();
        assertThat(hash()).isNotEqualTo(initialHash);
        assertLoginRejected(employee.username(), initial);

        var third = login(employee.username(), changed);
        var fourth = login(employee.username(), changed);
        bind(adminSession);
        users.resetPassword(employee.username(), new UserManagementController.PasswordRequest(resetPassword));
        assertExpired(third);
        assertExpired(fourth);
        assertLoginRejected(employee.username(), changed);
        login(employee.username(), resetPassword);
        sessions.verifyCurrentPassword(resetPassword);
        assertThat(passwords.matches(resetPassword, hash())).isTrue();

        for (var input : new String[]{null, "", " \t", "{noop}" + resetPassword}) assertLoginRejected(employee.username(), input);
        var logged = jdbc.queryForList("SELECT to_jsonb(l)::text FROM sys_operation_log l WHERE target_id=?::uuid", String.class, employee.id());
        for (var row : logged) assertThat(row).doesNotContain(initial, changed, resetPassword, initialHash, hash());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM sys_user_account_set WHERE user_id=?::uuid AND enabled", Integer.class, employee.id())).isEqualTo(1);
    }

    @ParameterizedTest
    @ValueSource(strings = {"SINGLE_ACTIVE", "ALLOW_CONCURRENT"})
    void resetBetweenPasswordVerificationAndLoginCommitCannotCreateAnOldCredentialSession(String policy) throws Exception {
        policy(policy);
        var verified = new CountDownLatch(1);
        var resume = new CountDownLatch(1);
        doAnswer(invocation -> {
            var matches = invocation.callRealMethod();
            if (Thread.currentThread().getName().equals("a196-racing-login")) {
                verified.countDown();
                if (!resume.await(10, TimeUnit.SECONDS)) throw new IllegalStateException("test synchronization timed out");
            }
            return matches;
        }).when(passwords).matches(eq(initial), anyString());
        try (var pool = Executors.newSingleThreadExecutor(runnable -> new Thread(runnable, "a196-racing-login"))) {
            var racing = pool.submit(() -> {
                try {
                    assertLoginRejected(employee.username(), initial);
                } finally { RequestContextHolder.resetRequestAttributes(); }
            });
            try {
                assertThat(verified.await(10, TimeUnit.SECONDS)).isTrue();
                bind(adminSession);
                users.resetPassword(employee.username(), new UserManagementController.PasswordRequest(resetPassword));
            } finally { resume.countDown(); }
            racing.get(10, TimeUnit.SECONDS);
        }
        assertThat(jdbc.queryForObject("SELECT count(*) FROM sys_session_account_scope WHERE user_id=?::uuid", Integer.class, employee.id())).isZero();
        login(employee.username(), resetPassword);
    }

    @ParameterizedTest
    @ValueSource(strings = {"SINGLE_ACTIVE", "ALLOW_CONCURRENT"})
    void resetBeforeThePasswordChangeRowLockCannotBeOverwritten(String policy) throws Exception {
        policy(policy);
        var employeeSession = login(employee.username(), initial);
        var encoded = new CountDownLatch(1);
        var resume = new CountDownLatch(1);
        doAnswer(invocation -> {
            var result = invocation.callRealMethod();
            if (Thread.currentThread().getName().equals("a196-racing-change")) {
                encoded.countDown();
                if (!resume.await(10, TimeUnit.SECONDS)) throw new IllegalStateException("test synchronization timed out");
            }
            return result;
        }).when(passwords).encode(changed);
        try (var pool = Executors.newSingleThreadExecutor(runnable -> new Thread(runnable, "a196-racing-change"))) {
            var racing = pool.submit(() -> {
                bind(employeeSession);
                try {
                    assertThatThrownBy(() -> users.changePassword(new UserManagementController.ChangePasswordRequest(initial, changed)))
                        .isInstanceOf(ResponseStatusException.class);
                } finally { RequestContextHolder.resetRequestAttributes(); }
            });
            try {
                assertThat(encoded.await(10, TimeUnit.SECONDS)).isTrue();
                bind(adminSession);
                users.resetPassword(employee.username(), new UserManagementController.PasswordRequest(resetPassword));
            } finally { resume.countDown(); }
            racing.get(10, TimeUnit.SECONDS);
        }
        assertThat(passwords.matches(resetPassword, hash())).isTrue();
        assertThat(passwords.matches(changed, hash())).isFalse();
        assertExpired(employeeSession);
    }

    private String hash() { return jdbc.queryForObject("SELECT password_hash FROM sys_user WHERE id=?::uuid", String.class, employee.id()); }

    private void policy(String value) { jdbc.update("UPDATE sys_setting SET setting_value=? WHERE setting_key='security.repeated_login_policy'", value); }

    private MockHttpSession login(String username, String password) {
        var request = bind(null);
        sessions.login(username, password, "BLD-TEST");
        return (MockHttpSession) request.getSession(false);
    }

    private void assertLoginRejected(String username, String password) {
        bind(null);
        assertThatThrownBy(() -> sessions.login(username, password, "BLD-TEST")).isInstanceOf(ResponseStatusException.class);
        assertThat(sessions.optionalCurrentUsername()).isNull();
    }

    private void assertExpired(MockHttpSession session) {
        if (session.isInvalid()) return;
        bind(session);
        assertThat(sessions.optionalCurrentUsername()).isNull();
    }

    private MockHttpServletRequest bind(MockHttpSession session) {
        var request = new MockHttpServletRequest();
        if (session != null) request.setSession(session);
        RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(request));
        return request;
    }
}
