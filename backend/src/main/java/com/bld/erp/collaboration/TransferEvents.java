package com.bld.erp.collaboration;

import com.bld.erp.system.tenant.TenantJdbc;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.*;
import org.springframework.stereotype.Component;

/** Transactional outbox. The pump resolves the current manager only after commit. */
@Component
public class TransferEvents {
    private final TenantJdbc db;
    private final ObjectMapper json;
    private final RefreshSignals signals;

    public TransferEvents(TenantJdbc db, ObjectMapper json, RefreshSignals signals) {
        this.db=db;
        this.json=json;
        this.signals=signals;
    }

    public void enqueue(String kind, UUID subject, String key, Map<String,Object> params) {
        db.update("""
            INSERT INTO collab_event(kind,source_type,source_id,event_key,affected_keys)
            VALUES(?,'plantTransfer',?,?,?::jsonb) ON CONFLICT(event_key) DO NOTHING
            """,kind,subject,key,json.valueToTree(params).toString());
        db.queryForList("SELECT set_config('erp.collaboration','pending',true)");
    }

    boolean deliver(UUID event, Map<UUID,CollaborationAccess.Person> users) {
        var rows=db.queryForList("""
            SELECT kind,event_key,affected_keys::text params,affected_keys->>'message' message,
              (SELECT min(e.code) FROM md_employee e WHERE e.enabled AND e.audit_status='AUDITED'
                AND e.name=CASE WHEN kind='TRANSFER_SHORT' THEN
                    (SELECT manager FROM md_warehouse WHERE id=(affected_keys->>'source')::uuid AND enabled AND audit_status='AUDITED')
                  ELSE (SELECT manager FROM md_production_department WHERE code=affected_keys->>'operation'
                        AND enabled AND audit_status='AUDITED') END AND btrim(e.name)<>'' HAVING count(*)=1) employee
            FROM collab_event WHERE id=? AND kind IN ('TRANSFER_SHORT','RELAY_READY')
            """,event);
        if(rows.isEmpty()) return true;
        var row=rows.getFirst();
        boolean shortage="TRANSFER_SHORT".equals(row.get("kind"));
        String right=shortage?"inventory.stock_transfer.audit":"production.relayKanban.read";
        var matches=users.values().stream().filter(u->u.employee()!=null && u.employee().equals(row.get("employee"))).toList();
        if(matches.size()!=1 || !matches.getFirst().rights().contains(right)) {
            db.update("UPDATE collab_event SET error_code='UNASSIGNED',next_retry_at=NULL,version=version+1 WHERE id=?",event);
            return false;
        }
        var person=matches.getFirst();
        if(db.update("""
            INSERT INTO collab_task(assignee_user_id,assignee_display_name,task_type,intent,summary_code,summary_params,remark,dedup_key)
            VALUES(?,?,?,?,?,?::jsonb,?,?) ON CONFLICT(dedup_key) DO NOTHING
            """,person.id(),person.name(),shortage?"TODO":"NOTICE",shortage?"HANDLE":"ACK",row.get("kind"),
            row.get("params"),row.get("message"),row.get("event_key")+"/"+person.id())==1)
            signals.notifyAfterCommit(Set.of(person.id()));
        return true;
    }
}
