package com.bld.erp.purchase.application;

import com.bld.erp.shared.application.StockDecimal;

import java.math.BigDecimal;
import com.bld.erp.shared.application.TradeSnapshots;
import com.bld.erp.shared.application.DocumentFxCalculator;
import com.fasterxml.jackson.databind.annotation.JsonDeserialize;
import com.bld.erp.masterdata.application.PartnerPriceWriter.DecimalLiteral;
import java.time.LocalDate;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

import com.bld.erp.inventory.application.InventoryPostingService;
import com.bld.erp.inventory.application.InventoryPostingCommand;
import com.bld.erp.inventory.application.InventoryPostingCommand.PostingAction;
import com.bld.erp.shared.application.BillLifecycleService;
import com.bld.erp.shared.application.BillLifecycleService.BillLifecycleTarget;
import com.bld.erp.shared.application.BillLifecycleService.SourceLineQuantityDemand;
import com.bld.erp.shared.application.BillLifecycleService.SourceLineQuantityGuard;
import com.bld.erp.shared.application.BillLifecycleService.VoidRequest;
import com.bld.erp.shared.application.ConversionService.SourceExecutionSpec;
import com.bld.erp.shared.application.LookupService;
import com.bld.erp.shared.application.NumberingService;
import com.bld.erp.shared.application.OperationLogCommand;
import com.bld.erp.shared.application.OperationLogService;
import com.bld.erp.shared.application.PostingContext;
import com.bld.erp.shared.application.PostingPipeline;
import com.bld.erp.shared.application.ProductSnapshotService;
import com.bld.erp.shared.application.ProductSnapshotService.Capability;
import com.bld.erp.shared.application.RedReverseGuardService;
import com.bld.erp.shared.application.TaxAmountCalculator;
import com.bld.erp.shared.application.ValidationService;
import com.bld.erp.shared.domain.BillStatus;
import org.springframework.http.HttpStatus;
import com.bld.erp.system.tenant.TenantContext;
import com.bld.erp.system.security.CurrentSessionService;
import com.bld.erp.system.tenant.TenantJdbc;
import com.bld.erp.system.tenant.TenantTransactional;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

@Service
public class PurchaseInAppService {
    @org.springframework.beans.factory.annotation.Autowired
    private com.bld.erp.shared.application.DocumentDateGuard dateGuard;

    public boolean directPurchaseAllowed() {
        TenantContext.requireTenant();
        return jdbcTemplate.queryForObject("SELECT allow_direct_purchase_in FROM sys_business_params WHERE id=1",Boolean.class);
    }

    private static final String BILL_TABLE = "purchase_in";
    private static final BillLifecycleTarget LIFECYCLE_TARGET = new BillLifecycleTarget(BILL_TABLE, "purchase_in_line", "bill_id", "PURCHASE", "purchase_in");
    private static final SourceExecutionSpec PURCHASE_ORDER_IN_SPEC = new SourceExecutionSpec(
        "purchase_order",
        "purchase_order_line",
        "order_id",
        "line_no",
        "received_qty",
        "qty",
        "in_status",
        "采购入库数量不能超过采购订单剩余可入数量",
        "NOT_IN",
        "PART_IN",
        "ALL_IN"
    );
    private static final SourceLineQuantityGuard PURCHASE_ORDER_IN_QUANTITY_GUARD = new SourceLineQuantityGuard(
        PURCHASE_ORDER_IN_SPEC,
        "purchase_in",
        "purchase_in_line",
        "bill_id",
        "source_order_no",
        "source_line_no",
        "qty"
    );

    private static final TradeSnapshots.Kind KIND = TradeSnapshots.Kind.PURCHASE_IN;
    private final CurrentSessionService currentSessionService;
    private final TradeSnapshots snapshots;
    private final TenantJdbc jdbcTemplate;
    private final LookupService lookupService;
    private final ValidationService validationService;
    private final BillLifecycleService lifecycleService;
    private final PostingPipeline postingPipeline;
    private final OperationLogService operationLogService;
    private final NumberingService numberingService;
    private final TaxAmountCalculator taxAmountCalculator;
    private final ProductSnapshotService productSnapshotService;
    private final RedReverseGuardService redReverseGuardService;
    private final PurchaseReceiptQuantityService receiptQuantities;

    public PurchaseInAppService(
        CurrentSessionService currentSessionService,
        TradeSnapshots snapshots, TenantJdbc jdbcTemplate,
        LookupService lookupService,
        ValidationService validationService,
        BillLifecycleService lifecycleService,
        PostingPipeline postingPipeline,
        OperationLogService operationLogService,
        NumberingService numberingService,
        TaxAmountCalculator taxAmountCalculator,
        ProductSnapshotService productSnapshotService,
        RedReverseGuardService redReverseGuardService,
        PurchaseReceiptQuantityService receiptQuantities
    ) {
        this.currentSessionService = currentSessionService;
        this.snapshots = snapshots;
        this.jdbcTemplate = jdbcTemplate;
        this.lookupService = lookupService;
        this.validationService = validationService;
        this.lifecycleService = lifecycleService;
        this.postingPipeline = postingPipeline;
        this.operationLogService = operationLogService;
        this.numberingService = numberingService;
        this.taxAmountCalculator = taxAmountCalculator;
        this.productSnapshotService = productSnapshotService;
        this.redReverseGuardService = redReverseGuardService;
        this.receiptQuantities = receiptQuantities;
    }

    public Map<String, Object> detail(String billNo) {
        TenantContext.requireTenant();
        var billRows = jdbcTemplate.queryForList("""
            SELECT pi.id::text AS id,
                   pi.bill_no AS "billNo",
                   NULL AS "sourceOrderNo",
                   s.code AS "supplierCode",
                   s.name AS supplier,
                   to_char(pi.bill_date, 'YYYY-MM-DD') AS "billDate",
                   pi.department,
                   pi.status,
                   pi.total_amount AS "totalAmount",
                   pi.currency,
                   pi.owner_name AS "ownerName",
	                   COALESCE(pi.remark, '') AS remark,
	                   (
	                       SELECT red.bill_no
	                       FROM purchase_in red
	                       WHERE red.red_source_bill_id = pi.id
	                         AND red.status <> 'VOID'
	                       LIMIT 1
	                   ) AS "redReverseBillNo",
	                   (
	                       SELECT original.bill_no
	                       FROM purchase_in original
	                       WHERE original.id = pi.red_source_bill_id
	                       LIMIT 1
	                   ) AS "redSourceBillNo"
            FROM purchase_in pi
            JOIN md_supplier s ON s.id = pi.supplier_id
            WHERE pi.bill_no = ?
	            """, billNo);
        if (billRows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "采购入库单不存在");
        }
        var lines = jdbcTemplate.queryForList("""
            SELECT l.line_no AS "lineNo",
                   l.source_order_no AS "sourceOrderNo",
                   (SELECT src.version FROM purchase_order src WHERE src.bill_no=l.source_order_no) AS "sourceVersion",
                   EXISTS (SELECT FROM purchase_order o JOIN purchase_order_line ol ON ol.order_id=o.id
                           WHERE o.bill_no=l.source_order_no AND ol.line_no=l.source_line_no
                             AND (o.frozen_status='FROZEN' OR ol.line_frozen_status='FROZEN')) AS "sourceFrozen",
                   l.source_line_no AS "sourceLineNo",
                   l.product_id::text AS "productId",
                   COALESCE(l.product_code_snapshot, p.code) AS "productCode",
                   COALESCE(l.product_name_snapshot, p.name) AS "productName",
                   COALESCE(l.product_spec_snapshot, p.spec, '') AS spec,
                   COALESCE(l.product_unit_snapshot, p.unit, '') AS unit,
                   trim_scale(COALESCE(l.net_weight_snapshot, p.net_weight))::text AS "netWeight",
                   trim_scale(COALESCE(l.gross_weight_snapshot, p.gross_weight))::text AS "grossWeight",
                   w.code AS "warehouseCode",
                   l.qty,
                   l.currency_code AS "currencyCode", l.exchange_rate AS "exchangeRate", l.fx_status AS "fxStatus",
                   l.base_amount AS "baseAmount", l.base_net_amount AS "baseNetAmount", l.base_tax_amount AS "baseTaxAmount",
                   l.partner_mapping_id AS "partnerMappingId", l.partner_material_code AS "partnerMaterialCode",
                   l.partner_material_name AS "partnerMaterialName", l.tax_included AS "taxIncluded",
                   l.original_unit_price AS "originalUnitPrice", l.price_source AS "priceSource", l.price_version AS "priceVersion",
                   l.unit_price AS "unitPrice",
                   CASE WHEN l.tax_included THEN l.original_unit_price ELSE round(l.unit_price * (1 + COALESCE(l.tax_rate, 0) / 100), 6) END AS "taxInclusiveUnitPrice",
                   l.amount,
                   l.tax_rate AS "taxRate",
                   l.tax_amount AS "taxAmount",
                   l.price_tax_total AS "priceTaxTotal",
                   COALESCE(l.line_remark, '') AS "lineRemark"
            FROM purchase_in_line l
            JOIN md_product p ON p.id = l.product_id
            LEFT JOIN md_warehouse w ON w.id = l.warehouse_id
            JOIN purchase_in pi ON pi.id = l.bill_id
            WHERE pi.bill_no = ?
            ORDER BY l.line_no
            """, billNo);
        return snapshots.detail(KIND, billNo.trim(), Map.of("action", "DETAIL", "document", billRows.get(0), "lines", lines));
    }

    @TenantTransactional
    public Map<String, Object> saveDraft(PurchaseInDraftRequest request) {
        var previous = snapshots.before(KIND, request);
        dateGuard.check("purchase_in",request.billNo(),request.billDate());
        TenantContext.requireTenant();
        request.lines().forEach(line -> {
            StockDecimal.quantity(line.qty(), "数量");
            if (line.enteredPrice() != null) StockDecimal.price(line.enteredPrice());
        });
        request.lines().forEach(line -> requirePositiveQty(line.qty(), "采购入库数量必须大于 0"));
        var existingNo = validationService.optionalText(request.billNo());
        if (existingNo != null) {
            redReverseGuardService.assertNotRedDraftForBillNo(BILL_TABLE, existingNo, "采购入库单");
        }
        var supplierId = lookupService.lookupEnabledIdForReference("md_supplier", request.supplierCode(), "供应商");
        productSnapshotService.lockReferences(request.lines(), line -> line.productId(), line -> line.productCode());
        var products = request.lines().stream().map(line -> productSnapshotService.resolveForReference(
            line.productId(), line.productCode(), "商品", Capability.PURCHASE, Capability.INVENTORY)).toList();
        var existingId = receiptQuantities.lockReceiptDraft(existingNo, request, supplierId, products);
        var currency = settlementCurrency(request);
        var totalAmount = request.lines().stream()
            .map(line -> taxAmountCalculator.calculate(line.qty(), line.enteredPrice(), line.taxRate(), Boolean.TRUE.equals(line.taxIncluded())).priceTaxTotal())
            .reduce(BigDecimal.ZERO, BigDecimal::add);
        var billDate = LocalDate.parse(validationService.required(request.billDate(), "业务日期"));
        var warehouses = request.lines().stream()
            .map(line -> lookupService.lookupEnabledId("md_warehouse", line.warehouseCode(), "仓库")).toList();
        // Always acquire the numbering row after the purchase source graph, as in red reversal.
        var billNo = numberingService.assignBillNo("purchaseIn", existingNo);
        var bills = jdbcTemplate.queryForList("""
            INSERT INTO purchase_in (bill_no, source_order_id, supplier_id, bill_date, department, status, total_amount, currency, owner_name, remark)
            VALUES (?, ?::uuid, ?::uuid, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT (bill_no) DO UPDATE
            SET source_order_id = EXCLUDED.source_order_id,
                supplier_id = EXCLUDED.supplier_id,
                bill_date = EXCLUDED.bill_date,
                status = EXCLUDED.status,
                total_amount = EXCLUDED.total_amount,
                currency = EXCLUDED.currency,
                remark = EXCLUDED.remark,
                updated_at = now(),
                version = purchase_in.version + 1
            WHERE purchase_in.status = 'DRAFT' AND purchase_in.id = ?::uuid
            RETURNING id::text AS id, bill_no AS "billNo", total_amount AS "totalAmount", currency
            """,
            billNo,
            null,
            supplierId,
            billDate,
            com.bld.erp.system.security.CurrentSessionService.tenantActorDepartment(),
            BillStatus.DRAFT.name(),
            totalAmount,
            currency,
            currentSessionService.currentDisplayName(),
            validationService.optionalText(request.remark()),
            existingId
        );
        if (bills.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "只有草稿采购入库单可以覆盖保存");
        }
        var bill = bills.getFirst();
        var billId = bill.get("id");
        jdbcTemplate.update("DELETE FROM purchase_in_line WHERE bill_id = ?::uuid", billId);
        insertLines("purchase_in_line", "bill_id", billId, request.sourceOrderNo(), request.lines(), products, warehouses);
        return snapshots.save(KIND, billNo, request, previous, bill);
    }

    @TenantTransactional
    public Map<String, Object> audit(String rawBillNo) {
        var billNo = rawBillNo.trim();
        snapshots.known(KIND, billNo);
        TenantContext.requireTenant();
        var context = receiptQuantities.lockReceipt(billNo);
        if (!BillStatus.DRAFT.name().equals(context.header().get("status"))) throw new ResponseStatusException(HttpStatus.CONFLICT, "采购入库单不存在或已审核");
        if (!isRedBill(context.header()) && !com.bld.erp.shared.application.QuantityTolerance.lockPolicy(jdbcTemplate)
                && (context.lines().isEmpty() || context.lines().stream().anyMatch(line ->
                    line.get("source_line_no")==null || java.util.Objects.toString(line.get("source_order_no"),"").isBlank())))
            throw new ResponseStatusException(HttpStatus.CONFLICT,"当前账套要求每行关联有效采购订单");
        var deltas = receiptQuantities.receiptDeltas(context, false);
        receiptQuantities.guardReceiptDeltas(context, deltas);
        if (isRedBill(context.header())) {
            validateRedSourceStillAudited(context.header().get("redSourceBillId"), billNo);
            var sourceNo = jdbcTemplate.queryForObject("SELECT bill_no FROM purchase_in WHERE id=?::uuid", String.class, context.header().get("redSourceBillId"));
            receiptQuantities.assertReceiptHasNoReturns(sourceNo);
            validateRedLinesMatchSource(billNo, context.header().get("redSourceBillId"));
        } else {
            productSnapshotService.requireForBill(LIFECYCLE_TARGET, billNo, Capability.PURCHASE, Capability.INVENTORY);
            if (context.header().get("sourceOrderId") != null && jdbcTemplate.queryForList("""
                    SELECT 1 FROM purchase_in_line l JOIN purchase_order o ON o.bill_no=l.source_order_no
                    WHERE l.bill_id=?::uuid AND o.id=?::uuid AND l.source_line_no IS NOT NULL
                    """, context.header().get("id"), context.header().get("sourceOrderId")).isEmpty())
                throw new ResponseStatusException(HttpStatus.CONFLICT, "原订单与入库来源行失联，请先核对草稿");
            var demands = sourceLineDemands(postingLines(billNo));
            if (!demands.isEmpty()) {
                lifecycleService.guardSourceLineQuantities(PURCHASE_ORDER_IN_QUANTITY_GUARD, demands, billNo);
            }
        }
        var row = lifecycleService.transition(
            BILL_TABLE,
            billNo,
            BillStatus.DRAFT,
            BillStatus.AUDITED,
	            "id::text AS id, bill_no AS \"billNo\", source_order_id::text AS \"sourceOrderId\", red_source_bill_id::text AS \"redSourceBillId\", supplier_id::text AS \"supplierId\", bill_date AS \"billDate\", total_amount AS \"totalAmount\", currency, status",
            "PURCHASE",
            "AUDIT",
            "purchase_in",
            "采购入库单不存在或已审核"
	        );
        receiptQuantities.applyDeltas(context, deltas);
        if (isRedBill(row)) {
            return auditRedBill(row, billNo);
        }
        var lines = postingLines(billNo);
        InventoryPostingService.lockPurchaseBalances(jdbcTemplate, billNo, true);
        for (var line : lines) {
            postingPipeline.post(inventoryContext(line, (BigDecimal) line.get("qty"), "PURCHASE_IN", PostingAction.AUDIT));
        }
        return row;
    }

    @TenantTransactional
    public Map<String, Object> reverse(String billNo) {
        snapshots.lock();
        TenantContext.requireTenant();
        var context = receiptQuantities.lockReceipt(billNo);
        if (!BillStatus.AUDITED.name().equals(context.header().get("status"))) throw new ResponseStatusException(HttpStatus.CONFLICT, "采购入库单不存在或不能反审核");
        var deltas = receiptQuantities.receiptDeltas(context, true);
        receiptQuantities.guardDeltas(context, deltas);
        redReverseGuardService.assertNoNonVoidRedBillForBillNo(BILL_TABLE, billNo, "采购入库单", "反审核");
        assertNoPurchaseReturns(billNo);
        if (isRedBill(context.header())) {
            var sourceNo = jdbcTemplate.queryForObject("SELECT bill_no FROM purchase_in WHERE id=?::uuid",
                String.class, context.header().get("redSourceBillId"));
            receiptQuantities.assertReceiptHasNoReturns(sourceNo);
        }
        var row = lifecycleService.transition(
            BILL_TABLE,
            billNo,
            BillStatus.AUDITED,
            BillStatus.DRAFT,
	            "id::text AS id, bill_no AS \"billNo\", source_order_id::text AS \"sourceOrderId\", red_source_bill_id::text AS \"redSourceBillId\", supplier_id::text AS \"supplierId\", bill_date AS \"billDate\", total_amount AS \"totalAmount\", currency, status",
            "PURCHASE",
            "REVERSE",
            "purchase_in",
            "采购入库单不存在或不能反审核"
	        );
        receiptQuantities.applyDeltas(context, deltas);
        if (isRedBill(row)) {
            return reverseRedBill(row, billNo);
        }
	        var lines = postingLines(billNo);
        InventoryPostingService.lockPurchaseBalances(jdbcTemplate, billNo, true);
        for (var line : lines) {
            postingPipeline.post(inventoryContext(line, ((BigDecimal) line.get("qty")).negate(), "PURCHASE_IN_REVERSE", PostingAction.REVERSE));
        }
        return row;
    }

    public Map<String, Object> voidBill(String billNo, VoidRequest request) {
        return lifecycleService.voidBill(LIFECYCLE_TARGET, billNo, request, () -> {
            snapshots.lock();
            receiptQuantities.lockReceipt(billNo);
        });
    }

    @TenantTransactional
    public Map<String, Object> delete(String billNo) {
        snapshots.lock();
        receiptQuantities.lockReceipt(billNo);
        return lifecycleService.deleteDraft(LIFECYCLE_TARGET, billNo, "只有草稿采购入库单可以删除");
    }

    @TenantTransactional
    public Map<String, Object> redReverse(String rawBillNo, RedReverseRequest request) {
        if (request!=null) dateGuard.check("purchase_in",null,request.billDate());
        var billNo = rawBillNo.trim();
        snapshots.known(KIND, billNo);
        TenantContext.requireTenant();
        var context = receiptQuantities.lockReceipt(billNo);
        if (isRedBill(context.header())) throw new ResponseStatusException(HttpStatus.CONFLICT, "红字采购入库单不能再次红冲");
        receiptQuantities.assertReceiptHasNoReturns(billNo);
        var sourceRows = jdbcTemplate.queryForList("""
            SELECT id::text AS id,
                   source_order_id::text AS "sourceOrderId",
                   supplier_id::text AS "supplierId",
                   department,
                   total_amount,
                   currency,
                   owner_name AS "ownerName"
            FROM purchase_in
            WHERE bill_no = ? AND status = ?
            """, billNo, BillStatus.AUDITED.name());
        if (sourceRows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "只有已审核采购入库单可以红冲");
        }
        redReverseGuardService.assertNoNonVoidRedBill(BILL_TABLE, sourceRows.get(0).get("id"), "采购入库单");
        var redDate = LocalDate.parse(validationService.required(request.billDate(), "红冲日期"));
        var redBillNo = numberingService.nextBillNo("purchaseIn");
        var source = sourceRows.get(0);
        var redBill = jdbcTemplate.queryForMap("""
            INSERT INTO purchase_in (bill_no, source_order_id, red_source_bill_id, supplier_id, bill_date, department, status, total_amount, currency, owner_name)
            VALUES (?, ?::uuid, ?::uuid, ?::uuid, ?, ?, ?, ?, ?, ?)
            RETURNING id::text AS id, bill_no AS "billNo", status, total_amount AS "totalAmount", currency
            """,
            redBillNo,
            source.get("sourceOrderId"),
            source.get("id"),
            source.get("supplierId"),
            redDate,
            com.bld.erp.system.security.CurrentSessionService.tenantActorDepartment(),
	            BillStatus.DRAFT.name(),
	            ((BigDecimal) source.get("total_amount")).negate(),
	            source.get("currency"),
	            currentSessionService.currentDisplayName()
	        );
        int copied = jdbcTemplate.update("""
            INSERT INTO purchase_in_line (bill_id,line_no,source_order_no,source_line_no,product_id,
                product_code_snapshot,product_name_snapshot,product_spec_snapshot,warehouse_id,
                qty,unit_price,amount,tax_rate,tax_amount,price_tax_total,line_remark)
            SELECT ?::uuid,line_no,source_order_no,source_line_no,product_id,
                product_code_snapshot,product_name_snapshot,product_spec_snapshot,warehouse_id,
                -qty,unit_price,-amount,tax_rate,-tax_amount,-price_tax_total,line_remark
            FROM purchase_in_line WHERE bill_id=?::uuid AND qty>0 ORDER BY line_no
            """, redBill.get("id"), source.get("id"));
        if (copied == 0 || copied != context.lines().size())
            throw new ResponseStatusException(HttpStatus.CONFLICT, "来源入库行数量异常，不能红冲");
        operationLogService.logCurrent(OperationLogCommand.success(
	            "PURCHASE", "CREATE_RED_DRAFT", "purchase_in",
	            UUID.fromString(String.valueOf(redBill.get("id"))), redBillNo, Map.of(),
	            OperationLogCommand.state(OperationLogCommand.StateField.STATUS, String.valueOf(redBill.get("status")))
	        ));
	        return snapshots.red(KIND, billNo, redBillNo, redBill);
	    }

	    private Map<String, Object> auditRedBill(Map<String, Object> row, String billNo) {
	        var lines = postingLines(billNo);
	        InventoryPostingService.lockPurchaseBalances(jdbcTemplate, billNo, true);
	        for (var line : lines) {
	            var qty = positiveRedQty(line, "采购入库红字单分录数量必须为负数");
	            postingPipeline.post(inventoryContext(line, qty.negate(), "PURCHASE_IN_RED", PostingAction.RED_AUDIT));
	        }
	        operationLogService.logCurrent(OperationLogCommand.success(
	            "PURCHASE", "RED_REVERSE", "purchase_in",
	            UUID.fromString(String.valueOf(row.get("id"))), billNo,
	            OperationLogCommand.state(OperationLogCommand.StateField.STATUS, BillStatus.DRAFT.name()),
	            OperationLogCommand.state(OperationLogCommand.StateField.STATUS, String.valueOf(row.get("status")))
	        ));
	        return row;
	    }

	    private Map<String, Object> reverseRedBill(Map<String, Object> row, String billNo) {
	        var lines = postingLines(billNo);
	        InventoryPostingService.lockPurchaseBalances(jdbcTemplate, billNo, true);
	        for (var line : lines) {
	            var qty = positiveRedQty(line, "采购入库红字单分录数量必须为负数");
	            postingPipeline.post(inventoryContext(line, qty, "PURCHASE_IN_RED_REVERSE", PostingAction.RED_REVERSE));
	        }
	        return row;
	    }

    private void insertLines(String table, String billIdColumn, Object billId, String defaultSourceOrderNo,
                             List<PurchaseInLineRequest> lines, List<ProductSnapshotService.ProductSnapshot> products,
                             List<String> warehouses) {
        var lineNo = 1;
        for (var line : lines) {
            var product = products.get(lineNo - 1);
            var warehouseId = warehouses.get(lineNo - 1);
            var amounts = taxAmountCalculator.calculate(line.qty(), line.enteredPrice(), line.taxRate(), Boolean.TRUE.equals(line.taxIncluded()));
            var sourceOrderNo = validationService.optionalText(line.sourceOrderNo() == null || line.sourceOrderNo().isBlank() ? defaultSourceOrderNo : line.sourceOrderNo());
            Integer sourceLineNo = line.sourceLineNo();
            if (sourceLineNo == null && sourceOrderNo != null) {
                sourceLineNo = lineNo;
            }
            jdbcTemplate.update("INSERT INTO " + table + " (" + billIdColumn + ", line_no, source_order_no, source_line_no, product_id, product_code_snapshot, product_name_snapshot, product_spec_snapshot, warehouse_id, qty, unit_price, amount, tax_rate, tax_amount, price_tax_total, line_remark) VALUES (?::uuid, ?, ?, ?, ?::uuid, ?, ?, ?, ?::uuid, ?, ?, ?, ?, ?, ?, ?)",
                billId, lineNo, sourceOrderNo, sourceLineNo, product.id(), product.code(), product.name(), product.spec(), warehouseId, line.qty(), amounts.unitPrice(), amounts.amount(), amounts.taxRate(), amounts.taxAmount(), amounts.priceTaxTotal(), validationService.optionalText(line.lineRemark()));
            lineNo += 1;
        }
    }

    private String sourceOrderId(String sourceOrderNo) {
        if (sourceOrderNo == null || sourceOrderNo.isBlank()) {
            return null;
        }
        var rows = jdbcTemplate.queryForList("SELECT id::text AS id FROM purchase_order WHERE bill_no = ?", sourceOrderNo.trim());
        if (rows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "采购订单不存在");
        }
        return String.valueOf(rows.get(0).get("id"));
    }

    private List<Map<String, Object>> postingLines(String billNo) {
        return productSnapshotService.lockPostingLines(jdbcTemplate.queryForList("""
            SELECT pi.id::text AS "sourceBillId",
                   l.id::text AS "sourceBillLineId",
                   pi.bill_no AS "sourceBillNo",
                   pi.bill_date AS "sourceBillDate",
                   l.line_no AS "lineNo",
                   l.source_order_no AS "sourceOrderNo",
                   l.source_line_no AS "sourceLineNo",
                   p.code AS "productCode",
                   w.code AS "warehouseCode",
                   l.qty
            FROM purchase_in_line l
            JOIN md_product p ON p.id = l.product_id
            JOIN md_warehouse w ON w.id = l.warehouse_id
            JOIN purchase_in pi ON pi.id = l.bill_id
            WHERE pi.bill_no = ?
            ORDER BY l.product_id, l.warehouse_id, l.id
            """, billNo));
    }

    private PostingContext inventoryContext(
        Map<String, Object> line,
        BigDecimal qty,
        String txnType,
        PostingAction postingAction
    ) {
        return PostingContext.inventory(InventoryPostingCommand.document(
            String.valueOf(line.get("productCode")),
            String.valueOf(line.get("warehouseCode")),
            qty,
            txnType,
            "PURCHASE_IN",
            line.get("sourceBillId"),
            line.get("sourceBillLineId"),
            String.valueOf(line.get("sourceBillNo")),
            line.get("sourceBillDate"),
            postingAction
        ));
    }


	    private LocalDate toLocalDate(Object value) {
	        if (value instanceof LocalDate localDate) {
	            return localDate;
        }
        if (value instanceof java.sql.Date sqlDate) {
            return sqlDate.toLocalDate();
        }
	        return LocalDate.parse(String.valueOf(value));
	    }

	    private boolean isRedBill(Map<String, Object> row) {
	        var redSourceBillId = row.get("redSourceBillId");
	        return redSourceBillId != null && !String.valueOf(redSourceBillId).isBlank();
	    }

	    private BigDecimal positiveRedQty(Map<String, Object> line, String message) {
	        var qty = (BigDecimal) line.get("qty");
	        if (qty == null || qty.compareTo(BigDecimal.ZERO) >= 0) {
	            throw new ResponseStatusException(HttpStatus.CONFLICT, message);
	        }
	        return qty.abs();
	    }

        private void requirePositiveQty(BigDecimal qty, String message) {
            if (qty == null || qty.compareTo(BigDecimal.ZERO) <= 0) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, message);
            }
        }

	    private void validateRedSourceStillAudited(Object redSourceBillId, String billNo) {
	        var count = jdbcTemplate.queryForObject("""
	            SELECT COUNT(*)
	            FROM purchase_in
	            WHERE id = ?::uuid
	              AND status = 'AUDITED' AND red_source_bill_id IS NULL
                  AND NOT EXISTS (SELECT FROM purchase_in r WHERE r.red_source_bill_id=purchase_in.id
                                  AND r.status<>'VOID' AND r.bill_no<>?)
                """, Integer.class, redSourceBillId, billNo);
	        if (count == null || count == 0) {
	            throw new ResponseStatusException(HttpStatus.CONFLICT, "来源采购入库单未审核，不能审核红字单");
	        }
	    }

	    private void validateRedLinesMatchSource(String billNo, Object redSourceBillId) {
            snapshots.checkRed(KIND, billNo.trim(), redSourceBillId);
	        var counts = jdbcTemplate.queryForMap("""
	            SELECT
	                (SELECT COUNT(*) FROM purchase_in_line WHERE bill_id = ?::uuid) AS "sourceCount",
	                (
	                    SELECT COUNT(*)
	                    FROM purchase_in_line red_line
	                    JOIN purchase_in red ON red.id = red_line.bill_id
	                    WHERE red.bill_no = ?
	                ) AS "redCount"
	            """, redSourceBillId, billNo);
	        var sourceCount = Number.class.cast(counts.get("sourceCount")).longValue();
	        var redCount = Number.class.cast(counts.get("redCount")).longValue();
	        if (sourceCount != redCount) {
	            throw new ResponseStatusException(HttpStatus.CONFLICT, "采购入库红字单分录必须与来源单一致");
	        }
	        var invalidHeader = jdbcTemplate.queryForList("""
	            SELECT 1
	            FROM purchase_in red
	            JOIN purchase_in source ON source.id = red.red_source_bill_id
	            WHERE red.bill_no = ?
	              AND (
	                  red.supplier_id <> source.supplier_id
                  OR red.source_order_id IS DISTINCT FROM source.source_order_id
	                  OR red.total_amount <> -source.total_amount
	              )
	            """, billNo);
	        if (!invalidHeader.isEmpty()) {
	            throw new ResponseStatusException(HttpStatus.CONFLICT, "采购入库红字单表头必须与来源单反向金额一致");
	        }
	        var invalidLines = jdbcTemplate.queryForList("""
	            SELECT red_line.line_no
	            FROM purchase_in red
	            JOIN purchase_in_line red_line ON red_line.bill_id = red.id
                JOIN purchase_in blue ON blue.id=red.red_source_bill_id
	            LEFT JOIN purchase_in_line source_line
	              ON source_line.bill_id = red.red_source_bill_id
	             AND source_line.line_no = red_line.line_no
	            WHERE red.bill_no = ?
	              AND (
	                  source_line.line_no IS NULL
	                  OR (red.supplier_code_snapshot,red.supplier_name_snapshot,red_line.product_code_snapshot,
                      red_line.product_name_snapshot,red_line.product_spec_snapshot,red_line.product_unit_snapshot,
                      red_line.net_weight_snapshot,red_line.gross_weight_snapshot,red_line.warehouse_code_snapshot,
                      red_line.warehouse_name_snapshot,red_line.partner_mapping_id,red_line.partner_material_code,
                      red_line.partner_material_name,red_line.original_unit_price,red_line.tax_included,red_line.price_version)
                     IS DISTINCT FROM
                     (blue.supplier_code_snapshot,
                      blue.supplier_name_snapshot,
                      source_line.product_code_snapshot,source_line.product_name_snapshot,source_line.product_spec_snapshot,
                      source_line.product_unit_snapshot,source_line.net_weight_snapshot,source_line.gross_weight_snapshot,
                      source_line.warehouse_code_snapshot,source_line.warehouse_name_snapshot,source_line.partner_mapping_id,
                      source_line.partner_material_code,source_line.partner_material_name,source_line.original_unit_price,
                      source_line.tax_included,source_line.price_version)
                  OR red_line.product_id <> source_line.product_id
	                  OR red_line.warehouse_id <> source_line.warehouse_id
	                  OR COALESCE(red_line.source_order_no, '') <> COALESCE(source_line.source_order_no, '')
	                  OR COALESCE(red_line.source_line_no, -1) <> COALESCE(source_line.source_line_no, -1)
	                  OR red_line.qty <> -source_line.qty
	                  OR red_line.unit_price <> source_line.unit_price
	                  OR red_line.amount <> -source_line.amount
	                  OR red_line.tax_rate IS DISTINCT FROM source_line.tax_rate
	                  OR red_line.tax_amount <> -source_line.tax_amount
	                  OR red_line.price_tax_total <> -source_line.price_tax_total
	              )
	            """, billNo);
	        if (!invalidLines.isEmpty()) {
	            throw new ResponseStatusException(HttpStatus.CONFLICT, "采购入库红字单分录必须保持来源行反向数量和金额");
	        }
	    }

    private List<SourceLineQuantityDemand> sourceLineDemands(List<Map<String, Object>> lines) {
        return lines.stream()
            .filter(line -> line.get("sourceOrderNo") != null && line.get("sourceLineNo") != null)
            .map(line -> new SourceLineQuantityDemand(
                String.valueOf(line.get("sourceOrderNo")),
                line.get("sourceLineNo"),
                (BigDecimal) line.get("qty")
            ))
            .toList();
    }

    private String settlementCurrency(PurchaseInDraftRequest request) {
        var sourceBillNos = new LinkedHashSet<String>();
        if (request.sourceOrderNo() != null && !request.sourceOrderNo().isBlank()) {
            sourceBillNos.add(request.sourceOrderNo().trim());
        }
        request.lines().stream()
            .map(PurchaseInLineRequest::sourceOrderNo)
            .filter(value -> value != null && !value.isBlank())
            .map(String::trim)
            .forEach(sourceBillNos::add);
        if (sourceBillNos.isEmpty()) {
            return normalizeCurrency(request.currency());
        }
        TenantContext.requireTenant();
        var currencies = new LinkedHashSet<String>();
        var placeholders = String.join(",", java.util.Collections.nCopies(sourceBillNos.size(), "?"));
        var sourceRows = jdbcTemplate.queryForList(
            "SELECT id::text AS id, bill_no, currency, status FROM purchase_order WHERE bill_no IN ("
                + placeholders + ") ORDER BY id", sourceBillNos.toArray());
        if (sourceRows.size() != sourceBillNos.size()
            || sourceRows.stream().anyMatch(row -> !BillStatus.AUDITED.name().equals(row.get("status")))) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "采购入库来源采购订单不存在或未审核");
        }
        for (var row : sourceRows) currencies.add(String.valueOf(row.get("currency")));
        if (currencies.size() != 1) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "一张采购入库单不能混用不同币种的采购订单");
        }
        var inherited = currencies.getFirst();
        if (request.currency() != null && !inherited.equals(normalizeCurrency(request.currency()))) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "采购入库币种必须继承来源采购订单");
        }
        return inherited;
    }

    private String normalizeCurrency(String value) {
        if (value == null) {
            return "CNY";
        }
        if (value.isBlank()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "无来源采购入库请选择币种");
        }
        var currency = value.trim().toUpperCase(Locale.ROOT);
        return DocumentFxCalculator.currency(currency).name();
    }

    private void assertNoPurchaseReturns(String billNo) {
        var downstream = jdbcTemplate.queryForObject("""
            SELECT COUNT(*)::int
            FROM purchase_return_line line
            JOIN purchase_return header ON header.id = line.bill_id
            WHERE line.source_in_no = ?
              AND header.status <> 'VOID'
            """, Integer.class, billNo);
        if (downstream != null && downstream > 0) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "采购入库单已有采购退货下游，不能反审核");
        }
    }

    public record PurchaseInDraftRequest(
        String billNo,
        String sourceOrderNo,
        String supplierCode,
        String billDate,
        String department,
        String ownerName,
        @com.fasterxml.jackson.annotation.JsonAlias("currencyCode") String currency,
        String remark,
        List<PurchaseInLineRequest> lines,
        @JsonDeserialize(using=DecimalLiteral.class) BigDecimal exchangeRate,
        String fxStatus
    ) implements TradeSnapshots.Draft {
        public PurchaseInDraftRequest(String billNo, String sourceOrderNo, String supplierCode, String billDate, String department, String ownerName, String currency, String remark, List<PurchaseInLineRequest> lines) {
            this(billNo, sourceOrderNo, supplierCode, billDate, department, ownerName, currency, remark, lines, null, null);
        }

        public PurchaseInDraftRequest(String billNo, String sourceOrderNo, String supplierCode, String billDate, String department, String ownerName, String currency, List<PurchaseInLineRequest> lines) {
            this(billNo, sourceOrderNo, supplierCode, billDate, department, ownerName, currency, null, lines);
        }

        public PurchaseInDraftRequest(String billNo, String sourceOrderNo, String supplierCode, String billDate, String department, String ownerName, List<PurchaseInLineRequest> lines) {
            this(billNo, sourceOrderNo, supplierCode, billDate, department, ownerName, "CNY", null, lines);
        }

        public PurchaseInDraftRequest {
            if (lines == null || lines.isEmpty()) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "至少需要一条分录");
            }
        }
    }

    public record PurchaseInLineRequest(
        String productId,
        String productCode,
        String warehouseCode,
        String sourceOrderNo,
        Integer sourceLineNo,
        @JsonDeserialize(using=DecimalLiteral.class) BigDecimal qty,
        @JsonDeserialize(using=DecimalLiteral.class) BigDecimal unitPrice,
        @JsonDeserialize(using=DecimalLiteral.class) BigDecimal taxRate,
        String lineRemark,
        Boolean taxIncluded,
        @JsonDeserialize(using=DecimalLiteral.class) BigDecimal originalUnitPrice,
        @JsonDeserialize(using=TradeSnapshots.MappingId.class) java.util.UUID partnerMappingId,
        Long mappingVersion,
        Long priceVersion,
        String priceSource,
        String partnerMaterialCode,
        String partnerMaterialName,
        @com.fasterxml.jackson.annotation.JsonAlias("currency") String currencyCode,
        @JsonDeserialize(using=DecimalLiteral.class) BigDecimal exchangeRate,
        String fxStatus
    ) implements TradeSnapshots.Line {
        public PurchaseInLineRequest(String productId, String productCode, String warehouseCode, String sourceOrderNo, Integer sourceLineNo, BigDecimal qty, BigDecimal unitPrice, BigDecimal taxRate, String lineRemark) {
            this(productId, productCode, warehouseCode, sourceOrderNo, sourceLineNo, qty, unitPrice, taxRate, lineRemark, null, null, null, null, null, null, null, null, null, null, null);
        }

    }

    public record RedReverseRequest(String redBillNo, String billDate, String ownerName) {
    }
}
