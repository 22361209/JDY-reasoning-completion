package com.jdy.erp.system.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.*;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.aop.framework.ProxyFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.annotation.AnnotationTransactionAttributeSource;
import org.springframework.transaction.interceptor.TransactionInterceptor;
import com.jdy.erp.shared.application.OperationLogService;
import com.jdy.erp.shared.application.OperationLogFailureService;
import com.jdy.erp.system.security.CurrentSessionService;
import com.jdy.erp.system.tenant.TenantSchemaProvisioner;

class AccountSetBackupSnapshotIntegrationTest {
    @Test
    void keepsEarlierDocumentBalanceAndLedgerSnapshotWhenWriterCommitsBetweenTableCopies() {
        var url = System.getenv("JDY_DB_URL");
        assertThat(url).matches("jdbc:postgresql://127\\.0\\.0\\.1:25432/jdy_a196_[a-z0-9_]+");
        var dataSource = new DriverManagerDataSource(url, System.getenv("JDY_DB_USERNAME"), System.getenv("JDY_DB_PASSWORD"));
        var admin = new JdbcTemplate(dataSource);
        var schema = "a199_" + UUID.randomUUID().toString().replace("-", "");
        var code = "a199_" + UUID.randomUUID().toString().substring(0, 8);
        var scoped = new DriverManagerDataSource(url + "?currentSchema=" + schema,
            System.getenv("JDY_DB_USERNAME"), System.getenv("JDY_DB_PASSWORD"));
        String backupSchema = null;
        try {
            admin.execute("CREATE SCHEMA " + schema);
            for (var table : List.of("document", "balance", "ledger")) {
                admin.execute("CREATE TABLE " + schema + "." + table + " (qty integer NOT NULL)");
                admin.update("INSERT INTO " + schema + "." + table + " VALUES (10)");
            }
            admin.execute("CREATE TABLE " + schema + ".sys_account_set_backup (LIKE public.sys_account_set_backup INCLUDING DEFAULTS)");
            var writer = new org.springframework.transaction.support.TransactionTemplate(new DataSourceTransactionManager(dataSource));
            var copied = new java.util.concurrent.atomic.AtomicBoolean();
            var jdbc = new JdbcTemplate(scoped) {
                @Override public void execute(String sql) {
                    super.execute(sql);
                    if (sql.contains(" AS TABLE ") && sql.contains("\"document\"") && copied.compareAndSet(false, true)) {
                        // Separate connection/transaction commits after the first CTAS and before later CTAS.
                        writer.execute(status -> {
                            for (var table : List.of("document", "balance", "ledger")) {
                                admin.update("UPDATE " + schema + "." + table + " SET qty=13");
                            }
                            return null;
                        });
                    }
                }
            };
            var sessions = mock(CurrentSessionService.class);
            when(sessions.currentAccountSet()).thenReturn(Map.of("id", UUID.randomUUID().toString(), "code", code,
                "name", "A199 snapshot", "schemaName", schema, "attachmentPrefix", "account-sets/" + code));
            when(sessions.currentUserId()).thenReturn(UUID.randomUUID().toString());
            var provisioner = mock(TenantSchemaProvisioner.class);
            when(provisioner.normalizeSchemaName(anyString())).thenAnswer(invocation -> invocation.getArgument(0));
            when(provisioner.tenantTableNames()).thenReturn(List.of("document", "balance", "ledger"));
            var manager = new DataSourceTransactionManager(scoped);
            var service = new AccountSetMaintenanceService(jdbc, sessions, provisioner,
                mock(OperationLogService.class), mock(OperationLogFailureService.class), manager);
            var proxy = new ProxyFactory(service);
            proxy.addAdvice(new TransactionInterceptor(manager, new AnnotationTransactionAttributeSource()));
            var result = ((AccountSetMaintenanceService) proxy.getProxy()).backupCurrentAccountSet();
            var backup = (Map<?, ?>) result.get("backup");
            backupSchema = (String) backup.get("backupSchemaName");
            assertThat(copied.get()).isTrue();
            assertThat(backup.get("rowCount")).isEqualTo(3L);
            for (var table : List.of("document", "balance", "ledger")) {
                assertThat(admin.queryForObject("SELECT qty FROM " + backupSchema + "." + table, Integer.class)).isEqualTo(10);
                assertThat(admin.queryForObject("SELECT qty FROM " + schema + "." + table, Integer.class)).isEqualTo(13);
            }
        } finally {
            // Query only this unique fixture's metadata if execution failed after creating its snapshot.
            if (backupSchema == null) {
                var rows = admin.queryForList("SELECT schema_name FROM information_schema.schemata WHERE schema_name LIKE ?",
                    String.class, "bk_" + code + "_%");
                for (var name : rows) admin.execute("DROP SCHEMA \"" + name + "\" CASCADE");
            } else admin.execute("DROP SCHEMA " + backupSchema + " CASCADE");
            admin.execute("DROP SCHEMA " + schema + " CASCADE");
        }
    }
}
