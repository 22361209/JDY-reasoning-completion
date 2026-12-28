package com.bld.erp.shared.application;

import com.bld.erp.system.security.CurrentSessionService;
import com.bld.erp.system.tenant.TenantJdbc;
import com.bld.erp.system.tenant.TenantTransactional;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Arrays;
import java.util.UUID;
import java.util.function.Supplier;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.web.server.ResponseStatusException;

/** Receipt, business mutation and audit commit together in the selected tenant. */
@Service
public class CatalogWriteReceipts {
    private final TenantJdbc db;
    private final CurrentSessionService sessions;
    private static final ObjectMapper JSON = new ObjectMapper().enable(SerializationFeature.ORDER_MAP_ENTRIES_BY_KEYS);

    public CatalogWriteReceipts(TenantJdbc db, CurrentSessionService sessions) {
        this.db = db;
        this.sessions = sessions;
    }

    @TenantTransactional(propagation = Propagation.MANDATORY)
    public <T> T once(UUID requestId, String operation, Object payload, Class<T> type, Supplier<T> write) {
        if (requestId == null) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "请求标识不能为空");
        var actor = UUID.fromString(sessions.currentUserId());
        try {
            byte[] hash = MessageDigest.getInstance("SHA-256").digest(JSON.writeValueAsBytes(payload));
            db.queryForList("SELECT pg_advisory_xact_lock(71011, ?)", requestId.hashCode());
            var rows = db.queryForList("""
                SELECT operation, payload_hash, result::text AS result FROM catalog_write_receipt
                WHERE actor_id=? AND request_id=?
                """, actor, requestId);
            if (!rows.isEmpty()) {
                var old = rows.getFirst();
                if (!operation.equals(old.get("operation")) || !Arrays.equals(hash, (byte[])old.get("payload_hash")))
                    throw new ResponseStatusException(HttpStatus.CONFLICT, "该请求标识已用于不同操作，请刷新后重试");
                return JSON.readValue((String)old.get("result"), type);
            }
            T result = write.get();
            db.update("""
                INSERT INTO catalog_write_receipt(actor_id, request_id, operation, payload_hash, result)
                VALUES (?,?,?,?,?::jsonb)
                """, actor, requestId, operation, hash, JSON.writeValueAsString(result));
            return result;
        } catch (NoSuchAlgorithmException | JsonProcessingException error) {
            throw new IllegalStateException("无法处理写入回执", error);
        }
    }
}
