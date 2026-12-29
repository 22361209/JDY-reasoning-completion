package com.bld.erp.inventory.application;

import com.bld.erp.shared.application.StockDecimal;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.Objects;
import java.util.Map;

import com.bld.erp.inventory.application.InventoryPostingCommand.PostingAction;
import com.bld.erp.inventory.application.StockCountBaselineService.MutationRequest;
import static com.bld.erp.inventory.application.StockCountBaselineService.*;
import com.bld.erp.shared.application.BillLifecycleService;
import com.bld.erp.shared.application.BillLifecycleService.BillLifecycleTarget;
import com.bld.erp.shared.application.BillLifecycleService.VoidRequest;
import com.bld.erp.shared.application.LookupService;
import com.bld.erp.shared.application.NumberingService;
import com.bld.erp.shared.application.PostingContext;
import com.bld.erp.shared.application.PostingPipeline;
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
public class StockCountLossAppService {
    @org.springframework.beans.factory.annotation.Autowired
    private com.bld.erp.shared.application.DocumentDateGuard dateGuard;

    private static final String BILL_TABLE = "stock_count_loss";
    private static final BillLifecycleTarget LIFECYCLE_TARGET = new BillLifecycleTarget(BILL_TABLE, "stock_count_loss_line", "bill_id", "INVENTORY", "stock_count_loss");

    private final TenantJdbc jdbcTemplate;
    private final LookupService lookupService;
    private final ValidationService validationService;
    private final BillLifecycleService lifecycleService;
    private final NumberingService numberingService;
    private final PostingPipeline postingPipeline;
    private final ProductSnapshotService productSnapshotService;
    private final InventoryTraceLifecycleService inventoryTraceLifecycleService;
    private final StockCountBaselineService baselines;

    public StockCountLossAppService(TenantJdbc jdbcTemplate, LookupService lookupService, ValidationService validationService, BillLifecycleService lifecycleService, PostingPipeline postingPipeline, NumberingService numberingService, ProductSnapshotService productSnapshotService, InventoryTraceLifecycleService inventoryTraceLifecycleService, StockCountBaselineService baselines) {
        this.jdbcTemplate = jdbcTemplate;
        this.lookupService = lookupService;
        this.validationService = validationService;
        this.lifecycleService = lifecycleService;
        this.postingPipeline = postingPipeline;
        this.numberingService = numberingService;
        this.productSnapshotService = productSnapshotService;
        this.inventoryTraceLifecycleService = inventoryTraceLifecycleService;
        this.baselines = baselines;
    }

    @TenantTransactional(readOnly = true)
    public Map<String, Object> detail(String billNo) {
        var billRows = jdbcTemplate.queryForList("""
            SELECT b.id::text AS id, b.version::text AS version,
                   b.bill_no AS "billNo",
                   sc.bill_no AS "sourceOrderNo",
                   to_char(b.bill_date, 'YYYY-MM-DD') AS "billDate",
                   b.department,
                   b.business_type AS "businessType",
                   b.status,
                   b.total_amount::text AS "totalAmount",
                   b.owner_name AS "ownerName",
                   COALESCE(b.remark, '') AS remark
            FROM stock_count_loss b
            LEFT JOIN stock_count sc ON sc.id = b.source_bill_id
            WHERE b.bill_no = ?
            """, billNo);
        if (billRows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "盘亏单不存在");
        }
        var lines = jdbcTemplate.queryForList("""
            SELECT l.id::text AS "lineId", l.line_no AS "lineNo",
                   l.source_line_no AS "sourceLineNo",
                   l.product_id::text AS "productId",
                   COALESCE(l.product_code_snapshot, p.code) AS "productCode",
                   COALESCE(l.product_name_snapshot, p.name) AS "productName",
                   COALESCE(l.product_spec_snapshot, p.spec, '') AS spec,
                   COALESCE(l.product_unit_snapshot, p.unit, '') AS unit,
                   trim_scale(COALESCE(l.net_weight_snapshot, p.net_weight))::text AS "netWeight",
                   trim_scale(COALESCE(l.gross_weight_snapshot, p.gross_weight))::text AS "grossWeight",
                   w.code AS "warehouseCode",
                   l.qty::text,
                   l.unit_price::text AS "unitPrice",
                   l.amount::text,
                   COALESCE(l.line_remark, '') AS "lineRemark"
            FROM stock_count_loss_line l
            JOIN md_product p ON p.id = l.product_id
            JOIN md_warehouse w ON w.id = l.warehouse_id
            JOIN stock_count_loss b ON b.id = l.bill_id
            WHERE b.bill_no = ?
            ORDER BY l.line_no
            """, billNo);
        billRows.getFirst().put("expectedAccountSetId", baselines.accountId());
        return Map.of("action", "DETAIL", "document", com.bld.erp.shared.application.DocumentHeader.enrich(jdbcTemplate,"stock_count_loss",billRows.get(0)), "lines", lines);
    }

    @TenantTransactional
    public Map<String, Object> saveDraft(StockCountLossDraftRequest request) {
        var billNo = numberingService.assignBillNo("stockCountLoss", request.billNo());
        var mutation = new MutationRequest(request.documentId(), request.version(), request.expectedAccountSetId());
        var locked = baselines.lockAdjustment(BILL_TABLE, billNo);
        dateGuard.check("stock_count_loss",request.billNo(),request.billDate());
        var creating = locked == null;
        Map<String, Object> header;
        if (creating) {
            if (request.documentId() != null || request.version() != null) throw conflict("目标单据不存在，不能按旧版本创建");
            if (request.expectedAccountSetId() != null) baselines.expectedAccount(request.expectedAccountSetId());
            var rows = jdbcTemplate.queryForList("""
                INSERT INTO stock_count_loss (bill_no,bill_date,department,document_type,business_type,status,total_amount,owner_name,remark)
                VALUES (?,?,?,'STK_StockCountLoss','盘亏单','DRAFT',0,?,?)
                ON CONFLICT (bill_no) DO NOTHING RETURNING id::text AS id
                """, billNo, LocalDate.parse(validationService.required(request.billDate(), "业务日期")), com.bld.erp.system.security.CurrentSessionService.tenantActorDepartment(),
                request.ownerName(), validationService.optionalText(request.remark()));
            if (rows.isEmpty()) throw conflict("单号已被其他请求占用，请重新加载，不能接管新生成的来源单");
            header = baselines.requireHeader(BILL_TABLE, billNo, true);
        } else {
            header = locked.header();
            baselines.checkMutation(header, mutation, true);
            baselines.requireStatus(header, "DRAFT");
        }
        var billId = header.get("id");
        if (!creating && locked.sourced()) {
            baselines.exactSource(BILL_TABLE, locked);
            updateSourceLines(billId, request.lines());
        } else {
            for (var line : request.lines()) {
                if (line == null || line.sourceLineNo() != null) throw badRequest("手工盈亏单不能伪造盘点来源");
            }
            inventoryTraceLifecycleService.prepareForLineReplacement("STOCK_COUNT_LOSS", billId);
            jdbcTemplate.update("DELETE FROM stock_count_loss_line WHERE bill_id=?::uuid", billId);
            insertLines(billId, request.lines());
        }
        jdbcTemplate.update("""
            UPDATE stock_count_loss SET bill_date=?,owner_name=?,remark=?,
                total_amount=(SELECT COALESCE(sum(amount),0) FROM stock_count_loss_line WHERE bill_id=?::uuid),
                updated_at=now(),version=version+? WHERE id=?::uuid
            """, LocalDate.parse(validationService.required(request.billDate(), "业务日期")), request.ownerName(),
            validationService.optionalText(request.remark()), billId, creating ? 0 : 1, billId);
        return jdbcTemplate.queryForMap("SELECT id::text AS id,bill_no AS \"billNo\",version::text AS version,total_amount AS \"totalAmount\" FROM stock_count_loss WHERE id=?::uuid", billId);
    }

    private void updateSourceLines(Object billId, List<StockCountLossLineRequest> requested) {
        var current = baselines.adjustmentLines(BILL_TABLE, billId);
        if (requested.size() != current.size()) throw conflict("来源盈亏单不可增加或删除差异分录");
        var byId = new LinkedHashMap<String, Map<String, Object>>();
        current.forEach(line -> byId.put((String) line.get("lineId"), line));
        var seen = new HashSet<String>();
        // Validate the complete request before updating any persisted source line.
        productSnapshotService.lockReferences(requested, line -> line.productId(), line -> line.productCode());
        for (var line : requested) {
            if (line == null) throw badRequest("来源分录不能为空");
            var id = uuid(line.lineId(), "来源盈亏行身份");
            var original = byId.get(id);
            var product = productSnapshotService.resolveForReference(line.productId(), line.productCode(), "商品", Capability.INVENTORY);
            var warehouse = String.valueOf(lookupService.lookupEnabledId("md_warehouse", line.warehouseCode(), "仓库"));
            if (original == null || !seen.add(id) || !Objects.equals(original.get("sourceLineNo"), line.sourceLineNo())
                || !Objects.equals(original.get("productId"), product.id()) || !Objects.equals(original.get("warehouseId"), warehouse)
                || positive(line.qty(), "数量").compareTo((BigDecimal) original.get("qty")) != 0) {
                throw conflict("来源盈亏单不可修改商品、仓库、数量或来源行集合");
            }
            nonNegativePrice(line.unitPrice());
        }
        // The UUID and source binding remain intact even after audit/reverse has produced inventory facts.
        jdbcTemplate.update("UPDATE stock_count_loss_line SET line_no=-line_no WHERE bill_id=?::uuid", billId);
        var lineNo = 0;
        for (var line : requested) {
            var price = nonNegativePrice(line.unitPrice());
            jdbcTemplate.update("UPDATE stock_count_loss_line SET line_no=?,unit_price=?,amount=round(qty*?,2),line_remark=? WHERE id=?::uuid AND bill_id=?::uuid",
                ++lineNo, price, price, validationService.optionalText(line.lineRemark()), uuid(line.lineId(), "来源盈亏行身份"), billId);
        }
    }

    @TenantTransactional
    public Map<String, Object> audit(String billNo) { return audit(billNo, null); }

    @TenantTransactional
    public Map<String, Object> audit(String billNo, MutationRequest request) {
        jdbcTemplate.lockInventoryState();
        var locked = baselines.lockAdjustment(BILL_TABLE, billNo);
        if (locked == null) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "单据不存在");
        baselines.checkMutation(locked.header(), request, true);
        baselines.requireStatus(locked.header(), "DRAFT");
        baselines.lockAccount(request == null || request.expectedAccountSetId() == null ? baselines.accountId() : request.expectedAccountSetId());
        baselines.validateAdjustmentAudit(BILL_TABLE, locked);

        productSnapshotService.requireForBill(LIFECYCLE_TARGET, billNo, Capability.INVENTORY);
        var row = lifecycleService.transition(BILL_TABLE, billNo, BillStatus.DRAFT, BillStatus.AUDITED,
            "id::text AS id, bill_no AS \"billNo\", status, version::text AS version", "INVENTORY", "AUDIT", "stock_count_loss", "盘亏单不存在或已审核");
        for (var line : postingLines(billNo)) {
            postingPipeline.post(PostingContext.inventory(InventoryPostingCommand.document(
                String.valueOf(line.get("productCode")), String.valueOf(line.get("warehouseCode")),
                ((BigDecimal) line.get("qty")).negate(), "STOCK_COUNT_LOSS", "STOCK_COUNT_LOSS",
                line.get("sourceBillId"), line.get("sourceBillLineId"), billNo,
                line.get("sourceBillDate"), PostingAction.AUDIT
            )));
        }
        return row;
    }

    @TenantTransactional
    public Map<String, Object> reverse(String billNo) { return reverse(billNo, null); }

    @TenantTransactional
    public Map<String, Object> reverse(String billNo, MutationRequest request) {
        jdbcTemplate.lockInventoryState();
        var locked = baselines.lockAdjustment(BILL_TABLE, billNo);
        if (locked == null) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "单据不存在");
        baselines.checkMutation(locked.header(), request, true);
        baselines.requireStatus(locked.header(), "AUDITED");
        baselines.lockAccount(request == null || request.expectedAccountSetId() == null ? baselines.accountId() : request.expectedAccountSetId());

        var row = lifecycleService.transition(BILL_TABLE, billNo, BillStatus.AUDITED, BillStatus.DRAFT,
            "id::text AS id, bill_no AS \"billNo\", status, version::text AS version", "INVENTORY", "REVERSE", "stock_count_loss", "盘亏单不存在或不能反审核");
        for (var line : postingLines(billNo)) {
            postingPipeline.post(PostingContext.inventory(InventoryPostingCommand.document(
                String.valueOf(line.get("productCode")), String.valueOf(line.get("warehouseCode")),
                (BigDecimal) line.get("qty"), "STOCK_COUNT_LOSS_REVERSE", "STOCK_COUNT_LOSS",
                line.get("sourceBillId"), line.get("sourceBillLineId"), billNo,
                line.get("sourceBillDate"), PostingAction.REVERSE
            )));
        }
        return row;
    }

    public Map<String, Object> voidBill(String billNo, VoidRequest request) {
        return lifecycleService.voidBill(LIFECYCLE_TARGET, billNo, request);
    }

    private void insertLines(Object billId, List<StockCountLossLineRequest> lines) {
        var lineNo = 1;
        productSnapshotService.lockReferences(lines, line -> line.productId(), line -> line.productCode());
        for (var line : lines) {
            var product = productSnapshotService.resolveForReference(line.productId(), line.productCode(), "商品", Capability.INVENTORY);
            var warehouseId = lookupService.lookupEnabledId("md_warehouse", line.warehouseCode(), "仓库");
            var qty = positive(line.qty(), "数量");
            var unitPrice = nonNegativePrice(line.unitPrice());
            jdbcTemplate.update("""
                INSERT INTO stock_count_loss_line (bill_id, line_no, product_id, product_code_snapshot, product_name_snapshot, product_spec_snapshot, warehouse_id, source_line_no, qty, unit_price, amount, line_remark)
                VALUES (?::uuid, ?, ?::uuid, ?, ?, ?, ?::uuid, ?, ?, ?, ?, ?)
                """, billId, lineNo, product.id(), product.code(), product.name(), product.spec(), warehouseId, line.sourceLineNo(), qty, unitPrice, StockDecimal.amount(qty, unitPrice), validationService.optionalText(line.lineRemark()));
            lineNo += 1;
        }
    }

    private List<Map<String, Object>> postingLines(String billNo) {
        return productSnapshotService.lockPostingLines(jdbcTemplate.queryForList("""
            SELECT b.id::text AS "sourceBillId", l.id::text AS "sourceBillLineId",
                   b.bill_date AS "sourceBillDate",
                   p.code AS "productCode", w.code AS "warehouseCode", l.qty
            FROM stock_count_loss_line l
            JOIN md_product p ON p.id = l.product_id
            JOIN md_warehouse w ON w.id = l.warehouse_id
            JOIN stock_count_loss b ON b.id = l.bill_id
            WHERE b.bill_no = ?
            ORDER BY l.line_no
            """, billNo));
    }

    private BigDecimal positive(BigDecimal value, String label) {
        if (value == null || value.compareTo(BigDecimal.ZERO) <= 0) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, label + "必须大于 0");
        }
        return StockDecimal.quantity(value, label);
    }

    private BigDecimal nonNegativePrice(BigDecimal value) {
        var price = value == null ? BigDecimal.ZERO : value;
        if (price.compareTo(BigDecimal.ZERO) < 0) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "单位成本不能小于 0");
        }
        return StockDecimal.price(price);
    }

    public record StockCountLossDraftRequest(String billNo, String supplierCode, String billDate, String department, String ownerName,
                                            String remark, List<StockCountLossLineRequest> lines, String documentId, @com.fasterxml.jackson.annotation.JsonAlias("expectedVersion") String version, String expectedAccountSetId) {
        public StockCountLossDraftRequest(String billNo, String supplierCode, String billDate, String department, String ownerName, String remark, List<StockCountLossLineRequest> lines) {
            this(billNo, supplierCode, billDate, department, ownerName, remark, lines, null, null, null);
        }
        public StockCountLossDraftRequest(String billNo, String supplierCode, String billDate, String department, String ownerName, List<StockCountLossLineRequest> lines) {
            this(billNo, supplierCode, billDate, department, ownerName, null, lines, null, null, null);
        }
        public StockCountLossDraftRequest {
            if (lines == null || lines.isEmpty()) throw badRequest("至少需要一条分录");
        }
    }
    public record StockCountLossLineRequest(String productId, String productCode, String warehouseCode, Integer sourceLineNo, BigDecimal qty,
                                          BigDecimal unitPrice, String lineRemark, String lineId) {
        public StockCountLossLineRequest(String productId, String productCode, String warehouseCode, Integer sourceLineNo, BigDecimal qty, BigDecimal unitPrice, String lineRemark) {
            this(productId, productCode, warehouseCode, sourceLineNo, qty, unitPrice, lineRemark, null);
        }
    }
}
