package com.bld.erp.masterdata.costing;

import com.bld.erp.system.tenant.TenantJdbc;
import com.bld.erp.system.security.CurrentSessionService;
import java.util.*;
import static com.bld.erp.masterdata.costing.CostJson.*;
import org.springframework.web.server.ResponseStatusException;
import static org.springframework.http.HttpStatus.CONFLICT;

/** Serialize changes per tenant. All callers participate in the tenant transaction. */
final class CostLedger {
    private final TenantJdbc db;
    private final CurrentSessionService session;
    CostLedger(TenantJdbc db,CurrentSessionService session) { this.db=db; this.session=session; }
    UUID actor() { return UUID.fromString(session.currentUserId()); }
    long revision() { return db.queryForObject("SELECT version FROM md_cost_revision",Long.class); }
    long lock() { return db.queryForObject("SELECT version FROM md_cost_revision FOR UPDATE",Long.class); }
    static void expect(Long supplied,long actual) {
        if (supplied==null || supplied!=actual) throw new ResponseStatusException(CONFLICT,"内容已更新，请刷新后重试");
    }
    record Receipt(UUID subjectId,long revision) {}
    Optional<Receipt> replay(CostMarket.Change c) {
        var rows=db.query("""
            SELECT subject_id,revision,operator_id=? AND action='MARKET' AND payload=?::jsonb
            FROM md_cost_audit WHERE request_id=?
            """,(rs,i)->{
                if (!rs.getBoolean(3)) throw new ResponseStatusException(CONFLICT,"调价请求编号已使用");
                return new Receipt(rs.getObject(1,UUID.class),rs.getLong(2));
            },actor(),write(c),c.requestId());
        return rows.stream().findFirst();
    }
    Receipt record(UUID request,String action,UUID subject,Object payload,Object before,Object after,Object impact,String reason) {
        var revision=db.queryForObject("UPDATE md_cost_revision SET version=version+1 RETURNING version",Long.class);
        db.update("""
            INSERT INTO md_cost_audit(request_id,revision,action,subject_id,payload,before_data,after_data,impact,reason,operator_id,operator_name)
            VALUES (?,?,?,?,?::jsonb,?::jsonb,?::jsonb,?::jsonb,?,?,?)
            """,request,revision,action,subject,write(payload),write(before),write(after),write(impact),reason,actor(),session.currentUsername());
        return new Receipt(subject,revision);
    }
    List<?> history(int page) {
        CostMath.check(page>0);
        return db.query("""
            SELECT jsonb_build_object('requestId',request_id,'revision',revision,'action',action,'subjectId',subject_id,
              'payload',payload,'before',before_data,'after',after_data,'impact',impact,'reason',reason,
              'operator',operator_name,'operatedAt',operated_at)::text FROM md_cost_audit
            ORDER BY revision DESC LIMIT 25 OFFSET ?
            """,(rs,i)->read(rs.getString(1),com.fasterxml.jackson.databind.JsonNode.class),(page-1L)*25);
    }
}
