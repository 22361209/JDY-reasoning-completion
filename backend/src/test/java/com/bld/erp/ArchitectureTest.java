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
import java.lang.reflect.Modifier;
import com.fasterxml.jackson.annotation.JsonProperty;
import com.bld.erp.shared.application.BillLifecycleService;
import com.bld.erp.shared.application.PurchaseWriteCoordinator;
import com.bld.erp.shared.api.BillLifecycleController;
import com.bld.erp.purchase.api.PurchaseInController;
import com.bld.erp.purchase.api.PurchaseReturnController;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.SimpleTransactionStatus;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.web.method.HandlerMethod;
import org.springframework.web.servlet.HandlerMapping;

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
            "com.bld.erp.system.application.ApiTokens",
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
        var workbench = new HashSet<>(Set.of("GET /api/workbench/summary",
            "GET /api/workbench/preferences", "PUT /api/workbench/preferences"));
        var writes = EnumSet.allOf(WriteAccess.Policy.class);
        var reads = new HashSet<String>();
        for (var policy : RequirePermission.Read.values()) reads.addAll(policy.paths);
        for (var route : routes()) {
            var required = route.policy(RequirePermission.class);
            var document = route.policy(RequireDocumentPermission.class);
            var write = route.policy(WriteAccess.class);
            boolean permitted = PublicSessionEndpointPolicy.isPublicRead(new MockHttpServletRequest(route.verb.name(), route.path));
            if (route.path.startsWith("/api/workbench/")) {
                assertTrue(workbench.remove(route.verb + " " + route.path));
                assertFalse(permitted);
                if (route.verb == RequestMethod.GET) assertEquals(RequirePermission.Read.WORKBENCH, required.read());
                else {
                    assertEquals(WriteAccess.Policy.SAVE_WORKBENCH, write.value());
                    assertEquals(WriteAccess.Mode.AUTHENTICATED, write.value().mode());
                }
            }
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
        assertTrue(workbench.isEmpty(), workbench.toString());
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
            assertEquals(channel.equals("platform") ? 16 : 35, versions.size());
            var field = com.bld.erp.system.tenant.AccountLifecycle.class.getDeclaredField(
                channel.equals("platform") ? "PLATFORM_VERSION" : "TENANT_VERSION");
            field.setAccessible(true);
            assertEquals(versions.lastKey().toString(), field.get(null), channel);
            if (channel.equals("tenant")) {
                var v35 = directory.resolve("V35__inspection_report_lifecycle.sql");
                assertEquals(v35, versions.get(35));
                assertEquals("b1fbc3e373178c2f2e52da1d98b324136e74778f4a3abdd28e4b7206f3f560b3",
                    HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256").digest(Files.readAllBytes(v35))));
                var v34 = directory.resolve("V34__product_category_numeric_codes.sql");
                assertEquals(v34, versions.get(34));
                assertEquals("09cef3413caf73b494b17ac01097c3806313f70578ab82f05996383995729b4f",
                    HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256").digest(Files.readAllBytes(v34))));
                var v33 = directory.resolve("V33__production_routing_guidance.sql");
                assertEquals(v33, versions.get(33));
                assertEquals("92b45f8fcb92e0bb71215a50f95c4e6c361fa36c786a868864ab58246e745e56",
                    HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256").digest(Files.readAllBytes(v33))));
            }
            if (channel.equals("platform")) {
                var v16 = directory.resolve("V16__api_tokens.sql");
                assertEquals(v16, versions.get(16));
                assertEquals("4271732689f9aa54b87b82e41973b9ec25e138cd48e4f3417cbc17f711dc57d6",
                    HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256").digest(Files.readAllBytes(v16))));
                var v15 = directory.resolve("V15__production_routing_permissions.sql");
                assertEquals(v15, versions.get(15));
                assertEquals("b178b3e67054f4f378982be4f90ac27e02d91ec2003dd2422c8bb9860d361ea9",
                    HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256").digest(Files.readAllBytes(v15))));
            }
            if (channel.equals("tenant")) {
                var v32 = directory.resolve("V32__two_step_transfer_out_in.sql");
                assertEquals(v32, versions.get(32));
                assertEquals("dd088ddd59feaee6a153c82cb0a38338f0adffc29fe8ecd5dbdf5e579f2da7f6",
                    HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256").digest(Files.readAllBytes(v32))));
                var v30 = directory.resolve("V30__workbench_user_layout.sql");
                assertEquals(v30, versions.get(30));
                assertEquals("12882dadf23ff2fc50a8173eb3b7f8850f595a599699acf6daab21151c839b74",
                    HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256").digest(Files.readAllBytes(v30))));
                var v31 = directory.resolve("V31__catalog_visibility_and_export_templates.sql");
                assertEquals(v31, versions.get(31));
                assertEquals("0b623c2707fd92aa20695117bb8f24672c415c09e31ff4754080d7505db0270f",
                    HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256").digest(Files.readAllBytes(v31))));
                var v28 = directory.resolve("V28__sales_order_line_customer_po_no.sql");
                assertEquals(v28, versions.get(28));
                assertEquals("679ed2cc8c7bcfc64c187c87d3311a1024b20c6172c70f2fc386f991a2c07135",
                    HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256").digest(Files.readAllBytes(v28))));
            }
            boolean platformMigration = channel.equals("platform");
            var addition = directory.resolve(platformMigration ? "V14__document_backdate_permission.sql" : "V29__doc_print_count_and_sales_attachments.sql");
            assertEquals(addition, versions.get(platformMigration ? 14 : 29));
            assertEquals(platformMigration ? "f28630e605b4f13ff493c3da5121d51dfd910dacaf8c3f88f42ad3e347245f5b"
                    : "676b4dfede23a16cae84eeaa708f41a01b0501e0b2d641c7af0578047db6f390",
                HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256").digest(Files.readAllBytes(addition))));
            for (int i = 1; i <= (channel.equals("platform") ? 13 : 27); i++)
                freeze(digest, Objects.requireNonNull(versions.get(i), channel + i));
        }
        for (String name : List.of("approved-feature-scope.json", "layered-closed-history.json"))
            freeze(digest, Path.of("../config", name));
        assertEquals("23fece1222621a23a77fa51c5ec0865c781bd36c207f4a4c4c19b645dfa16b6d", HexFormat.of().formatHex(digest.digest()));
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
        var platform = new HashSet<String>();
        for (var type : classes) {
            if (type.isAnnotatedWith(TenantTransactional.class)
                    || type.getMethods().stream().anyMatch(m -> m.isAnnotatedWith(TenantTransactional.class)))
                services.add(type.getName().split("[$]")[0]);
            if (type.isAnnotatedWith(PlatformTransactional.class)
                    || type.getMethods().stream().anyMatch(m -> m.isAnnotatedWith(PlatformTransactional.class)))
                platform.add(type.getName());
        }
        // The sole identity bridge has a request-scoped snapshot tested below.
        platform.remove(CurrentSessionService.class.getName());
        assertTrue(platform.contains(NotificationProviderService.class.getName()));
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
                assertFalse(platform.contains(dep.getTargetClass().getName()), dep.getDescription());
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

    // Keep string literals intact, including URLs, escapes and Java text blocks.
    private static final java.util.regex.Pattern LEXEME = java.util.regex.Pattern.compile(
        "\"\"\"[\\s\\S]*?\"\"\"|\"(?:\\\\.|[^\"\\\\])*+\"|'(?:\\\\.|[^'\\\\])*+'|//[^\\r\\n]*|/\\*[\\s\\S]*?\\*/");

    private static String withoutComments(String source) {
        return LEXEME.matcher(source).replaceAll(m -> m.group().startsWith("/") ? " " :
            java.util.regex.Matcher.quoteReplacement(m.group()));
    }

    private record SecretRecord(String clientSecret) {}
    private static final class PasswordField { private String passwordHash; }
    private static final class KeyGetter { public String getApiKey() { return ""; } }
    private static final class AliasField { @JsonProperty("webhookSecret") private String detail; }
    private static final class AliasGetter { @JsonProperty("currentPassword") public String getDetail() { return ""; } }
    private static final class Nested { private List<AliasGetter> values; }

    @Test
    void noCredentialResponseFields() throws Exception {
        var name = "(?i)(?:webhook_?secret|(?:new|current|initial|old)?password(?:_?hash)?|api_?key|client_?secret)";
        var key = java.util.regex.Pattern.compile("(?:\\.put\\s*\\(|Map\\.of\\s*\\(|Map\\.entry\\s*\\(|,)\\s*\"" + name + "\"\\s*,");
        try (var files = Files.walk(Path.of("src/main/java/com/bld/erp"))) {
            for (var file : files.filter(p -> p.toString().endsWith(".java")).toList())
                assertFalse(key.matcher(withoutComments(Files.readString(file))).find(), file.toString());
        }
        assertFalse(key.matcher(withoutComments("// x.put(\"password\", value)\n/* Map.of(\"apiKey\", value) */")).find());
        assertTrue(key.matcher(withoutComments("String u=\"https://host\"; m.put(/*key*/\"password\",x);")).find());
        for (var bad : List.of(SecretRecord.class, PasswordField.class, KeyGetter.class, AliasField.class, Nested.class))
            assertThrows(AssertionError.class, () -> checkResponse(bad, new HashSet<>()));
        for (var route : routes()) checkResponse(route.handler.getGenericReturnType(), new HashSet<>());
    }

    private static void checkName(Class<?> owner, String name, JsonProperty alias) {
        var sensitive = "(?i)webhook_?secret|.*password(?:_?hash)?|api_?key|client_?secret";
        assertFalse(name.matches(sensitive), owner.getName() + "." + name);
        if (alias != null) assertFalse(alias.value().matches(sensitive), owner.getName() + "." + alias.value());
    }

    private static void checkResponse(java.lang.reflect.Type type, Set<java.lang.reflect.Type> seen) {
        if (type == null || !seen.add(type)) return;
        if (type instanceof java.lang.reflect.ParameterizedType parameterized) {
            checkResponse(parameterized.getRawType(), seen);
            for (var argument : parameterized.getActualTypeArguments()) checkResponse(argument, seen);
        } else if (type instanceof java.lang.reflect.WildcardType wildcard) {
            for (var bound : wildcard.getUpperBounds()) checkResponse(bound, seen);
        } else if (type instanceof java.lang.reflect.GenericArrayType array) {
            checkResponse(array.getGenericComponentType(), seen);
        } else if (type instanceof Class<?> response) {
            if (response.isArray()) checkResponse(response.componentType(), seen);
            if (!response.isRecord() && !response.getName().startsWith("com.bld.erp.")) return;
            checkResponse(response.getGenericSuperclass(), seen);
            for (var parent : response.getGenericInterfaces()) checkResponse(parent, seen);
            for (var field : response.getDeclaredFields()) {
                if (Modifier.isStatic(field.getModifiers()) || field.isSynthetic()) continue;
                checkName(response, field.getName(), field.getAnnotation(JsonProperty.class));
                checkResponse(field.getGenericType(), seen);
            }
            for (var method : response.getDeclaredMethods()) {
                if (Modifier.isStatic(method.getModifiers()) || method.isSynthetic()
                        || method.getParameterCount() != 0 || method.getReturnType() == void.class) continue;
                var alias = method.getAnnotation(JsonProperty.class);
                String name = method.getName();
                if (alias == null && !name.matches("(?:get|is).+")) continue;
                checkName(response, name.replaceFirst("^(get|is)", ""), alias);
                checkResponse(method.getGenericReturnType(), seen);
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

        // Simulate the same row across reads and writes, including a legacy prefix collision.
        for (String damaged : List.of("enc:v1:broken", "enc:legacy")) {
            var stored = new java.util.concurrent.atomic.AtomicReference<>(damaged);
            when(db.queryForList(anyString(), eq(String.class), eq(key))).thenAnswer(i -> List.of(stored.get()));
            doAnswer(i -> { stored.set(i.getArgument(2)); return 1; })
                .when(db).update(anyString(), eq(key), anyString(), eq("operator"));
            clearInvocations(db);
            assertThrows(IllegalStateException.class, () -> service.updateSettings("LOCAL", "", "", " ", true));
            verify(db, never()).update(anyString(), anyString(), anyString(), anyString());
            assertEquals(damaged, stored.get());
            verify(db).queryForList(anyString(), eq(String.class), eq(key));
            clearInvocations(db);
            service.updateSettings("LOCAL", "", "", secret, false);
            verify(db, never()).queryForList(anyString(), eq(String.class), eq(key));
            assertTrue(stored.get().startsWith("enc:v1:"));
            assertEquals(secret, cipher.openWebhook(stored.get()));
            assertEquals(true, service.settings().get("webhookSecretConfigured"));
        }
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
        doReturn(List.of("system.businessParams.read")).when(actor).permissionCodes("ADMIN");
        when(db.queryForList(anyString(), eq("worker"), eq(id), eq(1L), eq(2), eq("session"), eq("scope")))
            .thenReturn(List.of(Map.of("id", "actor", "display_name", "操作员", "code", "USER", "platform_role", "ADMIN", "permission_code", "read")));
        try {
            TenantContext.setTenant(Map.of("enabled", true, "status", "READY", "id", id,
                "databaseId", UUID.randomUUID().toString(), "routeVersion", 1));
            RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(request));
            when(db.queryForList("SELECT code FROM sys_role WHERE enabled", String.class)).thenReturn(List.of("USER"));
            var at=java.time.Instant.parse("2026-12-28T12:00:00Z");
            when(db.queryForMap(contains("s.account_set_id"),eq(id)))
                .thenReturn(Map.of("captured",java.sql.Timestamp.from(at),"holders","other/7"))
                .thenReturn(Map.of("captured",java.sql.Timestamp.from(at.plusSeconds(10)),"holders","new/8"));
            actor.prepareTenantAccess(request, Map.of("id", id, "name", "厂区"), true,true);
            clearInvocations(db);
            assertTrue(permissions.platformAdmin());
            TransactionSynchronizationManager.setActualTransactionActive(true);
            assertEquals("ADMIN", actor.platformRoleCode());
            assertEquals("actor", actor.currentUserId());
            assertEquals("操作员", actor.currentDisplayName());
            assertEquals(2, actor.currentSessionGeneration());
            assertTrue(actor.validLockGeneration("other",7,at.minusSeconds(1)));
            assertFalse(actor.validLockGeneration("other",6,at.minusNanos(1)));
            assertTrue(actor.validLockGeneration("new",8,at));
            assertTrue(actor.validLockGeneration("new",8,at.plusSeconds(1)));
            assertTrue(actor.validLockGeneration("new",8,null));
            assertEquals("USER", actor.currentRoleCode());
            assertTrue(actor.enabledRole("USER"));
            assertFalse(actor.enabledRole("OFF"));
            assertFalse(actor.enabledRole(null));
            assertFalse(permissions.hasPermission(null));
            assertEquals("厂区", actor.currentAccountSet().get("name"));
            assertTrue(permissions.hasPermission("read"));
            assertTrue(permissions.hasAccountMenuPermission("system.businessParams.read"));
            assertFalse(permissions.hasAccountMenuPermission("system.businessParams.manage"));
            assertFalse(permissions.hasPermission("manage"));
            verifyNoInteractions(db);
            TransactionSynchronizationManager.setActualTransactionActive(false);
            actor.refreshAttachmentLocks();
            clearInvocations(db);
            TransactionSynchronizationManager.setActualTransactionActive(true);
            assertTrue(actor.validLockGeneration("new",8,at.plusSeconds(1)));
            assertFalse(actor.validLockGeneration("other",7,at.plusSeconds(1)));
            session.setAttribute(CurrentSessionService.SESSION_ACCOUNT_SET_SCOPE_TOKEN, "other");
            assertThrows(ResponseStatusException.class, () -> permissions.hasPermission("read"));
            assertThrows(ResponseStatusException.class, actor::platformRoleCode);
            verifyNoInteractions(db);
        } finally {
            TransactionSynchronizationManager.setActualTransactionActive(false);
            CurrentSessionService.finishTransfer(request);
            RequestContextHolder.resetRequestAttributes();
            TenantContext.clear();
        }
    }

    @Test
    void everyAuthenticatedTenantRoutePreparesAccess() {
        var actor = mock(CurrentSessionService.class);
        var registry = mock(TenantDataSourceRegistry.class);
        var interceptor = new TenantContextInterceptor(actor, registry, mock(com.bld.erp.system.tenant.TenantJdbc.class));
        var account = Map.<String,Object>of("id", UUID.randomUUID().toString(), "enabled", true,
            "status", "READY", "databaseId", UUID.randomUUID().toString(), "routeVersion", 1);
        when(actor.isAuthenticated()).thenReturn(true);
        when(actor.currentAccountSet()).thenReturn(account);
        for (String path : List.of("/api/workbench/summary", "/api/workbench/preferences",
                "/api/workspace/quick-search", "/api/sales-orders", "/api/sales/orders/{id}/attachments", "/api/documents/print-capabilities")) {
            var request = new MockHttpServletRequest(path.endsWith("orders") || path.endsWith("attachments") ? "POST" : "GET", path);
            request.getSession();
            request.addHeader("X-Account-Set-Id", account.get("id"));
            request.setAttribute(HandlerMapping.BEST_MATCHING_PATTERN_ATTRIBUTE, path);
            var response = new MockHttpServletResponse();
            var handler = mock(HandlerMethod.class);
            try {
                var order = inOrder(actor, registry);
                assertTrue(interceptor.preHandle(request, response, handler));
                order.verify(actor).prepareTenantAccess(request, account, path.contains("/documents/"),path.endsWith("attachments"));
                order.verify(registry).acquire();
            } finally {
                interceptor.afterCompletion(request, response, handler, null);
            }
        }
    }

    @Test
    void verifyVoidBeforeTenantTransaction() {
        var actor = mock(CurrentSessionService.class);
        var manager = mock(PlatformTransactionManager.class);
        var service = new BillLifecycleService(null, null, null, null, actor, null, manager);
        var target = new BillLifecycleService.BillLifecycleTarget("other_stock_in","line","owner","INVENTORY","otherStockIn");
        var request = new BillLifecycleService.VoidRequest("核对", "worker", "sample");
        when(actor.currentUsername()).thenReturn("worker");
        var denied = new ResponseStatusException(org.springframework.http.HttpStatus.UNAUTHORIZED);
        doThrow(denied).doNothing().when(actor).verifyPassword("worker", "sample");
        assertSame(denied, assertThrows(ResponseStatusException.class, () -> service.voidBill(target,"A",request)));
        verifyNoInteractions(manager);
        clearInvocations(actor);
        var status = new SimpleTransactionStatus();
        when(manager.getTransaction(any())).thenReturn(status);
        var lock = mock(Runnable.class);
        var stop = new IllegalStateException("stop after lock");
        doThrow(stop).when(lock).run();
        assertSame(stop, assertThrows(IllegalStateException.class, () -> service.voidBill(target,"A",request,lock)));
        var order = inOrder(actor, manager, lock);
        order.verify(actor).verifyPassword("worker", "sample");
        order.verify(manager).getTransaction(any());
        order.verify(lock).run();
        order.verify(manager).rollback(status);
        verify(manager, never()).commit(any());

        // A coordinator may enter the tenant transaction only after authorization.
        clearInvocations(actor, manager);
        when(manager.getTransaction(any())).thenReturn(new SimpleTransactionStatus());
        service.withBatchAuthorization(request, () -> {
            TransactionSynchronizationManager.setActualTransactionActive(true);
            try {
                assertSame(stop, assertThrows(IllegalStateException.class, () -> service.voidBill(target,"A",request,lock)));
                var different = new BillLifecycleService.VoidRequest("核对", "worker", "sample");
                assertThrows(IllegalStateException.class, () -> service.voidBill(target,"A",different));
            } finally {
                TransactionSynchronizationManager.setActualTransactionActive(false);
            }
            return null;
        });
        verify(actor, times(1)).verifyPassword("worker", "sample");
        verify(manager, times(1)).getTransaction(any());
    }

    @Test
    void invalidVoidReasonPrecedesPasswordVerification() {
        var json = new ObjectMapper().disable(com.fasterxml.jackson.databind.DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES);
        var db = mock(TenantJdbc.class);
        var manager = mock(PlatformTransactionManager.class);
        var actor = mock(CurrentSessionService.class);
        var writes = new PurchaseWriteCoordinator(db, json, null, null, null);
        var lifecycle = new BillLifecycleService(null, db, null, null, actor, null, manager);
        var receipts = new PurchaseInController(writes, null, null, lifecycle);
        var returns = new PurchaseReturnController(writes, null, null, lifecycle);
        var bills = new BillLifecycleController(null, null, null, null, null, null, writes, lifecycle, null, null, null);
        var routes = new LinkedHashMap<String, java.util.function.Consumer<JsonNode>>();
        routes.put("receipt", body -> receipts.voidBill("A", body));
        routes.put("return", body -> returns.voidBill("A", body));
        for (String type : List.of("purchaseOrder", "purchaseIn", "purchaseReturn", "productionTask"))
            routes.put(type, body -> bills.voidBill(type, "A", body));
        routes.put("productionBatch", body -> bills.batchDelete("productionTask", "void", body));

        when(actor.currentUsername()).thenReturn("worker");
        doThrow(new ResponseStatusException(org.springframework.http.HttpStatus.UNAUTHORIZED))
            .when(actor).verifyPassword("worker", null);
        var invalid = new ArrayList<JsonNode>(Arrays.asList(null, json.createArrayNode(), json.createObjectNode(),
            json.createObjectNode().putNull("reason")));
        for (Object reason : List.of("", " \t", "\u00a0", "\u2007\u202f\u200b\u200c\u200d\ufeff",
                123, true, Map.of(), List.of(), "后".repeat(1001))) {
            invalid.add(json.createObjectNode().set("reason", json.valueToTree(reason)));
        }
        for (var route : routes.entrySet()) {
            for (var body : invalid) {
                var failure = assertThrows(ResponseStatusException.class, () -> route.getValue().accept(body), route.getKey());
                assertEquals(400, failure.getStatusCode().value(), route.getKey());
            }
        }
        verifyNoInteractions(actor, db, manager);

        // A valid reason still requires the password, including the legacy production alias.
        var valid = json.createObjectNode().put("reason", "原".repeat(1000));
        for (var route : routes.entrySet())
            assertEquals(401, assertThrows(ResponseStatusException.class,
                () -> route.getValue().accept(valid)).getStatusCode().value(), route.getKey());
        var legacy = json.createObjectNode().put("voidReason", "修正");
        assertEquals(401, assertThrows(ResponseStatusException.class,
            () -> bills.voidBill("productionTask", "A", legacy)).getStatusCode().value());
        verify(actor, times(routes.size() + 1)).verifyPassword("worker", null);
        verifyNoInteractions(db, manager);
    }
}
