package com.bld.erp.inventory.application;

import com.bld.erp.shared.application.StockDecimal;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import com.bld.erp.shared.application.OperationLogCommand;
import com.bld.erp.shared.application.OperationLogService;
import com.bld.erp.system.tenant.TenantContext;

import com.bld.erp.inventory.application.InventoryPostingCommand.PostingAction;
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
public class StockTransferAppService {
    @org.springframework.beans.factory.annotation.Autowired
    private com.bld.erp.shared.application.DocumentDateGuard dateGuard;

    private static final String BILL_TABLE = "stock_transfer";
    private static final BillLifecycleTarget LIFECYCLE_TARGET = new BillLifecycleTarget(BILL_TABLE, "stock_transfer_line", "bill_id", "INVENTORY", "stock_transfer");

    private final TenantJdbc jdbcTemplate;
    private final LookupService lookupService;
    private final ValidationService validationService;
    private final BillLifecycleService lifecycleService;
    private final NumberingService numberingService;
    private final PostingPipeline postingPipeline;
    private final ProductSnapshotService productSnapshotService;
    private final OperationLogService operationLogService;
    private final InventoryTraceLifecycleService inventoryTraceLifecycleService;

    public StockTransferAppService(
        TenantJdbc jdbcTemplate,
        LookupService lookupService,
        ValidationService validationService,
        BillLifecycleService lifecycleService,
        PostingPipeline postingPipeline,
        NumberingService numberingService,
        ProductSnapshotService productSnapshotService,
        InventoryTraceLifecycleService inventoryTraceLifecycleService,
        OperationLogService operationLogService
    ) {
        this.jdbcTemplate = jdbcTemplate;
        this.lookupService = lookupService;
        this.validationService = validationService;
        this.lifecycleService = lifecycleService;
        this.postingPipeline = postingPipeline;
        this.numberingService = numberingService;
        this.productSnapshotService = productSnapshotService;
        this.operationLogService = operationLogService;
        this.inventoryTraceLifecycleService = inventoryTraceLifecycleService;
    }

    public Map<String, Object> detail(String billNo) {
        var billRows = jdbcTemplate.queryForList("""
            SELECT b.id::text AS id,
                   b.bill_no AS "billNo",
                   to_char(b.bill_date, 'YYYY-MM-DD') AS "billDate",
                   b.department,
                   b.business_type AS "businessType",
                   b.status, b.version,
                   b.owner_name AS "ownerName",
                   COALESCE(b.remark, '') AS remark
            FROM stock_transfer b
            WHERE b.bill_no = ?
            """, billNo);
        if (billRows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "调拨单不存在");
        }
        var lines = jdbcTemplate.queryForList("""
            SELECT l.line_no AS "lineNo",
                   l.product_id::text AS "productId",
                   COALESCE(l.product_code_snapshot, p.code) AS "productCode",
                   COALESCE(l.product_name_snapshot, p.name) AS "productName",
                   COALESCE(l.product_spec_snapshot, p.spec, '') AS spec,
                   COALESCE(l.product_unit_snapshot, p.unit, '') AS unit,
                   trim_scale(COALESCE(l.net_weight_snapshot, p.net_weight))::text AS "netWeight",
                   trim_scale(COALESCE(l.gross_weight_snapshot, p.gross_weight))::text AS "grossWeight",
                   sw.code AS "warehouseCode",
                   tw.code AS "targetWarehouseCode",
                   l.qty::text,
                   l.unit_price::text AS "unitPrice",
                   l.amount::text,
                   COALESCE(l.line_remark, '') AS "lineRemark"
            FROM stock_transfer_line l
            JOIN md_product p ON p.id = l.product_id
            JOIN md_warehouse sw ON sw.id = l.source_warehouse_id
            JOIN md_warehouse tw ON tw.id = l.target_warehouse_id
            JOIN stock_transfer b ON b.id = l.bill_id
            WHERE b.bill_no = ?
            ORDER BY l.line_no
            """, billNo);
        return Map.of("action", "DETAIL", "document", com.bld.erp.shared.application.DocumentHeader.enrich(jdbcTemplate,"stock_transfer",billRows.get(0)), "lines", lines);
    }

    @TenantTransactional
    public Map<String, Object> saveDraft(StockTransferDraftRequest request) {
        dateGuard.check("stock_transfer",request.billNo(),request.billDate());
        lifecycleService.requireDraftVersion("stock_transfer", request.billNo(), request.expectedVersion());
        var billNo = numberingService.assignBillNo("stockTransfer", request.billNo());
        var bills = jdbcTemplate.queryForList("""
            INSERT INTO stock_transfer (bill_no, bill_date, department, transfer_type, business_type, status, owner_name, remark)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT (bill_no) DO UPDATE
            SET bill_date = EXCLUDED.bill_date,
                department = EXCLUDED.department,
                transfer_type = EXCLUDED.transfer_type,
                business_type = EXCLUDED.business_type,
                status = EXCLUDED.status,
                owner_name = EXCLUDED.owner_name,
                remark = EXCLUDED.remark,
                updated_at = now(),
                version = stock_transfer.version + 1
            WHERE stock_transfer.status = ? AND stock_transfer.version = ?
            RETURNING version, id::text AS id, bill_no AS "billNo"
            """,
            billNo,
            LocalDate.parse(validationService.required(request.billDate(), "业务日期")),
            request.department(),
            "STK_TransferDirect",
            "直接调拨",
            BillStatus.DRAFT.name(),
            request.ownerName(),
            validationService.optionalText(request.remark()),
            BillStatus.DRAFT.name(), request.expectedVersion()
        );
        if (bills.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "只有草稿调拨单可以覆盖保存");
        }
        var bill = bills.getFirst();
        var billId = bill.get("id");
        inventoryTraceLifecycleService.prepareForLineReplacement("STOCK_TRANSFER", billId);
        jdbcTemplate.update("DELETE FROM stock_transfer_line WHERE bill_id = ?::uuid", billId);
        insertLines(billId, request.lines());
        return bill;
    }

    @TenantTransactional
    public Map<String, Object> audit(String billNo, Long expectedVersion) {
        jdbcTemplate.lockInventoryState();
        productSnapshotService.requireForBill(LIFECYCLE_TARGET, billNo, Capability.INVENTORY);
        var row = lifecycleService.transitionVersioned(expectedVersion, BILL_TABLE, billNo, BillStatus.DRAFT, BillStatus.AUDITED,
            "id::text AS id, bill_no AS \"billNo\", status", "INVENTORY", "AUDIT", "stock_transfer", "调拨单不存在或已审核");
        for (var line : postingLines(billNo)) {
            var qty = (BigDecimal) line.get("qty");
            postLeg(line, String.valueOf(line.get("sourceWarehouseCode")), qty.negate(), "STOCK_TRANSFER_OUT", PostingAction.AUDIT);
            postLeg(line, String.valueOf(line.get("targetWarehouseCode")), qty, "STOCK_TRANSFER_IN", PostingAction.AUDIT);
        }
        return row;
    }

    @TenantTransactional
    public Map<String, Object> reverse(String billNo, Long expectedVersion) {
        jdbcTemplate.lockInventoryState();
        var row = lifecycleService.transitionVersioned(expectedVersion, BILL_TABLE, billNo, BillStatus.AUDITED, BillStatus.DRAFT,
            "id::text AS id, bill_no AS \"billNo\", status", "INVENTORY", "REVERSE", "stock_transfer", "调拨单不存在或不能反审核");
        for (var line : postingLines(billNo).reversed()) {
            var qty = (BigDecimal) line.get("qty");
            postLeg(line, String.valueOf(line.get("targetWarehouseCode")), qty.negate(), "STOCK_TRANSFER_IN_REVERSE", PostingAction.REVERSE);
            postLeg(line, String.valueOf(line.get("sourceWarehouseCode")), qty, "STOCK_TRANSFER_OUT_REVERSE", PostingAction.REVERSE);
        }
        return row;
    }

    @TenantTransactional
    public Map<String,Object> deleteDraft(String billNo, Long expectedVersion) {
        TenantContext.requireTenant();
        jdbcTemplate.lockInventoryState();
        var rows=jdbcTemplate.queryForList("SELECT id,status,version FROM stock_transfer WHERE bill_no=? FOR UPDATE",billNo);
        if (rows.isEmpty()) throw new ResponseStatusException(HttpStatus.NOT_FOUND,"调拨单不存在");
        var row=rows.getFirst();
        if (!"DRAFT".equals(row.get("status")) || expectedVersion==null || expectedVersion!=((Number)row.get("version")).longValue())
            throw new ResponseStatusException(HttpStatus.CONFLICT,"仅可删除当前版本调拨单草稿");
        var id=(UUID)row.get("id");
        inventoryTraceLifecycleService.assertNoPostingHistory(id);
        if (jdbcTemplate.update("DELETE FROM stock_transfer WHERE bill_no=? AND status='DRAFT' AND version=?",
                billNo,expectedVersion)!=1)
            throw new ResponseStatusException(HttpStatus.CONFLICT,"仅可删除未被引用的调拨单草稿");
        operationLogService.logCurrent(OperationLogCommand.success("INVENTORY","DELETE","stock_transfer",id,billNo,
            OperationLogCommand.state(OperationLogCommand.StateField.STATUS,"DRAFT"),Map.of()));
        return Map.of("billNo",billNo,"deleted",true);
    }

    public Map<String, Object> voidBill(String billNo, VoidRequest request) {
        return lifecycleService.voidBill(LIFECYCLE_TARGET, billNo, request);
    }

    private void postLeg(
        Map<String, Object> line,
        String warehouseCode,
        BigDecimal qtyDelta,
        String txnType,
        PostingAction postingAction
    ) {
        postingPipeline.post(PostingContext.inventory(InventoryPostingCommand.document(
            String.valueOf(line.get("productCode")),
            warehouseCode,
            qtyDelta,
            txnType,
            "STOCK_TRANSFER",
            line.get("sourceBillId"), line.get("sourceBillLineId"),
            String.valueOf(line.get("sourceBillNo")), line.get("sourceBillDate"), postingAction
        )));
    }

    private void insertLines(Object billId, List<StockTransferLineRequest> lines) {
        var lineNo = 1;
        productSnapshotService.lockReferences(lines, line -> line.productId(), line -> line.productCode());
        for (var line : lines) {
            var product = productSnapshotService.resolveForReference(line.productId(), line.productCode(), "商品", Capability.INVENTORY);
            var sourceWarehouseCode = validationService.required(line.warehouseCode(), "源仓库");
            var targetWarehouseCode = validationService.required(line.targetWarehouseCode(), "目标仓库");
            var sourceWarehouseId = lookupService.lookupEnabledId("md_warehouse", sourceWarehouseCode, "源仓库");
            var targetWarehouseId = lookupService.lookupEnabledId("md_warehouse", targetWarehouseCode, "目标仓库");
            if (sourceWarehouseCode.equals(targetWarehouseCode)) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "源仓库和目标仓库不能相同");
            }
            var qty = positive(line.qty(), "数量");
            var unitPrice = nonNegativePrice(line.unitPrice());
            jdbcTemplate.update("""
                INSERT INTO stock_transfer_line (bill_id, line_no, product_id, product_code_snapshot, product_name_snapshot, product_spec_snapshot, source_warehouse_id, target_warehouse_id, qty, unit_price, amount, line_remark)
                VALUES (?::uuid, ?, ?::uuid, ?, ?, ?, ?::uuid, ?::uuid, ?, ?, ?, ?)
                """, billId, lineNo, product.id(), product.code(), product.name(), product.spec(), sourceWarehouseId, targetWarehouseId, qty, unitPrice, StockDecimal.amount(qty, unitPrice), validationService.optionalText(line.lineRemark()));
            lineNo += 1;
        }
    }

    private List<Map<String, Object>> postingLines(String billNo) {
        return productSnapshotService.lockPostingLines(jdbcTemplate.queryForList("""
            SELECT b.id::text AS "sourceBillId", l.id::text AS "sourceBillLineId",
                   b.bill_no AS "sourceBillNo", b.bill_date AS "sourceBillDate",
                   p.code AS "productCode",
                   sw.code AS "sourceWarehouseCode",
                   tw.code AS "targetWarehouseCode",
                   l.qty
            FROM stock_transfer_line l
            JOIN md_product p ON p.id = l.product_id
            JOIN md_warehouse sw ON sw.id = l.source_warehouse_id
            JOIN md_warehouse tw ON tw.id = l.target_warehouse_id
            JOIN stock_transfer b ON b.id = l.bill_id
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

    public record StockTransferDraftRequest(String billNo, String supplierCode, String billDate, String department, String ownerName, String remark, List<StockTransferLineRequest> lines, Long expectedVersion) {
        public StockTransferDraftRequest(String billNo, String supplierCode, String billDate, String department, String ownerName, List<StockTransferLineRequest> lines) {
            this(billNo, supplierCode, billDate, department, ownerName, null, lines, null);
        }

        public StockTransferDraftRequest {
            if (lines == null || lines.isEmpty()) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "至少需要一条分录");
            }
        }
    }

    public record StockTransferLineRequest(String productId, String productCode, String warehouseCode, String targetWarehouseCode, Integer sourceLineNo, BigDecimal qty, BigDecimal unitPrice, String lineRemark) {
    }
}
