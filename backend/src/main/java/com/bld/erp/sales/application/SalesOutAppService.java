package com.bld.erp.sales.application;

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

import com.bld.erp.inventory.application.InventoryPostingCommand;
import com.bld.erp.inventory.application.InventoryPostingCommand.PostingAction;
import com.bld.erp.inventory.application.InventoryPostingService;
import com.bld.erp.shared.application.BillLifecycleService;
import com.bld.erp.shared.application.BillLifecycleService.BillLifecycleTarget;
import com.bld.erp.shared.application.BillLifecycleService.VoidRequest;
import com.bld.erp.shared.application.ConversionService;
import com.bld.erp.shared.application.ConversionService.SourceExecutionSpec;
import com.bld.erp.shared.application.LookupService;
import com.bld.erp.shared.application.NumberingService;
import com.bld.erp.shared.application.OperationLogCommand;
import com.bld.erp.shared.application.OperationLogService;
import com.bld.erp.shared.application.PostingPipeline;
import com.bld.erp.shared.application.ProductSnapshotService;
import com.bld.erp.shared.application.ProductSnapshotService.Capability;
import com.bld.erp.shared.application.RedReverseGuardService;
import com.bld.erp.shared.application.TaxAmountCalculator;
import com.bld.erp.shared.application.ValidationService;
import com.bld.erp.shared.domain.BillStatus;
import com.bld.erp.system.security.CurrentSessionService;
import org.springframework.http.HttpStatus;
import com.bld.erp.system.tenant.TenantJdbc;
import com.bld.erp.system.tenant.TenantTransactional;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

@Service
public class SalesOutAppService {
    @org.springframework.beans.factory.annotation.Autowired
    private com.bld.erp.shared.application.DocumentDateGuard dateGuard;

    private static final String BILL_TABLE = "sales_out";
    private static final BillLifecycleTarget LIFECYCLE_TARGET = new BillLifecycleTarget(BILL_TABLE, "sales_out_line", "bill_id", "SALES", "sales_out");
    static final SourceExecutionSpec SALES_ORDER_OUT_SPEC = new SourceExecutionSpec(
        "sales_order",
        "sales_order_line",
        "order_id",
        "line_no",
        "shipped_qty",
        "qty",
        "out_status",
        "销售出库数量不能超过销售订单剩余可出数量"
    );
    private static final TradeSnapshots.Kind KIND = TradeSnapshots.Kind.SALES_OUT;
    private final TradeSnapshots snapshots;
    private final TenantJdbc jdbcTemplate;
    private final SalesFulfillment fulfillment;
    private final LookupService lookupService;
    private final ValidationService validationService;
    private final BillLifecycleService lifecycleService;
    private final PostingPipeline postingPipeline;
    private final ConversionService conversionService;
    private final OperationLogService operationLogService;
    private final NumberingService numberingService;
    private final CurrentSessionService currentSessionService;
    private final TaxAmountCalculator taxAmountCalculator;
    private final InventoryPostingService inventoryPostingService;
    private final ProductSnapshotService productSnapshotService;
    private final RedReverseGuardService redReverseGuardService;

    public SalesOutAppService(
        TradeSnapshots snapshots, TenantJdbc jdbcTemplate,
        LookupService lookupService,
        ValidationService validationService,
        BillLifecycleService lifecycleService,
        PostingPipeline postingPipeline,
        ConversionService conversionService,
        OperationLogService operationLogService,
        NumberingService numberingService,
        CurrentSessionService currentSessionService,
        TaxAmountCalculator taxAmountCalculator,
        InventoryPostingService inventoryPostingService,
        ProductSnapshotService productSnapshotService,
        RedReverseGuardService redReverseGuardService
    ) {
        this.snapshots = snapshots;
        this.jdbcTemplate = jdbcTemplate;
        this.fulfillment = new SalesFulfillment(jdbcTemplate);
        this.lookupService = lookupService;
        this.validationService = validationService;
        this.lifecycleService = lifecycleService;
        this.postingPipeline = postingPipeline;
        this.conversionService = conversionService;
        this.operationLogService = operationLogService;
        this.numberingService = numberingService;
        this.currentSessionService = currentSessionService;
        this.taxAmountCalculator = taxAmountCalculator;
        this.inventoryPostingService = inventoryPostingService;
        this.productSnapshotService = productSnapshotService;
        this.redReverseGuardService = redReverseGuardService;
    }

    public Map<String, Object> detail(String billNo) {
        var billRows = jdbcTemplate.queryForList("""
            SELECT so.id::text AS id, so.version,
                   so.bill_no AS "billNo",
                   NULL AS "sourceOrderNo",
                   c.code AS "customerCode",
                   c.name AS customer,
                   to_char(so.bill_date, 'YYYY-MM-DD') AS "billDate",
                   so.department,
                   so.status,
                   so.close_status AS "closeStatus",
                   so.frozen_status AS "frozenStatus",
                   so.total_amount AS "totalAmount",
                   so.currency,
                   so.owner_name AS "ownerName",
                   COALESCE(so.created_by_name, so.owner_name, '') AS "createdByName",
                   COALESCE(so.remark, '') AS remark,
	                   (
	                       SELECT red.bill_no
	                       FROM sales_out red
	                       WHERE red.red_source_bill_id = so.id
	                         AND red.status <> 'VOID'
	                       LIMIT 1
	                   ) AS "redReverseBillNo",
	                   (
	                       SELECT original.bill_no
	                       FROM sales_out original
	                       WHERE original.id = so.red_source_bill_id
	                       LIMIT 1
	                   ) AS "redSourceBillNo"
            FROM sales_out so
            JOIN md_customer c ON c.id = so.customer_id
            WHERE so.bill_no = ?
	            """, billNo);
        if (billRows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "销售出库单不存在");
        }
        var lines = jdbcTemplate.queryForList("""
            SELECT dn.version AS "sourceVersion", d.picking_qty AS "pickingQty", d.packed_qty AS "packedQty",
                   l.source_notice_id AS "sourceNoticeId",l.source_notice_line_id AS "sourceNoticeLineId",
                   l.urgent_direct_ship AS "urgentDirectShip",l.urgent_direct_qty AS "urgentDirectQty",
                   l.short_resolution AS "shortResolution",l.line_no AS "lineNo",
                   l.source_order_no AS "sourceOrderNo",
                   l.source_line_no AS "sourceLineNo",
                   l.source_delivery_notice_no AS "sourceDeliveryNoticeNo",
                   l.source_delivery_line_no AS "sourceDeliveryLineNo",
                   l.product_id::text AS "productId",
                   COALESCE(l.product_code_snapshot, p.code) AS "productCode",
                   COALESCE(l.product_name_snapshot, p.name) AS "productName",
                   COALESCE(l.product_spec_snapshot, p.spec, '') AS spec,
                   COALESCE(l.product_unit_snapshot, p.unit, '') AS unit,
                   trim_scale(COALESCE(l.net_weight_snapshot, p.net_weight))::text AS "netWeight",
                   trim_scale(COALESCE(l.gross_weight_snapshot, p.gross_weight))::text AS "grossWeight",
                   w.code AS "warehouseCode",
                   l.qty,
                   l.line_close_status AS "lineCloseStatus",
                   l.line_frozen_status AS "lineFrozenStatus",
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
                   COALESCE(l.customer_material_code, '') AS "customerMaterialCode",
                   COALESCE(l.customer_order_no, '') AS "customerOrderNo",
                   COALESCE(l.line_remark, '') AS "lineRemark",
                   to_char(l.plan_delivery_date, 'YYYY-MM-DD') AS "planDeliveryDate"
            FROM sales_out_line l
            LEFT JOIN delivery_notice_line d ON d.id = l.source_notice_line_id
            LEFT JOIN delivery_notice dn ON dn.id = d.bill_id
            JOIN md_product p ON p.id = l.product_id
            LEFT JOIN md_warehouse w ON w.id = l.warehouse_id
            JOIN sales_out so ON so.id = l.bill_id
            WHERE so.bill_no = ?
            ORDER BY l.line_no
            """, billNo);
        return snapshots.detail(KIND, billNo.trim(), Map.of("action", "DETAIL", "document", billRows.get(0), "lines", lines));
    }

    @TenantTransactional
    public Map<String, Object> saveDraft(SalesOutDraftRequest request) {
        request.lines().forEach(line -> SalesFulfillment.exactQuantity(line.qty()));
        fulfillment.enter();
        var previous = snapshots.before(KIND, request);
        dateGuard.check("sales_out",request.billNo(),request.billDate());
        if (request.lines().size()>100) throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"单次最多选择100行");
        request.lines().forEach(line -> requirePositiveQty(line.qty(), "销售出库数量必须大于 0"));
        if (request.billNo() != null && !request.billNo().isBlank() && request.expectedVersion() == null) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "缺少销售出库草稿版本，请刷新后重试");
        }
        var billNo = numberingService.assignBillNo("salesOut", request.billNo());
        redReverseGuardService.assertNotRedDraftForBillNo(BILL_TABLE, billNo, "销售出库单");
        if (request.expectedVersion() != null && jdbcTemplate.queryForList(
            "SELECT id FROM sales_out WHERE bill_no = ? AND version = ? FOR UPDATE",
            billNo, request.expectedVersion()).isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "销售出库草稿已变化或删除，请刷新");
        }
        var customerId = lookupService.lookupEnabledId("md_customer", request.customerCode(), "客户");
        var totalAmount = request.lines().stream()
            .map(line -> taxAmountCalculator.calculate(line.qty(), line.enteredPrice(), line.taxRate(), Boolean.TRUE.equals(line.taxIncluded())).priceTaxTotal())
            .reduce(BigDecimal.ZERO, BigDecimal::add);
        var ownerName = currentSessionService.currentDisplayName();
        var createdBy = currentSessionService.currentUserId();
        var sourceDeliveryNoticeId = sourceDeliveryNoticeId(request);
        var currency = inheritedCurrency(request);
        var bills = jdbcTemplate.queryForList("""
            INSERT INTO sales_out (bill_no, source_order_id, source_delivery_notice_id, customer_id, bill_date, department, status, total_amount, currency, owner_name, remark, created_by, created_by_name)
            VALUES (?, ?::uuid, ?::uuid, ?::uuid, ?, ?, ?, ?, ?, ?, ?, ?::uuid, ?)
            ON CONFLICT (bill_no) DO UPDATE
            SET source_order_id = EXCLUDED.source_order_id,
                source_delivery_notice_id = EXCLUDED.source_delivery_notice_id,
                customer_id = EXCLUDED.customer_id,
                bill_date = EXCLUDED.bill_date,
                status = EXCLUDED.status,
                total_amount = EXCLUDED.total_amount,
                currency = EXCLUDED.currency,
                owner_name = EXCLUDED.owner_name,
                remark = EXCLUDED.remark,
                updated_at = now(),
                version = sales_out.version + 1
            WHERE sales_out.status = 'DRAFT' AND sales_out.version = ?
            RETURNING id::text AS id, bill_no AS "billNo", total_amount AS "totalAmount", currency, version
            """,
            billNo,
            null,
            sourceDeliveryNoticeId,
            customerId,
            LocalDate.parse(validationService.required(request.billDate(), "业务日期")),
            com.bld.erp.system.security.CurrentSessionService.tenantActorDepartment(),
            BillStatus.DRAFT.name(),
            totalAmount,
            currency,
            ownerName,
            validationService.optionalText(request.remark()),
            createdBy, currentSessionService.currentDisplayName(), request.expectedVersion()
        );
        if (bills.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "销售出库草稿版本或状态已变化，请刷新后重试");
        }
        var bill = bills.getFirst();
        var billId = bill.get("id");
        jdbcTemplate.update("DELETE FROM sales_out_line WHERE bill_id = ?::uuid", billId);
        insertLines(billId, request.sourceOrderNo(), request.lines());
        var saved = snapshots.save(KIND, billNo, request, previous, bill);
        fulfillment.bindOut(billNo);
        return saved;
    }

    @TenantTransactional
    public Map<String, Object> audit(String rawBillNo, Long expectedVersion) {
        var billNo = rawBillNo.trim();
        fulfillment.enter();
        snapshots.known(KIND, billNo);
        var row = lifecycleService.transitionVersioned(expectedVersion,
            BILL_TABLE,
            billNo,
            BillStatus.DRAFT,
            BillStatus.AUDITED,
	            "id::text AS id, bill_no AS \"billNo\", source_order_id::text AS \"sourceOrderId\", red_source_bill_id::text AS \"redSourceBillId\", customer_id::text AS \"customerId\", bill_date AS \"billDate\", total_amount AS \"totalAmount\", currency, status",
            "SALES",
            "AUDIT",
            "sales_out",
            "销售出库单不存在或已审核"
	        );
	        if (isRedBill(row)) {
	            return auditRedBill(row, billNo);
	        }
	        productSnapshotService.requireForBill(LIFECYCLE_TARGET, billNo, Capability.SALE, Capability.INVENTORY);
	        var lines = postingLines(billNo);
        fulfillment.ship(billNo, false, false, lines);
        var direct=jdbcTemplate.queryForObject("""
            SELECT coalesce(sum(urgent_direct_qty),0) FROM sales_out_line WHERE bill_id=?::uuid
            """,BigDecimal.class,row.get("id"));
        if (direct.signum()>0) {
            operationLogService.logCurrent(OperationLogCommand.success("SALES","URGENT_DIRECT_SHIP","sales_out",
                UUID.fromString(row.get("id").toString()),billNo,Map.of(),
                OperationLogCommand.state(OperationLogCommand.StateField.QUANTITY,direct)));
        }
        for (var line : lines) {
            var sourceOrderId = sourceOrderIdFromLine(line);
            if (sourceOrderId != null) {
                conversionService.increaseExecutedQuantity(
                    SALES_ORDER_OUT_SPEC,
                    sourceOrderId,
                    line.get("sourceLineNo"),
                    (BigDecimal) line.get("qty")
                );
            }
        }
        refreshSalesSourceStatuses(lines);
        for (var line : lines) {
            inventoryPostingService.shipReserved(InventoryPostingCommand.document(
                String.valueOf(line.get("productCode")),
                String.valueOf(line.get("warehouseCode")),
                (BigDecimal) line.get("qty"),
                "SALES_OUT",
                "SALES_OUT",
                line.get("sourceBillId"),
                line.get("sourceBillLineId"),
                billNo,
                line.get("sourceBillDate"),
                PostingAction.AUDIT
            ));
        }
        return row;
    }

    @TenantTransactional
    public Map<String, Object> reverse(String billNo, Long expectedVersion) {
        fulfillment.enter();
        snapshots.lock();
        var lockedSource = lockSourceHeader(billNo, "销售出库单不存在或不能反审核");
        if (!BillStatus.AUDITED.name().equals(String.valueOf(lockedSource.get("status")))) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "销售出库单不存在或不能反审核");
        }
        assertNoNonVoidSalesReturn(lockedSource.get("id"), "反审核");
        redReverseGuardService.assertNoNonVoidRedBillForBillNo(BILL_TABLE, billNo, "销售出库单", "反审核");
        var row = lifecycleService.transitionVersioned(expectedVersion,
            BILL_TABLE,
            billNo,
            BillStatus.AUDITED,
            BillStatus.DRAFT,
	            "id::text AS id, bill_no AS \"billNo\", source_order_id::text AS \"sourceOrderId\", red_source_bill_id::text AS \"redSourceBillId\", customer_id::text AS \"customerId\", bill_date AS \"billDate\", total_amount AS \"totalAmount\", currency, status",
            "SALES",
            "REVERSE",
            "sales_out",
            "销售出库单不存在或不能反审核"
	        );
	        if (isRedBill(row)) {
	            return reverseRedBill(row, billNo);
	        }
        var lines = postingLines(billNo);
        fulfillment.ship(billNo, true, false, lines);
        for (var line : lines) {
            postCorrection(line, InventoryPostingCommand.document(
                String.valueOf(line.get("productCode")),
                String.valueOf(line.get("warehouseCode")),
                (BigDecimal) line.get("qty"),
                "SALES_OUT_REVERSE",
                "SALES_OUT",
                line.get("sourceBillId"),
                line.get("sourceBillLineId"),
                billNo,
                line.get("sourceBillDate"),
                PostingAction.REVERSE
            ));
        }
        for (var line : lines) {
            var sourceOrderId = sourceOrderIdFromLine(line);
            if (sourceOrderId != null) {
                conversionService.decreaseExecutedQuantity(
                    SALES_ORDER_OUT_SPEC,
                    sourceOrderId,
                    line.get("sourceLineNo"),
                    (BigDecimal) line.get("qty")
                );
            }
        }
        refreshSalesSourceStatuses(lines);
        return row;
    }

    public Map<String, Object> voidBill(String billNo, VoidRequest request) {
        return lifecycleService.voidBill(LIFECYCLE_TARGET, billNo, request, () -> {
            fulfillment.enter();
            snapshots.lock();
        });
    }

    @TenantTransactional
    public Map<String, Object> delete(String billNo, Long expectedVersion) {
        fulfillment.enter();
        snapshots.lock();
        return lifecycleService.deleteDraft(LIFECYCLE_TARGET, billNo, expectedVersion, "只有草稿销售出库单可以删除");
    }

    @TenantTransactional
    public Map<String, Object> redReverse(String rawBillNo, RedReverseRequest request) {
        if (request!=null) dateGuard.check("sales_out",null,request.billDate());
        var billNo = rawBillNo.trim();
        fulfillment.enter();
        snapshots.known(KIND, billNo);
        var sourceRows = jdbcTemplate.queryForList("""
            SELECT id::text AS id,
                   source_order_id::text AS "sourceOrderId",
                   customer_id::text AS "customerId",
                   department,
                   total_amount,
                   currency,
                   owner_name AS "ownerName",
                   status
            FROM sales_out
            WHERE bill_no = ?
            FOR UPDATE
            """, billNo);
        if (sourceRows.isEmpty() || !BillStatus.AUDITED.name().equals(String.valueOf(sourceRows.get(0).get("status")))) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "只有已审核销售出库单可以红冲");
        }
        assertNoNonVoidSalesReturn(sourceRows.get(0).get("id"), "红冲");
        redReverseGuardService.assertNoNonVoidRedBill(BILL_TABLE, sourceRows.get(0).get("id"), "销售出库单");
        var redBillNo = numberingService.nextBillNo("salesOut");
        var source = sourceRows.get(0);
        var redBill = jdbcTemplate.queryForMap("""
            INSERT INTO sales_out (bill_no, source_order_id, red_source_bill_id, customer_id, bill_date, department, status, total_amount, currency, owner_name, created_by, created_by_name)
            VALUES (?, ?::uuid, ?::uuid, ?::uuid, ?, ?, ?, ?, ?, ?, ?::uuid, ?)
            RETURNING id::text AS id, bill_no AS "billNo", status, total_amount AS "totalAmount", currency
            """,
            redBillNo,
            source.get("sourceOrderId"),
            source.get("id"),
            source.get("customerId"),
            LocalDate.parse(validationService.required(request.billDate(), "红冲日期")),
            com.bld.erp.system.security.CurrentSessionService.tenantActorDepartment(),
	            BillStatus.DRAFT.name(),
	            ((BigDecimal) source.get("total_amount")).negate(),
	            source.get("currency"),
	            currentSessionService.currentDisplayName(),
                currentSessionService.currentUserId(), currentSessionService.currentDisplayName()
	        );
	        var lines = redSourceLines(billNo);
	        for (var line : lines) {
            var qty = (BigDecimal) line.get("qty");
            jdbcTemplate.update("""
                INSERT INTO sales_out_line (bill_id, line_no, source_order_no, source_line_no, source_delivery_notice_no, source_delivery_line_no, product_id, product_code_snapshot, product_name_snapshot, product_spec_snapshot, warehouse_id, qty, unit_price, amount, tax_rate, tax_amount, price_tax_total, customer_material_code, customer_order_no, line_remark, plan_delivery_date)
                VALUES (?::uuid, ?, ?, ?, ?, ?, ?::uuid, ?, ?, ?, ?::uuid, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                redBill.get("id"),
                line.get("lineNo"),
                line.get("sourceOrderNo"),
                line.get("sourceLineNo"),
                line.get("sourceDeliveryNoticeNo"),
                line.get("sourceDeliveryLineNo"),
                line.get("productId"),
                line.get("productCode"),
                line.get("productName"),
                line.get("spec"),
                line.get("warehouseId"),
                qty.negate(),
                line.get("unitPrice"),
                ((BigDecimal) line.get("amount")).negate(),
                line.get("taxRate"),
                ((BigDecimal) line.get("taxAmount")).negate(),
                ((BigDecimal) line.get("priceTaxTotal")).negate(),
                line.get("customerMaterialCode"),
                line.get("customerOrderNo"),
                line.get("lineRemark"),
	                line.get("planDeliveryDate")
	            );
	        }
	        operationLogService.logCurrent(OperationLogCommand.success(
	            "SALES", "CREATE_RED_DRAFT", "sales_out",
	            UUID.fromString(String.valueOf(redBill.get("id"))), redBillNo, Map.of(),
	            OperationLogCommand.state(OperationLogCommand.StateField.STATUS, String.valueOf(redBill.get("status")))
	        ));
	        jdbcTemplate.update("""
                UPDATE sales_out_line r SET source_notice_id=b.source_notice_id,source_notice_line_id=b.source_notice_line_id,
                  urgent_direct_ship=b.urgent_direct_ship,urgent_direct_qty=b.urgent_direct_qty,short_resolution=b.short_resolution,
                  released_picking=b.released_picking,released_packed=b.released_packed
                FROM sales_out_line b WHERE r.bill_id=?::uuid AND b.bill_id=?::uuid AND r.line_no=b.line_no
                """,redBill.get("id"),source.get("id"));
            return snapshots.red(KIND, billNo, redBillNo, redBill);
	    }

	    private Map<String, Object> auditRedBill(Map<String, Object> row, String billNo) {
	        validateRedSourceStillAudited(row.get("redSourceBillId"));
	        validateRedLinesMatchSource(billNo, row.get("redSourceBillId"));
        var lines = postingLines(billNo);
        fulfillment.ship(billNo, true, true, lines);
	        for (var line : lines) {
	            var qty = positiveRedQty(line, "销售出库红字单分录数量必须为负数");
	            postCorrection(line, InventoryPostingCommand.document(
	                String.valueOf(line.get("productCode")),
	                String.valueOf(line.get("warehouseCode")),
	                qty,
	                "SALES_OUT_RED",
	                "SALES_OUT",
	                line.get("sourceBillId"),
	                line.get("sourceBillLineId"),
	                billNo,
	                line.get("sourceBillDate"),
	                PostingAction.RED_AUDIT
	            ));
	            var sourceOrderId = sourceOrderIdFromLine(line);
	            if (sourceOrderId != null) {
	                conversionService.decreaseExecutedQuantity(
	                    SALES_ORDER_OUT_SPEC,
	                    sourceOrderId,
	                    line.get("sourceLineNo"),
	                    qty
	                );
	            }
	        }
	        refreshSalesSourceStatuses(lines);
	        operationLogService.logCurrent(OperationLogCommand.success(
	            "SALES", "RED_REVERSE", "sales_out",
	            UUID.fromString(String.valueOf(row.get("id"))), billNo,
	            OperationLogCommand.state(OperationLogCommand.StateField.STATUS, BillStatus.DRAFT.name()),
	            OperationLogCommand.state(OperationLogCommand.StateField.STATUS, String.valueOf(row.get("status")))
	        ));
	        return row;
	    }

	    private Map<String, Object> reverseRedBill(Map<String, Object> row, String billNo) {
        var lines = postingLines(billNo);
        fulfillment.ship(billNo, false, true, lines);
	        for (var line : lines) {
	            var qty = positiveRedQty(line, "销售出库红字单分录数量必须为负数");
	            postCorrection(line, InventoryPostingCommand.document(
	                String.valueOf(line.get("productCode")),
	                String.valueOf(line.get("warehouseCode")),
	                Boolean.TRUE.equals(line.get("legacy_direct")) ? qty.negate() : qty,
	                "SALES_OUT_RED_REVERSE",
	                "SALES_OUT",
	                line.get("sourceBillId"),
	                line.get("sourceBillLineId"),
	                billNo,
	                line.get("sourceBillDate"),
	                PostingAction.RED_REVERSE
	            ));
	            var sourceOrderId = sourceOrderIdFromLine(line);
	            if (sourceOrderId != null) {
	                conversionService.increaseExecutedQuantity(
	                    SALES_ORDER_OUT_SPEC,
	                    sourceOrderId,
	                    line.get("sourceLineNo"),
	                    qty
	                );
	            }
	        }
	        refreshSalesSourceStatuses(lines);
	        return row;
	    }

    private void insertLines(Object billId, String defaultSourceOrderNo, List<SalesOutLineRequest> lines) {
        var lineNo = 1;
        productSnapshotService.lockReferences(lines, line -> line.productId(), line -> line.productCode());
        for (var line : lines) {
            var product = productSnapshotService.resolveForReference(line.productId(), line.productCode(), "商品", Capability.SALE, Capability.INVENTORY);
            var warehouseId = lookupService.lookupEnabledId("md_warehouse", line.warehouseCode(), "仓库");
            var amounts = taxAmountCalculator.calculate(line.qty(), line.enteredPrice(), line.taxRate(), Boolean.TRUE.equals(line.taxIncluded()));
            var sourceDeliveryNo = validationService.optionalText(line.sourceDeliveryNoticeNo() == null || line.sourceDeliveryNoticeNo().isBlank() ? line.sourceOrderNo() : line.sourceDeliveryNoticeNo());
            var sourceDeliveryLineNo = line.sourceDeliveryLineNo() == null ? line.sourceLineNo() : line.sourceDeliveryLineNo();
            if (sourceDeliveryNo == null || sourceDeliveryLineNo == null) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "销售出库只能由已审核发货通知单下推生成");
            }
            var source = sourceFromDeliveryNotice(sourceDeliveryNo, sourceDeliveryLineNo);
            var sourceOrderNo = source.get("sourceOrderNo") == null ? null : String.valueOf(source.get("sourceOrderNo"));
            Integer sourceLineNo = (Integer) source.get("sourceLineNo");
            if (sourceLineNo == null || sourceOrderNo == null
                || line.sourceNoticeId()!=null && !line.sourceNoticeId().equals(source.get("sourceNoticeId"))
                || line.sourceNoticeLineId()!=null && !line.sourceNoticeLineId().equals(source.get("sourceNoticeLineId"))
                || line.sourceVersion()!=null && !line.sourceVersion().equals(source.get("version"))
                || line.sourceDeliveryNoticeNo()!=null && line.sourceOrderNo()!=null && !line.sourceOrderNo().isBlank()
                   && !sourceOrderNo.equals(line.sourceOrderNo().trim())
                || line.sourceDeliveryLineNo()!=null && line.sourceLineNo()!=null && !sourceLineNo.equals(line.sourceLineNo()))
                throw new ResponseStatusException(HttpStatus.CONFLICT,"来源通知或订单行不匹配，请刷新");
            jdbcTemplate.update("""
                INSERT INTO sales_out_line (bill_id, line_no, source_order_no, source_line_no, source_delivery_notice_no, source_delivery_line_no, product_id, product_code_snapshot, product_name_snapshot, product_spec_snapshot, warehouse_id, qty, unit_price, amount, tax_rate, tax_amount, price_tax_total, customer_material_code, customer_order_no, line_remark, plan_delivery_date)
                VALUES (?::uuid, ?, ?, ?, ?, ?, ?::uuid, ?, ?, ?, ?::uuid, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                billId,
                lineNo,
                sourceOrderNo,
                sourceLineNo,
                sourceDeliveryNo,
                sourceDeliveryLineNo,
                product.id(),
                product.code(),
                product.name(),
                product.spec(),
                warehouseId,
                line.qty(),
                amounts.unitPrice(),
                amounts.amount(),
                amounts.taxRate(),
                amounts.taxAmount(),
                amounts.priceTaxTotal(),
                validationService.optionalText(line.customerMaterialCode()),
                validationService.optionalText(line.customerOrderNo()),
                validationService.optionalText(line.lineRemark()),
                optionalDate(line.planDeliveryDate())
            );
            jdbcTemplate.update("UPDATE sales_out_line SET urgent_direct_ship=?,short_resolution=? WHERE bill_id=?::uuid AND line_no=?",
                Boolean.TRUE.equals(line.urgentDirectShip()),line.shortResolution()==null?null:line.shortResolution().name(),billId,lineNo);
            lineNo += 1;
        }
    }

    private void postCorrection(Map<String,Object> line,InventoryPostingCommand command) {
        if (Boolean.TRUE.equals(line.get("legacy_direct"))) inventoryPostingService.post(command);
        else if (command.postingAction()==PostingAction.RED_REVERSE) inventoryPostingService.shipReserved(command);
        else inventoryPostingService.reverseShipReserved(command);
    }

    private List<Map<String, Object>> postingLines(String billNo) {
        return productSnapshotService.lockPostingLines(jdbcTemplate.queryForList("""
            SELECT so.id::text AS "sourceBillId", COALESCE(d.source_order_id,o.id)::text AS "sourceOrderId",
                   so.source_order_id AS "headerOrderId",l.legacy_direct,l.product_id,l.warehouse_id,
                   l.id::text AS "sourceBillLineId",
                   so.bill_date AS "sourceBillDate",
                   l.line_no AS "lineNo",
                   l.source_order_no AS "sourceOrderNo",
                   l.source_line_no AS "sourceLineNo",
                   l.source_delivery_notice_no AS "sourceDeliveryNoticeNo",
                   l.source_delivery_line_no AS "sourceDeliveryLineNo",
                   p.code AS "productCode",
                   COALESCE(l.product_name_snapshot, p.name) AS "productName",
                   COALESCE(l.product_spec_snapshot, p.spec, '') AS spec,
                   COALESCE(l.product_unit_snapshot, p.unit, '') AS unit,
                   trim_scale(COALESCE(l.net_weight_snapshot, p.net_weight))::text AS "netWeight",
                   trim_scale(COALESCE(l.gross_weight_snapshot, p.gross_weight))::text AS "grossWeight",
                   w.code AS "warehouseCode",
                   l.qty
            FROM sales_out_line l
            JOIN md_product p ON p.id = l.product_id
            JOIN md_warehouse w ON w.id = l.warehouse_id
            LEFT JOIN delivery_notice_line d ON d.id=l.source_notice_line_id AND d.bill_id=l.source_notice_id
            LEFT JOIN sales_order o ON l.legacy_direct AND o.bill_no=l.source_order_no
            JOIN sales_out so ON so.id = l.bill_id
            WHERE so.bill_no = ?
            ORDER BY l.line_no
            """, billNo));
    }

    private Map<String, Object> lockSourceHeader(String billNo, String conflictMessage) {
        var rows = jdbcTemplate.queryForList("""
            SELECT id::text AS id, status
            FROM sales_out
            WHERE bill_no = ?
            FOR UPDATE
            """, billNo);
        if (rows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, conflictMessage);
        }
        return rows.getFirst();
    }

    private void assertNoNonVoidSalesReturn(Object sourceBillId, String actionLabel) {
        var count = jdbcTemplate.queryForObject("""
            SELECT COUNT(*)
            FROM sales_return return_bill
            JOIN sales_return_line return_line ON return_line.bill_id = return_bill.id
            JOIN sales_out_line source_line ON source_line.id = return_line.source_out_line_id
            WHERE source_line.bill_id = ?::uuid
              AND return_bill.status <> 'VOID'
            """, Long.class, sourceBillId);
        if (count != null && count > 0) {
            throw new ResponseStatusException(
                HttpStatus.CONFLICT,
                "销售出库单已关联非作废销售退货单，不能" + actionLabel
            );
        }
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

	    private void validateRedSourceStillAudited(Object redSourceBillId) {
	        var count = jdbcTemplate.queryForObject("""
	            SELECT COUNT(*)
	            FROM sales_out
	            WHERE id = ?::uuid
	              AND status = 'AUDITED'
	            """, Integer.class, redSourceBillId);
	        if (count == null || count == 0) {
	            throw new ResponseStatusException(HttpStatus.CONFLICT, "来源销售出库单未审核，不能审核红字单");
	        }
	    }

	    private void validateRedLinesMatchSource(String billNo, Object redSourceBillId) {
            snapshots.checkRed(KIND, billNo.trim(), redSourceBillId);
	        var counts = jdbcTemplate.queryForMap("""
	            SELECT
	                (SELECT COUNT(*) FROM sales_out_line WHERE bill_id = ?::uuid) AS "sourceCount",
	                (
	                    SELECT COUNT(*)
	                    FROM sales_out_line red_line
	                    JOIN sales_out red ON red.id = red_line.bill_id
	                    WHERE red.bill_no = ?
	                ) AS "redCount"
	            """, redSourceBillId, billNo);
	        var sourceCount = Number.class.cast(counts.get("sourceCount")).longValue();
	        var redCount = Number.class.cast(counts.get("redCount")).longValue();
	        if (sourceCount != redCount) {
	            throw new ResponseStatusException(HttpStatus.CONFLICT, "销售出库红字单分录必须与来源单一致");
	        }
	        var invalidHeader = jdbcTemplate.queryForList("""
	            SELECT 1
	            FROM sales_out red
	            JOIN sales_out source ON source.id = red.red_source_bill_id
	            WHERE red.bill_no = ?
	              AND (
	                  red.customer_id <> source.customer_id
	                  OR red.total_amount <> -source.total_amount
	              )
	            """, billNo);
	        if (!invalidHeader.isEmpty()) {
	            throw new ResponseStatusException(HttpStatus.CONFLICT, "销售出库红字单表头必须与来源单反向金额一致");
	        }
	        var invalidLines = jdbcTemplate.queryForList("""
	            SELECT red_line.line_no
	            FROM sales_out red
	            JOIN sales_out_line red_line ON red_line.bill_id = red.id
	            LEFT JOIN sales_out_line source_line
	              ON source_line.bill_id = red.red_source_bill_id
	             AND source_line.line_no = red_line.line_no
	            WHERE red.bill_no = ?
	              AND (
	                  source_line.line_no IS NULL
	                  OR red_line.product_id <> source_line.product_id
	                  OR red_line.warehouse_id <> source_line.warehouse_id
	                  OR COALESCE(red_line.source_order_no, '') <> COALESCE(source_line.source_order_no, '')
	                  OR COALESCE(red_line.source_line_no, -1) <> COALESCE(source_line.source_line_no, -1)
	                  OR COALESCE(red_line.source_delivery_notice_no, '') <> COALESCE(source_line.source_delivery_notice_no, '')
	                  OR COALESCE(red_line.source_delivery_line_no, -1) <> COALESCE(source_line.source_delivery_line_no, -1)
	                  OR red_line.qty <> -source_line.qty
	                  OR red_line.unit_price <> source_line.unit_price
	                  OR red_line.amount <> -source_line.amount
	                  OR COALESCE(red_line.tax_rate, 0) <> COALESCE(source_line.tax_rate, 0)
	                  OR red_line.tax_amount <> -source_line.tax_amount
	                  OR red_line.price_tax_total <> -source_line.price_tax_total
	              )
	            """, billNo);
	        if (!invalidLines.isEmpty()) {
	            throw new ResponseStatusException(HttpStatus.CONFLICT, "销售出库红字单分录必须保持来源行反向数量和金额");
	        }
	    }

	    private List<Map<String, Object>> redSourceLines(String billNo) {
        return jdbcTemplate.queryForList("""
            SELECT l.source_notice_id AS "sourceNoticeId",l.source_notice_line_id AS "sourceNoticeLineId",
                   l.urgent_direct_ship AS "urgentDirectShip",l.urgent_direct_qty AS "urgentDirectQty",
                   l.short_resolution AS "shortResolution",l.line_no AS "lineNo",
                   l.source_order_no AS "sourceOrderNo",
                   l.source_line_no AS "sourceLineNo",
                   l.source_delivery_notice_no AS "sourceDeliveryNoticeNo",
                   l.source_delivery_line_no AS "sourceDeliveryLineNo",
                   COALESCE(l.product_code_snapshot, p.code) AS "productCode",
                   COALESCE(l.product_name_snapshot, p.name) AS "productName",
                   COALESCE(l.product_spec_snapshot, p.spec, '') AS spec,
                   COALESCE(l.product_unit_snapshot, p.unit, '') AS unit,
                   trim_scale(COALESCE(l.net_weight_snapshot, p.net_weight))::text AS "netWeight",
                   trim_scale(COALESCE(l.gross_weight_snapshot, p.gross_weight))::text AS "grossWeight",
                   w.code AS "warehouseCode",
                   l.product_id::text AS "productId",
                   l.warehouse_id::text AS "warehouseId",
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
                   COALESCE(l.customer_material_code, '') AS "customerMaterialCode",
                   COALESCE(l.customer_order_no, '') AS "customerOrderNo",
                   COALESCE(l.line_remark, '') AS "lineRemark",
                   l.plan_delivery_date AS "planDeliveryDate"
            FROM sales_out_line l
            JOIN md_product p ON p.id = l.product_id
            JOIN md_warehouse w ON w.id = l.warehouse_id
            JOIN sales_out so ON so.id = l.bill_id
            WHERE so.bill_no = ?
            ORDER BY l.line_no
            """, billNo);
    }

    public record SalesOutDraftRequest(
        String billNo,
        String sourceOrderNo,
        String customerCode,
        String billDate,
        String department,
        String ownerName,
        String remark,
        @com.fasterxml.jackson.annotation.JsonAlias("currencyCode") String currency,
        List<SalesOutLineRequest> lines,
        Long expectedVersion,
        @JsonDeserialize(using=DecimalLiteral.class) BigDecimal exchangeRate,
        String fxStatus
    ) implements TradeSnapshots.Draft {
        public SalesOutDraftRequest(String billNo, String sourceOrderNo, String customerCode, String billDate, String department, String ownerName, String remark, String currency, List<SalesOutLineRequest> lines, Long expectedVersion) {
            this(billNo, sourceOrderNo, customerCode, billDate, department, ownerName, remark, currency, lines, expectedVersion, null, null);
        }

        public SalesOutDraftRequest(String billNo, String sourceOrderNo, String customerCode, String billDate, String department, String ownerName, String remark, List<SalesOutLineRequest> lines) {
            this(billNo, sourceOrderNo, customerCode, billDate, department, ownerName, remark, null, lines, null);
        }

        public SalesOutDraftRequest {
            if (lines == null || lines.isEmpty()) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "至少需要一条分录");
            }
        }
    }

    private String sourceOrderIdFromLine(Map<String,Object> line) {
        return (String)line.get("sourceOrderId");
    }

    private void refreshSalesSourceStatuses(List<Map<String, Object>> lines) {
        lines.stream()
            .map(this::sourceOrderIdFromLine)
            .filter(id -> id != null && !id.isBlank())
            .distinct()
            .forEach(id -> conversionService.refreshSourceStatus(SALES_ORDER_OUT_SPEC, id));
    }

    private String sourceDeliveryNoticeId(SalesOutDraftRequest request) {
        var notices = request.lines().stream()
            .map(line -> line.sourceDeliveryNoticeNo() == null || line.sourceDeliveryNoticeNo().isBlank() ? line.sourceOrderNo() : line.sourceDeliveryNoticeNo())
            .filter(value -> value != null && !value.isBlank())
            .distinct()
            .toList();
        if (notices.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "销售出库必须来自发货通知单");
        }
        if (notices.size() != 1) {
            return null;
        }
        var rows = jdbcTemplate.queryForList("SELECT id::text AS id FROM delivery_notice WHERE bill_no = ? AND status = ?", notices.get(0), BillStatus.AUDITED.name());
        if (rows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "销售出库来源发货通知单不存在或未审核");
        }
        return String.valueOf(rows.get(0).get("id"));
    }

    private String inheritedCurrency(SalesOutDraftRequest request) {
        var noticeBillNos = new LinkedHashSet<String>();
        request.lines().stream()
            .map(line -> line.sourceDeliveryNoticeNo() == null || line.sourceDeliveryNoticeNo().isBlank()
                ? line.sourceOrderNo()
                : line.sourceDeliveryNoticeNo())
            .filter(value -> value != null && !value.isBlank())
            .map(String::trim)
            .forEach(noticeBillNos::add);
        if (noticeBillNos.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "销售出库必须来自已审核发货通知单");
        }
        var currencies = new LinkedHashSet<String>();
        for (var noticeBillNo : noticeBillNos) {
            var rows = jdbcTemplate.queryForList(
                "SELECT currency FROM delivery_notice WHERE bill_no = ? AND status = ?",
                noticeBillNo,
                BillStatus.AUDITED.name()
            );
            if (rows.isEmpty()) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "销售出库来源发货通知单不存在或未审核");
            }
            currencies.add(String.valueOf(rows.getFirst().get("currency")));
        }
        if (currencies.size() != 1) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "一张销售出库单不能混用不同币种的发货通知单");
        }
        var inherited = currencies.getFirst();
        if (request.currency() != null) {
            var requested = request.currency().trim().toUpperCase(Locale.ROOT);
            DocumentFxCalculator.currency(requested);
            if (!inherited.equals(requested)) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "销售出库币种必须继承直接来源发货通知单");
            }
        }
        return inherited;
    }

    private Map<String, Object> sourceFromDeliveryNotice(String billNo, Integer lineNo) {
        var rows = jdbcTemplate.queryForList("""
            SELECT dnl.source_order_no AS "sourceOrderNo",dnl.source_line_no AS "sourceLineNo",
                   dnl.id AS "sourceNoticeLineId",dn.id AS "sourceNoticeId",dn.version
            FROM delivery_notice_line dnl JOIN delivery_notice dn ON dn.id=dnl.bill_id
            WHERE dnl.line_no=? AND dn.bill_no = ? AND dn.status = ?
            """, lineNo, billNo, BillStatus.AUDITED.name());
        if (rows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "销售出库来源发货通知单不存在或未审核");
        }
        return rows.get(0);
    }

    public record SalesOutLineRequest(
        String productId,
        String productCode,
        String warehouseCode,
        String sourceOrderNo,
        Integer sourceLineNo,
        String sourceDeliveryNoticeNo,
        Integer sourceDeliveryLineNo,
        @JsonDeserialize(using=DecimalLiteral.class) BigDecimal qty,
        @JsonDeserialize(using=DecimalLiteral.class) BigDecimal unitPrice,
        @JsonDeserialize(using=DecimalLiteral.class) BigDecimal taxRate,
        String customerMaterialCode,
        String customerOrderNo,
        String lineRemark,
        String planDeliveryDate,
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
        String fxStatus, Boolean urgentDirectShip, com.bld.erp.sales.lean3doc.ShortShipAndReturnPolicy.Fork shortResolution,
        java.util.UUID sourceNoticeId, @com.fasterxml.jackson.annotation.JsonAlias("noticeLineId") java.util.UUID sourceNoticeLineId, Long sourceVersion
    ) implements TradeSnapshots.Line {
        public SalesOutLineRequest(String productId, String productCode, String warehouseCode, String sourceOrderNo, Integer sourceLineNo, String sourceDeliveryNoticeNo, Integer sourceDeliveryLineNo, BigDecimal qty, BigDecimal unitPrice, BigDecimal taxRate, String customerMaterialCode, String customerOrderNo, String lineRemark, String planDeliveryDate, Boolean urgentDirectShip, com.bld.erp.sales.lean3doc.ShortShipAndReturnPolicy.Fork shortResolution) {
            this(productId, productCode, warehouseCode, sourceOrderNo, sourceLineNo, sourceDeliveryNoticeNo, sourceDeliveryLineNo, qty, unitPrice, taxRate, customerMaterialCode, customerOrderNo, lineRemark, planDeliveryDate, null, null, null, null, null, null, null, null, null, null, null, urgentDirectShip, shortResolution, null, null, null);
        }

    }

    public record RedReverseRequest(String redBillNo, String billDate, String ownerName) {
    }

    private LocalDate optionalDate(String value) {
        return value == null || value.isBlank() ? null : LocalDate.parse(value);
    }
}
