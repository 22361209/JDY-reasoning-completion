package com.bld.erp.collaboration;

import com.bld.erp.production.application.PlanLineKitCalculator;
import com.bld.erp.production.application.PlanLineKitCalculator.*;
import com.bld.erp.shared.application.OperationLogCommand;
import com.bld.erp.shared.application.OperationLogService;
import com.bld.erp.system.tenant.*;
import java.util.*;
import java.math.BigDecimal;
import org.springframework.stereotype.Service;
import static com.bld.erp.collaboration.CollaborationAccess.*;
import static com.bld.erp.production.application.PlanLineKitCalculator.REMAINING;

@Service
public class WatchService {
    record Toggle(Boolean enabled,Long expectedVersion) {}
    record Priority(String type,List<UUID> ids) {}
    record Receipt(Document doc,UUID id,String no,Material material,String employee) {}
    private final TenantJdbc db;
    private final PlanLineKitCalculator kit;
    private final OperationLogService log;
    private final RefreshSignals signals;
    WatchService(TenantJdbc db,PlanLineKitCalculator kit,OperationLogService log,RefreshSignals signals) {
        this.db=db; this.kit=kit; this.log=log; this.signals=signals;
    }

    private static final String OPEN="""
        p.status='AUDITED' AND p.close_status='OPEN' AND l.line_close_status='OPEN'
        """;
    private static final String NORMAL="p.frozen_status='NORMAL' AND l.line_frozen_status='NORMAL'";
    private static final String GROUP_ID="""
        encode(sha256(convert_to(concat_ws(':',current_database(),l.plan_id,s.material_id,
            coalesce(s.issue_warehouse_id,m.default_warehouse_id)),'UTF8')),'hex')
        """;
    List<Map<String,Object>> sources(Scope scope,UUID plan,String group) {
        valid((plan!=null || group!=null) && (group==null || group.matches("[a-f0-9]{64}")));
        return db.queryForList("""
            SELECT p.id AS "planId",l.id AS "planLineId",p.bill_no AS "planNo",l.line_no AS "lineNo",
                p.version,f.code AS "productCode",f.name AS "productName",greatest(%s,0) AS "remainingQty",
                w.id IS NOT NULL AS watching,w.suspended,w.watch_state AS "watchState",w.shared_material_warning AS "sharedMaterialWarning",
                (%s AND %s AND (%s)>0) AS eligible
            FROM production_plan p JOIN production_plan_line l ON l.plan_id=p.id JOIN md_product f ON f.id=l.product_id
            LEFT JOIN urgent_watch w ON w.plan_line_id=l.id AND w.active AND w.watcher_user_id=?
            WHERE p.status<>'VOID' AND (?::uuid IS NULL OR p.id=?) AND (?::text IS NULL OR EXISTS (
                SELECT FROM prod_bom_line s JOIN md_product m ON m.id=s.material_id
                WHERE s.bom_id=l.bom_id AND s.issue_strategy='ISSUE' AND %s=?))
            ORDER BY p.bill_no,p.id,l.line_no
            """.formatted(REMAINING,OPEN,NORMAL,REMAINING,GROUP_ID),scope.me().id(),plan,plan,group,group);
    }

    @TenantTransactional
    public Object toggle(Scope scope,UUID plan,UUID line,Toggle body) {
        valid(body.enabled!=null && body.expectedVersion!=null);
        var me=scope.me();
        if(body.enabled && (!me.allowed(Document.productionPlan,false) || !me.rights().contains("production.task.create"))) throw missing();
        // Same order as opening reset: tenant fence before watch or plan relations.
        db.queryForList("SELECT pg_advisory_xact_lock(hashtextextended(current_database(),220))");
        if(!body.enabled && !db.queryForObject("""
            SELECT EXISTS(SELECT FROM urgent_watch WHERE plan_id=? AND plan_line_id=? AND watcher_user_id=? AND active)
            """,Boolean.class,plan,line,me.id())) throw missing();
        var rows=db.queryForList("""
            SELECT p.version,(%s AND %s AND (%s)>0) eligible
            FROM production_plan p JOIN production_plan_line l ON l.plan_id=p.id
            WHERE p.id=? AND l.id=? FOR UPDATE OF p,l
            """.formatted(OPEN,NORMAL,REMAINING),plan,line);
        if(rows.isEmpty()) throw missing();
        var change=db.queryForList("""
            SELECT id FROM urgent_watch WHERE active AND plan_line_id=? AND watcher_user_id=?
            """,line,me.id());
        if(!body.enabled && change.isEmpty()) throw missing();
        current(body.expectedVersion.longValue()==((Number)rows.getFirst().get("version")).longValue()
            && (!body.enabled || Boolean.TRUE.equals(rows.getFirst().get("eligible"))));
        if(body.enabled==change.isEmpty()) {
            db.update("""
                INSERT INTO collab_event(kind,source_type,source_id,event_key,affected_keys)
                VALUES('WATCH','production_plan_line',?,gen_random_uuid()::text,jsonb_build_object('line',?::uuid))
                """,line,line);
            db.queryForList("SELECT set_config('erp.collaboration','pending',true)");
            if(body.enabled) db.queryForList("SELECT pg_advisory_xact_lock(hashtextextended(current_database(),221))");
            UUID id;
            if(body.enabled) {
                id=db.queryForObject("""
                    INSERT INTO urgent_watch(plan_id,plan_line_id,watcher_user_id,watcher_display_name,baseline_seq)
                    VALUES(?,?,?,?,nextval(pg_get_serial_sequence('collab_event','seq'))) RETURNING id
                    """,UUID.class,plan,line,me.id(),me.name());
            } else {
                id=(UUID)change.getFirst().get("id");
                db.update("""
                    UPDATE urgent_watch SET active=false,ended_reason='MANUAL',version=version+1,updated_at=now()
                    WHERE id=? AND active
                    """,id);
            }
            if(body.enabled) refresh(scope.users(),id);
            else db.update(INVALIDATE+" AND intent='READY' AND watch_id=?",id);
            signals.notifyAfterCommit(Set.of(me.id()));
            log.logCurrent(OperationLogCommand.success("COLLAB",body.enabled?"WATCH":"UNWATCH","urgent_watch",id,null,Map.of(),Map.of()));
        }
        return body.enabled?sources(scope,plan,null).stream().filter(r->line.equals(r.get("planLineId"))).findFirst().orElseThrow():
            Map.of("watching",false);
    }

    private static final String PURCHASE="""
        SELECT h.id,h.bill_no,l.line_no,l.product_id,l.warehouse_id FROM purchase_in h
        JOIN purchase_in_line l ON l.bill_id=h.id WHERE h.status='DRAFT' AND h.red_source_bill_id IS NULL
        AND h.close_status='OPEN' AND h.frozen_status='NORMAL' AND l.line_close_status='OPEN' AND l.line_frozen_status='NORMAL' AND l.qty>0
        """;
    private static final String OUTSOURCE="""
        SELECT h.id,h.bill_no,l.line_no,l.product_id,l.warehouse_id FROM outsourcing_receipt h
        JOIN outsourcing_receipt_line l ON l.receipt_id=h.id WHERE h.status='DRAFT' AND l.qty>0
        """;
    private static String rows(Document doc) {
        return switch(doc) {
            case purchaseIn -> PURCHASE;
            case outsourcingIn -> OUTSOURCE;
            case purchaseOrder -> """
                SELECT h.id,h.bill_no,l.line_no,l.product_id,l.warehouse_id FROM purchase_order h
                JOIN purchase_order_line l ON l.order_id=h.id WHERE h.status IN ('AUDITED','DRAFT') AND h.close_status='OPEN'
                AND h.frozen_status='NORMAL' AND l.line_close_status='OPEN' AND l.line_frozen_status='NORMAL' AND l.qty>l.received_qty
                """;
            case outsourcingWorkOrder -> """
                SELECT h.id,h.bill_no,l.line_no,l.product_id,l.warehouse_id FROM outsourcing_work_order h
                JOIN outsourcing_work_order_line l ON l.work_order_id=h.id WHERE h.status IN ('AUDITED','DRAFT')
                AND h.close_status='OPEN' AND l.qty>l.received_qty
                """;
            default -> throw missing();
        };
    }

    Object priority(Scope scope,Priority body) {
        valid(body.type!=null && Set.of("purchase-order","purchase-in","outsourcing-work-order","outsourcing-receipt").contains(body.type) && body.ids!=null && !body.ids.isEmpty() && body.ids.size()<=200 && body.ids.stream().noneMatch(Objects::isNull));
        var doc=switch(body.type) {
            case "purchase-order" -> Document.purchaseOrder;
            case "purchase-in" -> Document.purchaseIn;
            case "outsourcing-work-order" -> Document.outsourcingWorkOrder;
            case "outsourcing-receipt" -> Document.outsourcingIn;
            default -> throw missing();
        };
        scope.require(scope.me().id(),doc,false);
        var missing=new HashSet<Material>();
        kit.calculate().values().forEach(k->missing.addAll(k.shortages()));
        Map<UUID,List<Map<String,Object>>> lines=new LinkedHashMap<>();
        body.ids.forEach(id->lines.put(id,new ArrayList<>()));
        for(var r:db.queryForList(rows(doc)+" AND h.id=ANY(?::uuid[]) ORDER BY l.line_no",array(body.ids))) {
            var key=new Material((UUID)r.get("product_id"),(UUID)r.get("warehouse_id"));
            boolean verify=key.warehouse()==null && missing.stream().anyMatch(k->k.product().equals(key.product()));
            lines.get(r.get("id")).add(Map.of("lineNo",r.get("line_no"),"urgentPriority",missing.contains(key),"verifyWarehouse",verify));
        }
        return lines.entrySet().stream().map(e->Map.of("id",e.getKey(),"urgentPriority",
            e.getValue().stream().anyMatch(l->Boolean.TRUE.equals(l.get("urgentPriority"))),
            "verifyWarehouse",e.getValue().stream().anyMatch(l->Boolean.TRUE.equals(l.get("verifyWarehouse"))),"lines",e.getValue())).toList();
    }
    private static String array(Collection<UUID> ids) { return "{"+String.join(",",ids.stream().map(UUID::toString).toList())+"}"; }

    // The warehouse manager is free text. Require a unique active employee and an explicit account link.
    private static final String MANAGER="""
        SELECT min(e.code) FROM md_employee e JOIN md_warehouse w ON w.manager=e.name
        WHERE w.id=l.warehouse_id AND e.enabled AND e.audit_status='AUDITED'
          AND w.enabled AND w.audit_status='AUDITED' AND btrim(w.manager)<>'' HAVING count(*)=1
        """;

    static String matchesManager(Document doc) {
        if(doc!=Document.purchaseIn && doc!=Document.outsourcingIn) throw missing();
        return "EXISTS (SELECT FROM ("+rows(doc)+") l WHERE l.id=t.doc_id AND ("+MANAGER+")=?)";
    }

    private List<Receipt> arrivals(Map<UUID,Kit> kits) {
        var materials=kits.values().stream().flatMap(k->k.shortages().stream()).map(Material::product).distinct().toList();
        var result=new ArrayList<Receipt>();
        if(!materials.isEmpty()) for(var doc:List.of(Document.purchaseIn,Document.outsourcingIn))
            for(var r:db.queryForList("SELECT l.*,("+MANAGER+") employee FROM ("+rows(doc)+") l WHERE l.product_id=ANY(?::uuid[])",array(materials)))
                result.add(new Receipt(doc,(UUID)r.get("id"),(String)r.get("bill_no"),
                    new Material((UUID)r.get("product_id"),(UUID)r.get("warehouse_id")),(String)r.get("employee")));
        return result;
    }

    private static final String INVALIDATE="""
        UPDATE collab_task SET status='CANCELLED',
            completion_reason='INVALIDATED',completed_at=coalesce(completed_at,now()),updated_at=now(),version=version+1
        WHERE status='OPEN'
        """;

    void invalidateDrops(UUID event) {
        var frozen=db.queryForList("""
            UPDATE urgent_watch SET watch_state='UNAVAILABLE',version=version+1,updated_at=now()
            WHERE active AND watch_state='READY' AND id IN (
                SELECT split_part(k,'/',2)::uuid FROM collab_event
                CROSS JOIN LATERAL jsonb_object_keys(affected_keys) k WHERE id=? AND k LIKE 'freeze/%')
            RETURNING id
            """,UUID.class,event);
        if(!frozen.isEmpty()) signals.notifyAfterCommit(new HashSet<>(db.queryForList(
            INVALIDATE+" AND intent='READY' AND watch_id=ANY(?::uuid[]) RETURNING assignee_user_id",
            UUID.class,array(frozen))));
        var lows=new HashMap<Material,BigDecimal>();
        for(var row:db.queryForList("""
            SELECT split_part(k,'/',2)::uuid product,split_part(k,'/',3)::uuid warehouse,v::numeric qty
            FROM collab_event CROSS JOIN LATERAL jsonb_each_text(affected_keys) e(k,v)
            WHERE id=? AND k LIKE 'drop/%'
            """,event))
            lows.put(new Material((UUID)row.get("product"),(UUID)row.get("warehouse")),(BigDecimal)row.get("qty"));
        if(lows.isEmpty()) return;
        var changed=new HashSet<UUID>();
        kit.calculate(lows).forEach((line,k)->{
            if(!"SHORT".equals(k.state())) return;
            for(var id:db.queryForList("""
                UPDATE urgent_watch SET watch_state='SHORT',version=version+1,updated_at=now()
                WHERE active AND watch_state='READY' AND plan_line_id=? AND baseline_seq <
                  (SELECT drop_seq FROM collab_event WHERE id=?) RETURNING id
                """,UUID.class,line,event))
                changed.addAll(db.queryForList(INVALIDATE+" AND watch_id=? AND intent='READY' RETURNING assignee_user_id",UUID.class,id));
        });
        signals.notifyAfterCommit(changed);
    }

    // Caller holds the per-tenant transaction advisory lock. Business tables are read without row locks.
    boolean refresh(Map<UUID,Person> users,UUID baseline) {
        var changed=new HashSet<UUID>();
        var watches=db.queryForList("""
            SELECT w.id,w.plan_line_id,w.watcher_user_id,w.watch_state,w.epoch,w.suspended,w.shared_material_warning,
                p.id plan_id,p.bill_no,(%s AND (%s)>0) eligible,NOT (%s) frozen
            FROM urgent_watch w LEFT JOIN production_plan_line l ON l.id=w.plan_line_id AND l.plan_id=w.plan_id
            LEFT JOIN production_plan p ON p.id=l.plan_id WHERE w.active AND (?::uuid IS NULL OR w.id=?)
            ORDER BY w.id FOR UPDATE OF w
            """.formatted(OPEN,REMAINING,NORMAL),baseline,baseline);
        for(var w:watches) {
            var person=users.get(w.get("watcher_user_id"));
            boolean active=Boolean.TRUE.equals(w.get("eligible")) && person!=null && person.allowed(Document.productionPlan,false);
            boolean suspended=Boolean.TRUE.equals(w.get("frozen"));
            w.put("active",active);
            if(!active || suspended!=(boolean)w.get("suspended")) {
                w.put("suspended",suspended);
                if(suspended) w.put("watch_state","UNAVAILABLE");
                db.update("""
                    UPDATE urgent_watch SET active=?,suspended=?,watch_state=?,ended_reason=?,version=version+1,updated_at=now() WHERE id=?
                    """,active,suspended,w.get("watch_state"),active?null:"INELIGIBLE",w.get("id"));
                changed.add((UUID)w.get("watcher_user_id"));
            }
        }
        var kits=watches.isEmpty()?Map.<UUID,Kit>of():kit.calculate();
        var arrivals=arrivals(kits);
        var required=new LinkedHashSet<Receipt>();
        for(var w:watches) {
            if(!(boolean)w.get("active") || (boolean)w.get("suspended")) continue;
            var id=(UUID)w.get("id");
            var k=kits.get(w.get("plan_line_id"));
            if(k==null) continue;
            var matches=arrivals.stream().filter(a->k.shortages().contains(a.material)).toList();
            required.addAll(matches);
            String state=matches.isEmpty()?k.state():"ARRIVED";
            boolean ready=state.equals("READY") && !state.equals(w.get("watch_state")) && !id.equals(baseline)
                && !Boolean.TRUE.equals(w.get("suspended"));
            if(!state.equals(w.get("watch_state")) || k.shared()!=(boolean)w.get("shared_material_warning")) {
                db.update("""
                    UPDATE urgent_watch SET watch_state=?,shared_material_warning=?,epoch=epoch+?,version=version+1,updated_at=now()
                    WHERE id=? AND active
                    """,state,k.shared(),ready?1:0,id);
                changed.add((UUID)w.get("watcher_user_id"));
            }
            if(ready) {
                var u=users.get(w.get("watcher_user_id"));
                if(u!=null && u.allowed(Document.productionPlan,false))
                    issue(u,Document.productionPlan,(UUID)w.get("plan_id"),(String)w.get("bill_no"),"READY",id,
                        "ready/"+id+"/"+(((Number)w.get("epoch")).longValue()+1),changed);
            }
        }
        // WATCH is queued above. Only the ordered pump may reconcile shared tasks.
        if(baseline!=null) return true;
        changed.addAll(db.queryForList(INVALIDATE+"""
            AND intent='READY' AND NOT EXISTS(SELECT FROM urgent_watch w WHERE w.id=watch_id
              AND w.active AND NOT w.suspended AND w.watch_state='READY') RETURNING assignee_user_id
            """,UUID.class));
        var existing=db.queryForList("""
            SELECT id,doc_id,doc_type,assignee_user_id,status FROM collab_task WHERE intent='ARRIVAL'
            AND (status='OPEN' OR status='DONE' AND source_version=CASE doc_type
                WHEN 'purchaseIn' THEN (SELECT version FROM purchase_in WHERE id=doc_id)
                WHEN 'outsourcingIn' THEN (SELECT version FROM outsourcing_receipt WHERE id=doc_id) END)
            ORDER BY id FOR UPDATE
            """);
        Set<Assignment> wanted=new LinkedHashSet<>();
        boolean assigned=true;
        for(var a:required) {
            boolean found=false;
            for(var u:users.values()) if(u.allowed(a.doc,true) && u.employee()!=null && u.employee().equals(a.employee)) {
                wanted.add(new Assignment(a.doc,a.id,a.no,u)); found=true;
            }
            assigned &= found;
        }
        for(var r:existing) {
            var key=wanted.stream().filter(x->x.id.equals(r.get("doc_id")) && x.doc.name().equals(r.get("doc_type"))
                && x.person.id().equals(r.get("assignee_user_id"))).findFirst();
            if(key.isPresent()) wanted.remove(key.get());
            else if("OPEN".equals(r.get("status"))) {
                db.update(INVALIDATE+" AND id=?",r.get("id"));
                changed.add((UUID)r.get("assignee_user_id"));
            }
        }
        for(var a:wanted) issue(a.person,a.doc,a.id,a.no,"ARRIVAL",null,"arrival/"+a.id+"/"+a.person.id()+"/"+UUID.randomUUID(),changed);
        signals.notifyAfterCommit(changed);
        return assigned;
    }
    private record Assignment(Document doc,UUID id,String no,Person person) {}
    private void issue(Person person,Document doc,UUID id,String no,String intent,UUID watch,String key,Set<UUID> changed) {
        if(db.update("""
            INSERT INTO collab_task(assignee_user_id,assignee_display_name,task_type,intent,doc_type,doc_id,doc_no,summary_code,watch_id,dedup_key,source_version)
            VALUES(?,?,'TODO',?,?,?,?,?,?,?,?) ON CONFLICT(dedup_key) DO NOTHING
            """,person.id(),person.name(),intent,doc.name(),id,no,intent,watch,key,watch==null?db.queryForObject(
                "SELECT version FROM "+doc.table+" WHERE id=?",Long.class,id):null)>0) changed.add(person.id());
    }
}
