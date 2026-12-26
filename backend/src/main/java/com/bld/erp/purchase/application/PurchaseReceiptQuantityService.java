package com.bld.erp.purchase.application;

import com.bld.erp.shared.application.PurchaseAudit;
import java.math.BigDecimal;
import static com.bld.erp.shared.application.OperationLogCommand.StateField.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.UUID;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.bld.erp.shared.application.OperationLogCommand;
import com.bld.erp.shared.application.ProductSnapshotService.ProductSnapshot;
import com.bld.erp.shared.application.OperationLogService;
import com.bld.erp.shared.application.DocumentAction;
import com.bld.erp.shared.application.BillLifecycleService;
import com.bld.erp.shared.application.DocumentPermissionPolicy;
import com.bld.erp.system.security.CurrentSessionService;
import org.springframework.http.HttpStatus;
import com.bld.erp.system.tenant.TenantContext;
import com.bld.erp.system.tenant.TenantJdbc;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

/** Serializes the purchase source graph and maintains only purchase fulfilment quantities. */
@Service
public class PurchaseReceiptQuantityService {
    private final TenantJdbc jdbc;
    private final ObjectMapper json;
    private final CurrentSessionService session;
    private final OperationLogService logs;
    private final BillLifecycleService lifecycle;
    private final DocumentPermissionPolicy permissions;

    public PurchaseReceiptQuantityService(TenantJdbc jdbc, ObjectMapper json,
                                         CurrentSessionService session, OperationLogService logs,
                                         DocumentPermissionPolicy permissions, BillLifecycleService lifecycle) {
        this.lifecycle = lifecycle;
        this.jdbc = jdbc; this.json = json; this.session = session; this.logs = logs;
        this.permissions = permissions;
    }

    public record LockedContext(Map<String, Object> header, List<Map<String, Object>> lines,
                                Map<String, Map<String, Object>> orderLines) {}

    public LockedContext lockReceipt(String billNo) {
        com.bld.erp.shared.application.PurchaseWriteCoordinator.enter(jdbc);
        var initial = snapshot("purchase_in", "purchase_in_line", billNo);
        var receiptNos = new TreeSet<String>(); receiptNos.add(billNo);
        var redSource = initial.get("redSourceBillId");
        if (redSource != null) {
            var sources = jdbc.queryForList("SELECT bill_no FROM purchase_in WHERE id=?::uuid", String.class, redSource);
            if (sources.size() != 1) throw conflict("红字来源采购入库单不存在");
            receiptNos.add(sources.getFirst());
        }
        var orderLines = lockReceiptGraph(receiptNos, List.of());
        var current = snapshot("purchase_in", "purchase_in_line", billNo);
        sameSnapshot(initial, current);
        return new LockedContext(current, rawLines("purchase_in_line", current.get("id")), orderLines);
    }

    public LockedContext lockReturn(String billNo) {
        return lockReturn(billNo, List.of());
    }

    private LockedContext lockReturn(String billNo, List<String> requested) {
        com.bld.erp.shared.application.PurchaseWriteCoordinator.enter(jdbc);
        var initial = snapshot("purchase_return", "purchase_return_line", billNo);
        var receiptNos = new TreeSet<>(requested);
        var storedLines = rawLines("purchase_return_line", initial.get("id"));
        for (var line : storedLines) {
            var source = text(line.get("source_in_no"));
            if (source.isBlank() || line.get("source_line_no") == null) throw conflict("采购退货来源入库行不完整");
            receiptNos.add(source);
        }
        var orderLines = lockReceiptGraph(receiptNos, List.of());
        for (var line : storedLines) {
            if (!Boolean.TRUE.equals(jdbc.queryForObject("""
                SELECT EXISTS(SELECT FROM purchase_in i JOIN purchase_in_line l ON i.id=l.bill_id
                              WHERE i.bill_no=? AND l.line_no=?)
                """, Boolean.class, line.get("source_in_no"), line.get("source_line_no")))) {
                throw conflict("采购退货的原入库来源行不存在");
            }
        }
        if (!PurchaseAudit.graphLocked()) {
            lockHeader("purchase_return", initial.get("id"));
            lockLines("purchase_return_line", "bill_id", initial.get("id"));
        }
        var current = snapshot("purchase_return", "purchase_return_line", billNo);
        sameSnapshot(initial, current);
        return new LockedContext(current, rawLines("purchase_return_line", current.get("id")), orderLines);
    }

    /** Draft saves use the same source locks before acquiring their own header. */
    public Object lockReturnDraft(String billNo, List<String> requested) {
        com.bld.erp.shared.application.PurchaseWriteCoordinator.enter(jdbc);
        if (billNo != null) {
            try {
                return lockReturn(billNo, requested).header().get("id");
            } catch (ResponseStatusException ex) {
                if (ex.getStatusCode().value() != 404) throw ex;
                throw conflict("采购退货草稿不存在或已变化");
            }
        }
        lockReceiptGraph(new TreeSet<>(requested), List.of());
        return null;
    }

    private record OrderSource(String number, Integer line) {}

    private Map<String, Object> resolveOrderSource(OrderSource item) {
        if (item.line() != null) return resolveOrderLine(item.number(), item.line());
        var rows = jdbc.queryForList("""
            SELECT id::text AS id, id::text AS "orderId" FROM purchase_order WHERE bill_no=?
            """, item.number());
        if (rows.size() != 1) throw conflict("采购入库来源采购订单不存在");
        return rows.getFirst();
    }

    public Object lockReceiptDraft(String billNo, PurchaseInAppService.PurchaseInDraftRequest request,
                                   String supplierId, List<ProductSnapshot> products) {
        com.bld.erp.shared.application.PurchaseWriteCoordinator.enter(jdbc);
        var requested = new ArrayList<OrderSource>();
        var expectedProducts = new LinkedHashMap<Integer, OrderSource>();
        int index = 0;
        for (var line : request.lines()) {
            index++;
            var no = text(line.sourceOrderNo()).trim();
            if (no.isBlank()) no = text(request.sourceOrderNo()).trim();
            if (!no.isBlank()) {
                var item = new OrderSource(no, line.sourceLineNo() == null ? index : line.sourceLineNo());
                requested.add(item);
                expectedProducts.put(index - 1, item);
            } else if (line.sourceLineNo() != null) throw conflict("采购入库的采购订单来源不完整");
        }
        var header = text(request.sourceOrderNo()).trim();
        if (!header.isEmpty() && requested.stream().noneMatch(item -> item.number().equals(header))) {
            requested.add(new OrderSource(header, null));
        }
        var receipts = new TreeSet<String>();
        // An explicit draft number must still exist. Never reinsert a concurrently deleted draft.
        if (billNo != null) receipts.add(billNo);
        var orderLines=lockReceiptGraph(receipts, requested);
        boolean direct=com.bld.erp.shared.application.QuantityTolerance.lockPolicy(jdbc);
        if (!direct && (expectedProducts.isEmpty() || expectedProducts.size()!=request.lines().size()))
            throw conflict("当前账套要求每行关联有效采购订单");
        var demands=new TreeMap<String,BigDecimal>();
        // Match each retained frozen allocation once, independent of renumbering after a deletion.
        var retained = new LinkedHashMap<OrderSource, TreeMap<BigDecimal, Integer>>();
        if (billNo != null) {
            for (var old : jdbc.queryForList("""
                    SELECT source_order_no,source_line_no,qty FROM purchase_in_line l
                    JOIN purchase_in b ON b.id=l.bill_id WHERE b.bill_no=? AND b.status='DRAFT'
                      AND b.red_source_bill_id IS NULL AND source_line_no IS NOT NULL
                    """, billNo)) {
                var key = new OrderSource(text(old.get("source_order_no")), (Integer) old.get("source_line_no"));
                retained.computeIfAbsent(key, ignored -> new TreeMap<>()).merge(decimal(old.get("qty")), 1, Integer::sum);
            }
        }
        for (var entry : expectedProducts.entrySet()) {
            var source = resolveOrderSource(entry.getValue());
            demands.merge(text(source.get("id")),request.lines().get(entry.getKey()).qty(),BigDecimal::add);
            if (Boolean.TRUE.equals(source.get("closed")) || !direct && Boolean.TRUE.equals(source.get("frozen"))) throw conflict("采购订单或来源行已关闭，不能收货");
            if (Boolean.TRUE.equals(source.get("frozen"))) {
                var available = retained.get(entry.getValue());
                var match = available == null ? null : available.ceilingKey(request.lines().get(entry.getKey()).qty());
                if (match == null) throw conflict("采购订单或来源行已冻结，只能保留、减量或移出，不能新增或扩量");
                available.compute(match, (key, count) -> count == 1 ? null : count - 1);
            }
            if (!supplierId.equals(source.get("supplierId"))
                    || !products.get(entry.getKey()).id().equals(source.get("productId"))) {
                throw conflict("采购入库必须引用同供应商和物料的采购订单行");
            }
        }
        guardDeltas(orderLines, demands, "采购入库数量不能超过采购订单剩余可入数量");
        return receipts.isEmpty() ? null : snapshot("purchase_in", "purchase_in_line", billNo).get("id");
    }

    private Map<String, Map<String, Object>> lockReceiptGraph(TreeSet<String> receiptNos, List<OrderSource> requested) {
        var receipts = new TreeMap<String, Map<String, Object>>();
        var orderIds = new TreeSet<String>();
        var sourceIdentity = new LinkedHashMap<OrderSource, String>();
        for (var item : requested) {
            var source = resolveOrderSource(item);
            orderIds.add(text(source.get("orderId")));
            sourceIdentity.put(item, text(source.get("id")));
        }
        for (var no : receiptNos) {
            var receipt = sourceReceiptSnapshot(no);
            receipts.put(text(receipt.get("id")), receipt);
            if (receipt.get("sourceOrderId") != null) orderIds.add(text(receipt.get("sourceOrderId")));
            for (var line : rawLines("purchase_in_line", receipt.get("id"))) {
                var orderNo = text(line.get("source_order_no"));
                var lineNo = line.get("source_line_no");
                if (orderNo.isBlank() && lineNo == null) continue;
                if (orderNo.isBlank() || lineNo == null) throw conflict("采购入库的原采购订单来源不完整");
                var source = resolveOrderLine(orderNo, lineNo);
                orderIds.add(text(source.get("orderId")));
                sourceIdentity.put(new OrderSource(orderNo, ((Number) lineNo).intValue()), text(source.get("id")));
            }
        }
        // Lock the union only once. A replacement may switch between orders in either direction.
        if (!PurchaseAudit.graphLocked()) {
            for (var id : orderIds) lockHeader("purchase_order", id);
            for (var id : orderIds) lockLines("purchase_order_line", "order_id", id);
        }
        for (var entry : sourceIdentity.entrySet()) {
            var item = entry.getKey();
            if (!entry.getValue().equals(text(resolveOrderSource(item).get("id")))) {
                throw conflict("来源采购订单行身份已变化，请重新选源");
            }
        }
        if (!PurchaseAudit.graphLocked()) {
            for (var id : receipts.keySet()) lockHeader("purchase_in", id);
            for (var id : receipts.keySet()) lockLines("purchase_in_line", "bill_id", id);
        }
        for (var before : receipts.values()) {
            sameSnapshot(before, sourceReceiptSnapshot(text(before.get("billNo"))));
        }
        var result = new TreeMap<String, Map<String, Object>>();
        for (var id : orderIds) {
            for (var row : jdbc.queryForList("SELECT ol.id::text AS id, ol.order_id::text AS \"orderId\", ol.line_no AS \"lineNo\","
                + " q.current_limit, q.policy_version, q.warning, ol.received_qty AS \"storedQty\", q.effective_received_qty AS \"effectiveQty\", q.invalid_basis AS \"invalidBasis\""
                + " FROM purchase_order_line ol JOIN (" + PurchaseOrderExecutionQuery.receiptSources() + ") q ON q.order_line_id=ol.id"
                + " WHERE ol.order_id=?::uuid ORDER BY ol.id", id)) {
                result.put(text(row.get("id")), row);
            }
        }
        return result;
    }

    public Map<String, BigDecimal> receiptDeltas(LockedContext context, boolean reverse) {
        var result = new TreeMap<String, BigDecimal>();
        for (var line : context.lines()) {
            var orderNo = text(line.get("source_order_no"));
            if (orderNo.isBlank() && line.get("source_line_no") == null) continue;
            var source = resolveOrderLine(orderNo, line.get("source_line_no"));
            if (!"AUDITED".equals(source.get("status"))
                || !text(source.get("productId")).equals(text(line.get("product_id")))
                || !text(source.get("supplierId")).equals(text(context.header().get("supplierId")))
                || !text(source.get("currency")).equals(text(context.header().get("currency")))) {
                throw conflict("采购入库必须引用同供应商、币种和物料的已审核采购订单行");
            }
            if (!reverse && context.header().get("redSourceBillId") == null
                    && (Boolean.TRUE.equals(source.get("closed")) || Boolean.TRUE.equals(source.get("frozen"))))
                throw conflict("采购订单或来源行已关闭或冻结，不能审核蓝字入库单");
            var qty = decimal(line.get("qty"));
            result.merge(text(source.get("id")), reverse ? qty.negate() : qty, BigDecimal::add);
        }
        return result;
    }

    public Map<String, BigDecimal> returnDeltas(String billNo, boolean restore, boolean requireCredited) {
        var result = new TreeMap<String, BigDecimal>();
        for (var line : returnFacts(billNo)) {
            if (!Boolean.TRUE.equals(line.get("sources_valid"))) throw conflict("采购退货来源身份无效，不能恢复原订单额度");
            if (requireCredited && Boolean.TRUE.equals(line.get("invalid_basis"))) throw conflict("采购退货恢复依据无效，不能反审核");
            if (requireCredited && !Boolean.TRUE.equals(line.get("basis_valid"))) continue;
            if (line.get("order_line_id") != null) {
                var qty = decimal(line.get("qty"));
                result.merge(text(line.get("order_line_id")), restore ? qty : qty.negate(), BigDecimal::add);
            }
        }
        return result;
    }

    public void guardDeltas(LockedContext context, Map<String, BigDecimal> deltas) {
        guardDeltas(context.orderLines(), deltas, "原采购订单可入库额度不足；已补货时请先反审核补货入库单");
    }

    public void guardReceiptDeltas(LockedContext context, Map<String, BigDecimal> deltas) {
        guardDeltas(context.orderLines(), deltas, "采购入库数量不能超过采购订单剩余可入数量");
    }

    private void guardDeltas(Map<String, Map<String,Object>> orderLines, Map<String, BigDecimal> deltas, String quantityConflict) {
        for (var entry : deltas.entrySet()) {
            var source = orderLines.get(entry.getKey());
            if (source == null) throw conflict("采购来源行身份已变化，请重新选源");
            if (Boolean.TRUE.equals(source.get("invalidBasis"))) throw conflict("采购来源历史数量或恢复依据异常，需先复核");
            if (entry.getValue().signum()>0 && !text(source.get("warning")).isBlank())
                throw conflict("采购订单执行依据异常，请核对后再收货");
            var next = decimal(source.get("effectiveQty")).add(entry.getValue());
            if (next.signum() < 0 || entry.getValue().signum()>0 && next.compareTo(decimal(source.get("current_limit"))) > 0) {
                throw conflict(quantityConflict);
            }
        }
    }

    public void applyDeltas(LockedContext context, Map<String, BigDecimal> deltas) {
        guardDeltas(context, deltas);
        var orders = new TreeSet<String>();
        for (var lineId : deltas.keySet()) {
            orders.add(text(context.orderLines().get(lineId).get("orderId")));
        }

        for (var entry : deltas.entrySet()) {
            var source = context.orderLines().get(entry.getKey());
            var next = decimal(source.get("effectiveQty")).add(entry.getValue());
            boolean increase=entry.getValue().signum()>0;
            var changed = jdbc.update("""
                UPDATE purchase_order_line SET received_qty=?,
                    receipt_policy_version=CASE WHEN ? THEN ? ELSE receipt_policy_version END,
                    receipt_limit=CASE WHEN ? THEN ? ELSE receipt_limit END
                WHERE id=?::uuid AND received_qty=?
                """, next,increase,source.get("policy_version"),increase,source.get("current_limit"),
                entry.getKey(), source.get("storedQty"));
            if (changed != 1) throw conflict("采购订单累计数量已变化，请重试");
        }
        for (var order : orders) {
            var updated=jdbc.queryForMap("""
                UPDATE purchase_order SET in_status=CASE
                  WHEN NOT EXISTS (SELECT 1 FROM purchase_order_line WHERE order_id=?::uuid AND received_qty>0) THEN 'NOT_IN'
                  WHEN NOT EXISTS (SELECT 1 FROM purchase_order_line WHERE order_id=?::uuid AND received_qty<qty) THEN 'ALL_IN'
                  ELSE 'PART_IN' END, version=version+1, updated_at=now() WHERE id=?::uuid
                RETURNING bill_no,version
                """, order, order, order);
            long version=(Long)updated.get("version");
            var delta=deltas.entrySet().stream()
                .filter(e->order.equals(text(context.orderLines().get(e.getKey()).get("orderId"))))
                .map(Map.Entry::getValue).reduce(BigDecimal.ZERO,BigDecimal::add);
            logs.logCurrent(OperationLogCommand.success("PURCHASE","UPDATE_RECEIVED","purchase_order",
                UUID.fromString(order),updated.get("bill_no").toString(),OperationLogCommand.state(VERSION,version-1),
                OperationLogCommand.state(VERSION,version,QUANTITY_DELTA,delta,CHANGE_REASON,"收退货重算已收数量")));
        }
    }

    public boolean prepareReturnAudit(LockedContext context) {
        var header = context.header();
        var basis = basis(header.get("basis"));
        var policy = text(basis.get("policy"));
        if ("LEGACY_PENDING".equals(policy) || "HISTORICAL_REVIEW".equals(policy)) {
            // A reviewed historical document needs an explicit review of any new audit fact.
            persistBasis(header, pendingBasis(header));
            return false;
        }
        if (!basis.isEmpty() && !"AUTO".equals(policy)) throw conflict("采购退货恢复依据无效");
        persistBasis(header, newBasis(header, "AUTO", "", ""));
        return true;
    }

    public void preserveLegacyOnReverse(LockedContext context) {
        if (context.header().get("basis") == null) persistBasis(context.header(), pendingBasis(context.header()));
    }

    public void preservePolicyBeforeDraftReplacement(Object billId) {
        var rows = jdbc.queryForList("SELECT id::text AS id, bill_no AS \"billNo\", version, replenishment_basis::text AS basis FROM purchase_return WHERE id=?::uuid", billId);
        if (rows.isEmpty()) return;
        var header = rows.getFirst(); var existing = basis(header.get("basis"));
        if ("HISTORICAL_REVIEW".equals(existing.get("policy")) || "LEGACY_PENDING".equals(existing.get("policy"))) {
            persistBasis(header, pendingBasis(header));
        } else if ("AUTO".equals(existing.get("policy"))) {
            jdbc.update("UPDATE purchase_return SET replenishment_basis=NULL WHERE id=?::uuid", billId);
        }
    }

    public List<Map<String, Object>> returnFacts(String billNo) {
        TenantContext.requireTenant();
        return jdbc.queryForList("SELECT * FROM (" + PurchaseReceiptQuantityQuery.returnFactsSql()
            + ") facts WHERE bill_no=? ORDER BY return_line_no", billNo);
    }

    public Map<String, Object> preview(String billNo) {
        TenantContext.requireTenant();
        var header = snapshot("purchase_return", "purchase_return_line", billNo);
        var facts = returnFacts(billNo);
        var saved = basis(header.get("basis"));
        var policy = text(saved.get("policy"));
        boolean audited = "AUDITED".equals(header.get("status"));
        boolean invalid = facts.isEmpty() || facts.stream().anyMatch(row -> Boolean.TRUE.equals(row.get("invalid_basis")));
        boolean hasOrder = facts.stream().anyMatch(row -> row.get("order_line_id") != null);
        boolean valid = !facts.isEmpty() && facts.stream().allMatch(row -> Boolean.TRUE.equals(row.get("basis_valid")));
        String status;
        if (invalid) status = "INVALID";
        else if (!audited) status = "DRAFT".equals(header.get("status")) && saved.isEmpty() ? "DRAFT_AUTO" : "REVERSED";
        else if (!hasOrder) status = "NOT_APPLICABLE";
        else if (valid) status = "HISTORICAL_REVIEW".equals(policy) ? "LEGACY_REVIEWED" : "AUTO_APPLIED";
        else status = "LEGACY_PENDING";
        boolean confirm = "LEGACY_PENDING".equals(status);
        var lines = new ArrayList<Map<String, Object>>();
        var totals = new TreeMap<String, BigDecimal>();
        for (var fact : facts) if (fact.get("order_line_id") != null) totals.merge(text(fact.get("order_line_id")), decimal(fact.get("qty")), BigDecimal::add);
        var snapshotQuantities = new TreeMap<String, Object>();
        var snapshotSources = new TreeMap<String, Object>();

        for (var fact : facts) {
            snapshotSources.put(text(fact.get("return_line_id")), Map.of(
                "receipt", text(fact.get("source_in_snapshot")), "receiptLine", text(fact.get("source_in_line_snapshot")),
                "order", text(fact.get("source_order_snapshot")), "orderLine", text(fact.get("source_order_line_snapshot"))));
            var line = new LinkedHashMap<String, Object>();
            line.put("returnLineNo", fact.get("return_line_no")); line.put("productCode", text(fact.get("product_code")));
            line.put("productName", text(fact.get("product_name"))); line.put("qty", plain(fact.get("qty")));
            line.put("sourceInNo", text(fact.get("source_in_no"))); line.put("sourceInLineNo", fact.get("source_in_line_no"));
            line.put("sourceOrderNo", text(fact.get("source_order_no"))); line.put("sourceOrderLineNo", fact.get("source_order_line_no"));
            var orderLineId = fact.get("order_line_id");
            boolean sourceValid = Boolean.TRUE.equals(fact.get("source_valid"));
            line.put("status", !sourceValid ? "INVALID" : orderLineId == null ? "NOT_APPLICABLE" : status);
            line.put("creditQty", sourceValid && orderLineId != null ? plain(fact.get("qty")) : "0");
            BigDecimal before = BigDecimal.ZERO, after = BigDecimal.ZERO;
            if (orderLineId != null) {
                var values = jdbc.queryForMap("SELECT order_qty, remaining_qty, effective_received_qty, invalid_basis, source_executable FROM ("
                    + PurchaseReceiptQuantityQuery.sql() + ") q WHERE order_line_id=?::uuid", orderLineId);
                before = decimal(values.get("remaining_qty"));
                after = confirm && Boolean.TRUE.equals(values.get("source_executable")) ? decimal(values.get("order_qty"))
                    .subtract(decimal(values.get("effective_received_qty"))).add(totals.get(text(orderLineId))).max(BigDecimal.ZERO) : before;
                snapshotQuantities.put(text(orderLineId), values);

                if (Boolean.TRUE.equals(values.get("invalid_basis"))) { confirm = false; status = "INVALID"; }
            }
            line.put("remainingBefore", before.toPlainString()); line.put("remainingAfter", after.toPlainString());
            lines.add(line);
        }
        if ("INVALID".equals(status)) {
            for (var line : lines) {
                if ("INVALID".equals(status) && !"NOT_APPLICABLE".equals(line.get("status"))) line.put("status", "INVALID");
                line.put("remainingAfter", line.get("remainingBefore"));
            }
        }
        var result = new LinkedHashMap<String, Object>();
        boolean authorizedConfirm = confirm && permissions.hasPermission("purchaseReturn", DocumentAction.AUDIT);
        result.put("billNo", billNo); result.put("billId", header.get("id")); result.put("expectedVersion", header.get("version"));
        result.put("snapshotToken", authorizedConfirm ? digest(encode(Map.of("accountSetId", session.currentAccountSetId(), "document", header, "quantities", snapshotQuantities, "sources", snapshotSources))) : "");
        result.put("status", status); result.put("canConfirm", authorizedConfirm);
        result.put("message", switch (status) {
            case "LEGACY_PENDING" -> "确认仅恢复历史退货额度，不改变库存，不会自动重开或解冻原订单。";
            case "INVALID" -> "退货来源或恢复依据异常，请核对真实来源后处理。";
            case "NOT_APPLICABLE" -> "来源采购入库未关联采购订单，无需恢复订单额度。";
            case "LEGACY_REVIEWED" -> "历史退货已复核，原订单可入库额度已恢复。";
            case "AUTO_APPLIED" -> "本次退货已自动恢复原订单可入库额度。";
            default -> "仅已审核退货影响原订单可入库额度。";
        });
        result.put("reviewedAt", text(saved.get("reviewedAt"))); result.put("reviewedBy", text(saved.get("reviewedBy")));
        result.put("reviewReason", text(saved.get("reviewReason"))); result.put("lines", lines);
        return result;
    }

    public Map<String, Object> review(String billNo, long expectedVersion, String token, String reason) {
        reason = com.bld.erp.shared.application.OperationReason.clean(reason);
        if (token == null || token.isBlank() || reason.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "请提交完整复核依据及不超过1000字的复核说明");
        }
        var context = lockReturn(billNo);
        if (!"AUDITED".equals(context.header().get("status"))) throw conflict("只有已审核历史退货可以复核");
        var before = preview(billNo);
        if (!Boolean.TRUE.equals(before.get("canConfirm")) || ((Number) before.get("expectedVersion")).longValue() != expectedVersion
            || !token.equals(before.get("snapshotToken"))) throw conflict("复核预览已变化，请重新预览并确认");
        var deltas = returnDeltas(billNo, false, false); guardDeltas(context, deltas);
        var newBasis = newBasis(context.header(), "HISTORICAL_REVIEW", token, reason);
        newBasis.put("reviewExpectedVersion", expectedVersion);
        var updated = jdbc.update("UPDATE purchase_return SET replenishment_basis=?::jsonb, version=version+1, updated_at=now()"
            + " WHERE id=?::uuid AND version=? AND status='AUDITED' AND replenishment_basis IS NOT DISTINCT FROM ?::jsonb",
            encode(newBasis), context.header().get("id"), expectedVersion, context.header().get("basis"));
        if (updated != 1) throw conflict("历史退货已被修改，请重新复核");
        applyDeltas(context, deltas);
        var qty = deltas.values().stream().reduce(BigDecimal.ZERO, BigDecimal::add).negate();
        logs.logCurrent(OperationLogCommand.success("PURCHASE", "REVIEW_REPLENISHMENT", "purchase_return",
            UUID.fromString(text(context.header().get("id"))), billNo, OperationLogCommand.ActorMode.CURRENT_USER, null,
            OperationLogCommand.state(OperationLogCommand.StateField.VERSION, expectedVersion),
            OperationLogCommand.state(OperationLogCommand.StateField.VERSION, expectedVersion + 1,
                OperationLogCommand.StateField.QUANTITY, qty, OperationLogCommand.StateField.SOURCE_COUNT, deltas.size()), reason));
        return preview(billNo);
    }

    public void assertReceiptHasNoReturns(String billNo) {
        var count = jdbc.queryForObject("SELECT COUNT(*) FROM purchase_return_line l JOIN purchase_return h ON h.id=l.bill_id"
            + " WHERE l.source_in_no=? AND h.status<>'VOID'", Integer.class, billNo);
        if (count != null && count > 0) throw conflict("来源采购入库已有非作废退货单，不能红冲或反审核");
    }

    private Map<String, Object> newBasis(Map<String, Object> header, String policy, String token, String reason) {
        var rows = returnFacts(text(header.get("billNo")));
        if (rows.isEmpty() || rows.stream().anyMatch(row -> !Boolean.TRUE.equals(row.get("sources_valid")))) {
            throw conflict("采购退货必须对应真实、有效的入库及原订单行");
        }
        var result = pendingBasis(header); result.put("policy", policy);
        result.put("eventId", UUID.randomUUID().toString()); result.put("capturedAt", Instant.now().toString());
        result.put("capturedBy", session.currentUsername()); result.put("documentVersion", header.get("version"));
        result.put("lines", decode(String.valueOf(rows.getFirst().get("expected_lines")), new TypeReference<List<Map<String, Object>>>() {}));
        if ("HISTORICAL_REVIEW".equals(policy)) {
            result.put("reviewedAt", result.get("capturedAt")); result.put("reviewedBy", result.get("capturedBy"));
            result.put("reviewReason", reason); result.put("reviewSnapshotToken", token);
        }
        return result;
    }

    private Map<String, Object> pendingBasis(Map<String, Object> header) {
        var result = new LinkedHashMap<String, Object>(); result.put("schemaVersion", 1);
        result.put("documentId", header.get("id")); result.put("policy", "LEGACY_PENDING");
        return result;
    }

    private void persistBasis(Map<String, Object> header, Map<String, Object> value) {
        var changed = jdbc.update("UPDATE purchase_return SET replenishment_basis=?::jsonb WHERE id=?::uuid AND version=?",
            encode(value), header.get("id"), header.get("version"));
        if (changed != 1) throw conflict("采购退货已变化，请重试");
    }

    private Map<String, Object> sourceReceiptSnapshot(String no) {
        try {
            return snapshot("purchase_in", "purchase_in_line", no);
        } catch (ResponseStatusException ex) {
            if (ex.getStatusCode().value() != 404) throw ex;
            throw conflict("来源采购入库单不存在或已变化");
        }
    }

    private Map<String, Object> snapshot(String table, String lineTable, String billNo) {
        var red = "purchase_in".equals(table) ? "h.red_source_bill_id::text" : "NULL::text";
        var order = "purchase_in".equals(table) ? "h.source_order_id::text" : "NULL::text";
        var basis = "purchase_return".equals(table) ? "h.replenishment_basis::text" : "NULL::text";
        var currency = "purchase_in".equals(table) ? "h.currency" : "NULL::text";
        var rows = jdbc.queryForList("SELECT h.id::text AS id, h.bill_no AS \"billNo\", h.status, h.version,"
            + order + " AS \"sourceOrderId\", h.supplier_id::text AS \"supplierId\", " + red + " AS \"redSourceBillId\", " + basis + " AS basis, " + currency + " AS currency,"
            + " to_jsonb(h)::text AS \"headerSnapshot\", (SELECT COALESCE(jsonb_agg(to_jsonb(l) ORDER BY l.id::text),'[]'::jsonb)::text"
            + " FROM " + lineTable + " l WHERE l.bill_id=h.id) AS \"lineSnapshot\" FROM " + table + " h WHERE h.bill_no=?", billNo);
        if (rows.size() != 1) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "采购单据不存在");
        return rows.getFirst();
    }

    private void sameSnapshot(Map<String, Object> before, Map<String, Object> after) {
        if (!Objects.equals(before.get("headerSnapshot"), after.get("headerSnapshot"))
            || !Objects.equals(before.get("lineSnapshot"), after.get("lineSnapshot"))) throw conflict("单据或来源在操作期间已变化，请重新打开后重试");
    }

    private List<Map<String, Object>> rawLines(String table, Object id) {
        return jdbc.queryForList("SELECT * FROM " + table + " WHERE bill_id=?::uuid ORDER BY id", id);
    }

    private Map<String, Object> resolveOrderLine(String no, Object lineNo) {
        var rows = jdbc.queryForList("SELECT ol.id::text AS id, po.id::text AS \"orderId\", po.status, po.currency,"
            + " (po.close_status='CLOSED' OR ol.line_close_status='CLOSED') AS closed,"
            + " (po.frozen_status='FROZEN' OR ol.line_frozen_status='FROZEN') AS frozen,"
            + " po.supplier_id::text AS \"supplierId\", ol.product_id::text AS \"productId\" FROM purchase_order po"
            + " JOIN purchase_order_line ol ON ol.order_id=po.id WHERE po.bill_no=? AND ol.line_no=?", no, lineNo);
        if (rows.size() != 1) throw conflict("原采购订单或来源行不存在，不能恢复或占用额度");
        return rows.getFirst();
    }

    private void lockHeader(String table, Object id) {
        if (jdbc.queryForList("SELECT id FROM " + table + " WHERE id=?::uuid FOR UPDATE", id).size() != 1) {
            throw conflict("单据或来源已变化，请重新打开后重试");
        }
    }
    private void lockLines(String table, String owner, Object id) { jdbc.queryForList("SELECT id FROM " + table + " WHERE " + owner + "=?::uuid ORDER BY id FOR UPDATE", id); }
    @SuppressWarnings("unchecked")
    private Map<String, Object> basis(Object value) {
        if (value == null) return Map.of();
        var decoded = decode(String.valueOf(value), new TypeReference<Object>() {});
        return decoded instanceof Map<?, ?> map ? (Map<String, Object>) map : Map.of("policy", "INVALID");
    }
    private <T> T decode(String value, TypeReference<T> type) { try { return json.readerFor(type).with(DeserializationFeature.USE_BIG_DECIMAL_FOR_FLOATS).readValue(value); } catch (Exception ex) { throw conflict("采购退货恢复依据格式无效"); } }
    private String encode(Object value) { try { return json.writeValueAsString(value); } catch (Exception ex) { throw new IllegalStateException("Cannot encode purchase basis", ex); } }
    private String digest(String value) { try { return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8))); } catch (Exception ex) { throw new IllegalStateException(ex); } }
    private static BigDecimal decimal(Object value) { return value instanceof BigDecimal number ? number : new BigDecimal(String.valueOf(value)); }
    private static String plain(Object value) { return decimal(value).toPlainString(); }
    private static String text(Object value) { return value == null ? "" : String.valueOf(value); }
    private static ResponseStatusException conflict(String reason) { return new ResponseStatusException(HttpStatus.CONFLICT, reason); }
}
