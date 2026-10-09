package com.jdy.erp.system.security;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import java.time.OffsetDateTime;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import com.jdy.erp.shared.application.OperationLogFailureService;
import com.jdy.erp.shared.application.OperationLogService;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.dao.EmptyResultDataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.web.server.ResponseStatusException;

/** SQL contract and response boundaries, without a DB or real credentials. */
class CurrentSessionServiceLoginFailureTest {
    private final JdbcTemplate jdbc = mock(JdbcTemplate.class);
    private final PasswordHashService passwords = mock(PasswordHashService.class);
    private final CurrentSessionService service = new CurrentSessionService(jdbc,
        mock(OperationLogService.class), mock(OperationLogFailureService.class),
        mock(PlatformTransactionManager.class), mock(RegressionActiveRequestTracker.class),
        mock(RegressionSharedAdminLoginGuard.class), passwords);
    private final String userId = UUID.randomUUID().toString();

    private void credentialSnapshot(int staleFailedCount, OffsetDateTime lockedUntil) {
        Map<String, Object> user = new HashMap<>();
        user.put("id", userId);
        user.put("username", "a223_fixture");
        user.put("passwordHash", "fake-hash-for-mocked-password-service");
        user.put("failedLoginCount", staleFailedCount);
        user.put("sessionGeneration", 7);
        user.put("lockedUntil", lockedUntil);
        when(jdbc.queryForList(anyString(), eq("a223_fixture"))).thenReturn(List.of(user));
        when(passwords.matches(anyString(), anyString())).thenReturn(false);
    }

    private void expectStatus(HttpStatus expected) {
        assertThatThrownBy(() -> service.login("a223_fixture", "not-a-real-credential"))
            .isInstanceOfSatisfying(ResponseStatusException.class, error ->
                assertThat(error.getStatusCode()).isEqualTo(expected));
    }

    @Test
    void failureUsesAtomicDatabaseIncrementRatherThanStaleRead() {
        credentialSnapshot(0, null);
        when(jdbc.queryForObject(anyString(), eq(Boolean.class), any(Object[].class))).thenReturn(false);
        expectStatus(HttpStatus.UNAUTHORIZED);
        var sql = ArgumentCaptor.forClass(String.class);
        verify(jdbc).queryForObject(sql.capture(), eq(Boolean.class), eq(5), eq(userId), eq(7),
            eq("fake-hash-for-mocked-password-service"));
        assertThat(sql.getValue()).contains("ELSE failed_login_count + 1 END", "RETURNING COALESCE(locked_until > now(), FALSE)",
            "WHEN locked_until > now() THEN locked_until", "session_generation = ? AND password_hash = ?");
        verify(jdbc, never()).update(anyString(), any(Object[].class));
    }

    @Test
    void databaseThresholdControlsLockedResponseEvenWhenSnapshotWasZero() {
        credentialSnapshot(0, null);
        when(jdbc.queryForObject(anyString(), eq(Boolean.class), any(Object[].class))).thenReturn(true);
        expectStatus(HttpStatus.LOCKED);
    }

    @Test
    void staleHighSnapshotDoesNotInventLockWhenDatabaseReportsUnlocked() {
        credentialSnapshot(4, null);
        when(jdbc.queryForObject(anyString(), eq(Boolean.class), any(Object[].class))).thenReturn(false);
        expectStatus(HttpStatus.UNAUTHORIZED);
    }

    @Test
    void passwordOrGenerationChangeRefusesWithoutChangingNewIdentity() {
        credentialSnapshot(0, null);
        when(jdbc.queryForObject(anyString(), eq(Boolean.class), any(Object[].class)))
            .thenThrow(new EmptyResultDataAccessException(1));
        expectStatus(HttpStatus.UNAUTHORIZED);
        verify(jdbc, never()).update(anyString(), any(Object[].class));
    }

    @Test
    void existingUnexpiredLockSkipsPasswordAndDatabaseMutation() {
        credentialSnapshot(5, OffsetDateTime.now().plusMinutes(10));
        expectStatus(HttpStatus.LOCKED);
        verifyNoInteractions(passwords);
        verify(jdbc, never()).queryForObject(anyString(), eq(Boolean.class), any(Object[].class));
        verify(jdbc, never()).update(anyString(), any(Object[].class));
    }
}
