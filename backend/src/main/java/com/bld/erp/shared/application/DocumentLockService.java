package com.bld.erp.shared.application;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;

import com.bld.erp.system.security.CurrentPermissionService;
import com.bld.erp.system.security.CurrentSessionService;
import org.springframework.http.HttpStatus;
import com.bld.erp.system.tenant.TenantContext;
import com.bld.erp.system.tenant.TenantJdbc;
import com.bld.erp.system.tenant.TenantTransactional;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

@Service
public class DocumentLockService {
    private static final int LOCK_TIMEOUT_MINUTES = 30;
    private static final String OVERRIDE_PERMISSION = "document.lock.override";
    // Authorization-only registrations must not silently create lock capabilities.
    private static final Set<String> LOCK_TYPES = Set.of(
        "salesQuote", "salesOrder", "deliveryNotice", "salesOut", "salesReturn",
        "purchaseOrder", "purchaseIn", "purchaseReturn",
        "productionPlan", "productionTask", "materialIssue", "materialReturn", "materialScrap", "productIn",
        "cashTransfer", "otherStockIn", "otherStockOut", "stockTransfer", "stockCount", "stockCountGain", "stockCountLoss"
    );
    private final OperationLogService logs;
    private final TenantJdbc jdbcTemplate;
    private final CurrentSessionService currentSessionService;
    private final CurrentPermissionService permissionService;
    private final DocumentPermissionPolicy documentPermissionPolicy;

    public DocumentLockService(
        OperationLogService logs, TenantJdbc jdbcTemplate,
        CurrentSessionService currentSessionService,
        CurrentPermissionService permissionService,
        DocumentPermissionPolicy documentPermissionPolicy
    ) {
        this.logs = logs;
        this.jdbcTemplate = jdbcTemplate;
        this.currentSessionService = currentSessionService;
        this.permissionService = permissionService;
        this.documentPermissionPolicy = documentPermissionPolicy;
    }

    @TenantTransactional
    public Map<String, Object> acquire(String documentType, String billNo) {
        guardDocumentKey(documentType, billNo);
        guardPurchaseOrderSources(documentType, billNo);
        cleanupExpired();
        var currentUserId = currentSessionService.currentUserId();
        var currentUsername = currentSessionService.currentUsername();
        var currentDisplayName = currentSessionService.currentDisplayName();
        var existing = current(documentType, billNo);
        if (existing.isEmpty() || currentUserId.equals(String.valueOf(existing.get("holderUserId")))) {
            jdbcTemplate.update("""
                INSERT INTO doc_edit_lock (
                    document_type,
                    bill_no,
                    holder_user_id,
                    holder_username,
                    holder_display_name, holder_generation,
                    acquired_at,
                    expires_at
                )
                VALUES (?, ?, ?::uuid, ?, ?, ?, clock_timestamp(), now() + (? || ' minutes')::interval)
                ON CONFLICT (document_type, bill_no) DO UPDATE
                SET holder_user_id = EXCLUDED.holder_user_id,
                    holder_username = EXCLUDED.holder_username,
                    holder_display_name = EXCLUDED.holder_display_name, holder_generation = EXCLUDED.holder_generation,
                    acquired_at = clock_timestamp(),
                    expires_at = EXCLUDED.expires_at
                """, documentType, billNo, currentUserId, currentUsername, currentDisplayName, currentSessionService.currentSessionGeneration(), LOCK_TIMEOUT_MINUTES);
            return status(documentType, billNo, "editable", false);
        }
        return lockedStatus(existing, false);
    }

    @TenantTransactional
    public Map<String, Object> override(String documentType, String billNo) {
        guardDocumentKey(documentType, billNo);
        documentPermissionPolicy.requirePermission(documentType, DocumentAction.LOCK);
        if (!permissionService.hasPermission(OVERRIDE_PERMISSION)) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "当前角色无权强制解锁单据");
        }
        guardPurchaseOrderSources(documentType, billNo);
        cleanupExpired();
        jdbcTemplate.queryForList("SELECT bill_no FROM doc_edit_lock WHERE document_type=? AND bill_no=? FOR UPDATE",documentType,billNo);
        var previous = current(documentType, billNo);
        jdbcTemplate.update("""
            INSERT INTO doc_edit_lock (
                document_type,
                bill_no,
                holder_user_id,
                holder_username,
                holder_display_name, holder_generation,
                acquired_at,
                expires_at
            )
            VALUES (?, ?, ?::uuid, ?, ?, ?, clock_timestamp(), now() + (? || ' minutes')::interval)
            ON CONFLICT (document_type, bill_no) DO UPDATE
            SET holder_user_id = EXCLUDED.holder_user_id,
                holder_username = EXCLUDED.holder_username,
                holder_display_name = EXCLUDED.holder_display_name, holder_generation = EXCLUDED.holder_generation,
                acquired_at = clock_timestamp(),
                expires_at = EXCLUDED.expires_at
            """,
            documentType,
            billNo,
            currentSessionService.currentUserId(),
            currentSessionService.currentUsername(),
            currentSessionService.currentDisplayName(),
            currentSessionService.currentSessionGeneration(),
            LOCK_TIMEOUT_MINUTES
        );
        logs.logCurrent(OperationLogCommand.success("SECURITY", "OVERRIDE_DOCUMENT_LOCK", "DOCUMENT_LOCK", null, billNo,
            previous.isEmpty() ? Map.of() : OperationLogCommand.state(OperationLogCommand.StateField.USERNAME, previous.get("holderUsername")),
            OperationLogCommand.state(OperationLogCommand.StateField.USERNAME, currentSessionService.currentUsername())));
        return status(documentType, billNo, previous.isEmpty() ? "editable" : "overridden", !previous.isEmpty());
    }

    @TenantTransactional
    public Map<String, Object> release(String documentType, String billNo) {
        guardDocumentKey(documentType, billNo);
        cleanupExpired();
        var deleted = jdbcTemplate.update("""
            DELETE FROM doc_edit_lock
            WHERE document_type = ?
              AND bill_no = ?
              AND holder_user_id = ?::uuid AND holder_generation=?
            """, documentType, billNo, currentSessionService.currentUserId(), currentSessionService.currentSessionGeneration());
        return Map.of("ok", true, "released", deleted > 0);
    }

    @TenantTransactional
    public void releaseIfOwned(String documentType, String billNo) {
        if (!validLockKey(documentType, billNo)) {
            return;
        }
        jdbcTemplate.update("""
            DELETE FROM doc_edit_lock
            WHERE document_type = ?
              AND bill_no = ?
              AND holder_user_id = ?::uuid AND holder_generation=?
            """, documentType, billNo.trim(), currentSessionService.currentUserId(), currentSessionService.currentSessionGeneration());
    }

    public Map<String, Object> status(String documentType, String billNo) {
        guardDocumentKey(documentType, billNo);
        cleanupExpired();
        return status(documentType, billNo, "", false);
    }

    @TenantTransactional
    public void assertWritable(String documentType, String billNo) {
        if (!validLockKey(documentType, billNo)) {
            return;
        }
        guardPurchaseOrderSources(documentType, billNo);
        // current() excludes expired locks. Keep purchase-return void preflight read-only.
        if (!"purchaseReturn".equals(documentType)) cleanupExpired();
        var existing = current(documentType, billNo.trim());
        if (existing.isEmpty()) {
            return;
        }
        if (currentSessionService.currentUserId().equals(String.valueOf(existing.get("holderUserId")))) {
            return;
        }
        throw new ResponseStatusException(
            HttpStatus.LOCKED,
            "锁已被" + existing.get("holderDisplayName") + "夺取，已转只读"
        );
    }

    private Map<String, Object> status(String documentType, String billNo, String mode, boolean overridden) {
        var existing = current(documentType, billNo);
        if (existing.isEmpty()) {
            var result = new LinkedHashMap<String, Object>();
            result.put("mode", mode.isBlank() ? "editable" : mode);
            result.put("locked", false);
            result.put("readOnly", false);
            result.put("canOverride", permissionService.hasPermission(OVERRIDE_PERMISSION));
            result.put("overridden", overridden);
            return result;
        }
        if (currentSessionService.currentUserId().equals(String.valueOf(existing.get("holderUserId")))) {
            var result = new LinkedHashMap<String, Object>();
            result.put("mode", mode.isBlank() ? "editable" : mode);
            result.put("locked", false);
            result.put("readOnly", false);
            result.put("holderName", existing.get("holderDisplayName"));
            result.put("holderUsername", existing.get("holderUsername"));
            result.put("expiresAt", existing.get("expiresAt"));
            result.put("canOverride", permissionService.hasPermission(OVERRIDE_PERMISSION));
            result.put("overridden", overridden);
            return result;
        }
        return lockedStatus(existing, overridden);
    }

    private Map<String, Object> lockedStatus(Map<String, Object> existing, boolean overridden) {
        var result = new LinkedHashMap<String, Object>();
        result.put("mode", "readonly");
        result.put("locked", true);
        result.put("readOnly", true);
        result.put("holderName", existing.get("holderDisplayName"));
        result.put("holderUsername", existing.get("holderUsername"));
        result.put("expiresAt", existing.get("expiresAt"));
        result.put("canOverride", permissionService.hasPermission(OVERRIDE_PERMISSION));
        result.put("overridden", overridden);
        return result;
    }

    private Map<String, Object> current(String documentType, String billNo) {
        var rows = jdbcTemplate.queryForList("""
            SELECT holder_generation, holder_user_id::text AS "holderUserId",
                   holder_username AS "holderUsername",
                   holder_display_name AS "holderDisplayName",
                   acquired_at AS "acquiredAt",
                   expires_at AS "expiresAt"
            FROM doc_edit_lock
            WHERE document_type = ?
              AND bill_no = ?
              AND expires_at > now()
            """, documentType, billNo);
        if (rows.isEmpty()) return Map.of();
        var row = rows.getFirst();
        return currentSessionService.validLockGeneration(row.get("holderUserId").toString(),
            (Integer)row.get("holder_generation"),
            row.get("acquiredAt") instanceof java.sql.Timestamp acquired ? acquired.toInstant() : null) ? row : Map.of();
    }

    private void cleanupExpired() {
        jdbcTemplate.update("DELETE FROM doc_edit_lock WHERE expires_at <= now()");
    }

    private void guardPurchaseOrderSources(String documentType, String billNo) {
        if (documentType.startsWith("purchase")) PurchaseWriteCoordinator.enter(jdbcTemplate);
        if (!"purchaseOrder".equals(documentType)) return;
        // Serialize with draft line replacement. Release must remain possible even for damaged sources.
        var number = billNo.trim();
        jdbcTemplate.queryForList("SELECT id FROM purchase_order WHERE bill_no=? FOR UPDATE", number);
        PurchaseOrderPlanSource.lock(jdbcTemplate, PurchaseOrderPlanSource.stored(jdbcTemplate, number));
    }

    private void guardDocumentKey(String documentType, String billNo) {
        if (!validLockKey(documentType, billNo)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "不支持的单据锁目标");
        }
    }

    boolean supportsDocumentType(String documentType) {
        return documentType != null && LOCK_TYPES.contains(documentType)
            && documentPermissionPolicy.supportedDocumentTypes().contains(documentType);
    }

    private boolean validLockKey(String documentType, String billNo) {
        if (!supportsDocumentType(documentType) || billNo == null || billNo.isBlank()) return false;
        // Lock checks also run in the interceptor, before the application service.
        if (Set.of("purchaseOrder", "purchaseIn", "purchaseReturn", "productionPlan", "productionTask", "materialIssue", "materialReturn", "materialScrap", "productIn").contains(documentType)) {
            TenantContext.requireTenant();
        }
        return true;
    }
}
