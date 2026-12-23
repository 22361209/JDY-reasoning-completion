package com.jdy.erp.production.application;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.jdy.erp.shared.application.OperationLogCommand;
import com.jdy.erp.shared.application.OperationLogService;
import com.jdy.erp.system.security.CurrentSessionService;
import com.jdy.erp.system.tenant.TenantContext;
import com.jdy.erp.system.tenant.TenantJdbc;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;
import static com.jdy.erp.shared.application.OperationLogCommand.StateField.*;

@Component
public record ProductionAudit(TenantJdbc db, CurrentSessionService session, OperationLogService logs, ObjectMapper json) {
    record Command(String table, String action, UUID requestId, String hash, String reason) {}

    Command command(String table, String action, UUID requestId, String number, JsonNode body, String reason) {
        String hash = requestId == null ? null : db.queryForObject(
            "SELECT encode(sha256(convert_to(jsonb_build_array(?::text,?::jsonb)::text,'UTF8')),'hex')",
            String.class, number, body.toString());
        return new Command(table, "CMD_" + action, requestId, hash, reason);
    }

    Map<String,Object> replay(Command c) {
        if (c.requestId()==null) return null;
        var rows=db.queryForList("""
            SELECT after_state->>'payloadHash' AS hash,after_state->>'receipt' AS receipt,after_state->>'correlationId' AS correlation
            FROM sys_operation_log WHERE module_code='PRODUCTION' AND success
              AND account_set_id=?::uuid AND operated_by=?::uuid AND target_type=? AND action_code=?
              AND after_state->>'requestId'=?
            """, TenantContext.requireTenant().accountSetId(),session.currentUserId(),c.table(),c.action(),c.requestId().toString());
        if (rows.isEmpty()) return null;
        if (!c.hash().equals(rows.getFirst().get("hash")))
            throw new ResponseStatusException(HttpStatus.CONFLICT,"请求编号已用于不同内容");
        try {
            var row=rows.getFirst();
            String receipt=(String)row.get("receipt");
            if (receipt==null) {
                String parts=db.queryForObject("""
                    SELECT string_agg(after_state->>'receipt','' ORDER BY (after_state->>'lineCount')::int)
                    FROM sys_operation_log WHERE module_code='PRODUCTION' AND success AND action_code='RECEIPT_PART'
                        AND account_set_id=?::uuid AND operated_by=?::uuid AND after_state->>'correlationId'=?
                    """,String.class,TenantContext.requireTenant().accountSetId(),session.currentUserId(),row.get("correlation"));
                return json.readValue(Base64.getDecoder().decode(parts),new com.fasterxml.jackson.core.type.TypeReference<>() {});
            }
            return json.readValue(receipt,new com.fasterxml.jackson.core.type.TypeReference<>() {});
        } catch (java.io.IOException ex) { throw new IllegalStateException("无法读取生产回执",ex); }
    }

    void record(Command c, UUID id, String number, Map<String,Object> result) {
        var state=new EnumMap<OperationLogCommand.StateField,Object>(OperationLogCommand.StateField.class);
        if (c.requestId()!=null) {
            state.put(REQUEST_ID,c.requestId());
            state.put(PAYLOAD_HASH,c.hash());
            byte[] receipt=json.valueToTree(result).toString().getBytes(java.nio.charset.StandardCharsets.UTF_8);
            if (json.valueToTree(new String(receipt,java.nio.charset.StandardCharsets.UTF_8)).toString()
                    .getBytes(java.nio.charset.StandardCharsets.UTF_8).length
                    +json.valueToTree(c.reason()).toString().getBytes(java.nio.charset.StandardCharsets.UTF_8).length<=7200) {
                state.put(RECEIPT,new String(receipt,java.nio.charset.StandardCharsets.UTF_8));
            } else {
                // Keep each audit entry below the common 8 KiB limit. Only the root carries requestId.
                UUID correlation=UUID.randomUUID();
                state.put(CORRELATION_ID,correlation);
                var encoded=Base64.getEncoder().encodeToString(receipt);
                for (int i=0;i<encoded.length();i+=7000) {
                    logs.logCurrent(OperationLogCommand.success("PRODUCTION","RECEIPT_PART",c.table(),id,number,
                        Map.of(),OperationLogCommand.state(CORRELATION_ID,correlation,LINE_COUNT,i/7000,
                            RECEIPT,encoded.substring(i,Math.min(i+7000,encoded.length())))));
                }
            }
        }
        if (!c.reason().isBlank()) state.put(CHANGE_REASON,c.reason());
        if (result.containsKey("version")) state.put(VERSION,result.get("version"));
        logs.logCurrent(OperationLogCommand.success("PRODUCTION",c.action(),c.table(),id,number,Map.of(),state));
    }
}
