package com.jdy.erp.system.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.sql.SQLException;
import java.util.Map;

import com.jdy.erp.shared.application.OperationLogService;
import com.jdy.erp.system.security.CurrentSessionService;
import com.jdy.erp.system.tenant.TenantContext;
import com.jdy.erp.system.tenant.TenantDataScopeService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.UncategorizedSQLException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.server.ResponseStatusException;

class AccountSetInventoryActivationLockFailureTest {
    @AfterEach
    void clearContext() {
        TenantContext.clear();
    }

    @ParameterizedTest
    @ValueSource(strings = {"55P03", "40P01", "42P01", "42501"})
    void onlyPostgresLockNotAvailableBecomesControlledInitializationConflict(String sqlState) {
        var id = "00000000-0000-4000-8000-000000000214";
        var jdbc = mock(JdbcTemplate.class);
        var session = mock(CurrentSessionService.class);
        when(session.currentAccountSetId()).thenReturn(id);
        TenantContext.setTenant(Map.of("id", id, "code", "A214", "name", "A214", "schemaName", "a214_test"));
        var databaseFailure = new UncategorizedSQLException("test", "SELECT FOR UPDATE NOWAIT",
            new SQLException("test", sqlState));
        when(jdbc.queryForList(anyString(), eq(id))).thenThrow(databaseFailure);
        var service = new AccountSetInventoryActivationService(jdbc, session, mock(TenantDataScopeService.class),
            mock(OperationLogService.class));
        if ("55P03".equals(sqlState)) {
            assertThatThrownBy(() -> service.lockForInitialization(id))
                .isInstanceOfSatisfying(ResponseStatusException.class, error -> {
                    assertThat(error.getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
                    assertThat(error.getReason()).contains("其他业务操作");
                });
        } else {
            assertThatThrownBy(() -> service.lockForInitialization(id)).isSameAs(databaseFailure);
        }
    }
}
