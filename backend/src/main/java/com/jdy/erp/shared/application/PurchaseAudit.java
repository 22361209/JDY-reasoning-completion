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
    private static final ThreadLocal<List<OperationLogCommand>> EVENTS = new ThreadLocal<>();

    public PurchaseAudit(OperationLogService logs, TenantJdbc db, CurrentSessionService session) {
        this.logs = logs;
        this.db = db;
        this.session = session;
    }

    static boolean collect(OperationLogCommand event) {
        return "PURCHASE".equals(event.module()) && EVENTS.get() != null && EVENTS.get().add(event);
    }

    public record Command(String action, UUID requestId, String hash, String reason, UUID correlationId) {}

    public Map<String,Object> replay(Command cmd, String table) {
        if (cmd.requestId() == null) return null;
        var rows = db.queryForList("""
            SELECT b.bill_no AS "billNo", b.id::text AS id, b.version, b.status,
                   a.after_state->>'payloadHash' AS hash
            FROM sys_operation_log a LEFT JOIN %s b ON b.id=a.target_id
            WHERE a.account_set_id=?::uuid AND a.operated_by=?::uuid AND a.module_code='PURCHASE'
            AND a.action_code=? AND a.success AND a.after_state->>'requestId'=?
            """.formatted(table), TenantContext.requireTenant().accountSetId(), session.currentUserId(),
            cmd.action(), cmd.requestId().toString());
        if (rows.isEmpty()) return null;
        var result = new LinkedHashMap<>(rows.getFirst());
        if (!cmd.hash().equals(result.remove("hash"))) throw PurchaseWriteCoordinator.conflict("请求编号已用于不同内容");
        if (result.get("id")==null) throw PurchaseWriteCoordinator.conflict("请求已处理，原单据已失效");
        result.put("replayed",true);
        return result;
    }

    public Map<String,Object> record(Command cmd, String table, Map<String,Object> before,
            Supplier<Map<String,Object>> write, Supplier<Map<String,Object>> read) {
        var events = new ArrayList<OperationLogCommand>();
        if (EVENTS.get()!=null) throw new IllegalStateException("Nested purchase command");
        EVENTS.set(events);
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
                logs.logCurrent(OperationLogCommand.success("PURCHASE",event.action(),event.targetType(),
                    event.targetId(),event.targetNo(),event.beforeState(),child));
            }
        }
        if (!before.isEmpty()) {
            old.put(VERSION,before.get("version"));
            old.put(STATUS,before.get("status"));
            old.put(LINE_COUNT,before.get("line_count"));
            if (before.get("line_ids") instanceof String ids) old.put(LINE_IDS,List.of(ids.split(",")));
        }
        state.put(STATUS,after.getOrDefault("status","DELETED"));
        var meta = new EnumMap<StateField,Object>(StateField.class);
        meta.put(VERSION,target.get("version"));
        meta.put(CORRELATION_ID,cmd.correlationId());
        meta.put(LINE_COUNT,after.getOrDefault("line_count",0));
        if (after.get("line_ids") instanceof String ids) meta.put(LINE_IDS,List.of(ids.split(",")));
        if (!state.containsKey(VOID_REASON)) meta.put(CHANGE_REASON,cmd.reason());
        meta.put(RESULT_IDS,List.of(id));
        if (cmd.requestId()!=null) {
            meta.put(REQUEST_ID,cmd.requestId());
            meta.put(PAYLOAD_HASH,cmd.hash());
        }
        // A legacy void reason may already consume the entire 8 KiB after-state allowance.
        if (state.containsKey(VOID_REASON) && cmd.requestId()==null &&
                state.get(VOID_REASON).toString().getBytes(java.nio.charset.StandardCharsets.UTF_8).length>6000) {
            old.put(CORRELATION_ID,cmd.correlationId());
        } else state.putAll(meta);
        logs.logCurrent(OperationLogCommand.success("PURCHASE",cmd.action(),table,id,no,old,state));
        if (!after.isEmpty()) {
            result.put("version",after.get("version"));
            result.put("id",id.toString());
        }
        return result;
    }
}
