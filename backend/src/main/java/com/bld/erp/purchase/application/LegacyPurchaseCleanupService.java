package com.bld.erp.purchase.application;

import java.util.*;
import com.bld.erp.shared.application.*;
import com.bld.erp.system.security.*;
import com.bld.erp.system.tenant.*;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

import static com.bld.erp.shared.application.OperationLogCommand.StateField.*;
import static com.bld.erp.shared.application.PurchaseWriteCoordinator.conflict;

@Service
public class LegacyPurchaseCleanupService {
    private final org.springframework.transaction.support.TransactionTemplate transaction;
    private final TenantJdbc db;
    private final CurrentPermissionService access;
    private final DocumentPermissionPolicy documents;
    private final CurrentSessionService session;
    private final OperationLogService logs;
    private final PurchaseAudit audit;
    private final PurchaseWriteCoordinator writes;

    public LegacyPurchaseCleanupService(TenantJdbc db, CurrentPermissionService access,
            DocumentPermissionPolicy documents, CurrentSessionService session, OperationLogService logs,
            PurchaseWriteCoordinator writes, PurchaseAudit audit,
            @org.springframework.beans.factory.annotation.Qualifier("tenantTransactionManager")
            org.springframework.transaction.PlatformTransactionManager manager) {
        this.transaction = new org.springframework.transaction.support.TransactionTemplate(manager);
        this.audit=audit;
        this.db=db;
        this.access=access;
        this.documents=documents;
        this.session=session;
        this.logs=logs;
        this.writes=writes;
    }

    private static final String REPORT = """
        WITH legacy AS (
          SELECT o.id,o.bill_no,o.status,o.version,o.supplier_id,l.id AS line_id,l.qty,l.received_qty,
            l.source_purchase_plan_id AS plan_id,l.source_purchase_plan_no AS plan_no,
            l.source_purchase_plan_line_id AS plan_line_id,l.source_purchase_plan_line_no AS plan_line_no,
            CASE
              WHEN num_nonnulls(l.source_purchase_plan_id,l.source_purchase_plan_no,
                l.source_purchase_plan_line_id,l.source_purchase_plan_line_no)<4 THEN '缺键'
              WHEN p.id IS NULL OR pl.id IS NULL OR p.retired_at IS NOT NULL THEN '失联'
              WHEN p.bill_no<>l.source_purchase_plan_no OR p.supplier_id<>o.supplier_id OR pl.plan_id<>p.id
                OR pl.line_no<>l.source_purchase_plan_line_no OR pl.product_id<>l.product_id THEN '错配'
              WHEN count(*) OVER (PARTITION BY o.id,pl.id)>1 THEN '重复'
              ELSE '历史来源' END AS issue
          FROM purchase_order o JOIN purchase_order_line l ON l.order_id=o.id
          LEFT JOIN purchase_plan p ON p.id=l.source_purchase_plan_id
          LEFT JOIN purchase_plan_line pl ON pl.id=l.source_purchase_plan_line_id
          WHERE num_nonnulls(l.source_purchase_plan_id,l.source_purchase_plan_no,
            l.source_purchase_plan_line_id,l.source_purchase_plan_line_no)>0
        ), inventory AS (
          SELECT DISTINCT o.id,i.bill_no AS receipt,red.bill_no AS reversal,r.bill_no AS returned
          FROM legacy o JOIN purchase_in i ON i.source_order_id=o.id OR EXISTS
            (SELECT FROM purchase_in_line l WHERE l.bill_id=i.id AND l.source_order_no=o.bill_no)
          LEFT JOIN purchase_in red ON red.red_source_bill_id=i.id
          LEFT JOIN purchase_return_line rl ON rl.source_in_no=i.bill_no
          LEFT JOIN purchase_return r ON r.id=rl.bill_id
        ), report AS (
          SELECT 'ORDER' AS kind,o.id,o.bill_no,o.status,o.version,
            string_agg(DISTINCT issue, '、' ORDER BY issue) AS issue,sum(qty-received_qty) AS remaining,
            (SELECT string_agg(concat_ws(' → ',receipt,returned,reversal),'、' ORDER BY receipt,returned,reversal)
              FROM inventory i WHERE i.id=o.id) AS downstream,
            jsonb_agg(to_jsonb(o) ORDER BY o.line_id) AS evidence
          FROM legacy o GROUP BY o.id,o.bill_no,o.status,o.version
          UNION ALL
          SELECT 'PLAN',p.id,p.bill_no,p.status,p.version,
            CASE WHEN count(l.id)=0 THEN '缺明细'
              WHEN bool_or(r.bill_no IS DISTINCT FROM p.source_requisition_no OR rl.requisition_id IS DISTINCT FROM r.id
                OR l.source_requisition_line_no<>rl.line_no OR l.source_requisition_no<>r.bill_no
                OR l.product_id<>rl.product_id) THEN '请购错配'
              ELSE '请购 '||p.source_requisition_no END,
            sum(l.qty-l.ordered_qty),
            (SELECT string_agg(DISTINCT a.bill_no,'、' ORDER BY a.bill_no) FROM legacy a
             WHERE a.status<>'VOID' AND (a.plan_id=p.id OR a.plan_no=p.bill_no OR a.plan_line_id IN
                (SELECT id FROM purchase_plan_line WHERE plan_id=p.id))),
            jsonb_agg(jsonb_build_array(l.id,l.source_requisition_line_id,l.qty,l.ordered_qty) ORDER BY l.id)
          FROM purchase_plan p LEFT JOIN purchase_plan_line l ON l.plan_id=p.id
          LEFT JOIN purchase_requisition r ON r.id=p.source_requisition_id
          LEFT JOIN purchase_requisition_line rl ON rl.id=l.source_requisition_line_id
          WHERE p.retired_at IS NULL GROUP BY p.id
        )
        SELECT kind,id,bill_no AS "billNo",status,version,issue,remaining,downstream,
            encode(sha256(convert_to(to_jsonb(report)::text,'UTF8')),'hex') AS digest FROM report
        """;

    private void authorize() {
        TenantContext.requireTenant();
        access.requirePermission("system.account_set.manage");
        for (var type:List.of("purchaseRequisition","purchasePlan","purchaseOrder","purchaseIn","purchaseReturn"))
            documents.requirePermission(type,DocumentAction.READ);
    }

    @TenantTransactional(readOnly = true)
    public List<Map<String,Object>> preview(int page) {
        authorize();
        if (page<1 || page>1000000) throw invalid();
        return db.queryForList(REPORT+" WHERE status<>'VOID' ORDER BY kind,bill_no,id LIMIT 30 OFFSET ?",(page-1)*30);
    }

    public record Cleanup(String kind,UUID id,Long expectedVersion,String digest,String reason,
        @com.fasterxml.jackson.annotation.JsonProperty(access = com.fasterxml.jackson.annotation.JsonProperty.Access.WRITE_ONLY)
        String password,UUID requestId) {
        @Override public String toString() { return "Cleanup[redacted]"; }
    }

    private ResponseStatusException invalid() {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST,"请提供单据、版本、预览摘要、当前密码和处理原因");
    }

    public Map<String,Object> cleanup(Cleanup request) {
        authorize();
        if (request==null || request.requestId()==null || request.id()==null || request.expectedVersion()==null || request.digest()==null ||
            request.reason()==null || request.reason().isBlank() || request.reason().length()>500 ||
            request.password()==null || request.password().isBlank() ||
            !("PLAN".equals(request.kind()) || "ORDER".equals(request.kind()))) throw invalid();
        boolean plan="PLAN".equals(request.kind());
        String type=plan?"purchasePlan":"purchaseOrder";
        String table=plan?"purchase_plan":"purchase_order";
        documents.requirePermission(type,DocumentAction.DELETE);
        session.verifyCurrentPassword(request.password());
        return transaction.execute(status -> apply(request, plan, type, table));
    }

    private Map<String,Object> apply(Cleanup request, boolean plan, String type, String table) {
        PurchaseWriteCoordinator.enter(db);
        var candidates=db.queryForList("SELECT bill_no,status FROM "+table+" WHERE id=?",request.id());
        if (candidates.isEmpty()) throw conflict("单据已失效");
        var no=candidates.getFirst().get("bill_no").toString();
        if ("AUDITED".equals(candidates.getFirst().get("status"))) documents.requirePermission(type,DocumentAction.REVERSE);
        String action=plan?"RETIRE_PLAN":"VOID_LEGACY_ORDER";
        var payload=com.fasterxml.jackson.databind.node.JsonNodeFactory.instance.objectNode()
            .put("id",request.id().toString()).put("version",request.expectedVersion())
            .put("digest",request.digest()).put("reason",request.reason().trim());
        var cmd=new PurchaseAudit.Command(action,request.requestId(),PurchaseWriteCoordinator.digest(payload,table),
            request.reason().trim(),UUID.randomUUID());
        var replay=audit.replay(cmd,table);
        if (replay!=null) return replay;
        writes.lockLegacy(no);
        var rows=db.queryForList(REPORT+" WHERE kind=? AND id=?",request.kind(),request.id());
        if (rows.size()!=1 || !request.digest().equals(rows.getFirst().get("digest"))
                || !request.expectedVersion().equals(rows.getFirst().get("version"))) throw conflict("预览已过期，请刷新");
        var row=rows.getFirst();
        if (row.get("downstream")!=null) throw conflict("请先处理下游单据 "+row.get("downstream"));
        var actor=UUID.fromString(session.currentUserId());
        var correlation=cmd.correlationId();
        int count;
        if (plan) {
            if ("请购错配".equals(row.get("issue"))) throw conflict("请购来源错配，须人工核查");
            count=db.update("""
                UPDATE purchase_plan SET retired_at=now(),retired_by=?,retire_reason=?,version=version+1,updated_at=now()
                WHERE id=? AND version=? AND retired_at IS NULL
                """,actor,request.reason().trim(),request.id(),request.expectedVersion());
            db.update("""
                UPDATE purchase_requisition_line r SET planned_qty=coalesce((
                    SELECT sum(l.qty) FROM purchase_plan_line l JOIN purchase_plan p ON p.id=l.plan_id
                    WHERE l.source_requisition_line_id=r.id AND p.retired_at IS NULL AND p.status='AUDITED'),0),
                    updated_at=now()
                WHERE r.id IN (SELECT source_requisition_line_id FROM purchase_plan_line WHERE plan_id=?)
                """,request.id());
            var source=db.queryForMap("""
                UPDATE purchase_requisition SET version=version+1,updated_at=now()
                WHERE id=(SELECT source_requisition_id FROM purchase_plan WHERE id=?)
                RETURNING id,bill_no,version
                """,request.id());
            logs.logCurrent(OperationLogCommand.success("PURCHASE","RECALCULATE_PLANNED","purchase_requisition",
                (UUID)source.get("id"),source.get("bill_no").toString(),
                OperationLogCommand.state(VERSION,(long)source.get("version")-1),
                OperationLogCommand.state(VERSION,source.get("version"),CORRELATION_ID,correlation,SOURCE_NOS,List.of(no))));
        } else {
            if (!db.queryForList("""
                SELECT 1 FROM inv_stock_txn WHERE source_bill_id=? OR source_bill_no=?
                UNION ALL SELECT 1 FROM purchase_order_line WHERE order_id=? AND received_qty<>0
                """,request.id(),no,request.id()).isEmpty()) throw conflict("已有过账或收货记录，不允许清理");
            if ("AUDITED".equals(row.get("status"))) {
                documents.requirePermission(type,DocumentAction.REVERSE);
                if (!"历史来源".equals(row.get("issue")) || !db.queryForList("""
                    SELECT 1 FROM purchase_order_line l LEFT JOIN purchase_plan_line p ON p.id=l.source_purchase_plan_line_id
                    WHERE l.order_id=? AND (p.id IS NULL OR p.ordered_qty<l.qty OR l.source_requisition_line_id IS NOT NULL
                        OR l.source_requisition_no IS NOT NULL OR l.source_requisition_line_no IS NOT NULL)
                    """,request.id()).isEmpty()) throw conflict("来源异常，不能自动释放占用");
                var plans=db.queryForList("""
                    UPDATE purchase_plan SET version=version+1,updated_at=now() WHERE retired_at IS NULL AND id IN (
                        SELECT source_purchase_plan_id FROM purchase_order_line WHERE order_id=?)
                    RETURNING id,bill_no,version
                    """,request.id());
                if (plans.isEmpty()) throw conflict("来源已退役，请核查占用");
                for (var source:plans) {
                    logs.logCurrent(OperationLogCommand.success("PURCHASE","RELEASE_ORDERED","purchase_plan",
                        (UUID)source.get("id"),source.get("bill_no").toString(),
                        OperationLogCommand.state(VERSION,(Long)source.get("version")-1),
                        OperationLogCommand.state(VERSION,source.get("version"),CORRELATION_ID,correlation,SOURCE_NOS,List.of(no))));
                }
                db.update("""
                    UPDATE purchase_plan_line p SET ordered_qty=p.ordered_qty-l.qty
                    FROM purchase_order_line l WHERE l.order_id=? AND p.id=l.source_purchase_plan_line_id
                    """,request.id());
            }
            // Keep the original, including malformed keys, for historical investigations.
            count=db.update("""
                UPDATE purchase_order SET status='VOID',void_reason=?,void_verified_username=?,void_verified_at=now(),
                    updated_at=now(),version=version+1 WHERE id=? AND version=? AND status IN ('DRAFT','AUDITED')
                """,request.reason().trim(),session.currentUsername(),request.id(),request.expectedVersion());
        }
        if (count!=1) throw conflict("单据已变化，请刷新");
        logs.logCurrent(OperationLogCommand.success("PURCHASE",plan?"RETIRE_PLAN":"VOID_LEGACY_ORDER",table,request.id(),no,
            OperationLogCommand.state(VERSION,request.expectedVersion(),STATUS,row.get("status")),
            OperationLogCommand.state(VERSION,request.expectedVersion()+1,STATUS,plan?"RETIRED":"VOID",
                CHANGE_REASON,request.reason().trim(),CORRELATION_ID,correlation,
                REQUEST_ID,cmd.requestId(),PAYLOAD_HASH,cmd.hash(),RESULT_IDS,List.of(request.id()))));
        return Map.of("billNo",no,"version",request.expectedVersion()+1,"id",request.id().toString());
    }
}
