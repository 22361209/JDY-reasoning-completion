package com.jdy.erp;

import com.jdy.erp.system.security.PasswordHashService;
import java.security.SecureRandom;
import java.util.*;

final class FixturePasswordHash {
    private static final Set<Class<?>> ALLOWED = Set.of(BomTestFixture.class, ErpTestRebuildTest.class,
        OutsourcingHardeningTest.class, ReportConsistencyTest.class, SpecConsistencyTest.class);
    private static int calls;

    private static final class Holder {
        static final String HASH = generate();

        private static String generate() {
            var service = new PasswordHashService();
            byte[] bytes = new byte[32];
            new SecureRandom().nextBytes(bytes);
            String password = Base64.getEncoder().encodeToString(bytes);
            Arrays.fill(bytes, (byte)0);
            calls++;
            String encoded = service.encode(password);
            if (!service.matches(password, encoded)) throw new AssertionError("Fixture verification failed");
            return encoded;
        }
    }

    static String forMockSession() {
        if (!ALLOWED.contains(StackWalker.getInstance(StackWalker.Option.RETAIN_CLASS_REFERENCE).getCallerClass()))
            throw new IllegalStateException("Not a mock-session fixture");
        return Holder.HASH;
    }

    static int verifiedEncodes() {
        Objects.requireNonNull(Holder.HASH);
        return calls;
    }
}
