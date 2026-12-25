package com.bld.erp;

import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import java.util.concurrent.locks.*;
import org.springframework.scheduling.concurrent.ThreadPoolTaskScheduler;


// One fair admission gate across all cached contexts. Readers cover the whole
// READY snapshot and its last transaction, never just the first connection.
public final class SweepBarrier extends ThreadPoolTaskScheduler {
    private static final ReentrantReadWriteLock GATE = new ReentrantReadWriteLock(true);
    private static final AtomicReference<Throwable> FAILURE = new AtomicReference<>();

    private volatile boolean closing;

    public SweepBarrier() {
        setWaitForTasksToCompleteOnShutdown(true);
        setAwaitTerminationSeconds(10);
    }

    @Override public void destroy() {
        closing = true;
        super.destroy();
    }

    static void sweep(Runnable action) { guarded(GATE.readLock(), action); }
    static void drain(Runnable action) { guarded(GATE.writeLock(), action); }
    static boolean queued(Thread thread) { return GATE.hasQueuedThread(thread); }

    private static void guarded(Lock lock, Runnable action) {
        try {
            if (!lock.tryLock(20, TimeUnit.SECONDS)) {
                throw new IllegalStateException("Sweep barrier timeout readers=" + GATE.getReadLockCount()
                    + " pools=" + ContextBudgetListener.pools());
            }
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException("Sweep barrier interrupted", ex);
        }
        try { action.run(); } finally { lock.unlock(); }
    }

    static void check() {
        var error = FAILURE.getAndSet(null);
        if (error != null) throw new AssertionError("Scheduled sweep failed", error);
    }

    private final java.util.Set<String> scheduled = java.util.concurrent.ConcurrentHashMap.newKeySet();

    private static final java.util.List<String> ROUTED = java.util.List.of(
        "MasterDataImportService.expireOverdueImportBatches", "TenantReconciliation.retry");

    void verifyInstalled() {
        for (String method : ROUTED) {
            if (scheduled.stream().noneMatch(name -> name.endsWith(method)))
                throw new AssertionError("Missing scheduled method " + method + " in " + scheduled);
        }
    }

    // Spring wraps ScheduledMethodRunnable in an outcome-tracking runnable.
    private Runnable guardedTask(Runnable task) {
        String name = task.toString();
        if (ROUTED.stream().noneMatch(name::endsWith)) return task;
        scheduled.add(name);
        return () -> {
            try { sweep(task); }
            catch (RuntimeException | Error error) {
                if (closing && (error instanceof java.util.concurrent.CancellationException
                        || error instanceof IllegalStateException && error.getCause() instanceof InterruptedException)) return;
                FAILURE.compareAndSet(null, error);
                throw error;
            }
        };
    }

    @Override
    public java.util.concurrent.ScheduledFuture<?> scheduleWithFixedDelay(
            Runnable task, java.time.Instant start, java.time.Duration delay) {
        return super.scheduleWithFixedDelay(guardedTask(task), start, delay);
    }

    @Override
    public java.util.concurrent.ScheduledFuture<?> scheduleWithFixedDelay(
            Runnable task, java.time.Duration delay) {
        return super.scheduleWithFixedDelay(guardedTask(task), delay);
    }
}
