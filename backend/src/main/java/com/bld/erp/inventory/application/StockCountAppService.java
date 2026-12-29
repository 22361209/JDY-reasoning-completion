package com.bld.erp.inventory.application;

import com.bld.erp.shared.application.StockDecimal;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.UUID;
import java.util.Map;

import com.bld.erp.inventory.application.StockCountBaselineService.*;
import static com.bld.erp.inventory.application.StockCountBaselineService.*;
import com.bld.erp.shared.application.OperationLogService;
import com.bld.erp.shared.application.OperationLogCommand;
import com.bld.erp.shared.application.BillLifecycleService;
import com.bld.erp.shared.application.BillLifecycleService.BillLifecycleTarget;
import com.bld.erp.shared.application.BillLifecycleService.VoidRequest;
import com.bld.erp.shared.application.ConversionService;
import com.bld.erp.shared.application.LookupService;
import com.bld.erp.shared.application.NumberingService;
import com.bld.erp.shared.application.ProductSnapshotService;
import com.bld.erp.shared.application.ProductSnapshotService.Capability;
import com.bld.erp.shared.application.ValidationService;
import com.bld.erp.shared.domain.BillStatus;
import org.springframework.http.HttpStatus;
import com.bld.erp.system.tenant.TenantJdbc;
import com.bld.erp.system.tenant.TenantTransactional;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

@Service
public class StockCountAppService {
    @org.springframework.beans.factory.annotation.Autowired
    private com.bld.erp.shared.application.DocumentDateGuard dateGuard;

    private static final String BILL_TABLE = "stock_count";
    private static final BillLifecycleTarget LIFECYCLE_TARGET = new BillLifecycleTarget(BILL_TABLE, "stock_count_line", "bill_id", "INVENTORY", "stock_count");

    private final TenantJdbc jdbcTemplate;
    private final LookupService lookupService;
    private final ValidationService validationService;
    private final BillLifecycleService lifecycleService;
    private final NumberingService numberingService;
    private final ConversionService conversionService;
    private final ProductSnapshotService productSnapshotService;
    private final StockCountBaselineService baselines;
    private final OperationLogService operationLogs;

    public StockCountAppService(
        TenantJdbc jdbcTemplate,
        LookupService lookupService,
        ValidationService validationService,
        BillLifecycleService lifecycleService,
        NumberingService numberingService,
        ConversionService conversionService,
        ProductSnapshotService productSnapshotService,
        StockCountBaselineService baselines,
        OperationLogService operationLogs
    ) {
        this.jdbcTemplate = jdbcTemplate;
        this.lookupService = lookupService;
        this.validationService = validationService;
        this.lifecycleService = lifecycleService;
        this.numberingService = numberingService;
        this.conversionService = conversionService;
        this.productSnapshotService = productSnapshotService;
        this.baselines = baselines;
        this.operationLogs = operationLogs;
    }

    @TenantTransactional(readOnly = true)
    public Map<String, Object> bookQuantity(String productId, String productCode, String warehouseCode) {
        return bookQuantity(productId, productCode, warehouseCode, null);
    }

    @TenantTransactional(readOnly = true)
    public Map<String, Object> bookQuantity(String productId, String productCode, String warehouseCode, String billNo) {
        var product = productSnapshotService.resolve(productId, productCode, "商品");
        var code = validationService.required(warehouseCode, "仓库编码");
        var warehouseId = lookupService.lookupEnabledId("md_warehouse", code, "仓库");
        var response = new LinkedHashMap<String, Object>();
        response.put("productId", product.id()); response.put("productCode", product.code()); response.put("warehouseCode", code);
        if (billNo != null && !billNo.isBlank()) {
            var header = baselines.requireHeader(BILL_TABLE, billNo, false);
            var registry = baselines.registry(header, baselines.countLines(header.get("id")));
            var baseline = registry.get(key(product.id(), warehouseId));
            if (baseline != null) {
                response.put("bookQuantity", new BigDecimal(baseline.systemQty()));
                response.put("lineId", baseline.lineId()); response.put("baselineStatus", baselines.status(baseline));
                response.put("capturedAt", baseline.capturedAt());
                return response;
            }
        }
        var candidate = baselines.current(product.id(), String.valueOf(warehouseId));
        response.put("candidate", candidate);
        response.put("bookQuantity", new BigDecimal(candidate.systemQty()));
        response.put("lineId", null); response.put("baselineStatus", "CURRENT"); response.put("capturedAt", null);
        return response;
    }

    @TenantTransactional(readOnly = true)
    public Map<String, Object> detail(String billNo) {
        var billRows = jdbcTemplate.queryForList("""
            SELECT b.id::text AS id, b.version::text AS version,
                   b.bill_no AS "billNo",
                   to_char(b.bill_date, 'YYYY-MM-DD') AS "billDate",
                   b.department,
                   b.business_type AS "businessType",
                   b.status,
                   b.owner_name AS "ownerName",
                   COALESCE(b.remark, '') AS remark
            FROM stock_count b
            WHERE b.bill_no = ?
            """, billNo);
        if (billRows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "盘点单不存在");
        }
        var lines = jdbcTemplate.queryForList("""
            SELECT l.id::text AS "lineId", l.line_no AS "lineNo",
                   l.product_id::text AS "productId",
                   COALESCE(l.product_code_snapshot, p.code) AS "productCode",
                   COALESCE(l.product_name_snapshot, p.name) AS "productName",
                   COALESCE(l.product_spec_snapshot, p.spec, '') AS spec,
                   COALESCE(l.product_unit_snapshot, p.unit, '') AS unit,
                   trim_scale(COALESCE(l.net_weight_snapshot, p.net_weight))::text AS "netWeight",
                   trim_scale(COALESCE(l.gross_weight_snapshot, p.gross_weight))::text AS "grossWeight",
                   w.code AS "warehouseCode",
                   l.counted_qty AS qty,
                   l.system_qty AS "systemQty",
                   l.diff_qty AS "diffQty",
                   l.unit_price AS "unitPrice",
                   COALESCE(l.line_remark, '') AS "lineRemark"
            FROM stock_count_line l
            JOIN md_product p ON p.id = l.product_id
            JOIN md_warehouse w ON w.id = l.warehouse_id
            JOIN stock_count b ON b.id = l.bill_id
            WHERE b.bill_no = ?
            ORDER BY l.line_no
            """, billNo);
        var header = baselines.requireHeader(BILL_TABLE, billNo, false);
        var registry = baselines.registry(header, baselines.countLines(header.get("id")));
        var byId = new LinkedHashMap<String, Baseline>();
        registry.values().forEach(value -> byId.put(value.lineId(), value));
        for (var line : lines) {
            var baseline = byId.get(line.get("lineId"));
            if (baseline == null) throw conflict("盘点分录已变化，请重新加载");
            line.put("baselineStatus", baselines.status(baseline));
            line.put("baselineCapturedAt", baseline.capturedAt());
        }
        billRows.getFirst().put("expectedAccountSetId", baselines.accountId());
        billRows.getFirst().put("hasDownstream", baselines.hasDownstream(header.get("id")));
        return Map.of("action", "DETAIL", "document", com.bld.erp.shared.application.DocumentHeader.enrich(jdbcTemplate,"stock_count",billRows.get(0)), "lines", lines);
    }

    @TenantTransactional
    public Map<String, Object> saveDraft(StockCountDraftRequest request) {
        jdbcTemplate.lockInventoryState();
        dateGuard.check("stock_count",request.billNo(),request.billDate());
        baselines.expectedAccount(request.expectedAccountSetId());
        var billNo = numberingService.assignBillNo("stockCount", request.billNo());
        var creating = request.documentId() == null && request.version() == null;
        Map<String, Object> header;
        if (creating) {
            var rows = jdbcTemplate.queryForList("""
                INSERT INTO stock_count (bill_no,bill_date,department,document_type,business_type,status,owner_name,remark)
                VALUES (?,?,?,'STK_StockCountInput','盘点单','DRAFT',?,?)
                ON CONFLICT (bill_no) DO NOTHING RETURNING id::text AS id, bill_no AS "billNo", version::text AS version
                """, billNo, LocalDate.parse(validationService.required(request.billDate(), "业务日期")), com.bld.erp.system.security.CurrentSessionService.tenantActorDepartment(),
                request.ownerName(), validationService.optionalText(request.remark()));
            if (rows.isEmpty()) throw conflict("盘点单号已存在，请重新加载原单后保存");
            header = baselines.requireHeader(BILL_TABLE, billNo, true);
        } else {
            header = baselines.requireHeader(BILL_TABLE, billNo, true);
            baselines.checkMutation(header, new MutationRequest(request.documentId(), request.version(), request.expectedAccountSetId()), true);
        }
        baselines.requireStatus(header, "DRAFT");
        baselines.noDownstream(header.get("id"));
        var registry = baselines.registry(header, baselines.countLines(header.get("id")));
        baselines.lockAccount(request.expectedAccountSetId());
        var planned = new ArrayList<PlannedLine>();
        var seen = new HashSet<String>();
        productSnapshotService.lockReferences(request.lines(), line -> line.productId(), line -> line.productCode());
        for (var line : request.lines()) {
            if (line == null) throw badRequest("分录不能为空");
            var product = productSnapshotService.resolveForReference(line.productId(), line.productCode(), "商品", Capability.INVENTORY);
            var warehouse = String.valueOf(lookupService.lookupEnabledId("md_warehouse", line.warehouseCode(), "仓库"));
            var key = key(product.id(), warehouse);
            if (!seen.add(key)) throw conflict("同一商品和仓库只能有一条盘点分录");
            var baseline = registry.get(key);
            if (line.lineId() != null && (baseline == null || !uuid(line.lineId(), "行身份").equals(baseline.lineId()))) {
                throw conflict("行身份与商品仓库不匹配，请重新加载或清除换商品后的旧行身份");
            }
            if (baseline == null) {
                baselines.validateCandidate(line.candidate());
                var current = baselines.current(product.id(), warehouse);
                if (!baselines.equalCandidate(current, line.candidate()))
                    throw conflict("首次盘点后库存已变化，请重新盘点");
                baseline = baselines.capture(UUID.randomUUID().toString(), product.id(), warehouse, current);
                registry.put(key, baseline);
            }
            planned.add(new PlannedLine(baseline, product.code(), product.name(), product.spec(),
                quantity(line.qty(), "实盘数量"), nonNegativePrice(line.unitPrice()), validationService.optionalText(line.lineRemark())));
        }
        jdbcTemplate.update("DELETE FROM stock_count_line WHERE bill_id=?::uuid", header.get("id"));
        var lineNo = 0;
        for (var line : planned) {
            var b = line.baseline();
            var systemQty = new BigDecimal(b.systemQty());
            jdbcTemplate.update("""
                INSERT INTO stock_count_line (id,bill_id,line_no,product_id,product_code_snapshot,product_name_snapshot,
                    product_spec_snapshot,warehouse_id,system_qty,counted_qty,diff_qty,unit_price,line_remark)
                VALUES (?::uuid,?::uuid,?,?::uuid,?,?,?,?::uuid,?,?,?,?,?)
                """, b.lineId(), header.get("id"), ++lineNo, b.productId(), line.code(), line.name(), line.spec(), b.warehouseId(),
                systemQty, line.countedQty(), line.countedQty().subtract(systemQty), line.unitPrice(), line.remark());
        }
        baselines.persistRegistry(header.get("id"), registry);
        jdbcTemplate.update("""
            UPDATE stock_count SET bill_date=?,owner_name=?,remark=?,updated_at=now(),version=version+?
            WHERE id=?::uuid
            """, LocalDate.parse(validationService.required(request.billDate(), "业务日期")), request.ownerName(),
            validationService.optionalText(request.remark()), creating ? 0 : 1, header.get("id"));
        return mutationResult(billNo);
    }

    @TenantTransactional
    public Map<String, Object> audit(String billNo) { return audit(billNo, null); }

    @TenantTransactional
    public Map<String, Object> audit(String billNo, MutationRequest request) {
        jdbcTemplate.lockInventoryState();
        var header = baselines.requireHeader(BILL_TABLE, billNo, true);
        baselines.checkMutation(header, request, true);
        baselines.requireStatus(header, "DRAFT");
        baselines.noDownstream(header.get("id"));
        var lines = baselines.countLines(header.get("id"));
        if (lines.isEmpty()) throw conflict("盘点单没有活动分录");
        var registry = baselines.registry(header, lines);
        baselines.reserveAdjustments(header, lines);
        baselines.lockAccount(request.expectedAccountSetId());
        for (var line : lines) baselines.requireCurrent(registry.get(key(line.get("productId"), line.get("warehouseId"))));
        productSnapshotService.requireForBill(LIFECYCLE_TARGET, billNo, Capability.INVENTORY);
        var row = lifecycleService.transition(BILL_TABLE, billNo, BillStatus.DRAFT, BillStatus.AUDITED,
            "id::text AS id, bill_no AS \"billNo\", status, version::text AS version", "INVENTORY", "AUDIT", "stock_count", "盘点单不存在或已审核");
        var result = conversionService.createStockCountAdjustments(billNo);
        row.put("gainBillNo", result.gainBillNo()); row.put("lossBillNo", result.lossBillNo());
        row.put("gainCount", result.gainCount()); row.put("lossCount", result.lossCount());
        row.put("expectedAccountSetId", baselines.accountId());
        return row;
    }

    @TenantTransactional
    public Map<String, Object> reverse(String billNo) { return reverse(billNo, null); }

    @TenantTransactional
    public Map<String, Object> reverse(String billNo, MutationRequest request) {
        jdbcTemplate.lockInventoryState();
        var header = baselines.requireHeader(BILL_TABLE, billNo, true);
        baselines.checkMutation(header, request, true);
        baselines.noDownstream(header.get("id"));
        var row = lifecycleService.transition(BILL_TABLE, billNo, BillStatus.AUDITED, BillStatus.DRAFT,
            "id::text AS id, bill_no AS \"billNo\", status, version::text AS version", "INVENTORY", "REVERSE", "stock_count", "盘点单不存在或不能反审核");
        row.put("expectedAccountSetId", baselines.accountId());
        return row;
    }

    @TenantTransactional
    public Map<String, Object> recountPreview(String billNo, MutationRequest request) {
        var header = lockRecount(billNo, request);
        var active = baselines.countLines(header.get("id"));
        var registry = baselines.registry(header, active);
        var lines = new ArrayList<Map<String, Object>>();
        for (var line : active) {
            var baseline = registry.get(key(line.get("productId"), line.get("warehouseId")));
            var preview = new LinkedHashMap<String, Object>(line);
            preview.put("oldSystemQty", preview.remove("systemQty")); preview.put("oldCountedQty", preview.remove("countedQty"));
            preview.put("oldDiffQty", preview.remove("diffQty")); preview.put("oldBaselineStatus", baselines.status(baseline));
            preview.put("oldCapturedAt", baseline.capturedAt());
            preview.put("candidate", baselines.current(baseline.productId(), baseline.warehouseId()));
            lines.add(preview);
        }
        var result = mutationResult(billNo);
        result.put("documentId", header.get("id")); result.put("lines", lines);
        return result;
    }

    @TenantTransactional
    public Map<String, Object> recount(String billNo, RecountRequest request) {
        if (request == null) throw badRequest("缺少重盘提交内容");
        var header = lockRecount(billNo, new MutationRequest(request.documentId(), request.version(), request.expectedAccountSetId()));
        var active = baselines.countLines(header.get("id"));
        var registry = baselines.registry(header, active);
        if (request.lines() == null || request.lines().size() != active.size() || active.isEmpty()) throw badRequest("重盘必须完整提交全部活动分录");
        var byId = new LinkedHashMap<String, RecountLine>();
        for (var line : request.lines()) {
            if (line == null || byId.put(uuid(line.lineId(), "行身份"), line) != null) throw badRequest("重盘行身份不能为空或重复");
            quantity(line.countedQty(), "重新录入的实盘数量"); baselines.validateCandidate(line.candidate());
        }
        var replacements = new LinkedHashMap<String, Baseline>();
        for (var line : active) {
            var input = byId.get(line.get("lineId"));
            if (input == null) throw conflict("重盘分录集合已变化");
            var product = (String) line.get("productId"); var warehouse = (String) line.get("warehouseId");
            var current = baselines.current(product, warehouse);
            if (!baselines.equalCandidate(current, input.candidate())) throw conflict("预览后库存已变化，请重新预览并重新录入实盘数量");
            replacements.put(key(product, warehouse), baselines.capture((String) line.get("lineId"), product, warehouse, current));
        }
        for (var baseline : replacements.values()) {
            var counted = quantity(byId.get(baseline.lineId()).countedQty(), "实盘数量");
            var system = new BigDecimal(baseline.systemQty());
            jdbcTemplate.update("UPDATE stock_count_line SET system_qty=?,counted_qty=?,diff_qty=? WHERE id=?::uuid AND bill_id=?::uuid",
                system, counted, counted.subtract(system), baseline.lineId(), header.get("id"));
        }
        registry.putAll(replacements); baselines.persistRegistry(header.get("id"), registry);
        jdbcTemplate.update("UPDATE stock_count SET version=version+1,updated_at=now() WHERE id=?::uuid", header.get("id"));
        var result = mutationResult(billNo);
        operationLogs.logCurrent(OperationLogCommand.success("INVENTORY", "RECOUNT", "stock_count", UUID.fromString((String) header.get("id")),
            billNo, OperationLogCommand.ActorMode.CURRENT_USER, null,
            OperationLogCommand.state(OperationLogCommand.StateField.VERSION, header.get("version")),
            OperationLogCommand.state(OperationLogCommand.StateField.VERSION, result.get("version")), "用户确认全部活动行新基准并重新录入实盘数量"));
        return result;
    }

    private Map<String, Object> lockRecount(String billNo, MutationRequest request) {
        jdbcTemplate.lockInventoryState();
        var header = baselines.requireHeader(BILL_TABLE, billNo, true);
        baselines.checkMutation(header, request, true); baselines.requireStatus(header, "DRAFT");
        baselines.noDownstream(header.get("id")); baselines.lockAccount(request.expectedAccountSetId());
        return header;
    }
    private Map<String, Object> mutationResult(String billNo) {
        var header = baselines.requireHeader(BILL_TABLE, billNo, false);
        var result = new LinkedHashMap<String, Object>();
        for (var field : List.of("id", "billNo", "version", "status")) result.put(field, header.get(field));
        result.put("expectedAccountSetId", baselines.accountId());
        return result;
    }
    public Map<String, Object> voidBill(String billNo, VoidRequest request) { return lifecycleService.voidBill(LIFECYCLE_TARGET, billNo, request); }

    private BigDecimal nonNegativePrice(BigDecimal value) {
        var price = value == null ? BigDecimal.ZERO : value;
        if (price.signum() < 0) throw badRequest("单位成本不能小于 0");
        return StockDecimal.price(price);
    }
    private record PlannedLine(Baseline baseline, String code, String name, String spec, BigDecimal countedQty, BigDecimal unitPrice, String remark) {}
    public record RecountLine(String lineId, Candidate candidate, BigDecimal countedQty) {}
    public record RecountRequest(String documentId, String version, String expectedAccountSetId, List<RecountLine> lines) {}
    public record StockCountDraftRequest(String billNo, String supplierCode, String billDate, String department, String ownerName,
                                        String remark, List<StockCountLineRequest> lines, String documentId, String version, String expectedAccountSetId) {
        public StockCountDraftRequest(String billNo, String supplierCode, String billDate, String department, String ownerName, String remark, List<StockCountLineRequest> lines) {
            this(billNo, supplierCode, billDate, department, ownerName, remark, lines, null, null, null);
        }
        public StockCountDraftRequest(String billNo, String supplierCode, String billDate, String department, String ownerName, List<StockCountLineRequest> lines) {
            this(billNo, supplierCode, billDate, department, ownerName, null, lines, null, null, null);
        }
        public StockCountDraftRequest {
            if (lines == null || lines.isEmpty()) throw badRequest("至少需要一条分录");
        }
    }
    public record StockCountLineRequest(String productId, String productCode, String warehouseCode, Integer sourceLineNo, BigDecimal qty,
                                       BigDecimal unitPrice, String lineRemark, String lineId, Candidate candidate) {
        public StockCountLineRequest(String productId, String productCode, String warehouseCode, Integer sourceLineNo, BigDecimal qty, BigDecimal unitPrice, String lineRemark) {
            this(productId, productCode, warehouseCode, sourceLineNo, qty, unitPrice, lineRemark, null, null);
        }
    }
}
