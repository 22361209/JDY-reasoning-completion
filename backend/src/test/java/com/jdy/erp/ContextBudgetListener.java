package com.jdy.erp;

import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicReference;
import com.jdy.erp.system.tenant.*;
import org.springframework.beans.factory.support.*;
import org.springframework.context.*;
import org.springframework.context.event.*;
import org.springframework.test.context.TestContext;
import org.springframework.test.context.support.AbstractTestExecutionListener;

public final class ContextBudgetListener extends AbstractTestExecutionListener
        implements ApplicationContextInitializer<ConfigurableApplicationContext> {
    private static final Map<ApplicationContext,TenantDataSourceRegistry> LIVE = new ConcurrentHashMap<>();
    private static final Set<ApplicationContext> USED = ConcurrentHashMap.newKeySet();
    private static final Map<Class<?>,ApplicationContext> ACTIVE = new ConcurrentHashMap<>();

    static List<TenantDataSourceRegistry> registries() { return List.copyOf(LIVE.values()); }
    static List<String> pools() {
        return registries().stream().flatMap(r -> LocalPools.summaries(r).stream()).toList();
    }

    @Override public void initialize(ConfigurableApplicationContext context) {
        NativeFixture.requirePlatform();
        var environment = context.getEnvironment();
        NativeFixture.requireDatabase(environment.getRequiredProperty("spring.datasource.url"), "erp_platform");
        if (environment.containsProperty("spring.datasource.hikari.jdbc-url"))
            NativeFixture.requireDatabase(environment.getRequiredProperty("spring.datasource.hikari.jdbc-url"), "erp_platform");
        ((BeanDefinitionRegistry)context.getBeanFactory()).registerBeanDefinition("taskScheduler",
            new RootBeanDefinition(SweepBarrier.class));
        context.addApplicationListener(event -> {
            if (event.getSource() != context) return;
            if (event instanceof ContextRefreshedEvent) {
                LIVE.put(context, context.getBean(TenantDataSourceRegistry.class));
                System.out.println("T2 create " + System.identityHashCode(context));
            } else if (event instanceof ContextClosedEvent) {
                LIVE.remove(context);
                USED.remove(context);
                System.out.println("T2 close " + System.identityHashCode(context));
            }
        });
    }

    private static final String SAMPLER = ContextBudgetListener.class.getName();
    private static void checkBudget(PlatformJdbc db) {
        var pids = db.queryForList("SELECT pid FROM pg_stat_activity WHERE backend_type='client backend'", Integer.class);
        if (LIVE.size() > 2 || pids.size() > 120) throw new AssertionError(
            "Connection budget exceeded contexts=" + LIVE.size() + " pids=" + pids + " pools=" + pools());
    }

    private static final class Sampler implements AutoCloseable {
        private final ScheduledExecutorService executor = Executors.newSingleThreadScheduledExecutor(
            Thread.ofPlatform().daemon(true).name("test-connection-budget").factory());
        private final AtomicReference<Throwable> failure = new AtomicReference<>();

        Sampler(PlatformJdbc db) {
            executor.scheduleWithFixedDelay(() -> {
                try { checkBudget(db); }
                catch (RuntimeException | AssertionError error) { failure.compareAndSet(null, error); }
            }, 250, 250, TimeUnit.MILLISECONDS);
        }

        @Override public void close() {
            executor.shutdown();
            try {
                if (!executor.awaitTermination(5, TimeUnit.SECONDS))
                    throw new AssertionError("Budget monitor timeout " + pools());
            } catch (InterruptedException ex) {
                Thread.currentThread().interrupt();
                throw new AssertionError(ex);
            } finally { executor.shutdownNow(); }
            if (failure.get() != null) throw new AssertionError("Budget monitor failed", failure.get());
        }
    }

    @Override public void beforeTestMethod(TestContext test) {
        var context = test.getApplicationContext();
        context.getBean(SweepBarrier.class).verifyInstalled();
        if (!LIVE.containsKey(context)) throw new AssertionError("Missing test guard");
        if (ACTIVE.putIfAbsent(test.getTestClass(), context) == null) {
            System.out.println("T2 " + (USED.add(context) ? "first " : "reuse ")
                + test.getTestClass().getSimpleName() + " " + System.identityHashCode(context));
        }
        OwnedTenantCleanup.begin();
        test.setAttribute(SAMPLER, new Sampler(context.getBean(PlatformJdbc.class)));
    }

    @Override public void afterTestClass(TestContext test) { ACTIVE.remove(test.getTestClass()); }

    @Override public void afterTestMethod(TestContext test) {
        try (var sampler = (Sampler)test.removeAttribute(SAMPLER)) {
            var context = test.getApplicationContext();
            var db = context.getBean(PlatformJdbc.class);
            OwnedTenantCleanup.finish(db, context.getBean(TenantDataSourceRegistry.class));
            SweepBarrier.check();
            checkBudget(db);
        } catch (RuntimeException | AssertionError error) {
            if (test.getTestException() == null) throw error;
            test.getTestException().addSuppressed(error);
        }
    }
}
