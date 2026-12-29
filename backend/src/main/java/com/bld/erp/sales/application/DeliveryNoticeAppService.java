package com.bld.erp.sales.application;

import java.math.BigDecimal;
import com.bld.erp.shared.application.TradeSnapshots;
import com.bld.erp.shared.application.DocumentFxCalculator;
import com.fasterxml.jackson.databind.annotation.JsonDeserialize;
import com.bld.erp.masterdata.application.PartnerPriceWriter.DecimalLiteral;
import java.time.LocalDate;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;

import com.bld.erp.inventory.application.InventoryPostingCommand;
import com.bld.erp.inventory.application.InventoryPostingCommand.PostingAction;
import com.bld.erp.inventory.application.InventoryPostingService;
import com.bld.erp.shared.application.CustomerPo;
import com.bld.erp.shared.application.DocumentSourceProjection;
import com.bld.erp.shared.application.BillLifecycleService;
import com.bld.erp.shared.application.BillLifecycleService.BillLifecycleTarget;
import com.bld.erp.shared.application.LookupService;
import com.bld.erp.shared.application.NumberingService;
import com.bld.erp.shared.application.ProductSnapshotService;
import com.bld.erp.shared.application.ProductSnapshotService.Capability;
import com.bld.erp.shared.application.TaxAmountCalculator;
import com.bld.erp.shared.application.ValidationService;
import com.bld.erp.shared.domain.BillStatus;
import com.bld.erp.system.security.CurrentSessionService;
import org.springframework.http.HttpStatus;
import com.bld.erp.system.tenant.TenantContext;
import com.bld.erp.system.tenant.TenantJdbc;
import com.bld.erp.system.tenant.TenantTransactional;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

@Service
public class DeliveryNoticeAppService {
    @org.springframework.beans.factory.annotation.Autowired
    private com.bld.erp.shared.application.DocumentDateGuard dateGuard;

    private static final String BILL_TABLE = "delivery_notice";
    private static final BillLifecycleTarget LIFECYCLE_TARGET = new BillLifecycleTarget(BILL_TABLE, "delivery_notice_line", "bill_id", "SALES", "delivery_notice");
    private static final TradeSnapshots.Kind KIND = TradeSnapshots.Kind.DELIVERY_NOTICE;
    private final TradeSnapshots snapshots;
    private final TenantJdbc jdbcTemplate;
    private final SalesFulfillment fulfillment;
    private final LookupService lookupService;
    private final ValidationService validationService;
    private final BillLifecycleService lifecycleService;
    private final NumberingService numberingService;
    private final CurrentSessionService currentSessionService;
    private final TaxAmountCalculator taxAmountCalculator;
    private final InventoryPostingService inventoryPostingService;
    private final ProductSnapshotService productSnapshotService;

    public DeliveryNoticeAppService(
        TradeSnapshots snapshots, TenantJdbc jdbcTemplate,
        LookupService lookupService,
        ValidationService validationService,
        BillLifecycleService lifecycleService,
        NumberingService numberingService,
        CurrentSessionService currentSessionService,
        TaxAmountCalculator taxAmountCalculator,
        InventoryPostingService inventoryPostingService,
        ProductSnapshotService productSnapshotService
    ) {
        this.snapshots = snapshots;
        this.jdbcTemplate = jdbcTemplate;
        this.fulfillment = new SalesFulfillment(jdbcTemplate);
        this.lookupService = lookupService;
        this.validationService = validationService;
        this.lifecycleService = lifecycleService;
        this.numberingService = numberingService;
        this.currentSessionService = currentSessionService;
        this.taxAmountCalculator = taxAmountCalculator;
        this.inventoryPostingService = inventoryPostingService;
        this.productSnapshotService = productSnapshotService;
    }

    public Map<String, Object> detail(String billNo) {
        TenantContext.requireTenant();
        var billRows = jdbcTemplate.queryForList("""
            SELECT dn.id::text AS id,
                   dn.bill_no AS "billNo",
                   c.code AS "customerCode",
                   c.name AS customer,
                   to_char(dn.bill_date, 'YYYY-MM-DD') AS "billDate",
                   dn.department,
                   dn.status, dn.version,
                   dn.close_status AS "closeStatus",
                   dn.frozen_status AS "frozenStatus",
                   dn.total_amount AS "totalAmount",
                   dn.currency,
                   dn.owner_name AS "ownerName",
                   COALESCE(dn.created_by_name, dn.owner_name, '') AS "createdByName",
                   COALESCE(dn.remark, '') AS remark
            FROM delivery_notice dn
            JOIN md_customer c ON c.id = dn.customer_id
            WHERE dn.bill_no = ?
            """, billNo);
        if (billRows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "发货通知单不存在");
        }
        billRows.get(0).putAll(PackingService.state(jdbcTemplate, billNo.trim()));
        return snapshots.detail(KIND, billNo.trim(), Map.of("action", "DETAIL", "document", billRows.get(0), "lines", detailLines(billNo)));
    }

    @TenantTransactional
    public Map<String, Object> saveDraft(DeliveryNoticeDraftRequest request) {
        request.lines().forEach(line -> SalesFulfillment.exactQuantity(line.qty()));
        fulfillment.enter();
        var previous = snapshots.before(KIND, request);
        dateGuard.check("delivery_notice",request.billNo(),request.billDate());
        if (request.lines().size()>100) throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"单次最多选择100行");
        request.lines().forEach(line -> validationService.positive(line.qty(), "发货通知数量"));
        lifecycleService.requireDraftVersion("delivery_notice", request.billNo(), request.expectedVersion());
        var billNo = numberingService.assignBillNo("deliveryNotice", request.billNo());
        var customerId = lookupService.lookupEnabledId("md_customer", request.customerCode(), "客户");
        var totalAmount = request.lines().stream()
            .map(line -> taxAmountCalculator.calculate(line.qty(), line.enteredPrice(), line.taxRate(), Boolean.TRUE.equals(line.taxIncluded())).priceTaxTotal())
            .reduce(BigDecimal.ZERO, BigDecimal::add);
        var currency = inheritedCurrency(request);
        var bills = jdbcTemplate.queryForList("""
            INSERT INTO delivery_notice (bill_no, customer_id, bill_date, department, status, total_amount, currency, owner_name, remark, created_by, created_by_name)
            VALUES (?, ?::uuid, ?, ?, ?, ?, ?, ?, ?, ?::uuid, ?)
            ON CONFLICT (bill_no) DO UPDATE
            SET customer_id = EXCLUDED.customer_id,
                bill_date = EXCLUDED.bill_date,
                status = EXCLUDED.status,
                total_amount = EXCLUDED.total_amount,
                currency = EXCLUDED.currency,
                owner_name = EXCLUDED.owner_name,
                remark = EXCLUDED.remark,
                updated_at = now(),
                version = delivery_notice.version + 1
            WHERE delivery_notice.status = 'DRAFT' AND delivery_notice.version = ?
            RETURNING version, id::text AS id, bill_no AS "billNo", total_amount AS "totalAmount", currency
            """,
            billNo,
            customerId,
            LocalDate.parse(validationService.required(request.billDate(), "业务日期")),
            com.bld.erp.system.security.CurrentSessionService.tenantActorDepartment(),
            BillStatus.DRAFT.name(),
            totalAmount,
            currency,
            currentSessionService.currentDisplayName(),
            validationService.optionalText(request.remark()),
            currentSessionService.currentUserId(), currentSessionService.currentDisplayName(), request.expectedVersion()
        );
        if (bills.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "只有草稿发货通知单可以覆盖保存");
        }
        var bill = bills.getFirst();
        var billId = bill.get("id");
        jdbcTemplate.update("DELETE FROM delivery_notice_line WHERE bill_id = ?::uuid", billId);
        insertLines(billId, request.sourceOrderNo(), request.lines());
        var saved = snapshots.save(KIND, billNo, request, previous, bill);
        fulfillment.notice(billNo, false);
        return saved;
    }

    @TenantTransactional
    public Map<String, Object> audit(String rawBillNo, Long expectedVersion) {
        var billNo = rawBillNo.trim();
        fulfillment.enter();
        snapshots.known(KIND, billNo);
        productSnapshotService.requireForBill(LIFECYCLE_TARGET, billNo, Capability.SALE, Capability.INVENTORY);
        lifecycleService.guardPositiveLineQuantities(LIFECYCLE_TARGET, billNo, "发货通知数量必须大于 0");
        var row = lifecycleService.transitionVersioned(expectedVersion,
            BILL_TABLE,
            billNo,
            BillStatus.DRAFT,
            BillStatus.AUDITED,
            "id::text AS id, bill_no AS \"billNo\", status",
            "SALES",
            "AUDIT",
            "delivery_notice",
            "发货通知单不存在或已审核"
        );
        var lines = postingLines(billNo);
        fulfillment.notice(billNo, true);
        for (var line : lines) {
            inventoryPostingService.reserve(InventoryPostingCommand.document(
                String.valueOf(line.get("productCode")),
                String.valueOf(line.get("warehouseCode")),
                (BigDecimal) line.get("qty"),
                "DELIVERY_NOTICE_RESERVE",
                "DELIVERY_NOTICE",
                line.get("sourceBillId"),
                line.get("sourceBillLineId"),
                billNo,
                line.get("sourceBillDate"),
                PostingAction.RESERVE
            ));
        }
        return row;
    }

    @TenantTransactional
    public Map<String, Object> reverse(String billNo, Long expectedVersion) {
        fulfillment.enter();
        snapshots.lock();
        if (downstreamSalesOutCount(billNo) > 0) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "发货通知单已有下游销售出库，不能反审核");
        }
        var row = lifecycleService.transitionVersioned(expectedVersion,
            BILL_TABLE,
            billNo,
            BillStatus.AUDITED,
            BillStatus.DRAFT,
            "id::text AS id, bill_no AS \"billNo\", status",
            "SALES",
            "REVERSE",
            "delivery_notice",
            "发货通知单不存在或不能反审核"
        );
        fulfillment.reverseNotice(billNo);
        for (var line : postingLines(billNo)) {
            inventoryPostingService.releaseReservation(InventoryPostingCommand.document(
                String.valueOf(line.get("productCode")),
                String.valueOf(line.get("warehouseCode")),
                (BigDecimal) line.get("qty"),
                "DELIVERY_NOTICE_RESERVE_REVERSE",
                "DELIVERY_NOTICE",
                line.get("sourceBillId"),
                line.get("sourceBillLineId"),
                billNo,
                line.get("sourceBillDate"),
                PostingAction.RELEASE
            ));
        }
        return row;
    }

    public Map<String, Object> selectableLines(String customerCode) {
        TenantContext.requireTenant();
        var rows = jdbcTemplate.queryForList("""
            SELECT %s AS "customerPoNo",
                   dn.bill_no AS "billNo", dn.id AS "sourceNoticeId",dn.version AS "sourceVersion",
                   c.code AS "customerCode",
                   c.name AS customer,
                   to_char(dn.bill_date, 'YYYY-MM-DD') AS "billDate",
                   dn.department,
                   dn.owner_name AS "ownerName",
                   l.line_no AS "lineNo",
                   l.source_order_id AS "sourceOrderId", l.source_order_line_id AS "sourceOrderLineId",
                   l.id AS "noticeLineId",l.picking_qty AS "pickingQty",l.packed_qty AS "packedQty",
                   l.released_qty AS "releasedQty",l.carton_count AS "cartonCount",l.shipping_mark AS "shippingMark",
                   l.line_closed AS "lineClosed",l.short_close_mode AS "shortCloseMode",l.manual_released_qty AS "manualReleasedQty",
                   l.source_order_no AS "sourceOrderNo",
                   l.source_line_no AS "sourceLineNo",
                   l.product_id::text AS "productId",
                   COALESCE(l.product_code_snapshot, p.code) AS "productCode",
                   COALESCE(l.product_name_snapshot, p.name) AS "productName",
                   COALESCE(l.product_spec_snapshot, p.spec, '') AS spec,
                   COALESCE(l.product_unit_snapshot, p.unit, '') AS unit,
                   trim_scale(COALESCE(l.net_weight_snapshot, p.net_weight))::text AS "netWeight",
                   trim_scale(COALESCE(l.gross_weight_snapshot, p.gross_weight))::text AS "grossWeight",
                   w.code AS "warehouseCode",
                   l.qty AS "sourceQty",
                   COALESCE(out_qty.shipped_qty, 0) AS "shippedQty",
                   (l.picking_qty+l.packed_qty) AS "remainingQty",
                   l.currency_code AS "currencyCode", l.exchange_rate AS "exchangeRate", l.fx_status AS "fxStatus",
                   l.base_amount AS "baseAmount", l.base_net_amount AS "baseNetAmount", l.base_tax_amount AS "baseTaxAmount",
                   l.partner_mapping_id AS "partnerMappingId", l.partner_material_code AS "partnerMaterialCode",
                   l.partner_material_name AS "partnerMaterialName", l.tax_included AS "taxIncluded",
                   l.original_unit_price AS "originalUnitPrice", l.price_source AS "priceSource", l.price_version AS "priceVersion",
                   l.unit_price AS "unitPrice",
                   CASE WHEN l.tax_included THEN l.original_unit_price ELSE round(l.unit_price * (1 + COALESCE(l.tax_rate, 0) / 100), 6) END AS "taxInclusiveUnitPrice",
                   l.tax_rate AS "taxRate",
                   COALESCE(l.customer_material_code, '') AS "customerMaterialCode",
                   COALESCE(l.customer_order_no, '') AS "customerOrderNo",
                   COALESCE(l.line_remark, '') AS "lineRemark",
                   to_char(l.plan_delivery_date, 'YYYY-MM-DD') AS "planDeliveryDate",
                   COALESCE(b.qty_on_hand, 0) AS "stockOnHand",
                   COALESCE(b.qty_reserved, 0) AS "stockReserved",
                   COALESCE(b.qty_available, 0) AS "stockAvailable",
                   COALESCE(it.qty, 0) AS "stockInTransit"
            FROM delivery_notice dn
            JOIN md_customer c ON c.id = dn.customer_id
            JOIN delivery_notice_line l ON l.bill_id = dn.id
            JOIN md_product p ON p.id = l.product_id
            JOIN md_warehouse w ON w.id = l.warehouse_id
            LEFT JOIN inv_stock_balance b ON b.product_id = l.product_id AND b.warehouse_id = l.warehouse_id
            LEFT JOIN (
                SELECT pol.product_id, pol.warehouse_id,
                       SUM(GREATEST(0, pol.qty - pol.received_qty)) AS qty
                FROM purchase_order_line pol
                JOIN purchase_order po ON po.id = pol.order_id
                WHERE po.status = 'AUDITED'
                  AND pol.qty > pol.received_qty
                GROUP BY pol.product_id, pol.warehouse_id
            ) it ON it.product_id = l.product_id AND it.warehouse_id = l.warehouse_id
            LEFT JOIN (
                SELECT source_delivery_notice_no, source_delivery_line_no, SUM(qty) AS shipped_qty
                FROM sales_out_line sol
                JOIN sales_out so ON so.id = sol.bill_id
                WHERE so.status IN ('AUDITED','RED_REVERSED')
                GROUP BY source_delivery_notice_no, source_delivery_line_no
            ) out_qty ON out_qty.source_delivery_notice_no = dn.bill_no AND out_qty.source_delivery_line_no = l.line_no
            WHERE c.code = ?
              AND dn.status = 'AUDITED'
              AND dn.close_status='OPEN' AND dn.frozen_status='NORMAL' AND NOT l.line_closed AND l.line_frozen_status='NORMAL'
              AND (l.picking_qty+l.packed_qty) > 0
            ORDER BY dn.bill_date DESC, dn.bill_no DESC, l.line_no
            """.formatted(CustomerPo.NOTICE), customerCode == null ? "" : customerCode.trim());
        return Map.of("customerCode", customerCode == null ? "" : customerCode.trim(),
            "lines", DocumentSourceProjection.projectRows("delivery-notice-source-selector", rows));
    }

    @TenantTransactional
    public Map<String, Object> delete(String billNo, Long expectedVersion) {
        fulfillment.enter();
        snapshots.lock();
        return lifecycleService.deleteDraft(LIFECYCLE_TARGET, billNo, expectedVersion, "只有草稿发货通知单可以删除");
    }

    public Map<String, Object> stockSnapshot(String billNo) {
        TenantContext.requireTenant();
        return Map.of("billNo", billNo, "lines", stockRowsForBill(billNo));
    }

    private void insertLines(Object billId, String defaultSourceOrderNo, List<DeliveryNoticeLineRequest> lines) {
        var lineNo = 1;
        productSnapshotService.lockReferences(lines, line -> line.productId(), line -> line.productCode());
        for (var line : lines) {
            var product = productSnapshotService.resolveForReference(line.productId(), line.productCode(), "商品", Capability.SALE, Capability.INVENTORY);
            var warehouseId = lookupService.lookupEnabledId("md_warehouse", line.warehouseCode(), "仓库");
            var amounts = taxAmountCalculator.calculate(line.qty(), line.enteredPrice(), line.taxRate(), Boolean.TRUE.equals(line.taxIncluded()));
            var sourceOrderNo = validationService.optionalText(line.sourceOrderNo() == null || line.sourceOrderNo().isBlank() ? defaultSourceOrderNo : line.sourceOrderNo());
            var sourceLineNo = line.sourceLineNo();
            if (sourceOrderNo==null || sourceLineNo==null) throw new ResponseStatusException(HttpStatus.CONFLICT,"请选择来源订单行");
            if ((line.sourceOrderId()!=null || line.sourceOrderLineId()!=null || line.sourceVersion()!=null)
                    && jdbcTemplate.queryForList("""
                    SELECT 1 FROM sales_order o JOIN sales_order_line l ON l.order_id=o.id
                    WHERE o.bill_no=? AND l.line_no=? AND o.id=coalesce(?::uuid,o.id)
                      AND l.id=coalesce(?::uuid,l.id) AND o.version=coalesce(?::bigint,o.version)
                    """,sourceOrderNo,sourceLineNo,line.sourceOrderId(),line.sourceOrderLineId(),line.sourceVersion()).isEmpty())
                throw new ResponseStatusException(HttpStatus.CONFLICT,"来源订单行或版本已变化，请刷新");
            jdbcTemplate.update("""
                INSERT INTO delivery_notice_line (bill_id, line_no, source_order_no, source_line_no, product_id, product_code_snapshot, product_name_snapshot, product_spec_snapshot, warehouse_id, qty, unit_price, amount, tax_rate, tax_amount, price_tax_total, customer_material_code, customer_order_no, line_remark, plan_delivery_date)
                VALUES (?::uuid, ?, ?, ?, ?::uuid, ?, ?, ?, ?::uuid, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                billId,
                lineNo,
                sourceOrderNo,
                sourceLineNo,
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
            lineNo += 1;
        }
    }

    private List<Map<String, Object>> detailLines(String billNo) {
        var lines = jdbcTemplate.queryForList("""
            SELECT o.version AS "sourceVersion", dn.id::text AS "sourceBillId",
                   l.id::text AS "sourceBillLineId",
                   dn.bill_date AS "sourceBillDate",
                   l.line_no AS "lineNo",
                   l.source_order_id AS "sourceOrderId", l.source_order_line_id AS "sourceOrderLineId",
                   l.id AS "noticeLineId",l.picking_qty AS "pickingQty",l.packed_qty AS "packedQty",
                   l.released_qty AS "releasedQty",l.carton_count AS "cartonCount",l.shipping_mark AS "shippingMark",
                   l.line_closed AS "lineClosed",l.short_close_mode AS "shortCloseMode",l.manual_released_qty AS "manualReleasedQty",
                   l.source_order_no AS "sourceOrderNo",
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
                   COALESCE(out_qty.shipped_qty, 0) AS "shippedQty",
                   (l.picking_qty+l.packed_qty) AS "remainingQty",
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
                   to_char(l.plan_delivery_date, 'YYYY-MM-DD') AS "planDeliveryDate",
                   COALESCE(b.qty_on_hand, 0) AS "stockOnHand",
                   COALESCE(b.qty_reserved, 0) AS "stockReserved",
                   COALESCE(b.qty_available, 0) AS "stockAvailable",
                   COALESCE(it.qty, 0) AS "stockInTransit"
            FROM delivery_notice_line l
            LEFT JOIN sales_order o ON o.id = l.source_order_id
            JOIN md_product p ON p.id = l.product_id
            JOIN md_warehouse w ON w.id = l.warehouse_id
            JOIN delivery_notice dn ON dn.id = l.bill_id
            LEFT JOIN inv_stock_balance b ON b.product_id = l.product_id AND b.warehouse_id = l.warehouse_id
            LEFT JOIN (
                SELECT pol.product_id, pol.warehouse_id,
                       SUM(GREATEST(0, pol.qty - pol.received_qty)) AS qty
                FROM purchase_order_line pol
                JOIN purchase_order po ON po.id = pol.order_id
                WHERE po.status = 'AUDITED'
                  AND pol.qty > pol.received_qty
                GROUP BY pol.product_id, pol.warehouse_id
            ) it ON it.product_id = l.product_id AND it.warehouse_id = l.warehouse_id
            LEFT JOIN (
                SELECT source_delivery_notice_no, source_delivery_line_no, SUM(qty) AS shipped_qty
                FROM sales_out_line sol
                JOIN sales_out so ON so.id = sol.bill_id
                WHERE so.status IN ('AUDITED','RED_REVERSED')
                GROUP BY source_delivery_notice_no, source_delivery_line_no
            ) out_qty ON out_qty.source_delivery_notice_no = dn.bill_no AND out_qty.source_delivery_line_no = l.line_no
            WHERE dn.bill_no = ?
            ORDER BY l.line_no
            """, billNo);
        return mergeStock(lines, stockRowsForBill(billNo));
    }

    private List<Map<String, Object>> postingLines(String billNo) {
        return productSnapshotService.lockPostingLines(jdbcTemplate.queryForList("""
            SELECT dn.id::text AS "sourceBillId",
                   l.id::text AS "sourceBillLineId",
                   dn.bill_date AS "sourceBillDate",
                   l.line_no AS "lineNo",
                   l.source_order_id AS "sourceOrderId", l.source_order_line_id AS "sourceOrderLineId",
                   l.id AS "noticeLineId",l.picking_qty AS "pickingQty",l.packed_qty AS "packedQty",
                   l.released_qty AS "releasedQty",l.carton_count AS "cartonCount",l.shipping_mark AS "shippingMark",
                   l.line_closed AS "lineClosed",l.short_close_mode AS "shortCloseMode",l.manual_released_qty AS "manualReleasedQty",
                   l.source_order_no AS "sourceOrderNo",
                   l.source_line_no AS "sourceLineNo",
                   p.code AS "productCode",
                   w.code AS "warehouseCode",
                   l.qty
            FROM delivery_notice_line l
            JOIN md_product p ON p.id = l.product_id
            JOIN md_warehouse w ON w.id = l.warehouse_id
            JOIN delivery_notice dn ON dn.id = l.bill_id
            WHERE dn.bill_no = ?
            ORDER BY l.line_no
            """, billNo));
    }

    private List<Map<String, Object>> stockRowsForBill(String billNo) {
        return jdbcTemplate.queryForList("""
            SELECT l.line_no AS "lineNo",
                   COALESCE(b.qty_on_hand, 0) AS "stockOnHand",
                   COALESCE(b.qty_reserved, 0) AS "stockReserved",
                   COALESCE(b.qty_available, 0) AS "stockAvailable",
                   COALESCE(it.qty, 0) AS "stockInTransit"
            FROM delivery_notice_line l
            JOIN delivery_notice dn ON dn.id = l.bill_id
            LEFT JOIN inv_stock_balance b ON b.product_id = l.product_id AND b.warehouse_id = l.warehouse_id
            LEFT JOIN (
                SELECT pol.product_id, pol.warehouse_id,
                       SUM(GREATEST(0, pol.qty - pol.received_qty)) AS qty
                FROM purchase_order_line pol
                JOIN purchase_order po ON po.id = pol.order_id
                WHERE po.status = 'AUDITED'
                  AND pol.qty > pol.received_qty
                GROUP BY pol.product_id, pol.warehouse_id
            ) it ON it.product_id = l.product_id AND it.warehouse_id = l.warehouse_id
            WHERE dn.bill_no = ?
            ORDER BY l.line_no
            """, billNo);
    }

    private List<Map<String, Object>> mergeStock(List<Map<String, Object>> lines, List<Map<String, Object>> stocks) {
        var byLine = new HashMap<Object, Map<String, Object>>();
        stocks.forEach(row -> byLine.put(row.get("lineNo"), row));
        return lines.stream().<Map<String, Object>>map(line -> {
            var copy = new HashMap<String, Object>(line);
            var stock = byLine.get(line.get("lineNo"));
            if (stock != null) {
                copy.putAll(stock);
            }
            return copy;
        }).toList();
    }

    private long downstreamSalesOutCount(String billNo) {
        var value = jdbcTemplate.queryForObject("""
            SELECT COUNT(*)
            FROM sales_out_line sol
            JOIN sales_out so ON so.id = sol.bill_id
            WHERE sol.source_delivery_notice_no = ? AND so.status <> 'VOID'
            """, Long.class, billNo);
        return value == null ? 0 : value;
    }

    private LocalDate optionalDate(String value) {
        return value == null || value.isBlank() ? null : LocalDate.parse(value);
    }


    public record DeliveryNoticeDraftRequest(
        String billNo,
        String sourceOrderNo,
        String customerCode,
        String billDate,
        String department,
        String ownerName,
        String remark,
        @com.fasterxml.jackson.annotation.JsonAlias("currencyCode") String currency,
        List<DeliveryNoticeLineRequest> lines,
        @JsonDeserialize(using=DecimalLiteral.class) BigDecimal exchangeRate,
        String fxStatus,
        Long expectedVersion
    ) implements TradeSnapshots.Draft {
        public DeliveryNoticeDraftRequest(String billNo, String sourceOrderNo, String customerCode, String billDate, String department, String ownerName, String remark, String currency, List<DeliveryNoticeLineRequest> lines) {
            this(billNo, sourceOrderNo, customerCode, billDate, department, ownerName, remark, currency, lines, null, null, null);
        }

        public DeliveryNoticeDraftRequest(String billNo, String sourceOrderNo, String customerCode, String billDate, String department, String ownerName, String remark, List<DeliveryNoticeLineRequest> lines) {
            this(billNo, sourceOrderNo, customerCode, billDate, department, ownerName, remark, null, lines);
        }

        public DeliveryNoticeDraftRequest {
            if (lines == null || lines.isEmpty()) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "至少需要一条分录");
            }
        }
    }

    public record DeliveryNoticeLineRequest(
        String productId,
        String productCode,
        String warehouseCode,
        String sourceOrderNo,
        Integer sourceLineNo,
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
        String fxStatus, java.util.UUID sourceOrderId, java.util.UUID sourceOrderLineId, Long sourceVersion
    ) implements TradeSnapshots.Line {
        public DeliveryNoticeLineRequest(String productId, String productCode, String warehouseCode, String sourceOrderNo, Integer sourceLineNo, BigDecimal qty, BigDecimal unitPrice, BigDecimal taxRate, String customerMaterialCode, String customerOrderNo, String lineRemark, String planDeliveryDate) {
            this(productId, productCode, warehouseCode, sourceOrderNo, sourceLineNo, qty, unitPrice, taxRate, customerMaterialCode, customerOrderNo, lineRemark, planDeliveryDate, null, null, null, null, null, null, null, null, null, null, null, null, null, null);
        }

    }

    private String inheritedCurrency(DeliveryNoticeDraftRequest request) {
        var sourceBillNos = new LinkedHashSet<String>();
        if (request.sourceOrderNo() != null && !request.sourceOrderNo().isBlank()) {
            sourceBillNos.add(request.sourceOrderNo().trim());
        }
        request.lines().stream()
            .map(DeliveryNoticeLineRequest::sourceOrderNo)
            .filter(value -> value != null && !value.isBlank())
            .map(String::trim)
            .forEach(sourceBillNos::add);
        if (sourceBillNos.isEmpty()) {
            return normalizeCurrency(request.currency());
        }
        var currencies = new LinkedHashSet<String>();
        for (var sourceBillNo : sourceBillNos) {
            var rows = jdbcTemplate.queryForList(
                "SELECT currency FROM sales_order WHERE bill_no = ? AND status = ?",
                sourceBillNo,
                BillStatus.AUDITED.name()
            );
            if (rows.isEmpty()) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "发货通知来源销售订单不存在或未审核");
            }
            currencies.add(String.valueOf(rows.getFirst().get("currency")));
        }
        if (currencies.size() != 1) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "一张发货通知单不能混用不同币种的销售订单");
        }
        var inherited = currencies.getFirst();
        if (request.currency() != null) {
            var requested = request.currency().trim().toUpperCase(Locale.ROOT);
            DocumentFxCalculator.currency(requested);
            if (!inherited.equals(requested)) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "发货通知币种必须继承来源销售订单");
            }
        }
        return inherited;
    }

    private String normalizeCurrency(String value) {
        if (value == null) {
            return "CNY";
        }
        var currency = value.trim().toUpperCase(Locale.ROOT);
        return DocumentFxCalculator.currency(currency).name();
    }
}
