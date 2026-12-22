package com.jdy.erp;

import static com.tngtech.archunit.lang.syntax.ArchRuleDefinition.noClasses;

import com.tngtech.archunit.core.importer.ClassFileImporter;
import com.tngtech.archunit.core.importer.ImportOption;
import org.junit.jupiter.api.Test;

class ArchitectureTest {
    static final java.util.List<String> RETIRED = java.util.List.of(
        "ar_receivable", "ar_receipt", "ar_receipt_fund_line", "ar_receipt_allocation",
        "ap_payable", "ap_payment", "ap_payment_fund_line", "ap_payment_allocation",
        "sales_return_finance_allocation", "outsourcing_surface_process", "sys_tenant_managed_table", "sys_outbox_event");

    @Test
    void channels() throws Exception {
        var classes = new ClassFileImporter().withImportOption(new ImportOption.DoNotIncludeTests())
            .importPackages("com.jdy.erp");
        var platform = java.util.Set.of("SystemShellController", "UserManagementController",
            "RolePermissionController", "PasswordResetRequestService", "NotificationRetryService",
            "BackupLocationService", "NotificationProviderService", "RegressionFixtureController",
            "CurrentSessionService", "CurrentPermissionService", "PasswordPolicy",
            "OperationActorProvider", "AccountSetManagementService", "AccountGrantRoleService");
        // Explicit boundaries for auditing, list dispatch, employee linking and lifecycle mirroring.
        var bridges = java.util.Set.of("OperationLogService", "OperationLogFailureService",
            "OperationLogListQueryAdapter", "EmployeeAccountLinkService", "StubListSeedRowsProvider",
            "AccountSetInventoryActivationService");
        for (var type : classes) {
            String owner = type.getName().split("[$]")[0];
            String simple = owner.substring(owner.lastIndexOf('.') + 1);
            for (var dependency : type.getDirectDependenciesFromSelf()) {
                String target = dependency.getTargetClass().getName();
                if (java.util.Set.of("org.springframework.jdbc.datasource.DriverManagerDataSource",
                        "org.springframework.jdbc.datasource.SingleConnectionDataSource", "java.sql.DriverManager").contains(target)
                        && !owner.equals("com.jdy.erp.system.tenant.MaintenanceChannel"))
                    throw new AssertionError(dependency.getDescription());
                String infrastructure = "com.jdy.erp.system.tenant.";
                if (target.equals(infrastructure+"MaintenanceChannel") &&
                    !owner.equals(infrastructure+"AccountLifecycle") && !owner.equals(infrastructure+"MaintenanceChannel"))
                    throw new AssertionError(dependency.getDescription());
                if (owner.equals(infrastructure+simple) && java.util.Set.of("TenantJdbc","PlatformJdbc",
                    "TenantTransactional","PlatformTransactional","TenantRoutingDataSource","TenantDataSourceConfig",
                    "TenantDataSourceRegistry","TenantReconciliation","AccountLifecycle","MaintenanceChannel").contains(simple)) continue;
                boolean forbidden = java.util.Set.of("javax.sql.DataSource", "org.springframework.jdbc.core.JdbcTemplate",
                    "com.zaxxer.hikari.HikariDataSource", "org.springframework.transaction.annotation.Transactional")
                    .contains(target);
                if (!bridges.contains(simple)) {
                    String opposite = platform.contains(simple) ? "Tenant" : "Platform";
                    forbidden |= target.equals("com.jdy.erp.system.tenant." + opposite + "Jdbc")
                        || target.equals("com.jdy.erp.system.tenant." + opposite + "Transactional");
                }
                if (forbidden) throw new AssertionError(dependency.getDescription());
            }
        }
    }

    @Test
    void sqlBoundaries() throws Exception {
        var pattern = java.util.regex.Pattern.compile("(?i)public[.]sys_|set\\s+(?:local\\s+)?search_path|create\\s+schema|jdy_sync_tenant_schema|\\b("
            + String.join("|", RETIRED) + ")\\b");
        try (var paths = java.nio.file.Files.walk(java.nio.file.Path.of("src/main/java/com/jdy/erp"))) {
            for (var file : paths.filter(p -> p.toString().endsWith(".java")).toList()) {
                var text = java.nio.file.Files.readString(file);
                var match = pattern.matcher(text);
                if (match.find()) throw new AssertionError(file + " " + match.group());
                if (!file.toString().contains("/system/tenant/") && text.contains("sys_account_set_db_credential"))
                    throw new AssertionError(file.toString());
            }
        }
    }

    @Test
    void applicationLayerDoesNotDependOnApiLayer() {
        var classes = new ClassFileImporter()
            .withImportOption(new ImportOption.DoNotIncludeTests())
            .importPackages("com.jdy.erp");

        noClasses()
            .that().resideInAPackage("..application..")
            .should().dependOnClassesThat().resideInAPackage("..api..")
            .check(classes);
    }
}
