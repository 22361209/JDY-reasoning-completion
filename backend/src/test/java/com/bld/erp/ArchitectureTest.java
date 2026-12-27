package com.bld.erp;

import static com.tngtech.archunit.lang.syntax.ArchRuleDefinition.noClasses;

import com.tngtech.archunit.core.importer.ClassFileImporter;
import com.tngtech.archunit.core.importer.ImportOption;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import com.bld.erp.system.security.*;
import com.bld.erp.system.tenant.*;
import com.bld.erp.system.application.NotificationProviderService;
import com.bld.erp.shared.application.OperationLogService;
import org.springframework.core.annotation.AnnotatedElementUtils;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.context.request.*;
import org.springframework.web.server.ResponseStatusException;
import java.nio.file.*;
import java.util.*;
import java.lang.reflect.Method;

class ArchitectureTest {
    private static final com.tngtech.archunit.core.domain.JavaClasses classes = new ClassFileImporter()
        .withImportOption(new ImportOption.DoNotIncludeTests()).importPackages("com.bld.erp");
    static final java.util.List<String> RETIRED = java.util.List.of(
        "ar_receivable", "ar_receipt", "ar_receipt_fund_line", "ar_receipt_allocation",
        "ap_payable", "ap_payment", "ap_payment_fund_line", "ap_payment_allocation",
        "sales_return_finance_allocation", "outsourcing_surface_process", "sys_tenant_managed_table", "sys_outbox_event");

    @Test
    void channels() throws Exception {
        var platform = java.util.Set.of(
            "com.bld.erp.system.api.SystemShellController",
            "com.bld.erp.system.api.UserManagementController",
            "com.bld.erp.system.api.RolePermissionController",
            "com.bld.erp.system.application.PasswordResetRequestService",
            "com.bld.erp.system.application.NotificationRetryService",
            "com.bld.erp.system.application.BackupLocationService",
            "com.bld.erp.system.application.NotificationProviderService",
            "com.bld.erp.system.api.RegressionFixtureController",
            "com.bld.erp.system.security.CurrentSessionService",
            "com.bld.erp.system.security.CurrentPermissionService",
            "com.bld.erp.system.security.PasswordPolicy",
            "com.bld.erp.shared.application.OperationActorProvider",
            "com.bld.erp.system.application.AccountSetManagementService",
            "com.bld.erp.system.application.AccountGrantRoleService");
        // Explicit boundaries for auditing, list dispatch, employee linking and lifecycle mirroring.
        var bridges = java.util.Set.of(
            "com.bld.erp.shared.application.OperationLogService",
            "com.bld.erp.shared.application.OperationLogFailureService",
            "com.bld.erp.system.application.list.OperationLogListQueryAdapter",
            "com.bld.erp.system.application.EmployeeAccountLinkService",
            "com.bld.erp.system.application.list.StubListSeedRowsProvider",
            "com.bld.erp.system.application.AccountSetInventoryActivationService");
        for (var type : classes) {
            String owner = type.getName().split("[$]")[0];
            String simple = owner.substring(owner.lastIndexOf('.') + 1);
            for (var dependency : type.getDirectDependenciesFromSelf()) {
                String target = dependency.getTargetClass().getName();
                if (java.util.Set.of("org.springframework.jdbc.datasource.DriverManagerDataSource",
                        "org.springframework.jdbc.datasource.SingleConnectionDataSource", "java.sql.DriverManager").contains(target)
                        && !owner.equals("com.bld.erp.system.tenant.MaintenanceChannel"))
                    throw new AssertionError(dependency.getDescription());
                String infrastructure = "com.bld.erp.system.tenant.";
                if (target.equals(infrastructure+"MaintenanceChannel") &&
                    !owner.equals(infrastructure+"AccountLifecycle") && !owner.equals(infrastructure+"MaintenanceChannel"))
                    throw new AssertionError(dependency.getDescription());
                if (owner.equals(infrastructure+simple) && java.util.Set.of("TenantJdbc","PlatformJdbc",
                    "TenantTransactional","PlatformTransactional","TenantRoutingDataSource","TenantDataSourceConfig",
                    "TenantDataSourceRegistry","TenantReconciliation","AccountLifecycle","MaintenanceChannel").contains(simple)) continue;
                boolean forbidden = java.util.Set.of("javax.sql.DataSource", "org.springframework.jdbc.core.JdbcTemplate",
                    "com.zaxxer.hikari.HikariDataSource", "org.springframework.transaction.annotation.Transactional")
                    .contains(target);
                if (!bridges.contains(owner)) {
                    String opposite = platform.contains(owner) ? "Tenant" : "Platform";
                    forbidden |= target.equals("com.bld.erp.system.tenant." + opposite + "Jdbc")
                        || target.equals("com.bld.erp.system.tenant." + opposite + "Transactional");
                }
                if (forbidden) throw new AssertionError(dependency.getDescription());
            }
        }
    }

    @Test
    void sqlBoundaries() throws Exception {
        var pattern = java.util.regex.Pattern.compile("(?i)public[.]sys_|set\\s+(?:local\\s+)?search_path|create\\s+schema|jdy_sync_tenant_schema|\\b("
            + String.join("|", RETIRED) + ")\\b");
        try (var paths = java.nio.file.Files.walk(java.nio.file.Path.of("src/main/java/com/bld/erp"))) {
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

        noClasses()
            .that().resideInAPackage("..application..")
            .should().dependOnClassesThat().resideInAPackage("..api..")
            .check(classes);
    }

    private record Route(Method handler, RequestMethod verb, String path) {
        <A extends java.lang.annotation.Annotation> A policy(Class<A> type) {
            var annotation = AnnotatedElementUtils.findMergedAnnotation(handler, type);
            return annotation == null ? AnnotatedElementUtils.findMergedAnnotation(handler.getDeclaringClass(), type) : annotation;
        }
    }

    private static List<String> paths(RequestMapping mapping) {
        return mapping == null || mapping.path().length == 0 ? List.of("") : List.of(mapping.path());
    }

    private static List<Route> routes() {
        var routes = new ArrayList<Route>();
        for (var type : classes) {
            if (!type.isAnnotatedWith(RestController.class) && !type.isMetaAnnotatedWith(RestController.class)) continue;
            var controller = type.reflect();
            var root = AnnotatedElementUtils.findMergedAnnotation(controller, RequestMapping.class);
            for (var method : org.springframework.util.ReflectionUtils.getUniqueDeclaredMethods(controller)) {
                var mapping = AnnotatedElementUtils.findMergedAnnotation(method, RequestMapping.class);
                if (mapping == null) continue;
                assertTrue(mapping.method().length > 0, method.toString());
                for (String base : paths(root)) for (String suffix : paths(mapping))
                    for (var verb : mapping.method()) routes.add(new Route(method, verb, base + suffix));
            }
        }
        return routes;
    }

    @Test
    void everyRouteDeclaresAccess() {
        var open = new HashSet<>(Set.of("/api/system/health", "/api/system/session", "/api/system/account-sets"));
        var publicWrites = new HashSet<>(Set.of("/api/system/login", "/api/system/logout",
            "/api/system/password-reset-requests", "/api/system/regression-request-fence"));
        var writes = EnumSet.allOf(WriteAccess.Policy.class);
        var reads = new HashSet<String>();
        for (var policy : RequirePermission.Read.values()) reads.addAll(policy.paths);
        for (var route : routes()) {
            var required = route.policy(RequirePermission.class);
            var document = route.policy(RequireDocumentPermission.class);
            var write = route.policy(WriteAccess.class);
            boolean permitted = PublicSessionEndpointPolicy.isPublicRead(new MockHttpServletRequest(route.verb.name(), route.path));
            if (permitted) assertTrue(open.remove(route.path), route.toString());
            assertEquals(1, (required == null ? 0 : 1) + (document == null ? 0 : 1)
                + (write == null ? 0 : 1) + (permitted ? 1 : 0), route.toString());
            if (required != null && required.read() != RequirePermission.Read.NONE) {
                assertEquals(RequestMethod.GET, route.verb);
                assertEquals(0, required.value().length);
                assertTrue(required.read().paths.contains(route.path) && reads.remove(route.path), route.toString());
            } else if (required != null) {
                assertTrue(required.value().length > 0 && Arrays.stream(required.value()).noneMatch(String::isBlank), route.toString());
            }
            if (write != null) {
                assertTrue(writes.remove(write.value()) && write.value().matches(route.verb.name(), route.path), route.toString());
                if (write.value().mode() == WriteAccess.Mode.PUBLIC)
                    assertTrue(route.verb == RequestMethod.POST && publicWrites.remove(route.path), route.toString());
            }
        }
        assertEquals(Set.of(), open);
        assertEquals(Set.of(), publicWrites);
        assertEquals(Set.of(), reads);
        assertEquals(Set.of(), writes);
    }

    @Test
    void optionsHaveLabels() {
        var roles = new HashSet<>(Set.of("/api/system/print-template-roles", "/api/system/print-template-role-options"));
        for (var route : routes()) {
            if (route.verb != RequestMethod.GET) continue;
            if (roles.remove(route.path))
                assertArrayEquals(new String[]{"system.print_template.manage"}, route.policy(RequirePermission.class).value());
            if (!route.path.matches(".+[/-]options/?")) continue;
            var type = org.springframework.core.ResolvableType.forMethodReturnType(route.handler);
            if (org.springframework.http.HttpEntity.class.isAssignableFrom(type.toClass())) type = type.getGeneric(0);
            assertFalse(type.toClass() == String[].class ||
                type.as(Collection.class).resolveGeneric(0) == String.class, route.toString());
        }
        assertTrue(roles.isEmpty(), roles.toString());
    }

    @Test
    void frozenHistory() throws Exception {
        var digest = java.security.MessageDigest.getInstance("SHA-256");
        for (String channel : List.of("platform", "tenant")) {
            var directory = Path.of("src/main/resources/db", channel, "migration");
            var versions = new TreeMap<Integer, Path>();
            try (var files = Files.list(directory)) {
                for (var path : files.toList()) {
                    var version = java.util.regex.Pattern.compile("V(\\d+)__.*\\.sql").matcher(path.getFileName().toString());
                    if (version.matches()) assertNull(versions.put(Integer.parseInt(version.group(1)), path), path.toString());
                }
            }
            for (int i = 1; i <= (channel.equals("platform") ? 8 : 19); i++)
                freeze(digest, Objects.requireNonNull(versions.get(i), channel + i));
        }
        for (String name : List.of("approved-feature-scope.json", "layered-closed-history.json"))
            freeze(digest, Path.of("../config", name));
        assertEquals("5624db2ab76ae93b8a56c8f5633ecd9010fd233671b70f62243250857288e2d8", HexFormat.of().formatHex(digest.digest()));
    }

    private static void freeze(java.security.MessageDigest digest, Path path) throws Exception {
        digest.update(path.getFileName().toString().getBytes(java.nio.charset.StandardCharsets.UTF_8));
        digest.update((byte) 0);
        digest.update(Files.readAllBytes(path));
        digest.update((byte) 0);
    }

    @Test
    void tenantServicesHaveNoPlatformCalls() {
        var bridge = "com.bld.erp.system.application.AccountSetInventoryActivationService";
        var services = new HashSet<String>();
        for (var type : classes)
            if (type.isAnnotatedWith(TenantTransactional.class)
                    || type.getMethods().stream().anyMatch(m -> m.isAnnotatedWith(TenantTransactional.class)))
                services.add(type.getName().split("[$]")[0]);
        assertTrue(services.contains(bridge));
        var allowed = new HashSet<>(Set.of(bridge + "$1.mirror"));
        var fields = new HashSet<>(Set.of(bridge + ".platform"));
        for (var type : classes) {
            var owner = type.getName().split("[$]")[0];
            if (!services.contains(owner)) continue;
            for (var field : type.getFields())
                if (field.getRawType().isEquivalentTo(PlatformJdbc.class))
                    assertTrue(fields.remove(field.getFullName()), field.getFullName());
            for (var dep : type.getDirectDependenciesFromSelf()) {
                assertNotEquals(PlatformTransactional.class.getName(), dep.getTargetClass().getName(), dep.getDescription());
                if (dep.getTargetClass().isEquivalentTo(PlatformJdbc.class))
                    assertEquals(bridge, owner, dep.getDescription());
            }
            for (var call : type.getMethodCallsFromSelf())
                if (call.getTargetOwner().isEquivalentTo(PlatformJdbc.class))
                    assertTrue(call.getName().equals("update") && allowed.remove(type.getName() + "." + call.getOrigin().getName()),
                        call.getDescription());
        }
        assertTrue(fields.isEmpty(), fields.toString());
        assertTrue(allowed.isEmpty(), allowed.toString());
    }

    @Test
    void noCredentialResponseFields() throws Exception {
        var name = "(?i)(?:webhook_?secret|(?:new|current|initial|old)?password(?:_?hash)?|api_?key|client_?secret)";
        var key = java.util.regex.Pattern.compile("(?:\\.put\\s*\\(|Map\\.of\\s*\\(|Map\\.entry\\s*\\(|,)\\s*\"" + name + "\"\\s*,");
        try (var files = Files.walk(Path.of("src/main/java/com/bld/erp"))) {
            for (var file : files.filter(p -> p.toString().endsWith(".java")).toList())
                assertFalse(key.matcher(Files.readString(file)).find(), file.toString());
        }
        for (var route : routes()) checkResponse(route.handler.getGenericReturnType(), new HashSet<>());
    }

    private static void checkResponse(java.lang.reflect.Type type, Set<java.lang.reflect.Type> seen) {
        if (!seen.add(type)) return;
        if (type instanceof java.lang.reflect.ParameterizedType parameterized) {
            checkResponse(parameterized.getRawType(), seen);
            for (var argument : parameterized.getActualTypeArguments()) checkResponse(argument, seen);
        } else if (type instanceof Class<?> response) {
            if (response.isArray()) checkResponse(response.componentType(), seen);
            if (response.isRecord()) for (var field : response.getRecordComponents()) {
                assertFalse(field.getName().matches("(?i)webhookSecret|.*password(?:Hash)?|apiKey|clientSecret"), response.getName());
                checkResponse(field.getGenericType(), seen);
            }
        }
    }

    @Test
    void webhookStorageAndRedaction() throws Exception {
        var cipher = new TenantCredentialCipher(Base64.getEncoder().encodeToString(new byte[32]));
        String secret = "test-only-密钥";
        String sealed = cipher.sealWebhook(secret);
        assertTrue(sealed.startsWith("enc:v1:"));
        assertNotEquals(sealed, cipher.sealWebhook(secret));
        assertEquals(secret, cipher.openWebhook(sealed));
        assertEquals(secret, cipher.openWebhook(secret));
        assertThrows(IllegalStateException.class, () -> cipher.openWebhook(sealed.substring(0, sealed.length()-4)));
        assertThrows(IllegalStateException.class, () -> cipher.openWebhook("enc:v2:invalid"));
        var db = mock(PlatformJdbc.class);
        var actor = mock(CurrentSessionService.class);
        when(actor.currentUsername()).thenReturn("operator");
        var service = new NotificationProviderService(db, actor, mock(OperationLogService.class), cipher);
        String key = "notification.provider.webhook_secret";
        var json = new com.fasterxml.jackson.databind.ObjectMapper();
        for (String stored : List.of(secret, sealed)) {
            when(db.queryForList(anyString(), eq(String.class), eq(key))).thenReturn(List.of(stored));
            var settings = service.settings();
            assertEquals(true, settings.get("webhookSecretConfigured"));
            assertFalse(json.writeValueAsString(settings).contains(stored));
            assertFalse(json.writeValueAsString(settings).contains(secret));
        }
        service.updateSettings("LOCAL", "", "", " ", true);
        verify(db, never()).update(anyString(), eq(key), anyString(), anyString());
        service.updateSettings("LOCAL", "", "", secret, true);
        var written = org.mockito.ArgumentCaptor.forClass(String.class);
        verify(db).update(anyString(), eq(key), written.capture(), eq("operator"));
        assertTrue(written.getValue().startsWith("enc:v1:"));
        assertEquals(secret, cipher.openWebhook(written.getValue()));
        var request = new com.bld.erp.system.api.NotificationProviderSettingsController.NotificationProviderSettingsRequest(
            secret, "LOCAL", "", "", secret, true);
        assertFalse(request.toString().contains(secret));
        assertFalse(json.writeValueAsString(request).contains(secret));
    }

    @Test
    void tenantIdentityAndPermissionsStayRequestScoped() {
        var db = mock(PlatformJdbc.class);
        var actor = spy(new CurrentSessionService(db, null, null,
            mock(org.springframework.transaction.PlatformTransactionManager.class), null, null, null));
        var permissions = new CurrentPermissionService(db, actor);
        var request = new MockHttpServletRequest();
        var session = request.getSession();
        var id = UUID.randomUUID().toString();
        session.setAttribute(CurrentSessionService.SESSION_USERNAME, "worker");
        session.setAttribute(CurrentSessionService.SESSION_ACCOUNT_SET_ID, id);
        session.setAttribute(CurrentSessionService.SESSION_GENERATION, 2);
        session.setAttribute(CurrentSessionService.SESSION_TOKEN, "session");
        session.setAttribute(CurrentSessionService.SESSION_ACCOUNT_SET_SCOPE_TOKEN, "scope");
        doReturn("worker").when(actor).currentUsername();
        when(db.queryForList(anyString(), eq("worker"), eq(id), eq(1L), eq(2), eq("session"), eq("scope")))
            .thenReturn(List.of(Map.of("id", "actor", "display_name", "操作员", "code", "USER", "permission_code", "read")));
        try {
            TenantContext.setTenant(Map.of("enabled", true, "status", "READY", "id", id,
                "databaseId", UUID.randomUUID().toString(), "routeVersion", 1));
            RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(request));
            when(db.queryForList("SELECT code FROM sys_role WHERE enabled", String.class)).thenReturn(List.of("USER"));
            actor.prepareTenantAccess(request, Map.of("id", id, "name", "厂区"), true);
            clearInvocations(db);
            TransactionSynchronizationManager.setActualTransactionActive(true);
            assertEquals("actor", actor.currentUserId());
            assertEquals("操作员", actor.currentDisplayName());
            assertEquals(2, actor.currentSessionGeneration());
            assertEquals("USER", actor.currentRoleCode());
            assertTrue(actor.enabledRole("USER"));
            assertFalse(actor.enabledRole("OFF"));
            assertEquals("厂区", actor.currentAccountSet().get("name"));
            assertTrue(permissions.hasPermission("read"));
            assertFalse(permissions.hasPermission("manage"));
            session.setAttribute(CurrentSessionService.SESSION_ACCOUNT_SET_SCOPE_TOKEN, "other");
            assertThrows(ResponseStatusException.class, () -> permissions.hasPermission("read"));
            verifyNoInteractions(db);
        } finally {
            TransactionSynchronizationManager.setActualTransactionActive(false);
            CurrentSessionService.finishTransfer(request);
            RequestContextHolder.resetRequestAttributes();
            TenantContext.clear();
        }
    }
}
