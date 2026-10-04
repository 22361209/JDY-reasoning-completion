package com.jdy.erp.inventory.application;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Instant;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TreeSet;
import java.util.UUID;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.jdy.erp.system.application.AccountSetInventoryActivationService;
import com.jdy.erp.system.security.CurrentSessionService;
import com.jdy.erp.system.tenant.TenantContext;
import com.jdy.erp.system.tenant.TenantDataScopeService;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

/** All callers mutate inside the same routed transaction: count -> adjustment -> account -> inventory. */
@Service
public class StockCountBaselineService {
    private static final Set<String> ENTRY_FIELDS = Set.of("lineId", "productId", "warehouseId", "systemQty",
        "accountSetId", "inventoryScopeId", "balanceId", "balanceVersion", "capturedAt");
    private final JdbcTemplate jdbc;
    private final ObjectMapper mapper;
    private final CurrentSessionService session;
    private final TenantDataScopeService scopes;
    private final AccountSetInventoryActivationService activation;

    public StockCountBaselineService(JdbcTemplate jdbc, ObjectMapper mapper, CurrentSessionService session,
                                    TenantDataScopeService scopes, AccountSetInventoryActivationService activation) {
        this.jdbc = jdbc;
        this.mapper = mapper;
        this.session = session;
        this.scopes = scopes;
        this.activation = activation;
    }

    public record MutationRequest(String documentId, String version, String expectedAccountSetId) {}
    public record Candidate(String inventoryScopeId, String balanceId, String balanceVersion, String systemQty, String state) {}
    @JsonInclude(JsonInclude.Include.ALWAYS)
    public record Baseline(String lineId, String productId, String warehouseId, String systemQty,
                           String accountSetId, String inventoryScopeId, String balanceId, String balanceVersion, String capturedAt) {}
    public record AdjustmentLock(Map<String, Object> header, boolean sourced, Map<String, Map<String, Object>> parents) {}

    public static ResponseStatusException conflict(String message) {
        return new ResponseStatusException(HttpStatus.CONFLICT, message);
    }
    public static ResponseStatusException badRequest(String message) {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST, message);
    }
    public static String uuid(String value, String label) {
        if (value == null || !value.matches("(?i)[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")) {
            throw badRequest(label + "必须是完整 UUID");
        }
        return UUID.fromString(value).toString();
    }
    public static long version(String value) {
        try {
            if (value == null || !value.matches("0|[1-9][0-9]*")) throw new IllegalArgumentException();
            return Long.parseLong(value);
        } catch (IllegalArgumentException error) {
            throw badRequest("版本必须为非负整数字符串");
        }
    }
    public static BigDecimal quantity(BigDecimal value, String label) {
        if (value == null || value.signum() < 0) throw badRequest(label + "不能为空或小于 0");
        try {
            var scaled = value.setScale(4, RoundingMode.UNNECESSARY);
            if (scaled.precision() > 18) throw new ArithmeticException();
            return scaled;
        } catch (ArithmeticException error) {
            throw badRequest(label + "最多支持 4 位小数及 14 位整数");
        }
    }
    public String accountId() {
        var context = TenantContext.current().filter(TenantContext.Snapshot::isTenant)
            .orElseThrow(() -> conflict("业务请求缺少绑定的账套范围"));
        var current = session.currentAccountSetId();
        if (!Objects.equals(context.accountSetId(), current)) throw conflict("当前会话与请求账套不一致");
        return uuid(current, "当前账套");
    }
    public void expectedAccount(String expected) {
        if (!uuid(expected, "期望账套").equals(accountId())) throw conflict("当前账套已切换，请刷新后重试");
    }
    public void lockAccount(String expected) {
        expectedAccount(expected);
        activation.beforeStockPosting(false);
        expectedAccount(expected);
    }
    public void checkMutation(Map<String, Object> header, MutationRequest request, boolean required) {
        if (request == null) {
            if (required) throw badRequest("请提交单据身份、版本和期望账套");
            return;
        }
        if (!required && request.documentId() == null && request.version() == null && request.expectedAccountSetId() == null) return;
        var id = uuid(request.documentId(), "单据身份");
        var expectedVersion = version(request.version());
        expectedAccount(request.expectedAccountSetId());
        if (!id.equals(header.get("id")) || expectedVersion != version(String.valueOf(header.get("version")))) {
            throw conflict("单据身份或版本已变化，请重新加载");
        }
    }
    public void requireStatus(Map<String, Object> header, String expected) {
        if (!expected.equals(header.get("status"))) throw conflict("单据状态已变化，请重新加载");
    }
    public Map<String, Object> header(String table, String billNo, boolean lock) {
        guard(table);
        var rows = jdbc.queryForList("SELECT id::text AS id, bill_no AS \"billNo\", status, version::text AS version, "
            + "bill_date, department, owner_name, "
            + (table.equals("stock_count") ? "baseline_registry::text AS registry" : "source_bill_id::text AS \"sourceBillId\"")
            + " FROM " + table + " WHERE bill_no = ?" + (lock ? " FOR UPDATE" : ""), billNo);
        return rows.isEmpty() ? null : rows.getFirst();
    }
    public Map<String, Object> requireHeader(String table, String billNo, boolean lock) {
        var header = header(table, billNo, lock);
        if (header == null) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "单据不存在");
        return header;
    }
    public List<Map<String, Object>> countLines(Object id) {
        return jdbc.queryForList("""
            SELECT l.id::text AS "lineId", l.line_no AS "lineNo", l.product_id::text AS "productId",
                   l.warehouse_id::text AS "warehouseId", l.system_qty AS "systemQty", l.counted_qty AS "countedQty",
                   l.diff_qty AS "diffQty", p.code AS "productCode", p.name AS "productName", w.code AS "warehouseCode"
            FROM stock_count_line l JOIN md_product p ON p.id=l.product_id JOIN md_warehouse w ON w.id=l.warehouse_id
            WHERE l.bill_id=?::uuid ORDER BY l.line_no
            """, id);
    }
    public boolean hasDownstream(Object id) {
        return Boolean.TRUE.equals(jdbc.queryForObject("""
            SELECT EXISTS (SELECT 1 FROM stock_count_gain WHERE source_bill_id=?::uuid)
                OR EXISTS (SELECT 1 FROM stock_count_loss WHERE source_bill_id=?::uuid)
                OR EXISTS (SELECT 1 FROM stock_count_gain_line WHERE source_bill_id=?::uuid)
                OR EXISTS (SELECT 1 FROM stock_count_loss_line WHERE source_bill_id=?::uuid)
            """, Boolean.class, id, id, id, id));
    }
    public void noDownstream(Object id) {
        if (hasDownstream(id)) throw conflict("盘点单已有历史盈亏单，不能改写、重盘、再次生成或反审核，请新建盘点单");
    }
    public static String key(Object productId, Object warehouseId) { return productId + "|" + warehouseId; }

    /** NULL history is imported in memory first; no caller may delete old active rows before this check. */
    public Map<String, Baseline> registry(Map<String, Object> header, List<Map<String, Object>> active) {
        var result = new LinkedHashMap<String, Baseline>();
        try {
            if (header.get("registry") != null) {
                var root = mapper.readTree(String.valueOf(header.get("registry")));
                if (!root.isObject()) throw new IllegalArgumentException();
                var entries = root.fields();
                var ids = new HashSet<String>();
                while (entries.hasNext()) {
                    var entry = entries.next();
                    var node = entry.getValue();
                    var fields = new HashSet<String>();
                    node.fieldNames().forEachRemaining(fields::add);
                    if (!node.isObject() || !fields.equals(ENTRY_FIELDS)) throw new IllegalArgumentException();
                    var baseline = new Baseline(text(node, "lineId"), text(node, "productId"), text(node, "warehouseId"),
                        text(node, "systemQty"), text(node, "accountSetId"), text(node, "inventoryScopeId"),
                        text(node, "balanceId"), text(node, "balanceVersion"), text(node, "capturedAt"));
                    validateBaseline(baseline);
                    if (!entry.getKey().equals(key(baseline.productId(), baseline.warehouseId())) || !ids.add(baseline.lineId())) {
                        throw new IllegalArgumentException();
                    }
                    result.put(entry.getKey(), baseline);
                }
            }
            var keys = new HashSet<String>();
            for (var line : active) {
                var key = key(line.get("productId"), line.get("warehouseId"));
                if (!keys.add(key)) throw new IllegalArgumentException();
                var original = new Baseline((String) line.get("lineId"), (String) line.get("productId"), (String) line.get("warehouseId"),
                    ((BigDecimal) line.get("systemQty")).toPlainString(), null, null, null, null, null);
                if (header.get("registry") == null) result.put(key, original);
                var registered = result.get(key);
                if (registered == null || !registered.lineId().equals(original.lineId())
                    || new BigDecimal(registered.systemQty()).compareTo(new BigDecimal(original.systemQty())) != 0) {
                    throw new IllegalArgumentException();
                }
                if (((BigDecimal) line.get("countedQty")).subtract((BigDecimal) line.get("systemQty"))
                    .compareTo((BigDecimal) line.get("diffQty")) != 0) throw new IllegalArgumentException();
            }
            return result;
        } catch (JsonProcessingException | RuntimeException error) {
            throw conflict("盘点基准登记或历史分录不完整、重复或不一致，不能自动重建，请核查原单");
        }
    }
    private String text(JsonNode node, String field) {
        var value = node.get(field);
        if (value.isNull()) return null;
        if (!value.isTextual()) throw new IllegalArgumentException();
        return value.textValue();
    }
    private void validateBaseline(Baseline b) {
        if (!uuid(b.lineId(), "行身份").equals(b.lineId()) || !uuid(b.productId(), "商品").equals(b.productId())
            || !uuid(b.warehouseId(), "仓库").equals(b.warehouseId())) throw new IllegalArgumentException();
        decimal(b.systemQty());
        if (b.capturedAt() == null && b.accountSetId() == null && b.inventoryScopeId() == null
            && b.balanceId() == null && b.balanceVersion() == null) return;
        uuid(b.accountSetId(), "账套"); uuid(b.inventoryScopeId(), "库存范围"); Instant.parse(b.capturedAt());
        if (b.balanceId() == null && b.balanceVersion() == null && new BigDecimal(b.systemQty()).signum() == 0) return;
        uuid(b.balanceId(), "余额身份"); version(b.balanceVersion());
    }
    private BigDecimal decimal(String value) {
        if (value == null || !value.matches("[0-9]+(?:\\.[0-9]+)?")) throw badRequest("库存数量必须为十进制文本");
        return quantity(new BigDecimal(value), "库存数量");
    }
    public Candidate current(String productId, String warehouseId) {
        var scope = scopes.currentScopeId("inventory");
        var rows = jdbc.queryForList("""
            SELECT id::text AS id, version::text AS version, qty_on_hand AS qty FROM inv_stock_balance
            WHERE account_set_id=?::uuid AND product_id=?::uuid AND warehouse_id=?::uuid
            """, scope, productId, warehouseId);
        if (rows.isEmpty()) return new Candidate(scope, null, null, "0.0000", "ABSENT");
        var row = rows.getFirst();
        return new Candidate(scope, (String) row.get("id"), (String) row.get("version"), ((BigDecimal) row.get("qty")).toPlainString(), "PRESENT");
    }
    public Baseline capture(String lineId, String productId, String warehouseId, Candidate candidate) {
        var captured = jdbc.queryForObject("SELECT clock_timestamp()", java.sql.Timestamp.class).toInstant().toString();
        return new Baseline(lineId, productId, warehouseId, candidate.systemQty(), accountId(), candidate.inventoryScopeId(),
            candidate.balanceId(), candidate.balanceVersion(), captured);
    }
    public String status(Baseline baseline) {
        if (baseline.capturedAt() == null) return "UNKNOWN";
        if (!accountId().equals(baseline.accountSetId())) return "CHANGED";
        return equalCandidate(current(baseline.productId(), baseline.warehouseId()), candidate(baseline)) ? "CURRENT" : "CHANGED";
    }
    public Candidate candidate(Baseline b) {
        return new Candidate(b.inventoryScopeId(), b.balanceId(), b.balanceVersion(), b.systemQty(), b.balanceId() == null ? "ABSENT" : "PRESENT");
    }
    public void validateCandidate(Candidate c) {
        if (c == null) throw badRequest("缺少重盘候选库存");
        uuid(c.inventoryScopeId(), "库存范围"); decimal(c.systemQty());
        if ("ABSENT".equals(c.state()) && c.balanceId() == null && c.balanceVersion() == null && decimal(c.systemQty()).signum() == 0) return;
        if (!"PRESENT".equals(c.state())) throw badRequest("候选库存状态不完整");
        uuid(c.balanceId(), "余额身份"); version(c.balanceVersion());
    }
    public boolean equalCandidate(Candidate actual, Candidate expected) {
        return Objects.equals(actual.inventoryScopeId(), expected.inventoryScopeId())
            && Objects.equals(actual.balanceId(), expected.balanceId()) && Objects.equals(actual.balanceVersion(), expected.balanceVersion())
            && Objects.equals(actual.state(), expected.state()) && new BigDecimal(actual.systemQty()).compareTo(new BigDecimal(expected.systemQty())) == 0;
    }
    public void requireCurrent(Baseline baseline) {
        if (!"CURRENT".equals(status(baseline))) throw conflict("盘点基准未知或库存已变化，请重新盘点；已有盈亏单时请新建盘点单");
    }
    public void persistRegistry(Object id, Map<String, Baseline> registry) {
        try {
            jdbc.update("UPDATE stock_count SET baseline_registry=?::jsonb WHERE id=?::uuid", mapper.writeValueAsString(registry), id);
        } catch (JsonProcessingException error) { throw new IllegalStateException(error); }
    }
    private void guard(String table) {
        if (!Set.of("stock_count", "stock_count_gain", "stock_count_loss").contains(table)) throw new IllegalArgumentException("Unsupported count table");
    }
    public List<Map<String, Object>> adjustmentLines(String table, Object id) {
        guard(table);
        return jdbc.queryForList("SELECT id::text AS \"lineId\", line_no AS \"lineNo\", product_id::text AS \"productId\", "
            + "warehouse_id::text AS \"warehouseId\", source_bill_id::text AS \"sourceBillId\", source_line_no AS \"sourceLineNo\", qty "
            + "FROM " + table + "_line WHERE bill_id=?::uuid ORDER BY line_no", id);
    }
    private Set<String> parents(Map<String, Object> header, List<Map<String, Object>> lines) {
        var ids = new TreeSet<String>();
        if (header.get("sourceBillId") != null) ids.add(String.valueOf(header.get("sourceBillId")));
        for (var line : lines) if (line.get("sourceBillId") != null) ids.add(String.valueOf(line.get("sourceBillId")));
        return ids;
    }
    private boolean sourced(Map<String, Object> header, List<Map<String, Object>> lines) {
        return !parents(header, lines).isEmpty() || lines.stream().anyMatch(line -> line.get("sourceLineNo") != null);
    }
    /** Read source discovery before taking any child lock, then recheck it after the parent -> child locks. */
    public AdjustmentLock lockAdjustment(String table, String billNo) {
        var discovered = header(table, billNo, false);
        if (discovered == null) return null;
        var before = adjustmentLines(table, discovered.get("id"));
        var lockedParents = new LinkedHashMap<String, Map<String, Object>>();
        for (var id : parents(discovered, before)) {
            var rows = jdbc.queryForList("SELECT bill_no FROM stock_count WHERE id=?::uuid", id);
            if (!rows.isEmpty()) lockedParents.put(id, requireHeader("stock_count", String.valueOf(rows.getFirst().get("bill_no")), true));
        }
        var locked = requireHeader(table, billNo, true);
        var after = adjustmentLines(table, locked.get("id"));
        if (!Objects.equals(discovered.get("id"), locked.get("id"))
            || !Objects.equals(discovered.get("sourceBillId"), locked.get("sourceBillId")) || !before.equals(after)) {
            throw conflict("来源或分录已变化，请重新加载后重试");
        }
        return new AdjustmentLock(locked, sourced(locked, after), lockedParents);
    }
    /** The persisted child must cover every source line of its direction exactly once. */
    public Map<String, Object> exactSource(String table, AdjustmentLock lock) {
        var header = lock.header();
        var parentId = (String) header.get("sourceBillId");
        if (parentId == null || lock.parents().size() != 1 || !lock.parents().containsKey(parentId)) {
            throw conflict("来源盘点身份缺失或不唯一，不能按手工单处理");
        }
        var expected = new LinkedHashMap<Integer, Map<String, Object>>();
        for (var row : countLines(parentId)) {
            var sign = ((BigDecimal) row.get("diffQty")).signum();
            if (table.equals("stock_count_gain") ? sign > 0 : sign < 0) expected.put((Integer) row.get("lineNo"), row);
        }
        var lines = adjustmentLines(table, header.get("id"));
        if (lines.isEmpty() || lines.size() != expected.size()) throw conflict("盈亏单必须完整对应盘点差异分录");
        var seen = new HashSet<Integer>();
        for (var line : lines) {
            var sourceNo = (Integer) line.get("sourceLineNo");
            var source = expected.get(sourceNo);
            if (!parentId.equals(line.get("sourceBillId")) || source == null || !seen.add(sourceNo)
                || !Objects.equals(line.get("productId"), source.get("productId"))
                || !Objects.equals(line.get("warehouseId"), source.get("warehouseId"))
                || ((BigDecimal) line.get("qty")).compareTo(((BigDecimal) source.get("diffQty")).abs()) != 0) {
                throw conflict("盈亏分录与来源盘点不一致，不能改写商品、仓库、数量或来源");
            }
        }
        return lock.parents().get(parentId);
    }
    public void validateAdjustmentAudit(String table, AdjustmentLock lock) {
        if (!lock.sourced()) return;
        var parent = exactSource(table, lock);
        requireStatus(parent, "AUDITED");
        var registry = registry(parent, countLines(parent.get("id")));
        for (var line : adjustmentLines(table, lock.header().get("id"))) {
            requireCurrent(registry.get(key(line.get("productId"), line.get("warehouseId"))));
        }
    }
    public void reserveAdjustments(Map<String, Object> count, List<Map<String, Object>> lines) {
        for (var gain : List.of(true, false)) {
            if (lines.stream().noneMatch(line -> gain ? ((BigDecimal) line.get("diffQty")).signum() > 0 : ((BigDecimal) line.get("diffQty")).signum() < 0)) continue;
            var table = gain ? "stock_count_gain" : "stock_count_loss";
            var rows = jdbc.queryForList("INSERT INTO " + table
                + " (bill_no,bill_date,department,document_type,business_type,status,total_amount,owner_name,source_bill_id)"
                + " VALUES (?,?,?,?,?,'DRAFT',0,?,?::uuid) ON CONFLICT (bill_no) DO NOTHING RETURNING id",
                (gain ? "PY-" : "PK-") + count.get("billNo"), count.get("bill_date"), count.get("department"),
                gain ? "STK_StockCountGain" : "STK_StockCountLoss", gain ? "盘盈单" : "盘亏单", count.get("owner_name"), count.get("id"));
            if (rows.isEmpty()) throw conflict("目标盈亏单号已存在，不能覆盖原单");
        }
    }
}
