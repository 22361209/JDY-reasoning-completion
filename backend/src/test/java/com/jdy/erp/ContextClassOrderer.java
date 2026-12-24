package com.jdy.erp;

import java.util.*;
import org.junit.jupiter.api.*;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.annotation.DirtiesContext;

public final class ContextClassOrderer implements ClassOrderer {
    static int group(Class<?> type) {
        if (!type.isAnnotationPresent(SpringBootTest.class)) return 0;
        if (type == DbPerTenantHttpSecurityTest.class) return 1;
        if (type == ReportConsistencyTest.class || type == SpecConsistencyTest.class) return 2;
        if (BomTestFixture.class.isAssignableFrom(type) || type == OutsourcingHardeningTest.class) return 3;
        return 4;
    }

    static Comparator<Class<?>> order(boolean reverse) {
        return Comparator.<Class<?>>comparingInt(ContextClassOrderer::group)
            .thenComparing(type -> type.isAnnotationPresent(DirtiesContext.class))
            .thenComparing(type -> type == OutsourcingHardeningTest.class)
            .thenComparing(type -> type.getName(), reverse ? Comparator.<String>reverseOrder() : Comparator.<String>naturalOrder());
    }

    @Override public void orderClasses(ClassOrdererContext context) {
        EncodeMeter.install();
        boolean reverse = "reverse".equals(System.getProperty("jdy.test.order.intraGroup"));
        var order = order(reverse);
        context.getClassDescriptors().sort((a,b) -> order.compare(a.getTestClass(), b.getTestClass()));
    }
}
