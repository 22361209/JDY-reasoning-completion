package com.jdy.erp;

import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import java.util.concurrent.locks.*;
import org.springframework.scheduling.concurrent.ThreadPoolTaskScheduler;


// One fair admission gate across all cached contexts. Readers cover the whole
// READY snapshot and its last transaction, never just the first connection.
public final class SweepBarrier extends ThreadPoolTaskScheduler {
    private static final ReentrantReadWriteLock GATE = new ReentrantReadWriteLock(true);
    private static final AtomicReference<Throwable> FAILURE = new AtomicReference<>();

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
        if (FAILURE.get() != null) throw new AssertionError("Scheduled sweep failed", FAILURE.get());
    }

    private final java.util.Set<String> scheduled = java.util.concurrent.ConcurrentHashMap.newKeySet();

    void verifyInstalled() {
        for (String method : java.util.List.of("MasterDataImportService.expireOverdueImportBatches",
                                              "TenantReconciliation.retry")) {
            if (scheduled.stream().noneMatch(name -> name.endsWith(method)))
                throw new AssertionError("Missing scheduled method " + method + " in " + scheduled);
        }
    }

    // Spring wraps ScheduledMethodRunnable in an outcome-tracking runnable.
    // Guard all delayed jobs, independent of wrapper type or method name.
    private Runnable guardedTask(Runnable task) {
        scheduled.add(task.toString());
        System.out.println("T2 guarded " + task);
        return () -> {
            try { sweep(task); }
            catch (RuntimeException | Error error) {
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
