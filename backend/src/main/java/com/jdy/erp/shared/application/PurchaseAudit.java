package com.jdy.erp.shared.application;

import java.util.*;
import java.util.function.Supplier;
import com.jdy.erp.system.tenant.TenantContext;
import com.jdy.erp.system.tenant.TenantJdbc;
import com.jdy.erp.system.security.CurrentSessionService;
import org.springframework.stereotype.Component;
import static com.jdy.erp.shared.application.OperationLogCommand.StateField.*;
import com.jdy.erp.shared.application.OperationLogCommand.StateField;

/** Merge lifecycle events into the command log before its only INSERT. */
@Component
public class PurchaseAudit {
    private final OperationLogService logs;
    private final TenantJdbc db;
    private final CurrentSessionService session;
    private record Pending(Command cmd, Map<String,Object> before, List<OperationLogCommand> events) {}
    // Only PurchaseWriteCoordinator starts a command, after locking and revalidating the graph.
    public static boolean graphLocked() { return EVENTS.get() != null; }

    private static final ThreadLocal<Pending> EVENTS = new ThreadLocal<>();

    public PurchaseAudit(OperationLogService logs, TenantJdbc db, CurrentSessionService session) {
        this.logs = logs;
        this.db = db;
        this.session = session;
    }

    static boolean collect(OperationLogCommand event) {
        return "PURCHASE".equals(event.module()) && EVENTS.get() != null && EVENTS.get().events().add(event);
    }

    public record Command(String action, UUID requestId, String hash, String reason, UUID correlationId) {}

    private static Map<StateField,Object> metadata(Command cmd, Map<String,Object> after,
            Object version,Object id,Map<StateField,Object> state) {
        var meta = new EnumMap<StateField,Object>(StateField.class);
        meta.put(VERSION,version);
        meta.put(CORRELATION_ID,cmd.correlationId());
        meta.put(LINE_COUNT,after.getOrDefault("line_count",0));
        if (after.get("line_ids") instanceof String ids) meta.put(LINE_IDS,List.of(ids.split(",")));
        if (!state.containsKey(VOID_REASON)) meta.put(CHANGE_REASON,cmd.reason());
        meta.put(RESULT_IDS,List.of(id));
        if (cmd.requestId()!=null) {
            meta.put(REQUEST_ID,cmd.requestId());
            meta.put(PAYLOAD_HASH,cmd.hash());
        }
        return meta;
    }

    static boolean fitsReturnVoid(OperationLogService logs, Map<StateField,Object> state) {
        var pending=EVENTS.get();
        if (pending==null || compactVoid(pending.cmd(),state)) return logs.fitsStateLimit(state);
        var full=new EnumMap<StateField,Object>(state);
        var before=pending.before();
        full.putAll(metadata(pending.cmd(),before,(Long)before.get("version")+1,before.get("id"),state));
        return logs.fitsStateLimit(full);
    }

    private static boolean compactVoid(Command cmd,Map<StateField,Object> state) {
        return state.containsKey(VOID_REASON) && cmd.requestId()==null &&
            state.get(VOID_REASON).toString().getBytes(java.nio.charset.StandardCharsets.UTF_8).length>6000;
    }

    public Map<String,Object> replay(Command cmd, String table) {
        if (cmd.requestId() == null) return null;
        var rows = db.queryForList("""
            SELECT coalesce(b.bill_no,a.target_no) AS "billNo", b.id::text AS id, b.version, b.status,
                   a.after_state->>'payloadHash' AS hash,
                   array_to_string(ARRAY(SELECT jsonb_array_elements_text(a.after_state::jsonb->'resultIds')),',') AS ids
            FROM sys_operation_log a LEFT JOIN %s b ON b.id=CASE WHEN a.action_code='RED_REVERSE'
                THEN (a.after_state->'resultIds'->>0)::uuid ELSE a.target_id END
            WHERE a.account_set_id=?::uuid AND a.operated_by=?::uuid AND a.module_code='PURCHASE'
            AND a.target_type=? AND a.action_code=? AND a.success AND a.after_state->>'requestId'=?
            """.formatted(table), TenantContext.requireTenant().accountSetId(), session.currentUserId(),
            table, cmd.action(), cmd.requestId().toString());
        if (rows.isEmpty()) return null;
        var result = new LinkedHashMap<>(rows.getFirst());
        if (!cmd.hash().equals(result.remove("hash"))) throw PurchaseWriteCoordinator.conflict("请求编号已用于不同内容");
        if (cmd.action().equals("DELETE"))
            return Map.of("billNo",result.get("billNo"),"status","DELETED","replayed",true);
        if (result.get("id")==null) throw PurchaseWriteCoordinator.conflict("请求已处理，原单据已失效");
        var ids=result.remove("ids");
        if ("ORDERS".equals(cmd.action())) {
            result.put("orders",orderResults(Arrays.asList(ids.toString().split(","))));
        }
        result.put("replayed",true);
        return result;
    }

    public List<Map<String,Object>> orderResults(List<String> ids) {
        var orders=new ArrayList<Map<String,Object>>();
        for (String key:ids) {
            var rows=db.queryForList("""
                SELECT id::text AS id,bill_no AS "billNo",version FROM purchase_order WHERE id=?::uuid
                """,key);
            if (rows.size()!=1) throw PurchaseWriteCoordinator.conflict("转单结果已删除，请刷新");
            var order=new LinkedHashMap<>(rows.getFirst());
            order.put("lines",db.queryForList("""
                SELECT id,line_no AS "lineNo",source_requisition_line_id AS "lineId",qty
                FROM purchase_order_line WHERE order_id=?::uuid ORDER BY line_no
                """,key));
            orders.add(order);
        }
        return orders;
    }

    void releaseRed(UUID blueId, long version, String redNo) {
        var rows = db.queryForList("""
            UPDATE purchase_in SET version=version+1,updated_at=now()
            WHERE id=? AND version=? RETURNING bill_no
            """,String.class,blueId,version);
        if (rows.size()!=1) throw new PurchaseWriteCoordinator.VersionConflict("红冲来源已变更，请刷新");
        logs.logCurrent(OperationLogCommand.success("PURCHASE","RELEASE_RED","purchase_in",blueId,rows.getFirst(),
            OperationLogCommand.state(VERSION,version),
            OperationLogCommand.state(VERSION,version+1,SOURCE_NOS,List.of(redNo),CHANGE_REASON,"解除草稿红冲关联")));
    }

    Map<String,Object> record(Command cmd, String table, Map<String,Object> before,
            Supplier<Map<String,Object>> write, Supplier<Map<String,Object>> read) {
        var events = new ArrayList<OperationLogCommand>();
        if (EVENTS.get()!=null) throw new IllegalStateException("Nested purchase command");
        EVENTS.set(new Pending(cmd,before,events));
        Map<String,Object> result;
        try {
            result = new LinkedHashMap<>(write.get());
        } finally {
            EVENTS.remove();
        }
        var after = read.get();
        var target = after.isEmpty() ? before : after;
        var id = (UUID)target.get("id");
        var no = (String)target.get("bill_no");
        var old = new EnumMap<StateField,Object>(StateField.class);
        var state = new EnumMap<StateField,Object>(StateField.class);
        for (var event : events) {
            if (no.equals(event.targetNo())) {
                old.putAll(event.beforeState());
                state.putAll(event.afterState());
            } else {
                var child = new EnumMap<StateField,Object>(StateField.class);
                child.putAll(event.afterState());
                child.put(CORRELATION_ID,cmd.correlationId());
                child.putIfAbsent(SOURCE_NOS,List.of(no));
                child.putIfAbsent(CHANGE_REASON,cmd.reason());
                if ("CREATE_RED_DRAFT".equals(event.action())) {
                    child.put(VERSION,0L);
                    result.put("id",event.targetId().toString());
                    result.put("version",0L);
                }
                logs.logCurrent(OperationLogCommand.success("PURCHASE",event.action(),event.targetType(),
                    event.targetId(),event.targetNo(),event.beforeState(),child));
            }
        }
        if (!before.isEmpty()) {
            old.put(VERSION,before.get("version"));
            old.put(STATUS,before.get("status"));
            if (before.get("sources") instanceof List<?> sources && !sources.isEmpty()) old.put(SOURCE_NOS,sources);
            old.put(LINE_COUNT,before.get("line_count"));
            if (before.get("line_ids") instanceof String ids) old.put(LINE_IDS,List.of(ids.split(",")));
        }
        state.put(STATUS,after.getOrDefault("status","DELETED"));
        boolean red=cmd.action().equals("RED_REVERSE");
        if (red) state.put(SOURCE_NOS,List.of(result.get("billNo")));
        else if (!cmd.action().equals("VOID") && after.get("sources") instanceof List<?> sources && !sources.isEmpty())
            state.put(SOURCE_NOS,sources);
        var meta=metadata(cmd,after,after.get("version"),red ? result.get("id") : id,state);
        // A legacy void reason may already consume the entire 8 KiB after-state allowance.
        if ("ORDERS".equals(cmd.action())) {
            meta.put(RESULT_IDS,result.remove("resultIds"));
            if (result.remove("confirmedDrafts") instanceof List<?> drafts && !drafts.isEmpty()) {
                meta.put(CONFIRM_DRAFTS,true);
                meta.put(DRAFT_NOS,drafts);
            }
        }
        if (compactVoid(cmd,state)) {
            old.put(CORRELATION_ID,cmd.correlationId());
        } else state.putAll(meta);
        if (!logs.fitsStateLimit(old) || !logs.fitsStateLimit(state))
            throw new org.springframework.web.server.ResponseStatusException(
                org.springframework.http.HttpStatus.BAD_REQUEST,"操作摘要超过 8 KiB，请缩短原因");
        logs.logCurrent(OperationLogCommand.success("PURCHASE",cmd.action(),table,id,no,old,state));
        if (!after.isEmpty() && !red) {
            result.put("version",after.get("version"));
            result.put("id",id.toString());
        }
        return result;
    }
}
