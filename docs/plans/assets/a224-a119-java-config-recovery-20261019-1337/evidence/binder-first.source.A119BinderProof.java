package com.jdy.erp.system.security;

import java.io.InputStream;
import java.io.OutputStream;
import java.io.PrintStream;
import java.nio.ByteBuffer;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;

import org.springframework.boot.SpringBootVersion;
import org.springframework.boot.context.properties.bind.Bindable;
import org.springframework.boot.context.properties.bind.Binder;
import org.springframework.boot.context.properties.source.MapConfigurationPropertySource;
import org.springframework.core.SpringVersion;
import org.springframework.core.env.AbstractEnvironment;
import org.springframework.core.env.MutablePropertySources;

/** Binds one finite mapping; no application context, file, database or socket API. */
public final class A119BinderProof {
    private static final String RUN = "f3a5836281174bf3a3a56bf54c65ddea";
    private static final String PREFIX = "jdy.security.password-reset";
    private static final String HEADER = "A119_BINDER_PROOF_V1";
    private static final int MAX_INPUT = 16 * 1024;
    private static final Set<String> KEYS = Set.of(
        "redis-key-prefix", "redis-host", "redis-port", "redis-connect-timeout", "redis-read-timeout",
        "global-window", "global-max-attempts", "source-window", "source-max-attempts",
        "account-cooldown", "account-max-attempts", "max-pending", "pending-expiry",
        "history-retention", "cleanup-batch-size", "cleanup-fixed-delay-ms", "cleanup-initial-delay-ms");

    private static void check(boolean condition) {
        if (!condition) throw new IllegalArgumentException();
    }

    private static Map<String, Object> input(InputStream stream) throws Exception {
        byte[] bytes;
        try (stream) {
            bytes = stream.readNBytes(MAX_INPUT + 1);
        }
        check(bytes.length <= MAX_INPUT && bytes.length > 0);
        for (byte value : bytes) check(value > 0 && value < 127);
        String payload = new String(bytes, StandardCharsets.US_ASCII);
        Arrays.fill(bytes, (byte) 0);
        String[] lines = payload.split("\n", -1);
        check(lines.length == 19 && HEADER.equals(lines[0]) && lines[18].isEmpty());
        Map<String, Object> result = new LinkedHashMap<>();
        for (int index = 1; index <= 17; index++) {
            String[] fields = lines[index].split("\t", -1);
            check(fields.length == 2 && fields[0].startsWith(PREFIX + "."));
            String shortKey = fields[0].substring(PREFIX.length() + 1);
            check(KEYS.contains(shortKey) && !result.containsKey(fields[0]));
            byte[] decoded = Base64.getDecoder().decode(fields[1]);
            check(decoded.length > 0 && decoded.length <= 512
                && Base64.getEncoder().encodeToString(decoded).equals(fields[1]));
            String value = StandardCharsets.UTF_8.newDecoder()
                .onMalformedInput(CodingErrorAction.REPORT).onUnmappableCharacter(CodingErrorAction.REPORT)
                .decode(ByteBuffer.wrap(decoded)).toString();
            Arrays.fill(decoded, (byte) 0);
            check(!value.contains("${") && value.codePoints().allMatch(point -> point >= 32 && point != 127));
            result.put(fields[0], value);
        }
        check(result.size() == 17);
        return result;
    }

    private static final class StrictEnvironment extends AbstractEnvironment {
        @Override
        protected void customizePropertySources(MutablePropertySources sources) {
            // Intentionally empty: neither system properties nor environment variables
            // can introduce a relaxed profile or inject another configuration source.
        }
    }

    public static void main(String[] args) {
        PrintStream publicOutput = System.out;
        PrintStream discard = new PrintStream(OutputStream.nullOutputStream());
        System.setOut(discard);
        System.setErr(discard);
        String code = "INPUT_REFUSED";
        int keyCount = 0;
        boolean bound = false;
        boolean guarded = false;
        boolean verified = false;
        try {
            check(args.length == 0);
            Map<String, Object> properties = input(System.in);
            keyCount = 17;
            code = "DEPENDENCY_VERSION_REFUSED";
            check("3.5.15".equals(SpringBootVersion.getVersion())
                && "6.2.19".equals(SpringVersion.getVersion()));
            code = "BINDING_FAILED";
            PasswordResetRequestProperties value = new Binder(new MapConfigurationPropertySource(properties))
                .bind(PREFIX, Bindable.of(PasswordResetRequestProperties.class)).orElseThrow(IllegalStateException::new);
            bound = true; // Binder returned only after the unchanged record constructor succeeded.
            code = "PROFILE_GUARD_FAILED";
            StrictEnvironment environment = new StrictEnvironment();
            check(environment.getActiveProfiles().length == 0);
            new PasswordResetRequestConfiguration().passwordResetProfileLimitGuard(value, environment)
                .afterSingletonsInstantiated();
            guarded = true;
            verified = true;
            code = "OK";
        } catch (Throwable ignored) {
            // Neither the exception nor any input-derived string is serialized.
        }
        publicOutput.println("{\"schemaVersion\":1,\"diagnosticRunId\":\"" + RUN
            + "\",\"status\":\"" + (verified ? "VERIFIED" : "REFUSED")
            + "\",\"code\":\"" + code + "\",\"keyCount\":" + keyCount
            + ",\"bound\":" + bound + ",\"originalConstructorCompleted\":" + bound
            + ",\"profileGuardCompleted\":" + guarded
            + ",\"strictEmptyProfiles\":true,\"applicationContextStarted\":false"
            + ",\"databaseConnections\":0,\"networkConnections\":0}");
        publicOutput.flush();
        discard.close();
        System.exit(verified ? 0 : 1);
    }
}
