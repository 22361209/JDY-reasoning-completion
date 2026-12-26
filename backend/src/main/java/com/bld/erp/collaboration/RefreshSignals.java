package com.bld.erp.collaboration;

import com.bld.erp.system.tenant.TenantContext;
import java.util.*;
import java.util.concurrent.*;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.*;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

@Component
class RefreshSignals {
    private record Key(String tenant,UUID person) {}
    private final Map<SseEmitter,Key> streams=new ConcurrentHashMap<>();

    SseEmitter open(UUID person) {
        var channel=new SseEmitter(60000L);
        streams.put(channel,new Key(TenantContext.requireTenant().accountSetId(),person));
        channel.onCompletion(()->streams.remove(channel));
        channel.onTimeout(()->streams.remove(channel));
        channel.onError(e->streams.remove(channel));
        send(channel);
        return channel;
    }
    private void send(SseEmitter channel) {
        try { channel.send(SseEmitter.event().name("refresh").data("refresh")); }
        catch(Exception ignored) { streams.remove(channel); channel.complete(); }
    }
    void notifyAfterCommit(Set<UUID> recipients) {
        String tenant=TenantContext.requireTenant().accountSetId();
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            public void afterCommit() {
                streams.forEach((stream,key)->{
                    if(key.tenant.equals(tenant) && recipients.contains(key.person)) send(stream);
                });
            }
        });
    }
}
