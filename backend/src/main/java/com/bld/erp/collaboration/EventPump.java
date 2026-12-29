package com.bld.erp.collaboration;

import com.bld.erp.system.tenant.*;
import com.bld.erp.shared.application.OperationLogCommand;
import com.bld.erp.shared.application.OperationLogService;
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

    private static final org.slf4j.Logger LOG=org.slf4j.LoggerFactory.getLogger(EventPump.class);
    private final Set<String> queued=ConcurrentHashMap.newKeySet();
    private final Set<String> retrying=ConcurrentHashMap.newKeySet();
    private final OperationLogService log;

    private final TransferEvents transfers;
    EventPump(TransferEvents transfers,OperationLogService log,TenantJdbc db,TenantDataSourceRegistry registry,CollaborationAccess access,RefreshSignals signals,
              WatchService watches,@Qualifier("tenantTransactionManager") PlatformTransactionManager manager) {
        this.db=db; this.registry=registry; this.access=access; this.signals=signals; this.watches=watches;
        this.log=log; this.transfers=transfers;
        transaction=new TransactionTemplate(manager);
        transaction.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
        executor.scheduleWithFixedDelay(this::recover,60,60,TimeUnit.SECONDS);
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
        if(tenant!=null && failure==null) schedule(tenant);
    }
    @org.springframework.transaction.event.TransactionalEventListener(fallbackExecution=true)
    public void ready(TenantContext.Ready event) { schedule(event.tenant()); }

    private void schedule(String tenant) {
        if(executor.isShutdown() || !queued.add(tenant)) return;
        try {
            executor.execute(()->{
                queued.remove(tenant); // allow one follow-up while draining
                try {
                    for(var row:registry.readyAccount(tenant)) {
                        TenantContext.setTenant(row);
                        drain();
                        break;
                    }
                } catch(RuntimeException ex) {
                    LOG.warn("Collaboration drain deferred ({})",ex.getClass().getSimpleName());
                } finally { TenantContext.clear(); }
            });
        } catch(RejectedExecutionException ignored) { queued.remove(tenant); }
    }
    @EventListener(ApplicationReadyEvent.class)
    public void recover() {
        try {
            for(var route:registry.readyAccounts()) schedule(route.get("id").toString());
        } catch(RuntimeException ex) { LOG.warn("Collaboration recovery deferred ({})",ex.getClass().getSimpleName()); }
    }
    private static final int MAX_ATTEMPTS=5;

    public void drain() {
        var account=TenantContext.requireTenant().accountSetId();
        if(db.queryForList("""
            SELECT id FROM collab_event WHERE processed_at IS NULL AND next_retry_at<=clock_timestamp() LIMIT 1
            """).isEmpty()) return;
        // Never hold tenant row locks while reading the platform directory.
        var users=access.directory();
        var selected=new java.util.concurrent.atomic.AtomicReference<UUID>();
        try {
            transaction.executeWithoutResult(t->{
                db.queryForList("SELECT pg_advisory_xact_lock(hashtextextended(current_database(),220))");
                // Replay transitions before projecting the final balances, even across a large backlog.
                // Wait for every retry before projecting stock. A skipped row invalidates the whole
                // claim: projecting later balances before that transition would lose a cycle.
                var ids=db.queryForList("""
                    WITH pending AS MATERIALIZED (
                        SELECT id,seq,next_retry_at,error_code FROM collab_event
                        WHERE processed_at IS NULL AND attempts<?
                          -- Personal reminders carry no stock transitions. Missing recipients cannot stall the watch queue.
                          AND (kind NOT IN ('TRANSFER_SHORT','RELAY_READY','QUALITY_FAILED','SALES_BOOKING','SALES_SHORT_PACK')
                               OR next_retry_at<=statement_timestamp())
                    ), eligible AS MATERIALIZED (
                        SELECT id FROM pending WHERE next_retry_at<=statement_timestamp()
                          AND NOT EXISTS (SELECT FROM pending
                              WHERE error_code IS DISTINCT FROM 'UNASSIGNED'
                                AND (next_retry_at IS NULL OR next_retry_at>statement_timestamp()))
                    ), locked AS MATERIALIZED (
                        SELECT e.id,e.seq FROM collab_event e JOIN eligible a ON a.id=e.id
                        ORDER BY e.seq FOR UPDATE OF e SKIP LOCKED
                    )
                    SELECT id FROM locked WHERE (SELECT count(*) FROM locked)=(SELECT count(*) FROM eligible)
                    ORDER BY seq
                    """,UUID.class,MAX_ATTEMPTS);
                if(ids.isEmpty()) return;
                for(var id:ids) {
                    selected.set(id);
                    var ended=db.queryForList("""
                        UPDATE urgent_watch SET active=false,ended_reason='LIFECYCLE',version=version+1,updated_at=now()
                        WHERE active AND id IN (SELECT split_part(k,'/',2)::uuid FROM collab_event
                            CROSS JOIN LATERAL jsonb_object_keys(affected_keys) k WHERE id=? AND k LIKE 'end/%')
                        RETURNING watcher_user_id
                        """,UUID.class,id);
                    if(!ended.isEmpty()) signals.notifyAfterCommit(new HashSet<>(ended));
                    watches.invalidateDrops(id);
                    if(!transfers.deliver(id,users) || !deliverQuality(id,users) || !deliverPacking(id,users)) continue;
                    audit(id,users);
                    db.update("""
                        UPDATE collab_event SET processed_at=clock_timestamp(),attempts=attempts+1,next_retry_at=NULL,
                            error_code=NULL,version=version+1 WHERE id=?
                        """,id);
                }
                boolean assigned=watches.refresh(users,null);
                if(!assigned) db.update("""
                    INSERT INTO collab_event(kind,source_type,event_key,error_code,next_retry_at)
                    VALUES('UNASSIGNED','warehouse','UNASSIGNED','UNASSIGNED',NULL)
                    ON CONFLICT(event_key) DO UPDATE SET processed_at=NULL,error_code='UNASSIGNED',
                        next_retry_at=NULL,version=collab_event.version+1
                    WHERE collab_event.processed_at IS NOT NULL
                    """);
                else db.update("""
                    UPDATE collab_event SET processed_at=now(),error_code=NULL,next_retry_at=NULL,version=version+1
                    WHERE event_key='UNASSIGNED' AND processed_at IS NULL
                    """);
            });
        } catch(RuntimeException e) {
            if(selected.get()==null) throw e;
            LOG.warn("Collaboration event deferred ({})",e.getClass().getSimpleName());
            var delay=transaction.execute(t->failed(selected.get()));
            if(retrying.add(account)) executor.schedule(()->{
                retrying.remove(account);
                schedule(account);
            },delay==null?1:delay,TimeUnit.SECONDS);
        }
    }
    private Integer failed(UUID id) {
        var delays=db.queryForList("""
            UPDATE collab_event SET attempts=attempts+1,error_code='RETRY',version=version+1,
              next_retry_at=CASE WHEN attempts+1<? THEN clock_timestamp()+(1<<attempts)*interval '1 second' END
            WHERE id=? AND processed_at IS NULL
            RETURNING 1<<(attempts-1)
            """,Integer.class,MAX_ATTEMPTS,id);
        return delays.isEmpty()?null:delays.getFirst();
    }
    private boolean deliverPacking(UUID event,Map<UUID,CollaborationAccess.Person> users) {
        var rows=db.queryForList("""
            SELECT kind,(affected_keys->>'recipient')::uuid recipient,event_key,affected_keys->>'billNo' bill,
                   affected_keys->>'cartons' cartons FROM collab_event WHERE id=? AND kind IN ('SALES_BOOKING','SALES_SHORT_PACK')
            """,event);
        if (rows.isEmpty()) return true;
        var row=rows.getFirst();
        var person=users.get(row.get("recipient"));
        if (person==null || !person.rights().contains("sales.out.read")) {
            db.update("UPDATE collab_event SET error_code='NO_SALES_RECIPIENT',next_retry_at=NULL,version=version+1 WHERE id=?",event);
            return false;
        }
        db.update("""
            INSERT INTO collab_task(assignee_user_id,assignee_display_name,task_type,intent,summary_code,remark,dedup_key)
            VALUES(?,?,'NOTICE','ACK',?,?,?) ON CONFLICT(dedup_key) DO NOTHING
            """,person.id(),person.name(),row.get("kind"),row.get("bill")+" · "+row.get("cartons")+" 箱",row.get("event_key"));
        signals.notifyAfterCommit(Set.of(person.id()));
        return true;
    }

    private boolean deliverQuality(UUID event,Map<UUID,CollaborationAccess.Person> users) {
        var ids=db.queryForList("SELECT source_id FROM collab_event WHERE id=? AND kind='QUALITY_FAILED'",UUID.class,event);
        if(ids.isEmpty()) return true;
        var inspection=ids.getFirst();
        // drain already holds the event lock shared with cancelFailedInspection.
        if(!db.queryForList("SELECT FROM quality_receipt WHERE payload->>'discardedDraft'=?::text",inspection).isEmpty())
            return true;
        // A re-audit owns a new notification. Never replay an earlier failed edition into it.
        var keys=db.queryForList("""
            SELECT e.event_key FROM collab_event e LEFT JOIN quality_inspection h ON h.id=e.source_id
            WHERE e.id=? AND (h.id IS NULL OR (h.status='FAILED' AND (
              e.event_key='quality/'||h.id||'/'||h.revision OR
              (e.event_key='quality/'||h.id AND h.report->>'auditedAt' IS NULL))))
            """,String.class,event);
        if(keys.isEmpty())return true;
        var recipients=new HashSet<UUID>();
        for(var user:users.values()) {
            if(!user.rights().contains("quality.inspection.view")) continue;
            db.update("""
                INSERT INTO collab_task(assignee_user_id,assignee_display_name,task_type,intent,summary_code,summary_params,dedup_key)
                VALUES(?,?,'TODO','HANDLE','QUALITY_FAILED',jsonb_build_object('link',?::text),?)
                ON CONFLICT(dedup_key) DO NOTHING
                """,user.id(),user.name(),"/api/quality/inspections/"+inspection,keys.getFirst()+"/"+user.id());
            recipients.add(user.id());
        }
        if(recipients.isEmpty()) {
            // Park for explicit replay after account permissions have been corrected.
            db.update("""
                UPDATE collab_event SET error_code='NO_QUALITY_RECIPIENT',next_retry_at=NULL,version=version+1
                WHERE id=?
                """,event);
            LOG.warn("Quality notification {} parked for replay: no eligible recipient in account {}",
                event,TenantContext.requireTenant().accountSetId());
            return false;
        }
        signals.notifyAfterCommit(recipients);
        return true;
    }

    private void audit(UUID id,Map<UUID,CollaborationAccess.Person> users) {
        Set<UUID> notify=new HashSet<>();
        for(var e:db.queryForList("""
            SELECT split_part(k, '/', 2) doc,split_part(k,'/',3)::uuid subject,
              split_part(k,'/',4) status,v::bigint revision,seq
            FROM collab_event CROSS JOIN LATERAL jsonb_each_text(affected_keys) e(k,v)
            WHERE id=? AND k LIKE 'status/%' ORDER BY revision,k
            """,id)) {
            var doc=CollaborationAccess.Document.valueOf(e.get("doc").toString());
            if(Set.of("VOID","DELETE").contains(e.get("status"))) {
                for(var row:db.queryForList("""
                    UPDATE collab_task SET status='CANCELLED',completion_reason='INVALIDATED',completed_at=now(),
                        updated_at=now(),version=version+1 WHERE doc_type=? AND doc_id=? AND status='OPEN'
                    RETURNING assignee_user_id,issuer_user_id
                    """,doc.name(),e.get("subject"))) {
                    notify.add((UUID)row.get("assignee_user_id"));
                    if(row.get("issuer_user_id")!=null) notify.add((UUID)row.get("issuer_user_id"));
                }
                continue;
            }
            boolean complete="AUDITED".equals(e.get("status"));
            if(!complete && !"DRAFT".equals(e.get("status"))) continue;
            // A later processed transition fences delayed retries. Use the actual audit
            // revision, not the document version after unrelated edits such as freezing.
            String key="transition/"+doc.name()+"/"+e.get("subject");
            if(db.queryForObject("""
                SELECT EXISTS(SELECT FROM collab_event WHERE affected_keys ?? ?
                    AND processed_at IS NOT NULL AND seq>?)
                """,Boolean.class,key,e.get("seq"))) continue;
            if(complete && !db.queryForObject("SELECT EXISTS(SELECT FROM "+doc.table+
                " WHERE id=? AND status='AUDITED')",Boolean.class,e.get("subject"))) continue;
            Long cycle=complete?null:db.queryForObject("""
                SELECT max(v::bigint) FROM collab_event h
                CROSS JOIN LATERAL jsonb_each_text(h.affected_keys) x(k,v)
                WHERE h.affected_keys ?? ? AND h.seq<=? AND k LIKE ? AND CASE WHEN k LIKE 'status/%' THEN v::bigint END<?
                """,Long.class,key,e.get("seq"),"status/"+doc.name()+"/"+e.get("subject")+"/AUDITED/%",e.get("revision"));
            for(var task:db.queryForList("""
                SELECT id,assignee_user_id,issuer_user_id,summary_params->>'source' AS origin
                FROM collab_task WHERE doc_type=? AND doc_id=? AND intent='AUDIT'
                  AND ((? AND status='OPEN' AND source_version<?)
                    OR (NOT ? AND status='DONE' AND completion_reason='AUTO_AUDIT' AND source_version=?))
                ORDER BY id FOR UPDATE
                """,doc.name(),e.get("subject"),complete,e.get("revision"),complete,cycle)) {
                var recipient=users.get(task.get("assignee_user_id"));
                var issuerId=(UUID)task.get("issuer_user_id");
                var issuer=issuerId==null?null:users.get(issuerId);
                boolean system=issuerId==null && "OPEN_API".equals(task.get("origin"));
                if(!complete && (recipient==null || !recipient.allowed(doc,true)
                        || !system && (issuer==null || !issuer.allowed(doc,false)))) continue;
                db.update("""
                    UPDATE collab_task SET status=?,completion_reason=?,completed_at=CASE WHEN ? THEN now() END,
                       source_version=?,version=version+1,updated_at=now() WHERE id=?
                    """,complete?"DONE":"OPEN",complete?"AUTO_AUDIT":null,complete,e.get("revision"),task.get("id"));
                notify.add((UUID)task.get("assignee_user_id"));
                if(issuerId!=null) notify.add(issuerId);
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
        log.logCurrent(OperationLogCommand.success("COLLAB","REPLAY","collab_event",
            UUID.fromString(TenantContext.requireTenant().accountSetId()),null,Map.of(),Map.of()));
        return Map.of("queued",count);
    }
}
