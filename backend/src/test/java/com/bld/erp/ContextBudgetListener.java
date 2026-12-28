package com.bld.erp;

import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicReference;
import com.bld.erp.system.tenant.*;
import org.springframework.beans.factory.support.*;
import org.springframework.context.*;
import org.springframework.context.event.*;
import org.springframework.test.context.TestContext;
import org.springframework.test.context.support.AbstractTestExecutionListener;

public final class ContextBudgetListener extends AbstractTestExecutionListener
        implements ApplicationContextInitializer<ConfigurableApplicationContext> {
    private static final org.slf4j.Logger LOG = org.slf4j.LoggerFactory.getLogger(ContextBudgetListener.class);
    private static final Map<ApplicationContext,TenantDataSourceRegistry> LIVE = new ConcurrentHashMap<>();
    private static final Set<ApplicationContext> USED = ConcurrentHashMap.newKeySet();
    private static final Map<Class<?>,ApplicationContext> ACTIVE = new ConcurrentHashMap<>();

    static List<TenantDataSourceRegistry> registries() { return List.copyOf(LIVE.values()); }
    static List<String> pools() {
        return registries().stream().flatMap(r -> LocalPools.summaries(r).stream()).toList();
    }

    private static void validate(ConfigurableApplicationContext context) {
        NativeFixture.requirePlatform();
        var environment = context.getEnvironment();
        NativeFixture.requireDatabase(environment.getRequiredProperty("spring.datasource.url"), "erp_platform");
        if (environment.containsProperty("spring.datasource.hikari.jdbc-url"))
            NativeFixture.requireDatabase(environment.getRequiredProperty("spring.datasource.hikari.jdbc-url"), "erp_platform");
    }

    @Override public void initialize(ConfigurableApplicationContext context) {
        validate(context);
        FixtureDriver.install(context);
        context.addBeanFactoryPostProcessor(factory -> validate(context));
        ((BeanDefinitionRegistry)context.getBeanFactory()).registerBeanDefinition("taskScheduler",
            new RootBeanDefinition(SweepBarrier.class));
        context.addApplicationListener(event -> {
            if (event.getSource() != context) return;
            if (event instanceof ContextRefreshedEvent) {
                LIVE.put(context, context.getBean(TenantDataSourceRegistry.class));
                LOG.info("Spring context create {}", System.identityHashCode(context));
            } else if (event instanceof ContextClosedEvent) {
                LIVE.remove(context);
                USED.remove(context);
                LOG.info("Spring context close {}", System.identityHashCode(context));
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
        private static final ScheduledExecutorService executor = Executors.newSingleThreadScheduledExecutor(
            Thread.ofPlatform().daemon(true).name("test-connection-budget").factory());
        private final AtomicReference<Throwable> failure = new AtomicReference<>();

        private final ScheduledFuture<?> task;

        Sampler(PlatformJdbc db) {
            task = executor.scheduleWithFixedDelay(() -> {
                try { checkBudget(db); }
                catch (Throwable error) { failure.compareAndSet(null, error); }
            }, 1, 1, TimeUnit.SECONDS);
        }

        @Override public void close() {
            task.cancel(false);
            try {
                // Fence any sample already running before inspecting its result.
                executor.submit(() -> {}).get(5, TimeUnit.SECONDS);
            } catch (ExecutionException | TimeoutException ex) {
                throw new AssertionError("Budget monitor failed " + pools(), ex);
            } catch (InterruptedException ex) {
                Thread.currentThread().interrupt();
                throw new AssertionError(ex);
            }
            if (failure.get() != null) throw new AssertionError("Budget monitor failed", failure.get());
        }
    }

    @Override public void beforeTestMethod(TestContext test) {
        var context = test.getApplicationContext();
        context.getBean(SweepBarrier.class).verifyInstalled();
        if (!LIVE.containsKey(context)) throw new AssertionError("Missing test guard");
        if (ACTIVE.putIfAbsent(test.getTestClass(), context) == null) {
            LOG.info("Spring context {} {} {}", USED.add(context) ? "first" : "reuse",
                test.getTestClass().getSimpleName(), System.identityHashCode(context));
        }
        FixtureDriver.begin(test.getTestClass(), context, context.getBean(PlatformJdbc.class));
        OwnedTenantCleanup.begin(context.getBean(PlatformJdbc.class));
        test.setAttribute(SAMPLER, new Sampler(context.getBean(PlatformJdbc.class)));
    }

    @Override public void afterTestClass(TestContext test) { ACTIVE.remove(test.getTestClass()); }

    @Override public void afterTestMethod(TestContext test) throws Exception {
        FixtureDriver.end();
        try (var sampler = (Sampler)test.removeAttribute(SAMPLER)) {
            var context = test.getApplicationContext();
            var db = context.getBean(PlatformJdbc.class);
            OwnedTenantCleanup.finish();
            SweepBarrier.check();
            checkBudget(db);
        } catch (Throwable error) {
            if (test.getTestException() == null) throw error;
            test.getTestException().addSuppressed(error);
        }
    }
}
