package com.bld.erp.collaboration;

import com.bld.erp.system.tenant.*;
import java.util.*;
import java.util.concurrent.*;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;
import org.springframework.transaction.*;
import org.springframework.transaction.support.TransactionTemplate;
import jakarta.annotation.PreDestroy;

/** One wakeup per committed outer transaction. The durable queue survives a lost wakeup. */
@Component
public class EventPump implements TransactionExecutionListener {
    private final TenantJdbc db;
    private final TenantDataSourceRegistry registry;
    private final CollaborationAccess access;
    private final RefreshSignals signals;
    private final WatchService watches;
    private final TransactionTemplate transaction;
    private final ScheduledExecutorService executor=Executors.newSingleThreadScheduledExecutor(
        Thread.ofPlatform().daemon().name("collaboration").factory());
    private final Map<TransactionExecution,String> pending=new ConcurrentHashMap<>();

    EventPump(TenantJdbc db,TenantDataSourceRegistry registry,CollaborationAccess access,RefreshSignals signals,
              WatchService watches,@Qualifier("tenantTransactionManager") PlatformTransactionManager manager) {
        this.db=db; this.registry=registry; this.access=access; this.signals=signals; this.watches=watches;
        transaction=new TransactionTemplate(manager);
        ((ConfigurableTransactionManager)manager).addListener(this);
    }
    @PreDestroy void close() { executor.shutdownNow(); }

    @Override public void beforeCommit(TransactionExecution tx) {
        if(tx.isNewTransaction() && !tx.isReadOnly() && "pending".equals(
            db.queryForObject("SELECT current_setting('erp.collaboration',true)",String.class)))
            pending.put(tx,TenantContext.requireTenant().accountSetId());
    }
    @Override public void afterRollback(TransactionExecution tx,Throwable failure) { pending.remove(tx); }
    @Override public void afterCommit(TransactionExecution tx,Throwable failure) {
        String tenant=pending.remove(tx);
        if(tenant!=null && failure==null) schedule(tenant,0,0);
    }
    private void schedule(String tenant,int delay,int failures) {
        if(executor.isShutdown()) return;
        try {
            executor.schedule(()->{
                try {
                    for(var row:registry.readyAccounts()) if(tenant.equals(row.get("id"))) {
                        TenantContext.setTenant(row);
                        drain();
                    }
                } catch(RuntimeException ex) {
                    if(failures<4) schedule(tenant,1<<failures,failures+1);
                } finally { TenantContext.clear(); }
            },delay,TimeUnit.SECONDS);
        } catch(RejectedExecutionException ignored) { /* recovered on startup */ }
    }
    @EventListener(ApplicationReadyEvent.class)
    public void recover() {
        for(var route:registry.readyAccounts()) schedule((String)route.get("id"),0,0);
    }
    public void drain() {
        var account=TenantContext.requireTenant().accountSetId();
        var users=access.directory();
        for(int i=0;i<50;i++) {
            var ids=db.queryForList("""
                SELECT id FROM collab_event WHERE processed_at IS NULL AND next_retry_at<=clock_timestamp()
                ORDER BY created_at,id LIMIT 1
                """,UUID.class);
            if(ids.isEmpty()) {
                Integer wait=db.queryForObject("""
                    SELECT ceil(extract(epoch FROM min(next_retry_at)-clock_timestamp()))::int
                    FROM collab_event WHERE processed_at IS NULL
                    """,Integer.class);
                if(wait!=null) schedule(account,Math.max(1,wait),0);
                return;
            }
            var id=ids.getFirst();
            try {
                transaction.executeWithoutResult(t->{
                    if(db.queryForList("""
                        SELECT id FROM collab_event WHERE id=? AND processed_at IS NULL AND next_retry_at<=clock_timestamp() FOR UPDATE
                        """,id).isEmpty()) return;
                    db.queryForList("SELECT pg_advisory_xact_lock(hashtextextended(current_database(),220))");
                    var ended=db.queryForList("""
                        UPDATE urgent_watch SET active=false,ended_reason='LIFECYCLE',version=version+1,updated_at=now()
                        WHERE active AND id IN (SELECT split_part(k,'/',2)::uuid FROM collab_event
                            CROSS JOIN LATERAL jsonb_object_keys(affected_keys) k WHERE id=? AND k LIKE 'end/%')
                        RETURNING watcher_user_id
                        """,UUID.class,id);
                    if(!ended.isEmpty()) signals.notifyAfterCommit(new HashSet<>(ended));
                    boolean assigned=watches.refresh(users,null);
                    audit(id,users);
                    if(assigned) db.update("""
                        UPDATE collab_event SET processed_at=clock_timestamp(),attempts=attempts+1,next_retry_at=NULL,
                            error_code=NULL,version=version+1 WHERE id=?
                        """,id);
                    else failed(id,"UNASSIGNED");
                });
            } catch(RuntimeException e) {
                failed(id,"RETRY");
            }
        }
        schedule(account,0,0);
    }
    private void failed(UUID id,String code) {
        db.update("""
            UPDATE collab_event SET attempts=attempts+1,error_code=?,version=version+1,
              next_retry_at=CASE WHEN attempts<4 THEN clock_timestamp()+(1<<attempts)*interval '1 second' END
            WHERE id=? AND processed_at IS NULL
            """,code,id);
    }
    private void audit(UUID id,Map<UUID,CollaborationAccess.Person> users) {
        Set<UUID> notify=new HashSet<>();
        for(var e:db.queryForList("""
            SELECT split_part(k, '/', 2) doc,split_part(k,'/',3)::uuid subject,
              split_part(k,'/',4) status,v::bigint revision
            FROM collab_event CROSS JOIN LATERAL jsonb_each_text(affected_keys) e(k,v)
            WHERE id=? AND k LIKE 'status/%' ORDER BY revision
            """,id)) {
            var doc=CollaborationAccess.Document.valueOf(e.get("doc").toString());
            boolean complete="AUDITED".equals(e.get("status"));
            if(!complete && !"DRAFT".equals(e.get("status"))) continue;
            for(var task:db.queryForList("""
                SELECT id,assignee_user_id,issuer_user_id FROM collab_task WHERE doc_type=? AND doc_id=? AND intent='AUDIT'
                  AND source_version<? AND (status='OPEN' OR status='DONE' AND completion_reason='AUTO_AUDIT') ORDER BY id FOR UPDATE
                """,doc.name(),e.get("subject"),e.get("revision"))) {
                var recipient=users.get(task.get("assignee_user_id"));
                var issuer=users.get(task.get("issuer_user_id"));
                if(!complete && (recipient==null || !recipient.allowed(doc,true) || issuer==null || !issuer.allowed(doc,false))) continue;
                db.update("""
                    UPDATE collab_task SET status=?,completion_reason=?,completed_at=CASE WHEN ? THEN now() END,
                       source_version=?,version=version+1,updated_at=now() WHERE id=?
                    """,complete?"DONE":"OPEN",complete?"AUTO_AUDIT":null,complete,e.get("revision"),task.get("id"));
                notify.add((UUID)task.get("assignee_user_id")); notify.add((UUID)task.get("issuer_user_id"));
            }
        }
        signals.notifyAfterCommit(notify);
    }
    @TenantTransactional
    public Object replay() {
        int count=db.update("""
            UPDATE collab_event SET next_retry_at=now(),attempts=0,version=version+1
            WHERE processed_at IS NULL AND error_code IS NOT NULL
            """);
        db.queryForList("SELECT set_config('erp.collaboration','pending',true)");
        return Map.of("queued",count);
    }
}
