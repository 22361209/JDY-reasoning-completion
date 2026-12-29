package com.bld.erp.collaboration;

import com.bld.erp.system.tenant.TenantContext;
import jakarta.annotation.PreDestroy;
import java.util.*;
import java.util.concurrent.*;
import java.util.function.Predicate;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.transaction.event.TransactionalEventListener;
import org.springframework.transaction.support.*;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

@Component
class RefreshSignals {
    private record Key(String tenant,UUID person,String token) {}
    private boolean closing;
    // Revocations must also see connections whose account is being rechecked.
    private final Map<SseEmitter,Key> checking=new HashMap<>();
    private final Map<SseEmitter,Key> streams=new LinkedHashMap<>();
    private final Set<SseEmitter> queued=ConcurrentHashMap.newKeySet();
    private final ThreadPoolExecutor writers=new ThreadPoolExecutor(4,4,0,TimeUnit.SECONDS,
        new ArrayBlockingQueue<>(512),Thread.ofPlatform().daemon().name("refresh-",0).factory(),
        new ThreadPoolExecutor.AbortPolicy());

    SseEmitter open(UUID person,String token,Runnable recheck) {
        var channel=new SseEmitter(60000L);
        var key=new Key(TenantContext.requireTenant().accountSetId(),person,token);
        synchronized(streams) { checking.put(channel,key); }
        boolean checked=false;
        try {
            recheck.run();
            checked=true;
        } finally {
            if(!checked) synchronized(streams) { checking.remove(channel); }
        }
        SseEmitter oldest=null;
        synchronized(streams) {
            if (checking.remove(channel)==null || closing) {
                channel.complete();
                return channel;
            }
            var mine=streams.entrySet().stream().filter(e->e.getValue().person.equals(person)).toList();
            if(mine.size()>=4) oldest=mine.getFirst().getKey();
            int count=0;
            for(var e:streams.entrySet()) if(e.getKey()!=oldest && e.getValue().tenant.equals(key.tenant)) count++;
            if(count>=64 || streams.size()>=512 && oldest==null)
                throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS,"连接过多");
            streams.remove(oldest);
            streams.put(channel,key);
        }
        if(oldest!=null) {
            try { oldest.send(SseEmitter.event().name("evicted").data("MAX_CONNECTIONS")); }
            catch(java.io.IOException | RuntimeException ignored) { /* peer disconnected */ }
            finally { complete(oldest); }
        }
        channel.onCompletion(()->remove(channel));
        channel.onTimeout(()->{ remove(channel); complete(channel); });
        channel.onError(e->remove(channel));
        send(channel);
        return channel;
    }
    private void remove(SseEmitter channel) {
        synchronized(streams) { streams.remove(channel); }
    }
    private void complete(SseEmitter channel) {
        try { channel.complete(); } catch(RuntimeException ignored) { /* disconnected */ }
    }
    private void send(SseEmitter channel) {
        synchronized(streams) { if(!streams.containsKey(channel)) return; }
        try { channel.send(SseEmitter.event().name("refresh").data("refresh")); }
        // The container owns completion after a failed socket write.
        catch(java.io.IOException disconnected) { remove(channel); }
        catch(RuntimeException ignored) { remove(channel); complete(channel); }
    }
    private void disconnect(Predicate<Key> match) {
        var closed=new ArrayList<SseEmitter>();
        synchronized(streams) {
            checking.values().removeIf(match);
            streams.forEach((stream,key)->{ if(match.test(key)) closed.add(stream); });
            closed.forEach(streams::remove);
        }
        closed.forEach(this::complete);
    }
    @TransactionalEventListener(fallbackExecution=true)
    public void revoked(TenantContext.Revoked event) {
        disconnect(k->k.tenant.equals(event.tenant()) || k.person.toString().equals(event.user()) || k.token.equals(event.token()));
    }
    // Stop accepting streams before Tomcat waits for active requests. PreDestroy runs too late.
    @org.springframework.context.event.EventListener(org.springframework.context.event.ContextClosedEvent.class)
    public void drainStreams() {
        synchronized (streams) { closing=true; }
        disconnect(k->true);
    }
    @PreDestroy void close() { drainStreams(); writers.shutdownNow(); }

    void notifyAfterCommit(Set<UUID> recipients) {
        if(recipients.isEmpty()) return;
        String tenant=TenantContext.requireTenant().accountSetId();
        for(var sync:TransactionSynchronizationManager.getSynchronizations())
            if(sync instanceof Batch batch && batch.tenant.equals(tenant)) { batch.people.addAll(recipients); return; }
        TransactionSynchronizationManager.registerSynchronization(new Batch(tenant,recipients));
    }
    private final class Batch implements TransactionSynchronization {
        final String tenant;
        final Set<UUID> people;
        Batch(String tenant,Set<UUID> recipients) { this.tenant=tenant; people=new HashSet<>(recipients); }
        @Override public void afterCommit() {
            synchronized(streams) {
                streams.forEach((stream,key)->{
                    if(!key.tenant.equals(tenant) || !people.contains(key.person) || !queued.add(stream)) return;
                    try { writers.execute(()->{ queued.remove(stream); send(stream); }); }
                    catch(RejectedExecutionException ignored) {
                        queued.remove(stream);
                        LoggerFactory.getLogger(RefreshSignals.class).warn("Refresh queue full");
                    }
                });
            }
        }
    }
}
