package com.bld.erp.shared.application;

import java.math.BigDecimal;
import com.bld.erp.sales.application.SalesFulfillment;
import java.util.HashMap;
import java.util.EnumMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.UUID;

import com.bld.erp.shared.application.ConversionService.SourceExecutionSpec;
import com.bld.erp.inventory.application.InventoryTraceLifecycleService;
import com.bld.erp.shared.domain.BillStatus;
import com.bld.erp.system.security.CurrentSessionService;
import org.springframework.http.HttpStatus;
import com.bld.erp.system.tenant.TenantContext;
import com.bld.erp.system.tenant.TenantJdbc;
import com.bld.erp.system.tenant.TenantTransactional;
import org.springframework.stereotype.Service;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;

@Service
public class BillLifecycleService {
    private static final Set<String> BILL_TABLES = Set.of(
        "sales_order",
        "sales_quote",
        "delivery_notice",
        "sales_out",
        "sales_return",
        "purchase_order",
        "purchase_in",
        "purchase_return",
        "cash_transfer",
        "production_plan",
        "production_task",
        "production_material_issue",
        "production_material_return",
        "production_material_scrap",
        "production_completion",
        "other_stock_in",
        "other_stock_out",
        "stock_transfer",
        "stock_count",
        "stock_count_gain",
        "stock_count_loss"
    );
    private static final Set<String> RED_REVERSE_SOURCE_TABLES = Set.of(
        "sales_out",
        "purchase_in",
        "production_material_issue",
        "production_completion"
    );

    @org.springframework.beans.factory.annotation.Autowired
    private com.bld.erp.collaboration.TaskService tasks;
    private final TransactionTemplate tenantTransaction;
    private final TradeSnapshots snapshots;
    private final TenantJdbc jdbcTemplate;
    private final OperationLogService operationLogService;
    private final OperationLogFailureService operationLogFailureService;
    private final CurrentSessionService currentSessionService;
    private final InventoryTraceLifecycleService inventoryTraceLifecycleService;

    public BillLifecycleService(
        TradeSnapshots snapshots,
        TenantJdbc jdbcTemplate,
        OperationLogService operationLogService,
        OperationLogFailureService operationLogFailureService,
        CurrentSessionService currentSessionService,
        InventoryTraceLifecycleService inventoryTraceLifecycleService,
        @Qualifier("tenantTransactionManager") PlatformTransactionManager manager
    ) {
        this.tenantTransaction = new TransactionTemplate(manager);
        this.snapshots = snapshots;
        this.jdbcTemplate = jdbcTemplate;
        this.operationLogService = operationLogService;
        this.operationLogFailureService = operationLogFailureService;
        this.currentSessionService = currentSessionService;
        this.inventoryTraceLifecycleService = inventoryTraceLifecycleService;
    }

    public Map<String, Object> transition(String table, String billNo, BillStatus from, BillStatus to) {
        return transition(table, billNo, from, to, null, table, to.name(), table, null);
    }

    public void guardPositiveLineQuantities(BillLifecycleTarget target, String billNo, String message) {
        guardTarget(target);
        var count = jdbcTemplate.queryForObject("""
            SELECT COUNT(*)
            FROM %s line
            JOIN %s bill ON bill.id = line.%s
            WHERE bill.bill_no = ?
              AND line.qty <= 0
            """.formatted(target.lineTable(), target.headerTable(), target.lineOwnerColumn()), Integer.class, billNo);
        if (count != null && count > 0) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, message);
        }
    }


    public Map<String, Object> transitionAny(
        String table,
        String billNo,
        BillStatus to,
        String returning,
        String module,
        String action,
        String targetType,
        String notFoundMessage
    ) {
        guardTable(table);
        var before = lifecycleState(table, billNo);
        var returningClause = returning == null || returning.isBlank()
            ? "id::text AS id, bill_no AS \"billNo\", status"
            : returning;
        var rows = jdbcTemplate.queryForList("""
            UPDATE %s
            SET status = ?, updated_at = now(), version = version + 1
            WHERE bill_no = ?
            RETURNING %s
            """.formatted(table, returningClause), to.name(), billNo);
        if (rows.isEmpty()) {
            logLifecycleFailure(module, action, targetType, billNo, before, notFoundMessage);
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, notFoundMessage);
        }
        logLifecycleSuccess(module, action, targetType, billNo, rowState(before), rows.get(0));
        return rows.get(0);
    }
    public Map<String, Object> transition(
        String table,
        String billNo,
        BillStatus from,
        BillStatus to,
        String returning,
        String module,
        String action,
        String targetType,
        String conflictMessage
    ) {
        return transitionLocked(table, billNo, from, to, returning, module, action, targetType, conflictMessage, null);
    }

    public record VersionRequest(Long expectedVersion) {}

    public void requireDraftVersion(String table, String billNo, Long version) {
        if (billNo != null && !billNo.isBlank()) {
            requireVersion(table, billNo.trim(), BillStatus.DRAFT, version);
        } else if (version != null) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "新单无需版本");
        }
    }

    private void requireVersion(String table, String no, BillStatus status, Long version) {
        guardTable(table);
        if (version == null || jdbcTemplate.queryForList("SELECT id FROM " + table
                + " WHERE bill_no = ? AND status = ? AND version = ? FOR UPDATE", no, status.name(), version).size() != 1) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "单据已变化，请刷新后重试");
        }
    }

    public Map<String, Object> transitionVersioned(Long version, String table, String billNo, BillStatus from,
            BillStatus to, String returning, String module, String action, String targetType, String conflictMessage) {
        try {
            requireVersion(table, billNo, from, version);
        } catch (ResponseStatusException conflict) {
            logLifecycleFailure(module, action, targetType, billNo, lifecycleState(table, billNo), conflict.getReason());
            throw conflict;
        }
        return transitionLocked(table, billNo, from, to, returning, module, action, targetType, conflictMessage, version);
    }

    private Map<String, Object> transitionLocked(String table, String billNo, BillStatus from, BillStatus to,
            String returning, String module, String action, String targetType, String conflictMessage, Long version) {
        guardTable(table);
        var timestampAssignment = switch (to) {
            case REVERSED -> ", reversed_at = now()";
            case VOID -> ", voided_at = now()";
            default -> "";
        };
        var returningClause = returning == null || returning.isBlank()
            ? "id::text AS id, bill_no AS \"billNo\", status"
            : returning;
        var rows = jdbcTemplate.queryForList("""
            UPDATE %s
            SET status = ?, updated_at = now(), version = version + 1%s
            WHERE bill_no = ? AND status = ? AND version = COALESCE(?::bigint, version)
            RETURNING %s
            """.formatted(table, timestampAssignment, returningClause + (version == null ? "" : ", version")),
            to.name(), billNo, from.name(), version);
        if (rows.isEmpty()) {
            var reason = conflictMessage == null ? "单据状态已变化，请刷新后重试" : conflictMessage;
            logLifecycleFailure(module, action, targetType, billNo, lifecycleState(table, billNo), reason);
            throw new ResponseStatusException(HttpStatus.CONFLICT, reason);
        }
        logLifecycleSuccess(
            module,
            action,
            targetType,
            billNo,
            OperationLogCommand.state(OperationLogCommand.StateField.STATUS, from.name()),
            rows.get(0)
        );
        if ("sales_order".equals(table)) tasks.salesReview(billNo,to.name());
        return rows.get(0);
    }

    public static Long parseExpectedVersion(com.fasterxml.jackson.databind.JsonNode body, String queryVersion) {
        if (body != null && !body.isNull() && !body.isMissingNode()) {
            if (!body.isObject()) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "请提供有效的单据版本 expectedVersion");
            }
            if (body.has("expectedVersion") && queryVersion != null) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "请勿重复提供单据版本 expectedVersion");
            }
        }
        String raw = null;
        if (queryVersion != null) {
            raw = queryVersion.trim();
        } else if (body != null && body.isObject() && body.has("expectedVersion")) {
            var node = body.get("expectedVersion");
            if (node == null || node.isNull() || !(node.isIntegralNumber() || node.isTextual())) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "请提供有效的单据版本 expectedVersion");
            }
            raw = node.asText().trim();
        }
        if (raw == null || raw.isEmpty() || !raw.matches("0|[1-9][0-9]{0,18}")) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "请提供有效的单据版本 expectedVersion");
        }
        try {
            return Long.parseLong(raw);
        } catch (NumberFormatException overflow) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "请提供有效的单据版本 expectedVersion");
        }
    }

    @TenantTransactional
    public Map<String, Object> deleteDraft(BillLifecycleTarget target, String billNo, String conflictMessage) {
        return deleteDraftInternal(target, billNo, null, conflictMessage, false);
    }

    @TenantTransactional
    public Map<String, Object> deleteDraft(BillLifecycleTarget target, String billNo, Long expectedVersion, String conflictMessage) {
        if (expectedVersion == null || expectedVersion < 0) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "请提供有效的单据版本 expectedVersion");
        }
        return deleteDraftInternal(target, billNo, expectedVersion, conflictMessage, true);
    }

    private Map<String, Object> deleteDraftInternal(
        BillLifecycleTarget target,
        String billNo,
        Long expectedVersion,
        String conflictMessage,
        boolean requireVersion
    ) {
        if (target != null && ("SALES".equals(target.module()) || "PURCHASE".equals(target.module()))) snapshots.lock();
        guardTarget(target);
        var normalizedBillNo = billNo == null ? "" : billNo.trim();
        var rows = jdbcTemplate.queryForList("""
            SELECT id::text AS id, bill_no AS "billNo", status, version
            FROM %s
            WHERE bill_no = ?
            FOR UPDATE
            """.formatted(target.headerTable()), normalizedBillNo);
        if (rows.isEmpty()) {
            if (requireVersion) {
                throw new ResponseStatusException(HttpStatus.NOT_FOUND, "单据不存在");
            }
            var reason = conflictMessage == null ? "只有草稿单据可以删除" : conflictMessage;
            logLifecycleFailure(target.module(), "DELETE", target.targetType(), normalizedBillNo, Map.of(), reason);
            throw new ResponseStatusException(HttpStatus.CONFLICT, reason);
        }
        var row = rows.get(0);
        if (!BillStatus.DRAFT.name().equals(String.valueOf(row.get("status")))) {
            var reason = conflictMessage == null ? "只有草稿单据可以删除" : conflictMessage;
            logLifecycleFailure(target.module(), "DELETE", target.targetType(), normalizedBillNo, lifecycleState(target.headerTable(), normalizedBillNo), reason);
            throw new ResponseStatusException(HttpStatus.CONFLICT, reason);
        }
        long currentVersion = ((Number) row.get("version")).longValue();
        if (requireVersion && currentVersion != expectedVersion) {
            var reason = "单据已变化，请刷新后重试";
            logLifecycleFailure(target.module(), "DELETE", target.targetType(), normalizedBillNo, lifecycleState(target.headerTable(), normalizedBillNo), reason);
            throw new ResponseStatusException(HttpStatus.CONFLICT, reason);
        }
        if ("purchase_order".equals(target.headerTable())) {
            PurchaseOrderPlanSource.lock(jdbcTemplate, PurchaseOrderPlanSource.stored(jdbcTemplate, normalizedBillNo));
        }
        var downstream = downstreamImpact(target, normalizedBillNo);
        if (!downstream.isEmpty()) {
            var reason = "已有下游影响，禁止删除：" + downstream;
            logLifecycleFailure(target.module(), "DELETE", target.targetType(), normalizedBillNo, lifecycleState(target.headerTable(), normalizedBillNo), reason);
            throw new ResponseStatusException(HttpStatus.CONFLICT, reason);
        }
        inventoryTraceLifecycleService.assertNoPostingHistory(row.get("id"));
        jdbcTemplate.update("""
            DELETE FROM %s
            WHERE %s = ?::uuid
            """.formatted(target.lineTable(), target.lineOwnerColumn()), row.get("id"));
        var deleted = requireVersion
            ? jdbcTemplate.update("""
                DELETE FROM %s
                WHERE id = ?::uuid AND status = 'DRAFT' AND version = ?
                """.formatted(target.headerTable()), row.get("id"), expectedVersion)
            : jdbcTemplate.update("""
                DELETE FROM %s
                WHERE id = ?::uuid AND status = 'DRAFT'
                """.formatted(target.headerTable()), row.get("id"));
        if (deleted != 1) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "单据状态已变化，请刷新后重试");
        }
        logLifecycleSuccess(
            target.module(),
            "DELETE",
            target.targetType(),
            normalizedBillNo,
            OperationLogCommand.state(OperationLogCommand.StateField.STATUS, BillStatus.DRAFT.name()),
            OperationLogCommand.state(OperationLogCommand.StateField.STATUS, "DELETED"),
            String.valueOf(row.get("id"))
        );
        if (isSalesOrderTarget(target)) tasks.salesReview(normalizedBillNo,"DELETED");
        return Map.of("id", row.get("id"), "billNo", row.get("billNo"));
    }

    @TenantTransactional
    public Map<String, Object> closeBill(BillLifecycleTarget target, String billNo, String reason) {
        guardTarget(target);
        BillLifecyclePolicy.requireCloseFreezeAllowed(target, "关闭");
        new SalesFulfillment(jdbcTemplate).close(target.headerTable(),billNo,null,true);
        var requiredReason = requiredReason(reason, "关闭原因");
        var rows = isSalesOrderTarget(target)
            ? jdbcTemplate.queryForList("""
                UPDATE sales_order
                SET close_status = 'CLOSED',
                    close_mode = 'MANUAL',
                    close_reason = ?,
                    closed_by = ?::uuid,
                    closed_at = now(),
                    updated_at = now(),
                    version = version + 1
                WHERE bill_no = ?
                  AND status = 'AUDITED'
                  AND frozen_status = 'NORMAL'
                  AND close_status <> 'CLOSED'
                RETURNING id::text AS id, bill_no AS "billNo", status, close_status AS "closeStatus", close_mode AS "closeMode", frozen_status AS "frozenStatus"
                """, requiredReason, currentSessionService.currentUserId(), billNo)
            : jdbcTemplate.queryForList("""
                UPDATE %s
                SET close_status = 'CLOSED',
                    close_reason = ?,
                    closed_by = ?::uuid,
                    closed_at = now(),
                    updated_at = now(),
                    version = version + 1
                WHERE bill_no = ?
                  AND status = 'AUDITED'
                  AND frozen_status = 'NORMAL'
                  AND close_status <> 'CLOSED'
                RETURNING id::text AS id, bill_no AS "billNo", status, close_status AS "closeStatus", frozen_status AS "frozenStatus"
                """.formatted(target.headerTable()), requiredReason, currentSessionService.currentUserId(), billNo);
        if (rows.isEmpty()) {
            var failureReason = "只有已审核、未冻结且未关闭的单据可以关闭";
            logLifecycleFailure(target.module(), "CLOSE", target.targetType(), billNo, lifecycleState(target.headerTable(), billNo), failureReason);
            throw new ResponseStatusException(HttpStatus.CONFLICT, failureReason);
        }
        if (!isSalesOrderTarget(target) && !"purchase_order".equals(target.headerTable())) {
            jdbcTemplate.update("""
                UPDATE %s
                SET line_close_status = 'CLOSED',
                    line_close_reason = COALESCE(line_close_reason, ?)
                WHERE %s
                  AND line_close_status <> 'CLOSED'
                """.formatted(target.lineTable(), executionOwners(target)), requiredReason, rows.get(0).get("id"));
        }
        refreshOrder(target,rows.getFirst());
        logLifecycleSuccess(
            target.module(),
            "CLOSE",
            target.targetType(),
            billNo,
            OperationLogCommand.state(
                OperationLogCommand.StateField.STATUS, BillStatus.AUDITED.name(),
                OperationLogCommand.StateField.CLOSE_STATUS, "OPEN",
                OperationLogCommand.StateField.FROZEN_STATUS, "NORMAL"
            ),
            rows.get(0)
        );
        return rows.get(0);
    }

    @TenantTransactional
    public Map<String, Object> reopenBill(BillLifecycleTarget target, String billNo, String reason) {
        guardTarget(target);
        BillLifecyclePolicy.requireCloseFreezeAllowed(target, "反关闭");
        new SalesFulfillment(jdbcTemplate).close(target.headerTable(),billNo,null,false);
        var rows = isSalesOrderTarget(target)
            ? jdbcTemplate.queryForList("""
                UPDATE sales_order
                SET close_status = 'OPEN',
                    close_mode = NULL,
                    close_reason = NULL,
                    closed_by = NULL,
                    closed_at = NULL,
                    updated_at = now(),
                    version = version + 1
                WHERE bill_no = ?
                  AND status = 'AUDITED'
                  AND close_status = 'CLOSED'
                  AND close_mode = 'MANUAL' AND frozen_status='NORMAL'
                RETURNING id::text AS id, bill_no AS "billNo", status, close_status AS "closeStatus", close_mode AS "closeMode", frozen_status AS "frozenStatus"
                """, billNo)
            : jdbcTemplate.queryForList("""
                UPDATE %s
                SET close_status = 'OPEN',
                    close_reason = ?,
                    closed_by = NULL,
                    closed_at = NULL,
                    updated_at = now(),
                    version = version + 1
                WHERE bill_no = ?
                  AND status = 'AUDITED'
                  AND close_status = 'CLOSED'
                RETURNING id::text AS id, bill_no AS "billNo", status, close_status AS "closeStatus", frozen_status AS "frozenStatus"
                """.formatted(target.headerTable()), optionalReason(reason), billNo);
        if (rows.isEmpty()) {
            var failureReason = isSalesOrderTarget(target) ? "只有手动关闭的销售订单可以反关闭" : "只有已审核且已关闭的单据可以反关闭";
            logLifecycleFailure(target.module(), "UNCLOSE", target.targetType(), billNo, lifecycleState(target.headerTable(), billNo), failureReason);
            throw new ResponseStatusException(HttpStatus.CONFLICT, failureReason);
        }
        if (!isSalesOrderTarget(target) && !"purchase_order".equals(target.headerTable())) {
            jdbcTemplate.update("""
                UPDATE %s
                SET line_close_status = 'OPEN',
                    line_close_reason = ?
                WHERE %s
                """.formatted(target.lineTable(), executionOwners(target)), optionalReason(reason), rows.get(0).get("id"));
        }
        refreshOrder(target,rows.getFirst());
        logLifecycleSuccess(
            target.module(),
            "UNCLOSE",
            target.targetType(),
            billNo,
            OperationLogCommand.state(
                OperationLogCommand.StateField.STATUS, BillStatus.AUDITED.name(),
                OperationLogCommand.StateField.CLOSE_STATUS, "CLOSED"
            ),
            rows.get(0)
        );
        return rows.get(0);
    }

    @TenantTransactional
    public Map<String, Object> freezeBill(BillLifecycleTarget target, String billNo, String reason) {
        guardTarget(target);
        BillLifecyclePolicy.requireCloseFreezeAllowed(target, "冻结");
        var rows = jdbcTemplate.queryForList("""
            UPDATE %s
            SET frozen_status = 'FROZEN',
                frozen_reason = ?,
                frozen_by = ?::uuid,
                frozen_at = now(),
                updated_at = now(),
                version = version + 1
            WHERE bill_no = ?
              AND status = 'AUDITED'
              AND close_status = 'OPEN'
              AND frozen_status <> 'FROZEN'
            RETURNING id::text AS id, bill_no AS "billNo", status, close_status AS "closeStatus", frozen_status AS "frozenStatus"
            """.formatted(target.headerTable()), requiredReason(reason, "冻结原因"), currentSessionService.currentUserId(), billNo);
        if (rows.isEmpty()) {
            var failureReason = "只有已审核、未关闭且未冻结的单据可以冻结";
            logLifecycleFailure(target.module(), "FREEZE", target.targetType(), billNo, lifecycleState(target.headerTable(), billNo), failureReason);
            throw new ResponseStatusException(HttpStatus.CONFLICT, failureReason);
        }
        if (!"purchase_order".equals(target.headerTable())) jdbcTemplate.update("""
            UPDATE %s
            SET line_frozen_status = 'FROZEN',
                line_frozen_reason = COALESCE(line_frozen_reason, ?)
            WHERE %s
              AND line_frozen_status <> 'FROZEN'
            """.formatted(target.lineTable(), executionOwners(target)), requiredReason(reason, "冻结原因"), rows.get(0).get("id"));
        logLifecycleSuccess(
            target.module(),
            "FREEZE",
            target.targetType(),
            billNo,
            OperationLogCommand.state(
                OperationLogCommand.StateField.STATUS, BillStatus.AUDITED.name(),
                OperationLogCommand.StateField.CLOSE_STATUS, "OPEN",
                OperationLogCommand.StateField.FROZEN_STATUS, "NORMAL"
            ),
            rows.get(0)
        );
        return rows.get(0);
    }

    @TenantTransactional
    public Map<String, Object> unfreezeBill(BillLifecycleTarget target, String billNo, String reason) {
        guardTarget(target);
        BillLifecyclePolicy.requireCloseFreezeAllowed(target, "解冻");
        var rows = jdbcTemplate.queryForList("""
            UPDATE %s
            SET frozen_status = 'NORMAL',
                frozen_reason = ?,
                frozen_by = NULL,
                frozen_at = NULL,
                updated_at = now(),
                version = version + 1
            WHERE bill_no = ?
              AND status = 'AUDITED'
              AND frozen_status = 'FROZEN'
            RETURNING id::text AS id, bill_no AS "billNo", status, close_status AS "closeStatus", frozen_status AS "frozenStatus"
            """.formatted(target.headerTable()), optionalReason(reason), billNo);
        if (rows.isEmpty()) {
            var failureReason = "只有已审核且已冻结的单据可以解冻";
            logLifecycleFailure(target.module(), "UNFREEZE", target.targetType(), billNo, lifecycleState(target.headerTable(), billNo), failureReason);
            throw new ResponseStatusException(HttpStatus.CONFLICT, failureReason);
        }
        if (!"purchase_order".equals(target.headerTable())) jdbcTemplate.update("""
            UPDATE %s
            SET line_frozen_status = 'NORMAL',
                line_frozen_reason = ?
            WHERE %s
            """.formatted(target.lineTable(), executionOwners(target)), optionalReason(reason), rows.get(0).get("id"));
        logLifecycleSuccess(
            target.module(),
            "UNFREEZE",
            target.targetType(),
            billNo,
            OperationLogCommand.state(
                OperationLogCommand.StateField.STATUS, BillStatus.AUDITED.name(),
                OperationLogCommand.StateField.FROZEN_STATUS, "FROZEN"
            ),
            rows.get(0)
        );
        return rows.get(0);
    }

    private void guardOrderLine(BillLifecycleTarget target, Object id, int lineNo, boolean forward, String required) {
        if (!"purchase_order".equals(target.headerTable())) return;
        var rows = jdbcTemplate.queryForList("""
            SELECT line_close_status, line_frozen_status FROM purchase_order_line
            WHERE order_id=?::uuid AND line_no=? FOR UPDATE
            """, id, lineNo);
        if (rows.isEmpty()) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "单据行不存在");
        var line = rows.getFirst();
        var close = line.get("line_close_status");
        var freeze = line.get("line_frozen_status");
        boolean allowed = forward ? "OPEN".equals(close) && "NORMAL".equals(freeze)
            : required.equals("CLOSED") ? required.equals(close) : required.equals(freeze);
        if (!allowed) throw new ResponseStatusException(HttpStatus.CONFLICT, "订单行状态不允许此操作，请刷新");
    }

    @TenantTransactional
    public Map<String, Object> setLineClosed(BillLifecycleTarget target, String billNo, int lineNo, boolean closed, String reason) {
        guardTarget(target);
        new SalesFulfillment(jdbcTemplate).close(target.headerTable(),billNo,lineNo,closed);
        BillLifecyclePolicy.requireLineCloseFreezeAllowed(target, closed ? "关闭" : "反关闭");
        var header = header(target, billNo);
        if (closed || (!isSalesOrderTarget(target) && !"delivery_notice".equals(target.headerTable())) || !"CLOSED".equals(header.get("closeStatus"))
                || !"AUDITED".equals(header.get("status")) || !"NORMAL".equals(header.get("frozenStatus"))) {
            requireAuditedExecutableHeader(header, closed ? "行关闭" : "行反关闭");
        }
        guardOrderLine(target, header.get("id"), lineNo, closed, "CLOSED");
        var updated = jdbcTemplate.update("""
            UPDATE %s
            SET line_close_status = ?,
                line_close_reason = ?
            WHERE %s = ?::uuid
              AND line_no = ?
            """.formatted(target.lineTable(), target.lineOwnerColumn()),
            closed ? "CLOSED" : "OPEN",
            closed ? requiredReason(reason, "行关闭原因") : optionalReason(reason),
            header.get("id"),
            lineNo
        );
        if (updated == 0) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "单据行不存在");
        }
        if (!"purchase_order".equals(target.headerTable())) syncHeaderCloseStatus(target, header, reason);
        refreshOrder(target,header);
        var result = header(target, billNo);
        logLifecycleSuccess(
            target.module(),
            closed ? "LINE_CLOSE" : "LINE_UNCLOSE",
            target.targetType(),
            billNo,
            OperationLogCommand.state(
                OperationLogCommand.StateField.STATUS, header.get("status"),
                OperationLogCommand.StateField.LINE_NO, lineNo,
                OperationLogCommand.StateField.LINE_CLOSE_STATUS, closed ? "OPEN" : "CLOSED"
            ),
            OperationLogCommand.state(
                OperationLogCommand.StateField.STATUS, result.get("status"),
                OperationLogCommand.StateField.CLOSE_STATUS, result.get("closeStatus"),
                OperationLogCommand.StateField.LINE_NO, lineNo,
                OperationLogCommand.StateField.LINE_CLOSE_STATUS, closed ? "CLOSED" : "OPEN"
            ),
            String.valueOf(header.get("id"))
        );
        return result;
    }

    @TenantTransactional
    public Map<String, Object> setLineFrozen(BillLifecycleTarget target, String billNo, int lineNo, boolean frozen, String reason) {
        guardTarget(target);
        BillLifecyclePolicy.requireLineCloseFreezeAllowed(target, frozen ? "冻结" : "解冻");
        var header = header(target, billNo);
        requireAuditedExecutableHeader(header, frozen ? "行冻结" : "行解冻");
        guardOrderLine(target, header.get("id"), lineNo, frozen, "FROZEN");
        var updated = jdbcTemplate.update("""
            UPDATE %s
            SET line_frozen_status = ?,
                line_frozen_reason = ?
            WHERE %s = ?::uuid
              AND line_no = ?
            """.formatted(target.lineTable(), target.lineOwnerColumn()),
            frozen ? "FROZEN" : "NORMAL",
            frozen ? requiredReason(reason, "行冻结原因") : optionalReason(reason),
            header.get("id"),
            lineNo
        );
        if (updated == 0) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "单据行不存在");
        }
        var result = header(target, billNo);
        logLifecycleSuccess(
            target.module(),
            frozen ? "LINE_FREEZE" : "LINE_UNFREEZE",
            target.targetType(),
            billNo,
            OperationLogCommand.state(
                OperationLogCommand.StateField.STATUS, header.get("status"),
                OperationLogCommand.StateField.LINE_NO, lineNo,
                OperationLogCommand.StateField.LINE_FROZEN_STATUS, frozen ? "NORMAL" : "FROZEN"
            ),
            OperationLogCommand.state(
                OperationLogCommand.StateField.STATUS, result.get("status"),
                OperationLogCommand.StateField.FROZEN_STATUS, result.get("frozenStatus"),
                OperationLogCommand.StateField.LINE_NO, lineNo,
                OperationLogCommand.StateField.LINE_FROZEN_STATUS, frozen ? "FROZEN" : "NORMAL"
            ),
            String.valueOf(header.get("id"))
        );
        return result;
    }

    private final ThreadLocal<VoidRequest> verifiedBatch = new ThreadLocal<>();

    public <T> T withBatchAuthorization(VoidRequest request, java.util.function.Supplier<T> batch) {
        if (request == null) return batch.get();
        verifyVoid(request);
        verifiedBatch.set(request);
        try { return batch.get(); }
        finally { verifiedBatch.remove(); }
    }

    private String verifiedUsername(VoidRequest request) {
        var username = request == null || request.username() == null ? "" : request.username().trim();
        return username.isBlank() ? currentSessionService.currentUsername() : username;
    }

    private String verifyVoid(VoidRequest request) {
        if (TransactionSynchronizationManager.isActualTransactionActive())
            throw new IllegalStateException("须在租户事务外核对作废授权");
        var username = verifiedUsername(request);
        if (!username.equals(currentSessionService.currentUsername()) && !"ADMIN".equals(currentSessionService.currentRoleCode())) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "只有管理员可以使用他人账号授权作废");
        }
        currentSessionService.verifyPassword(username, request == null ? null : request.password());
        return username;
    }

    public Map<String, Object> voidBill(BillLifecycleTarget target, String billNo, VoidRequest request) {
        return voidBill(target, billNo, request, () -> {});
    }

    // Coordinators pre-authorize the exact request before their transaction. Standalone
    // callers authenticate here, then acquire module locks inside the same unit of work.
    public Map<String, Object> voidBill(BillLifecycleTarget target, String billNo, VoidRequest request,
                                         Runnable acquireLocks) {
        BillLifecyclePolicy.requireVoidAllowed(target);
        var username = request != null && request == verifiedBatch.get()
            ? verifiedUsername(request) : verifyVoid(request);
        return tenantTransaction.execute(status -> {
            acquireLocks.run();
            return applyVoid(target, billNo, request, username);
        });
    }

    private Map<String, Object> applyVoid(BillLifecycleTarget target, String billNo, VoidRequest request, String username) {
        if ("SALES".equals(target.module()) || "PURCHASE".equals(target.module())) snapshots.lock();
        guardTarget(target);
        var reason = requiredReason(request == null ? null : request.reason(), "作废原因");
        if ("production_material_return".equals(target.headerTable())) {
            jdbcTemplate.queryForList("SELECT id FROM production_material_return WHERE bill_no=? FOR UPDATE",billNo);
        }
        if (isMaterialScrapTarget(target)) {
            lockMaterialScrapForVoid(billNo);
        }
        if (isSalesReturnTarget(target)) {
            lockSalesReturnHeader(billNo);
        }
        boolean purchaseReturn = "purchase_return".equals(target.headerTable());
        Map<OperationLogCommand.StateField, Object> returnAfter = null;
        if (purchaseReturn) {
            // The purchase service holds the header lock. Validate and log the very same payload.
            var after = new EnumMap<OperationLogCommand.StateField, Object>(OperationLogCommand.StateField.class);
            after.putAll(rowState(lifecycleState(target.headerTable(), billNo)));
            after.put(OperationLogCommand.StateField.STATUS, BillStatus.VOID.name());
            after.put(OperationLogCommand.StateField.VOID_REASON, reason);
            after.put(OperationLogCommand.StateField.VOID_VERIFIED_USERNAME, username);
            if (!PurchaseAudit.fitsReturnVoid(operationLogService,after)) {
                throw new VoidStateTooLargeException();
            }
            returnAfter = after;
        }
        var beforeState = isSalesReturnTarget(target)
            ? salesReturnLifecycleLogState(billNo)
            : OperationLogCommand.state(OperationLogCommand.StateField.STATUS, BillStatus.DRAFT.name());
        var downstream = downstreamImpact(target, billNo);
        if (!downstream.isEmpty()) {
            var failureReason = "已有下游影响，禁止作废：" + downstream;
            logLifecycleFailure(target.module(), "VOID", target.targetType(), billNo, lifecycleState(target.headerTable(), billNo), failureReason);
            throw new ResponseStatusException(HttpStatus.CONFLICT, failureReason);
        }
        // V64 purchase_return has voided_at only. Preserve verification details in the transactional log.
        var verification = purchaseReturn ? "" : "void_reason = ?, void_verified_username = ?, void_verified_at = now(),";
        var args = purchaseReturn ? new Object[] {billNo} : new Object[] {reason, username, billNo};
        var rows = jdbcTemplate.queryForList("""
            UPDATE %s
            SET status = 'VOID',
                voided_at = now(),
                %s
                updated_at = now(),
                version = version + 1
            WHERE bill_no = ?
              AND status = 'DRAFT'
            RETURNING id::text AS id, bill_no AS "billNo", status, close_status AS "closeStatus", frozen_status AS "frozenStatus"
            """.formatted(target.headerTable(), verification), args);
        if (rows.isEmpty()) {
            var failureReason = "只有草稿且无下游影响的单据可以作废";
            logLifecycleFailure(target.module(), "VOID", target.targetType(), billNo, lifecycleState(target.headerTable(), billNo), failureReason);
            throw new ResponseStatusException(HttpStatus.CONFLICT, failureReason);
        }
        if (isSalesOrderTarget(target)) tasks.salesReview(billNo,"VOID");
        // Void keeps the printed source snapshot but no longer owns the live row.
        if ("delivery_notice".equals(target.headerTable()))
            jdbcTemplate.update("UPDATE delivery_notice_line SET source_order_id=NULL,source_order_line_id=NULL WHERE bill_id=?::uuid",rows.getFirst().get("id"));
        if ("sales_out".equals(target.headerTable()))
            jdbcTemplate.update("UPDATE sales_out_line SET source_notice_id=NULL,source_notice_line_id=NULL WHERE bill_id=?::uuid",rows.getFirst().get("id"));
        if (isSalesReturnTarget(target)) {
            logLifecycleSuccess(
                target.module(),
                "VOID",
                target.targetType(),
                billNo,
                beforeState,
                salesReturnLifecycleLogState(billNo),
                String.valueOf(rows.get(0).get("id"))
            );
        } else if (purchaseReturn) {
            logLifecycleSuccess(target.module(), "VOID", target.targetType(), billNo, beforeState, returnAfter,
                String.valueOf(rows.getFirst().get("id")));
        } else {
            logLifecycleSuccess(target.module(), "VOID", target.targetType(), billNo, beforeState, rows.get(0));
        }
        return rows.get(0);
    }

    public void guardExecutableSourceLine(SourceExecutionSpec spec, String sourceId, Object sourceLineNo) {
        var rows = jdbcTemplate.queryForList("""
            SELECT h.bill_no
            FROM %s h
            JOIN %s l ON l.%s = h.id
            WHERE h.id = ?::uuid
              AND l.%s = ?
              AND h.status = 'AUDITED'
              AND h.close_status = 'OPEN'
              AND h.frozen_status = 'NORMAL'
              AND l.line_close_status = 'OPEN'
              AND l.line_frozen_status = 'NORMAL'
            """.formatted(spec.headerTable(), spec.lineTable(), spec.lineOwnerColumn(), spec.lineNoColumn()), sourceId, sourceLineNo);
        if (rows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "源单或源单行已关闭/冻结，或源单未审核，不能继续下推或执行");
        }
    }

    public void guardSourceLineQuantities(
        SourceLineQuantityGuard guard,
        List<SourceLineQuantityDemand> demands,
        String currentBillNo
    ) {
        guardSourceLineQuantityGuard(guard);
        if (demands == null || demands.isEmpty()) {
            return;
        }
        var grouped = new HashMap<String, SourceLineQuantityDemand>();
        for (var demand : demands) {
            if (demand == null || demand.sourceBillNo() == null || demand.sourceBillNo().isBlank()
                || demand.sourceLineNo() == null || demand.qty() == null) {
                continue;
            }
            if (demand.qty().compareTo(BigDecimal.ZERO) <= 0) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "下推或执行数量必须大于 0");
            }
            var sourceBillNo = demand.sourceBillNo().trim();
            var key = sourceBillNo + "\u0000" + demand.sourceLineNo();
            var existing = grouped.get(key);
            grouped.put(
                key,
                existing == null
                    ? new SourceLineQuantityDemand(sourceBillNo, demand.sourceLineNo(), demand.qty())
                    : new SourceLineQuantityDemand(sourceBillNo, demand.sourceLineNo(), existing.qty().add(demand.qty()))
            );
        }
        for (var demand : grouped.values()) {
            if (isPurchaseReceiptGuard(guard)) {
                guardPurchaseReceiptQuantity(guard, demand);
                continue;
            }
            var rows = jdbcTemplate.queryForList("""
                SELECT l.%s - COALESCE(used.used_qty, 0) AS remaining_qty
                FROM %s h
                JOIN %s l ON l.%s = h.id AND l.%s = ?
                LEFT JOIN (
                    SELECT dl.%s AS source_bill_no,
                           dl.%s AS source_line_no,
                           SUM(dl.%s) AS used_qty
                    FROM %s dl
                    JOIN %s dh ON dh.id = dl.%s
                    WHERE dh.status = 'AUDITED'
                      AND dh.bill_no <> ?
                    GROUP BY dl.%s, dl.%s
                ) used ON used.source_bill_no = h.bill_no AND used.source_line_no = l.%s
                WHERE h.bill_no = ?
                  AND h.status = 'AUDITED'
                  AND h.close_status = 'OPEN'
                  AND h.frozen_status = 'NORMAL'
                  AND l.line_close_status = 'OPEN'
                  AND l.line_frozen_status = 'NORMAL'
                """.formatted(
                    guard.sourceSpec().totalQtyColumn(),
                    guard.sourceSpec().headerTable(),
                    guard.sourceSpec().lineTable(),
                    guard.sourceSpec().lineOwnerColumn(),
                    guard.sourceSpec().lineNoColumn(),
                    guard.downstreamSourceBillNoColumn(),
                    guard.downstreamSourceLineNoColumn(),
                    guard.downstreamQtyColumn(),
                    guard.downstreamLineTable(),
                    guard.downstreamHeaderTable(),
                    guard.downstreamLineOwnerColumn(),
                    guard.downstreamSourceBillNoColumn(),
                    guard.downstreamSourceLineNoColumn(),
                    guard.sourceSpec().lineNoColumn()
                ),
                demand.sourceLineNo(),
                currentBillNo == null ? "" : currentBillNo,
                demand.sourceBillNo()
            );
            if (rows.isEmpty()) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, guard.sourceNotExecutableMessage());
            }
            var remaining = (BigDecimal) rows.get(0).get("remaining_qty");
            if (remaining == null || remaining.compareTo(demand.qty()) < 0) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, guard.quantityExceededMessage());
            }
        }
    }

    private boolean isPurchaseReceiptGuard(SourceLineQuantityGuard guard) {
        return "purchase_order".equals(guard.sourceSpec().headerTable())
            && "purchase_order_line".equals(guard.sourceSpec().lineTable())
            && "purchase_in".equals(guard.downstreamHeaderTable())
            && "purchase_in_line".equals(guard.downstreamLineTable());
    }

    /** Purchase callers lock the complete source graph before checking a draft's net demand. */
    private void guardPurchaseReceiptQuantity(SourceLineQuantityGuard guard, SourceLineQuantityDemand demand) {
        var rows = jdbcTemplate.queryForList("""
            SELECT q.receivable_with_tolerance AS remaining_qty, q.invalid_basis
            FROM purchase_order h
            JOIN purchase_order_line l ON l.order_id = h.id
            JOIN (%s) q ON q.order_line_id = l.id
            WHERE h.bill_no = ? AND l.line_no = ?
              AND h.status = 'AUDITED' AND h.close_status = 'OPEN' AND h.frozen_status = 'NORMAL'
              AND l.line_close_status = 'OPEN' AND l.line_frozen_status = 'NORMAL'
            """.formatted(com.bld.erp.purchase.application.PurchaseOrderExecutionQuery.receiptSources()),
            demand.sourceBillNo(), demand.sourceLineNo());
        if (rows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, guard.sourceNotExecutableMessage());
        }
        var row = rows.getFirst();
        if (Boolean.TRUE.equals(row.get("invalid_basis"))) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                "采购订单 " + demand.sourceBillNo() + " 的退货补齐依据或累计数量异常，请先复核来源");
        }
        var remaining = (BigDecimal) row.get("remaining_qty");
        if (remaining == null || remaining.compareTo(demand.qty()) < 0) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, guard.quantityExceededMessage());
        }
    }

    /**
     * Serializes UUID-based downstream quantity reservations.
     *
     * <p>The source header is always locked first, followed by source lines in
     * stable UUID order. Callers may only lock their downstream header after
     * this method returns, which keeps source edits, downstream audits and
     * reverse actions on one deterministic lock graph.</p>
     */
    public Map<String, BigDecimal> guardSourceLineIdQuantities(
        SourceLineIdQuantityGuard guard,
        String sourceHeaderId,
        List<SourceLineIdQuantityDemand> demands,
        String currentDownstreamHeaderId
    ) {
        guardSourceLineIdQuantityGuard(guard);
        var normalizedSourceHeaderId = requireUuid(sourceHeaderId, "来源单 ID");
        var sourceRows = jdbcTemplate.queryForList("""
            SELECT id::text AS id
            FROM %s
            WHERE id = ?::uuid
              AND status = 'AUDITED'
              AND close_status = 'OPEN'
              AND frozen_status = 'NORMAL'
            FOR UPDATE
            """.formatted(guard.sourceHeaderTable()), normalizedSourceHeaderId);
        if (sourceRows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, guard.sourceNotExecutableMessage());
        }

        var grouped = new TreeMap<String, BigDecimal>();
        if (demands != null) {
            for (var demand : demands) {
                if (demand == null) {
                    continue;
                }
                var sourceLineId = requireUuid(demand.sourceLineId(), "来源单行 ID");
                if (demand.qty() == null || demand.qty().compareTo(BigDecimal.ZERO) < 0) {
                    throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "下推或执行数量不能小于 0");
                }
                grouped.merge(sourceLineId, demand.qty(), BigDecimal::add);
            }
        }
        if (grouped.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "来源单行不能为空");
        }

        var lockedTotals = new TreeMap<String, BigDecimal>();
        for (var entry : grouped.entrySet()) {
            var rows = jdbcTemplate.queryForList("""
                SELECT %s AS total_qty
                FROM %s
                WHERE %s = ?::uuid
                  AND %s = ?::uuid
                FOR UPDATE
                """.formatted(
                    guard.sourceTotalQtyColumn(),
                    guard.sourceLineTable(),
                    guard.sourceLineOwnerColumn(),
                    guard.sourceLineIdColumn()
                ), normalizedSourceHeaderId, entry.getKey());
            if (rows.isEmpty()) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, guard.sourceNotExecutableMessage());
            }
            lockedTotals.put(entry.getKey(), (BigDecimal) rows.getFirst().get("total_qty"));
        }

        var remainingByLine = new TreeMap<String, BigDecimal>();
        for (var entry : grouped.entrySet()) {
            var used = jdbcTemplate.queryForObject("""
                SELECT COALESCE(SUM(dl.%s), 0)
                FROM %s dl
                JOIN %s dh ON dh.id = dl.%s
                WHERE dh.status = 'AUDITED'
                  AND dl.%s = ?::uuid
                  AND (?::text IS NULL OR dh.id <> ?::uuid)
                """.formatted(
                    guard.downstreamQtyColumn(),
                    guard.downstreamLineTable(),
                    guard.downstreamHeaderTable(),
                    guard.downstreamLineOwnerColumn(),
                    guard.downstreamSourceLineIdColumn()
                ), BigDecimal.class, entry.getKey(), currentDownstreamHeaderId, currentDownstreamHeaderId);
            var remaining = lockedTotals.get(entry.getKey()).subtract(used == null ? BigDecimal.ZERO : used);
            if (remaining.compareTo(entry.getValue()) < 0) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, guard.quantityExceededMessage());
            }
            remainingByLine.put(entry.getKey(), remaining);
        }
        return Map.copyOf(remainingByLine);
    }

    private void logLifecycleSuccess(
        String module,
        String action,
        String targetType,
        String billNo,
        Map<OperationLogCommand.StateField, Object> beforeState,
        Map<String, Object> afterRow
    ) {
        logLifecycleSuccess(
            module,
            action,
            targetType,
            billNo,
            beforeState,
            rowState(afterRow),
            afterRow.get("id") == null ? null : String.valueOf(afterRow.get("id"))
        );
    }

    private void logLifecycleSuccess(
        String module,
        String action,
        String targetType,
        String billNo,
        Map<OperationLogCommand.StateField, Object> beforeState,
        Map<OperationLogCommand.StateField, Object> afterState,
        String targetId
    ) {
        operationLogService.logCurrent(OperationLogCommand.success(
            module,
            action,
            targetType,
            uuidOrNull(targetId),
            billNo,
            OperationLogCommand.ActorMode.CURRENT_USER,
            null,
            beforeState,
            afterState,
            null
        ));
    }

    private void logLifecycleFailure(
        String module,
        String action,
        String targetType,
        String billNo,
        Map<String, Object> currentRow,
        String reason
    ) {
        if (currentRow == null || currentRow.isEmpty()) {
            return;
        }
        operationLogFailureService.logCurrentOnce(OperationLogCommand.failure(
            module,
            action,
            targetType,
            uuidOrNull(currentRow.get("id") == null ? null : String.valueOf(currentRow.get("id"))),
            billNo,
            OperationLogCommand.ActorMode.CURRENT_USER,
            null,
            rowState(currentRow),
            Map.of(),
            reason
        ));
    }

    private Map<String, Object> lifecycleState(String table, String billNo) {
        // Quotes have no close/freeze fields. Conflict logging must preserve the original 409.
        String fields = switch (table) {
            case "sales_quote" -> "";
            case "sales_order" -> ", close_status AS \"closeStatus\", frozen_status AS \"frozenStatus\", close_mode AS \"closeMode\"";
            default -> ", close_status AS \"closeStatus\", frozen_status AS \"frozenStatus\"";
        };
        var rows = jdbcTemplate.queryForList("""
            SELECT id::text AS id, bill_no AS "billNo", status%s FROM %s WHERE bill_no = ?
            """.formatted(fields, table), billNo);
        return rows.isEmpty() ? Map.of() : rows.get(0);
    }

    private Map<OperationLogCommand.StateField, Object> rowState(Map<String, Object> row) {
        if (row == null || row.isEmpty()) {
            return Map.of();
        }
        var state = new EnumMap<OperationLogCommand.StateField, Object>(OperationLogCommand.StateField.class);
        putState(state, OperationLogCommand.StateField.STATUS, row.get("status"));
        putState(state, OperationLogCommand.StateField.AUDIT_STATUS, row.get("auditStatus"));
        putState(state, OperationLogCommand.StateField.CLOSE_STATUS, row.get("closeStatus"));
        putState(state, OperationLogCommand.StateField.CLOSE_MODE, row.get("closeMode"));
        putState(state, OperationLogCommand.StateField.FROZEN_STATUS, row.get("frozenStatus"));
        return java.util.Collections.unmodifiableMap(state);
    }

    private void putState(
        Map<OperationLogCommand.StateField, Object> state,
        OperationLogCommand.StateField field,
        Object value
    ) {
        if (value != null) {
            state.put(field, value);
        }
    }

    private UUID uuidOrNull(String value) {
        if (value == null || value.isBlank()) {
            return null;
        }
        try {
            return UUID.fromString(value);
        } catch (IllegalArgumentException ignored) {
            return null;
        }
    }

    private Map<String, Object> header(BillLifecycleTarget target, String billNo) {
        var rows = jdbcTemplate.queryForList("""
            SELECT id::text AS id, bill_no AS "billNo", status, close_status AS "closeStatus", frozen_status AS "frozenStatus"
            FROM %s
            WHERE bill_no = ?
              AND status <> 'VOID'
            """.formatted(target.headerTable()), billNo);
        if (rows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "单据不存在或已作废");
        }
        return new HashMap<>(rows.get(0));
    }

    private void refreshOrder(BillLifecycleTarget target, Map<String,Object> header) {
        if (isSalesOrderTarget(target)) {
            jdbcTemplate.update("""
                UPDATE sales_order o SET out_status=CASE
                  WHEN NOT EXISTS (SELECT FROM sales_order_line WHERE order_id=o.id AND shipped_qty>0) THEN 'NOT_OUT'
                  WHEN EXISTS (SELECT FROM sales_order_line WHERE order_id=o.id
                    AND qty+reship_qty-closed_short_qty>shipped_qty) THEN 'PART_OUT'
                  ELSE 'ALL_OUT' END WHERE id=?::uuid
                """,header.get("id"));
        }
    }

    private void syncHeaderCloseStatus(BillLifecycleTarget target, Map<String, Object> header, String reason) {
        var openLines = jdbcTemplate.queryForObject("""
            SELECT COUNT(*)
            FROM %s
            WHERE %s = ?::uuid
              AND line_close_status <> 'CLOSED' %s
            """.formatted(target.lineTable(), target.lineOwnerColumn(),
                isSalesOrderTarget(target) ? "AND qty+reship_qty-closed_short_qty>shipped_qty" : ""), Long.class, header.get("id"));
        if (openLines != null && openLines == 0) {
            if (isSalesOrderTarget(target)) {
                jdbcTemplate.update("""
                    UPDATE sales_order
                    SET close_status = 'CLOSED',
                        close_mode = 'MANUAL',
                        close_reason = ?,
                        closed_by = ?::uuid,
                        closed_at = now(),
                        updated_at = now(),
                        version = version + 1
                    WHERE id = ?::uuid
                    """, optionalReason(reason), currentSessionService.currentUserId(), header.get("id"));
            } else {
                jdbcTemplate.update("""
                    UPDATE %s
                    SET close_status = 'CLOSED',
                        close_reason = ?,
                        closed_by = ?::uuid,
                        closed_at = now(),
                        updated_at = now(),
                        version = version + 1
                    WHERE id = ?::uuid
                    """.formatted(target.headerTable()), optionalReason(reason), currentSessionService.currentUserId(), header.get("id"));
            }
        } else {
            if (isSalesOrderTarget(target)) {
                jdbcTemplate.update("""
                    UPDATE sales_order
                    SET close_status = 'OPEN',
                        close_mode = NULL, close_reason=NULL, closed_by=NULL, closed_at=NULL,
                        updated_at = now(),
                        version = version + 1
                    WHERE id = ?::uuid
                    """, header.get("id"));
            } else {
                jdbcTemplate.update("""
                    UPDATE %s
                    SET close_status = 'OPEN',
                        updated_at = now(),
                        version = version + 1
                    WHERE id = ?::uuid
                      AND (close_status = 'CLOSED' OR ?='delivery_notice')
                    """.formatted(target.headerTable()), header.get("id"),target.headerTable());
            }
        }
    }

    private void requireAuditedExecutableHeader(Map<String, Object> header, String actionLabel) {
        if (!"AUDITED".equals(String.valueOf(header.get("status")))) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "只有已审核单据可以" + actionLabel);
        }
        if (!"OPEN".equals(String.valueOf(header.get("closeStatus")))) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "单据已关闭，不能" + actionLabel);
        }
        if (!"NORMAL".equals(String.valueOf(header.get("frozenStatus")))) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "单据已冻结，不能" + actionLabel);
        }
    }

    private static String executionOwners(BillLifecycleTarget target) {
        return "production_task".equals(target.headerTable())
            ? "task_id IN (SELECT id FROM production_task_parent_line WHERE task_id=?::uuid)"
            : target.lineOwnerColumn()+" = ?::uuid";
    }

    private String downstreamImpact(BillLifecycleTarget target, String billNo) {
        com.bld.erp.production.application.ProductionLinks.check(jdbcTemplate,target.headerTable(),billNo);
        var impacts = new java.util.ArrayList<String>();
        var idRows = jdbcTemplate.queryForList("SELECT id::text AS id, status FROM %s WHERE bill_no = ?".formatted(target.headerTable()), billNo);
        if (idRows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "单据不存在");
        }
        var id = String.valueOf(idRows.get(0).get("id"));
        if ("production_material_return".equals(target.headerTable())) {
            // Reversed drafts retain immutable facts; only an active forward posting blocks void.
            return count("""
                SELECT count(*) FROM inv_stock_txn forward
                WHERE forward.source_bill_type='PRODUCTION_MATERIAL_RETURN' AND forward.source_bill_id=?::uuid
                  AND forward.posting_action='AUDIT' AND NOT EXISTS (
                    SELECT 1 FROM inv_stock_txn reversal WHERE reversal.reversal_of_txn_id=forward.id)
                """,id)>0 ? "退料仍有未冲销库存过账" : "";
        }
        if (isMaterialScrapTarget(target)) {
            return materialScrapDownstreamImpact(id);
        }
        if ("production_task".equals(target.headerTable())) {
            for (var row:jdbcTemplate.queryForList("""
                SELECT t.id::text,t.bill_no FROM production_task_parent_line l JOIN production_task t ON t.id=l.id
                WHERE l.task_id=?::uuid AND l.id<>l.task_id ORDER BY t.id
                """,id)) {
                var sibling=row.get("id").toString();
                var number=row.get("bill_no").toString();
                com.bld.erp.production.application.ProductionLinks.check(jdbcTemplate,target.headerTable(),number);
                if (hasInventoryTxn(number,sibling)) impacts.add("母件已动库存");
                if (count("""
                    SELECT COUNT(*) FROM (
                        SELECT FROM stock_count_gain WHERE source_bill_id=?::uuid AND status<>'VOID'
                        UNION ALL SELECT FROM stock_count_loss WHERE source_bill_id=?::uuid AND status<>'VOID'
                        UNION ALL SELECT FROM production_material_issue WHERE task_id=?::uuid AND status<>'VOID'
                        UNION ALL SELECT FROM production_completion WHERE task_id=?::uuid AND status<>'VOID'
                    ) downstream
                    """,sibling,sibling,sibling,sibling)>0) impacts.add("母件已被引用");
            }
        }
        if (hasInventoryTxn(billNo, id)) {
            impacts.add("已动库存");
        }
        if (RED_REVERSE_SOURCE_TABLES.contains(target.headerTable()) && count("""
            SELECT COUNT(*) FROM %s WHERE red_source_bill_id = ?::uuid AND status <> 'VOID'
            """.formatted(target.headerTable()), id) > 0) {
            impacts.add("已关联红字单");
        }
        if ("sales_quote".equals(target.headerTable()) && count("""
            SELECT COUNT(*) FROM sales_order_line l JOIN sales_order h ON h.id = l.order_id WHERE l.source_order_no = ? AND h.status <> 'VOID'
            """, billNo) > 0) {
            impacts.add("已下推");
        }
        if ("sales_order".equals(target.headerTable()) && count("""
            SELECT COUNT(*) FROM delivery_notice_line l JOIN delivery_notice h ON h.id = l.bill_id WHERE l.source_order_no = ? AND h.status <> 'VOID'
            """, billNo) > 0) {
            impacts.add("已下推");
        }
        if ("sales_order".equals(target.headerTable()) && count("""
            SELECT COUNT(*) FROM sales_out_line l JOIN sales_out h ON h.id = l.bill_id WHERE l.source_order_no = ? AND h.status <> 'VOID'
            """, billNo) > 0) {
            impacts.add("已下推");
        }
        if ("purchase_order".equals(target.headerTable()) && count("""
            SELECT COUNT(*) FROM purchase_in_line l JOIN purchase_in h ON h.id = l.bill_id WHERE l.source_order_no = ? AND h.status <> 'VOID'
            """, billNo) > 0) {
            impacts.add("已下推");
        }
        if ("delivery_notice".equals(target.headerTable()) && count("""
            SELECT COUNT(*) FROM sales_out_line l JOIN sales_out h ON h.id = l.bill_id WHERE l.source_delivery_notice_no = ? AND h.status <> 'VOID'
            """, billNo) > 0) {
            impacts.add("已下推");
        }
        if ("purchase_in".equals(target.headerTable()) && count("""
            SELECT COUNT(*) FROM purchase_return_line l JOIN purchase_return h ON h.id = l.bill_id WHERE l.source_in_no = ? AND h.status <> 'VOID'
            """, billNo) > 0) {
            impacts.add("已下推");
        }
        if ("production_task".equals(target.headerTable()) && count("""
            SELECT COUNT(*) FROM production_material_issue WHERE task_id = ?::uuid AND status <> 'VOID'
            """, id) > 0) {
            impacts.add("已下推");
        }
        if ("production_material_issue".equals(target.headerTable()) && count("""
            SELECT COUNT(*) FROM production_material_return WHERE source_issue_id = ?::uuid AND status <> 'VOID'
            """, id) > 0) {
            impacts.add("已有未作废生产退料单");
        }
        if ("production_material_issue".equals(target.headerTable()) && count("""
            SELECT COUNT(*)
            FROM production_material_scrap
            WHERE source_issue_id = ?::uuid
              AND status <> 'VOID'
            """, id) > 0) {
            impacts.add("已有未作废材料报废单");
        }
        if ("production_task".equals(target.headerTable()) && count("""
            SELECT COUNT(*) FROM production_completion WHERE task_id = ?::uuid AND status <> 'VOID'
            """, id) > 0) {
            impacts.add("已下推");
        }
        if ("production_completion".equals(target.headerTable())
                && com.bld.erp.production.application.ProductionLinks.hasDirectDispatch(jdbcTemplate,id)) {
            impacts.add("已完工直送");
        }
        if ("production_completion".equals(target.headerTable()) && count("""
            SELECT COUNT(*)
            FROM outsourcing_work_order
            WHERE (source_completion_id = ?::uuid OR source_bill_no = ?)
              AND status <> 'VOID'
            """, id, billNo) > 0) {
            impacts.add("已下推");
        }
        if (count("SELECT COUNT(*) FROM stock_count_gain WHERE source_bill_id = ?::uuid AND status <> 'VOID'", id) > 0
            || count("SELECT COUNT(*) FROM stock_count_loss WHERE source_bill_id = ?::uuid AND status <> 'VOID'", id) > 0) {
            impacts.add("已被引用");
        }
        if (!LINE_TABLES_WITHOUT_EXECUTION_STATUS.contains(target.lineTable())
            && count("SELECT COUNT(*) FROM %s WHERE %s AND (line_close_status = 'CLOSED' OR line_frozen_status = 'FROZEN')".formatted(target.lineTable(), executionOwners(target)), id) > 0) {
            impacts.add("已进执行流程");
        }
        return String.join("、", impacts);
    }

    private static final Set<String> LINE_TABLES_WITHOUT_EXECUTION_STATUS = Set.of(
        "sales_quote_line",
        "production_material_return_line",
        "production_material_scrap_line",
        "purchase_plan_line"
    );

    private boolean hasInventoryTxn(String billNo, String id) {
        return count("SELECT COUNT(*) FROM inv_stock_txn WHERE source_bill_type LIKE ? OR source_bill_id = ?::uuid", "%" + billNo + "%", id) > 0;
    }


    private long count(String sql, Object... args) {
        var value = jdbcTemplate.queryForObject(sql, Long.class, args);
        return value == null ? 0 : value;
    }

    private boolean isSalesOrderTarget(BillLifecycleTarget target) {
        return "sales_order".equals(target.headerTable());
    }

    private boolean isSalesReturnTarget(BillLifecycleTarget target) {
        return "sales_return".equals(target.headerTable());
    }

    private boolean isMaterialScrapTarget(BillLifecycleTarget target) {
        return "production_material_scrap".equals(target.headerTable());
    }

    private void lockMaterialScrapForVoid(String billNo) {
        var rows = jdbcTemplate.queryForList("""
            SELECT id::text AS id, status
            FROM production_material_scrap
            WHERE bill_no = ?
            FOR UPDATE
            """, billNo);
        if (rows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "单据不存在");
        }
        if (!BillStatus.DRAFT.name().equals(rows.getFirst().get("status"))) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "只有草稿材料报废单可以作废");
        }
    }

    private String materialScrapDownstreamImpact(String id) {
        if (count("""
            SELECT COUNT(*)
            FROM production_material_scrap_line
            WHERE scrap_id = ?::uuid
              AND is_stock_in = TRUE
              AND stock_in_status = 'STOCKED_IN'
            """, id) > 0) {
            return "存在未撤销的报废入库";
        }
        return "";
    }

    private void lockSalesReturnHeader(String billNo) {
        jdbcTemplate.queryForList("""
            SELECT id::text AS id
            FROM sales_return
            WHERE bill_no = ?
            FOR UPDATE
            """, billNo);
    }

    private Map<OperationLogCommand.StateField, Object> salesReturnLifecycleLogState(String billNo) {
        var rows = jdbcTemplate.queryForList("""
            SELECT header.status,
                   header.currency,
                   header.total_amount AS amount,
                   header.version,
                   COUNT(line.id)::int AS "sourceCount",
                   COALESCE(SUM(line.qty), 0) AS quantity
            FROM sales_return header
            LEFT JOIN sales_return_line line ON line.bill_id = header.id
            WHERE header.bill_no = ?
            GROUP BY header.id
            """, billNo);
        if (rows.isEmpty()) {
            return Map.of();
        }
        var row = rows.getFirst();
        return OperationLogCommand.state(
            OperationLogCommand.StateField.STATUS, row.get("status"),
            OperationLogCommand.StateField.CURRENCY, row.get("currency"),
            OperationLogCommand.StateField.AMOUNT, row.get("amount"),
            OperationLogCommand.StateField.VERSION, row.get("version"),
            OperationLogCommand.StateField.SOURCE_COUNT, row.get("sourceCount"),
            OperationLogCommand.StateField.QUANTITY, row.get("quantity")
        );
    }

    private String requiredReason(String reason, String label) {
        var value = OperationReason.clean(reason);
        if (value.isBlank()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, label + "不能为空");
        }
        return value;
    }

    private String optionalReason(String reason) {
        var value = OperationReason.clean(reason);
        return value.isEmpty() ? null : value;
    }

    private void guardTarget(BillLifecycleTarget target) {
        if ("PURCHASE".equals(target.module())) PurchaseWriteCoordinator.enter(jdbcTemplate);
        guardTable(target.headerTable());
        if (!BILL_TABLES.contains(target.headerTable()) || target.lineTable().isBlank() || target.lineOwnerColumn().isBlank()) {
            throw new IllegalArgumentException("Unsupported bill lifecycle target");
        }
    }

    private void guardTable(String table) {
        if (table.startsWith("production_") || Set.of("purchase_order", "purchase_in", "purchase_return").contains(table)) TenantContext.requireTenant();
        if (!BILL_TABLES.contains(table)) {
            throw new IllegalArgumentException("Unsupported bill table: " + table);
        }
    }

    private void guardSourceLineQuantityGuard(SourceLineQuantityGuard guard) {
        guardTable(guard.sourceSpec().headerTable());
        guardTable(guard.downstreamHeaderTable());
        for (var identifier : List.of(
            guard.sourceSpec().lineTable(),
            guard.sourceSpec().lineOwnerColumn(),
            guard.sourceSpec().lineNoColumn(),
            guard.sourceSpec().totalQtyColumn(),
            guard.downstreamLineTable(),
            guard.downstreamLineOwnerColumn(),
            guard.downstreamSourceBillNoColumn(),
            guard.downstreamSourceLineNoColumn(),
            guard.downstreamQtyColumn()
        )) {
            guardSqlIdentifier(identifier);
        }
    }

    private void guardSourceLineIdQuantityGuard(SourceLineIdQuantityGuard guard) {
        guardTable(guard.sourceHeaderTable());
        guardTable(guard.downstreamHeaderTable());
        for (var identifier : List.of(
            guard.sourceLineTable(),
            guard.sourceLineOwnerColumn(),
            guard.sourceLineIdColumn(),
            guard.sourceTotalQtyColumn(),
            guard.downstreamLineTable(),
            guard.downstreamLineOwnerColumn(),
            guard.downstreamSourceLineIdColumn(),
            guard.downstreamQtyColumn()
        )) {
            guardSqlIdentifier(identifier);
        }
    }

    private String requireUuid(String value, String label) {
        try {
            return UUID.fromString(value == null ? "" : value.trim()).toString();
        } catch (IllegalArgumentException exception) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, label + "格式不正确");
        }
    }

    private void guardSqlIdentifier(String identifier) {
        if (identifier == null || !identifier.matches("[A-Za-z_][A-Za-z0-9_]*")) {
            throw new IllegalArgumentException("Unsupported SQL identifier: " + identifier);
        }
    }

    public record BillLifecycleTarget(String headerTable, String lineTable, String lineOwnerColumn, String module, String targetType) {
    }

    public static final class VoidStateTooLargeException extends ResponseStatusException {
        private VoidStateTooLargeException() {
            super(HttpStatus.BAD_REQUEST, "作废日志超过 8 KiB，请缩短作废原因");
        }
    }

    public record VoidRequest(String reason, String username, String password) {
    }

    public record SourceLineQuantityGuard(
        SourceExecutionSpec sourceSpec,
        String downstreamHeaderTable,
        String downstreamLineTable,
        String downstreamLineOwnerColumn,
        String downstreamSourceBillNoColumn,
        String downstreamSourceLineNoColumn,
        String downstreamQtyColumn,
        String sourceNotExecutableMessage,
        String quantityExceededMessage
    ) {
        public SourceLineQuantityGuard(
            SourceExecutionSpec sourceSpec,
            String downstreamHeaderTable,
            String downstreamLineTable,
            String downstreamLineOwnerColumn,
            String downstreamSourceBillNoColumn,
            String downstreamSourceLineNoColumn,
            String downstreamQtyColumn
        ) {
            this(
                sourceSpec,
                downstreamHeaderTable,
                downstreamLineTable,
                downstreamLineOwnerColumn,
                downstreamSourceBillNoColumn,
                downstreamSourceLineNoColumn,
                downstreamQtyColumn,
                "源单或源单行已关闭/冻结，或源单未审核，不能继续下推或执行",
                sourceSpec.overQuantityMessage()
            );
        }
    }

    public record SourceLineQuantityDemand(String sourceBillNo, Object sourceLineNo, BigDecimal qty) {
    }

    public record SourceLineIdQuantityGuard(
        String sourceHeaderTable,
        String sourceLineTable,
        String sourceLineOwnerColumn,
        String sourceLineIdColumn,
        String sourceTotalQtyColumn,
        String downstreamHeaderTable,
        String downstreamLineTable,
        String downstreamLineOwnerColumn,
        String downstreamSourceLineIdColumn,
        String downstreamQtyColumn,
        String sourceNotExecutableMessage,
        String quantityExceededMessage
    ) {
    }

    public record SourceLineIdQuantityDemand(String sourceLineId, BigDecimal qty) {
    }
}
