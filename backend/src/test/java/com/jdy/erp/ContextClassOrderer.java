package com.jdy.erp;

import java.util.*;
import org.junit.jupiter.api.*;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.annotation.DirtiesContext;

public final class ContextClassOrderer implements ClassOrderer {
    static int group(Class<?> type) {
        if (!type.isAnnotationPresent(SpringBootTest.class)) return 0;
        if (HttpSecurityFixture.class.isAssignableFrom(type)) return 1;
        if (type == ReportConsistencyTest.class || type == SpecConsistencyTest.class) return 2;
        if (BomTestFixture.class.isAssignableFrom(type) || OutsourcingFixture.class.isAssignableFrom(type)) return 3;
        if (RebuildFixture.class.isAssignableFrom(type)) return 4;
        return 5;
    }

    static Comparator<Class<?>> order(boolean reverse) {
        return Comparator.<Class<?>>comparingInt(ContextClassOrderer::group)
            .thenComparing(type -> type.isAnnotationPresent(DirtiesContext.class))
            .thenComparing(type -> type == OutsourcingHardeningTest.class)
            .thenComparing(type -> type.getName(), reverse ? Comparator.<String>reverseOrder() : Comparator.<String>naturalOrder());
    }

    @Override public void orderClasses(ClassOrdererContext context) {
        boolean reverse = "reverse".equals(System.getProperty("jdy.test.order.intraGroup"));
        var order = order(reverse);
        context.getClassDescriptors().sort((a,b) -> order.compare(a.getTestClass(), b.getTestClass()));
    }
}
