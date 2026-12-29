package com.bld.erp.inventory.application;

import com.bld.erp.shared.application.DocumentRevision;

import com.bld.erp.shared.application.StockDecimal;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;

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
public class OtherStockInAppService {
    @org.springframework.beans.factory.annotation.Autowired
    private com.bld.erp.shared.application.DocumentDateGuard dateGuard;

    private static final String BILL_TABLE = "other_stock_in";
    private static final BillLifecycleTarget LIFECYCLE_TARGET = new BillLifecycleTarget(BILL_TABLE, "other_stock_in_line", "bill_id", "INVENTORY", "other_stock_in");

    private final TenantJdbc jdbcTemplate;
    private final LookupService lookupService;
    private final ValidationService validationService;
    private final BillLifecycleService lifecycleService;
    private final NumberingService numberingService;
    private final PostingPipeline postingPipeline;
    private final ProductSnapshotService productSnapshotService;
    private final InventoryTraceLifecycleService inventoryTraceLifecycleService;

    public OtherStockInAppService(
        TenantJdbc jdbcTemplate,
        LookupService lookupService,
        ValidationService validationService,
        BillLifecycleService lifecycleService,
        PostingPipeline postingPipeline,
        NumberingService numberingService,
        ProductSnapshotService productSnapshotService,
        InventoryTraceLifecycleService inventoryTraceLifecycleService
    ) {
        this.jdbcTemplate = jdbcTemplate;
        this.lookupService = lookupService;
        this.validationService = validationService;
        this.lifecycleService = lifecycleService;
        this.postingPipeline = postingPipeline;
        this.numberingService = numberingService;
        this.productSnapshotService = productSnapshotService;
        this.inventoryTraceLifecycleService = inventoryTraceLifecycleService;
    }

    public Map<String, Object> detail(String billNo) {
        var billRows = jdbcTemplate.queryForList("""
            SELECT b.id::text AS id, b.version::text AS version,
                   b.bill_no AS "billNo",
                   to_char(b.bill_date, 'YYYY-MM-DD') AS "billDate",
                   b.department,
                   b.business_type AS "businessType",
                   b.status,
                   b.total_amount::text AS "totalAmount",
                   b.owner_name AS "ownerName",
                   COALESCE(b.remark, '') AS remark
            FROM other_stock_in b
            WHERE b.bill_no = ?
            """, billNo);
        if (billRows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "其他入库单不存在");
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
                   w.code AS "warehouseCode",
                   l.qty::text,
                   l.unit_price::text AS "unitPrice",
                   l.amount::text,
                   COALESCE(l.line_remark, '') AS "lineRemark"
            FROM other_stock_in_line l
            JOIN md_product p ON p.id = l.product_id
            JOIN md_warehouse w ON w.id = l.warehouse_id
            JOIN other_stock_in b ON b.id = l.bill_id
            WHERE b.bill_no = ?
            ORDER BY l.line_no
            """, billNo);
        return Map.of("action", "DETAIL", "document", com.bld.erp.shared.application.DocumentHeader.enrich(jdbcTemplate,"other_stock_in",billRows.get(0)), "lines", lines);
    }

    @TenantTransactional
    public Map<String, Object> saveDraft(OtherStockInDraftRequest request) {
        dateGuard.check("other_stock_in",request.billNo(),request.billDate());
        var supplierCode = validationService.optionalText(request.supplierCode());
        if (supplierCode != null) {
            lookupService.lookupEnabledId("md_supplier", supplierCode, "供应商");
        }
        var billNo = numberingService.assignBillNo("otherStockIn", request.billNo());
        boolean updating = request.documentId() != null || request.expectedVersion() != null;
        if (updating) {
            if (request.billNo() == null || request.billNo().isBlank())
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "请提供单据编号");
            checkRevision(billNo, new DocumentRevision(request.documentId(), request.expectedVersion()));
        }
        var totalAmount = request.lines().stream()
            .map(line -> StockDecimal.amount(positive(line.qty(), "数量"), nonNegativePrice(line.unitPrice())))
            .reduce(BigDecimal.ZERO, BigDecimal::add);
        var bills = jdbcTemplate.queryForList("""
            INSERT INTO other_stock_in (bill_no, bill_date, department, business_type, status, total_amount, owner_name, remark)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT (bill_no) DO UPDATE
            SET bill_date = EXCLUDED.bill_date,
                business_type = EXCLUDED.business_type,
                status = EXCLUDED.status,
                total_amount = EXCLUDED.total_amount,
                owner_name = EXCLUDED.owner_name,
                remark = EXCLUDED.remark,
                updated_at = now(),
                version = other_stock_in.version + 1
            WHERE other_stock_in.status = ? AND other_stock_in.id = ?::uuid AND other_stock_in.version = ?::bigint
            RETURNING id::text AS id, version::text AS version, bill_no AS "billNo", total_amount AS "totalAmount"
            """,
            billNo,
            LocalDate.parse(validationService.required(request.billDate(), "业务日期")),
            com.bld.erp.system.security.CurrentSessionService.tenantActorDepartment(),
            "其他入库",
            BillStatus.DRAFT.name(),
            totalAmount,
            request.ownerName(),
            validationService.optionalText(request.remark()),
            BillStatus.DRAFT.name(), request.documentId(), request.expectedVersion()
        );
        if (bills.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "只有草稿其他入库单可以覆盖保存");
        }
        var bill = bills.getFirst();
        var billId = bill.get("id");
        inventoryTraceLifecycleService.prepareForLineReplacement("OTHER_STOCK_IN", billId);
        jdbcTemplate.update("DELETE FROM other_stock_in_line WHERE bill_id = ?::uuid", billId);
        insertLines(billId, request.lines());
        return bill;
    }

    @TenantTransactional
    public Map<String, Object> audit(String billNo, DocumentRevision revision) {
        jdbcTemplate.lockInventoryState();
        productSnapshotService.requireForBill(LIFECYCLE_TARGET, billNo, Capability.INVENTORY);
        checkRevision(billNo, revision);
        var row = lifecycleService.transition(
            BILL_TABLE,
            billNo,
            BillStatus.DRAFT,
            BillStatus.AUDITED,
            "id::text AS id, bill_no AS \"billNo\", status, version::text AS version",
            "INVENTORY",
            "AUDIT",
            "other_stock_in",
            "其他入库单不存在或已审核"
        );
        for (var line : postingLines(billNo)) {
            postingPipeline.post(PostingContext.inventory(InventoryPostingCommand.document(
                String.valueOf(line.get("productCode")),
                String.valueOf(line.get("warehouseCode")),
                (BigDecimal) line.get("qty"),
                "OTHER_STOCK_IN",
                "OTHER_STOCK_IN",
                line.get("sourceBillId"), line.get("sourceBillLineId"), billNo,
                line.get("sourceBillDate"), PostingAction.AUDIT
            )));
        }
        return row;
    }

    @TenantTransactional
    public Map<String, Object> reverse(String billNo, DocumentRevision revision) {
        jdbcTemplate.lockInventoryState();
        checkRevision(billNo, revision);
        var row = lifecycleService.transition(
            BILL_TABLE,
            billNo,
            BillStatus.AUDITED,
            BillStatus.DRAFT,
            "id::text AS id, bill_no AS \"billNo\", status, version::text AS version",
            "INVENTORY",
            "REVERSE",
            "other_stock_in",
            "其他入库单不存在或不能反审核"
        );
        for (var line : postingLines(billNo)) {
            postingPipeline.post(PostingContext.inventory(InventoryPostingCommand.document(
                String.valueOf(line.get("productCode")),
                String.valueOf(line.get("warehouseCode")),
                ((BigDecimal) line.get("qty")).negate(),
                "OTHER_STOCK_IN_REVERSE",
                "OTHER_STOCK_IN",
                line.get("sourceBillId"), line.get("sourceBillLineId"), billNo,
                line.get("sourceBillDate"), PostingAction.REVERSE
            )));
        }
        return row;
    }

    public Map<String, Object> voidBill(String billNo, VoidRequest request) {
        return lifecycleService.voidBill(LIFECYCLE_TARGET, billNo, request);
    }

    private void insertLines(Object billId, List<OtherStockInLineRequest> lines) {
        var lineNo = 1;
        productSnapshotService.lockReferences(lines, line -> line.productId(), line -> line.productCode());
        for (var line : lines) {
            var product = productSnapshotService.resolveForReference(line.productId(), line.productCode(), "商品", Capability.INVENTORY);
            var warehouseId = lookupService.lookupEnabledId("md_warehouse", line.warehouseCode(), "仓库");
            var qty = positive(line.qty(), "数量");
            var unitPrice = nonNegativePrice(line.unitPrice());
            jdbcTemplate.update("""
                INSERT INTO other_stock_in_line (bill_id, line_no, product_id, product_code_snapshot, product_name_snapshot, product_spec_snapshot, warehouse_id, qty, unit_price, amount, line_remark)
                VALUES (?::uuid, ?, ?::uuid, ?, ?, ?, ?::uuid, ?, ?, ?, ?)
                """,
                billId,
                lineNo,
                product.id(),
                product.code(),
                product.name(),
                product.spec(),
                warehouseId,
                qty,
                unitPrice,
                StockDecimal.amount(qty, unitPrice),
                validationService.optionalText(line.lineRemark())
            );
            lineNo += 1;
        }
    }

    private List<Map<String, Object>> postingLines(String billNo) {
        return productSnapshotService.lockPostingLines(jdbcTemplate.queryForList("""
            SELECT b.id::text AS "sourceBillId", l.id::text AS "sourceBillLineId",
                   b.bill_date AS "sourceBillDate",
                   p.code AS "productCode", w.code AS "warehouseCode", l.qty
            FROM other_stock_in_line l
            JOIN md_product p ON p.id = l.product_id
            JOIN md_warehouse w ON w.id = l.warehouse_id
            JOIN other_stock_in b ON b.id = l.bill_id
            WHERE b.bill_no = ?
            ORDER BY l.line_no
            """, billNo));
    }

    private void checkRevision(String billNo, DocumentRevision revision) {
        revision.version();
        var rows = jdbcTemplate.queryForList("SELECT id, version FROM other_stock_in WHERE bill_no=? FOR UPDATE", billNo);
        if (rows.isEmpty()) throw new ResponseStatusException(HttpStatus.CONFLICT, "单据已不存在");
        revision.check(rows.getFirst());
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

    public record OtherStockInDraftRequest(String billNo, String supplierCode, String billDate, String department, String ownerName, String remark, List<OtherStockInLineRequest> lines, java.util.UUID documentId, String expectedVersion) {
        public OtherStockInDraftRequest(String billNo, String supplierCode, String billDate, String department, String ownerName, String remark, List<OtherStockInLineRequest> lines) {
            this(billNo, supplierCode, billDate, department, ownerName, remark, lines, null, null);
        }
        public OtherStockInDraftRequest(String billNo, String supplierCode, String billDate, String department, String ownerName, List<OtherStockInLineRequest> lines) {
            this(billNo, supplierCode, billDate, department, ownerName, null, lines);
        }

        public OtherStockInDraftRequest {
            if (lines == null || lines.isEmpty()) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "至少需要一条分录");
            }
        }
    }

    public record OtherStockInLineRequest(String productId, String productCode, String warehouseCode, Integer sourceLineNo, BigDecimal qty, BigDecimal unitPrice, String lineRemark) {
    }
}
