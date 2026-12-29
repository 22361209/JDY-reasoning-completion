package com.bld.erp.sales.application;

import com.fasterxml.jackson.databind.JsonNode;
import java.math.BigDecimal;
import com.bld.erp.shared.application.TradeSnapshots;
import com.bld.erp.shared.application.OperationLogCommand;
import com.bld.erp.shared.application.OperationLogService;
import com.bld.erp.shared.application.DocumentFxCalculator;
import com.fasterxml.jackson.databind.annotation.JsonDeserialize;
import com.bld.erp.masterdata.application.PartnerPriceWriter.DecimalLiteral;
import java.time.LocalDate;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

import org.springframework.http.HttpStatus;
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
import com.bld.erp.system.tenant.TenantContext;
import com.bld.erp.system.tenant.TenantJdbc;
import com.bld.erp.system.tenant.TenantTransactional;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

@Service
public class SalesOrderAppService {
    @org.springframework.beans.factory.annotation.Autowired
    private com.bld.erp.shared.application.DocumentDateGuard dateGuard;

    private static final String BILL_TABLE = "sales_order";
    private static final BillLifecycleTarget LIFECYCLE_TARGET = new BillLifecycleTarget(BILL_TABLE, "sales_order_line", "order_id", "SALES", "sales_order");

    private static final TradeSnapshots.Kind KIND = TradeSnapshots.Kind.SALES_ORDER;
    private final OperationLogService logs;
    private final TradeSnapshots snapshots;
    private final TenantJdbc jdbcTemplate;
    private final SalesFulfillment fulfillment;
    private final LookupService lookupService;
    private final ValidationService validationService;
    private final BillLifecycleService lifecycleService;
    private final NumberingService numberingService;
    private final CurrentSessionService currentSessionService;
    private final TaxAmountCalculator taxAmountCalculator;
    private final ProductSnapshotService productSnapshotService;

    public SalesOrderAppService(
        TradeSnapshots snapshots, TenantJdbc jdbcTemplate, OperationLogService logs,
        LookupService lookupService,
        ValidationService validationService,
        BillLifecycleService lifecycleService,
        NumberingService numberingService,
        CurrentSessionService currentSessionService,
        TaxAmountCalculator taxAmountCalculator,
        ProductSnapshotService productSnapshotService
    ) {
        this.snapshots = snapshots;
        this.logs = logs;
        this.jdbcTemplate = jdbcTemplate;
        this.fulfillment = new SalesFulfillment(jdbcTemplate);
        this.lookupService = lookupService;
        this.validationService = validationService;
        this.lifecycleService = lifecycleService;
        this.numberingService = numberingService;
        this.currentSessionService = currentSessionService;
        this.taxAmountCalculator = taxAmountCalculator;
        this.productSnapshotService = productSnapshotService;
    }

    @TenantTransactional
    public Map<String, Object> saveDraft(SalesOrderDraftRequest request) {
        request.lines().forEach(line -> SalesFulfillment.exactQuantity(line.qty()));
        if (validationService.optionalText(request.billNo()) != null
                && request.lines().stream().anyMatch(line -> line.customerPoNo() == PoField.MISSING))
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "请刷新页面，使用最新的行级客户订单号格式");
        var previous = snapshots.before(KIND, request);
        dateGuard.check("sales_order",request.billNo(),request.billDate());
        boolean creating = validationService.optionalText(request.billNo()) == null;
        var billNo = numberingService.assignBillNo("salesOrder", request.billNo());
        long expected = creating ? 0 : requireVersion(request.expectedVersion());
        List<String> previousPos = List.of();
        if (!creating) {
            var drafts = jdbcTemplate.queryForList(
                "SELECT version FROM sales_order WHERE bill_no = ? AND status = 'DRAFT' FOR UPDATE", billNo);
            if (drafts.isEmpty() || ((Number) drafts.getFirst().get("version")).longValue() != expected) throw staleDraft();
            previousPos = jdbcTemplate.queryForList("""
                SELECT l.customer_po_no FROM sales_order_line l JOIN sales_order o ON o.id=l.order_id
                WHERE o.bill_no=? ORDER BY l.line_no
                """, String.class, billNo);
            fulfillment.protectOrder(billNo);
            com.bld.erp.production.application.ProductionLinks.check(jdbcTemplate,"sales_order",billNo);
        }
        request.lines().forEach(line -> validationService.nonNegative(line.qty(), "销售订单数量"));
        var customerId = lookupService.lookupEnabledId("md_customer", request.customerCode(), "客户");
        var totalAmount = request.lines().stream()
            .map(line -> taxAmountCalculator.calculate(line.qty(), line.enteredPrice(), line.taxRate(), Boolean.TRUE.equals(line.taxIncluded())).priceTaxTotal())
            .reduce(BigDecimal.ZERO, BigDecimal::add);
        var ownerName = currentSessionService.currentDisplayName();
        var createdBy = currentSessionService.currentUserId();
        var currency = normalizeCurrency(request.currency());
        var date = LocalDate.parse(validationService.required(request.billDate(), "业务日期"));
        var remark = validationService.optionalText(request.remark());
        var linePos = request.lines().stream().map(line -> {
            var po = validationService.optionalText(line.customerPoNo());
            if (po != null && po.codePointCount(0, po.length()) > 100)
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "客户订单号不能超过100字");
            return po;
        }).toList();
        Map<String, Object> order;
        if (creating) {
            order = jdbcTemplate.queryForMap("""
                INSERT INTO sales_order (bill_no, customer_id, bill_date, department, status, total_amount, currency, owner_name, remark, created_by, created_by_name)
                VALUES (?, ?::uuid, ?, ?, 'DRAFT', ?, ?, ?, ?, ?::uuid, ?)
                RETURNING id::text AS id, bill_no AS "billNo", total_amount AS "totalAmount", currency, status, version
                """, billNo, customerId, date, com.bld.erp.system.security.CurrentSessionService.tenantActorDepartment(), totalAmount, currency, ownerName, remark, createdBy, currentSessionService.currentDisplayName());
        } else {
            var updated = jdbcTemplate.queryForList("""
                UPDATE sales_order
                SET customer_id = ?::uuid, bill_date = ?, total_amount = ?,
                    currency = ?, owner_name = ?, remark = ?, updated_at = now(), version = version + 1,
                    out_status = 'NOT_OUT', close_status = 'OPEN', close_mode = NULL,
                    close_reason = NULL, closed_by = NULL, closed_at = NULL,
                    frozen_status = 'NORMAL', frozen_reason = NULL, frozen_by = NULL, frozen_at = NULL
                WHERE bill_no = ? AND status = 'DRAFT' AND version = ?
                RETURNING id::text AS id, bill_no AS "billNo", total_amount AS "totalAmount", currency, status, version
                """, customerId, date, totalAmount, currency, ownerName, remark, billNo, expected);
            if (updated.isEmpty()) throw staleDraft();
            order = updated.getFirst();
            jdbcTemplate.update("DELETE FROM sales_order_line WHERE order_id = ?::uuid", order.get("id"));
        }
        var orderId = order.get("id");
        var lineNo = 1;
        productSnapshotService.lockReferences(request.lines(), line -> line.productId(), line -> line.productCode());
        for (var line : request.lines()) {
            var product = productSnapshotService.resolveForReference(line.productId(), line.productCode(), "商品", Capability.SALE);
            var warehouseId = lookupService.lookupEnabledId("md_warehouse", line.warehouseCode(), "仓库");
            var amounts = taxAmountCalculator.calculate(line.qty(), line.enteredPrice(), line.taxRate(), Boolean.TRUE.equals(line.taxIncluded()));
            jdbcTemplate.update("""
                INSERT INTO sales_order_line (order_id, line_no, source_order_no, source_line_no, product_id, product_code_snapshot, product_name_snapshot, product_spec_snapshot, warehouse_id, qty, unit_price, amount, tax_rate, tax_amount, price_tax_total, customer_material_code, customer_order_no, line_remark, plan_delivery_date, customer_po_no)
                VALUES (?::uuid, ?, ?, ?, ?::uuid, ?, ?, ?, ?::uuid, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                orderId,
                lineNo,
                validationService.optionalText(line.sourceOrderNo()),
                line.sourceLineNo(),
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
                optionalDate(line.planDeliveryDate()),
                linePos.get(lineNo - 1)
            );
            lineNo += 1;
        }
        requireActiveQuotes(billNo);
        var saved = snapshots.save(KIND, billNo, request, previous, order);
        if (!creating) {
            logs.logCurrent(OperationLogCommand.success("SALES", "UPDATE", BILL_TABLE,
                java.util.UUID.fromString(orderId.toString()), billNo, OperationLogCommand.ActorMode.CURRENT_USER, null,
                OperationLogCommand.state(OperationLogCommand.StateField.VERSION, expected, OperationLogCommand.StateField.LINE_CUSTOMER_PO_NOS, previousPos),
                OperationLogCommand.state(OperationLogCommand.StateField.VERSION, saved.get("version"), OperationLogCommand.StateField.LINE_CUSTOMER_PO_NOS, linePos), null));
        }
        return saved;
    }

    private void requireActiveQuotes(String no) {
        if (!jdbcTemplate.queryForList("""
            SELECT 1 FROM sales_order o JOIN sales_order_line l ON l.order_id=o.id
            LEFT JOIN sales_quote q ON q.bill_no=l.source_order_no AND q.customer_id=o.customer_id
            WHERE o.bill_no=? AND l.source_order_no IS NOT NULL
             AND (q.id IS NULL OR q.status<>'AUDITED' OR NOT q.enabled OR q.valid_until<CURRENT_DATE)
            """,no).isEmpty()) throw new ResponseStatusException(HttpStatus.CONFLICT,"来源报价已失效，请重新选源");
    }

    private static ResponseStatusException staleDraft() {
        return new ResponseStatusException(HttpStatus.CONFLICT, "销售订单状态或版本已变化，请重新打开核对后再保存。");
    }

    private static long requireVersion(JsonNode version) {
        if (version == null || !(version.isIntegralNumber() || version.isTextual())
                || !version.asText().matches("0|[1-9][0-9]{0,18}")) throw staleDraft();
        try {
            return Long.parseLong(version.asText());
        } catch (NumberFormatException overflow) {
            throw staleDraft();
        }
    }

    private void lockLifecycleVersion(String billNo, JsonNode expectedVersion) {
        var versions = jdbcTemplate.queryForList(
            "SELECT version FROM sales_order WHERE bill_no = ? FOR UPDATE", Long.class, billNo);
        if (versions.isEmpty() || requireVersion(expectedVersion) != versions.getFirst()) {
            throw staleDraft();
        }
    }

    @TenantTransactional
    public Map<String, Object> audit(String rawBillNo, JsonNode expectedVersion) {
        var billNo = rawBillNo.trim();
        snapshots.known(KIND, billNo);
        requireActiveQuotes(billNo);
        lockLifecycleVersion(billNo, expectedVersion);
        productSnapshotService.requireForBill(LIFECYCLE_TARGET, billNo, Capability.SALE);
        lifecycleService.guardPositiveLineQuantities(LIFECYCLE_TARGET, billNo, "销售订单数量必须大于 0");
        return lifecycleService.transition(
            BILL_TABLE,
            billNo,
            BillStatus.DRAFT,
            BillStatus.AUDITED,
            "id::text AS id, bill_no AS \"billNo\", status, version",
            "SALES",
            "AUDIT",
            "sales_order",
            "销售订单不存在或状态不允许操作"
        );
    }

    @TenantTransactional
    public Map<String, Object> reverse(String billNo, JsonNode expectedVersion) {
        snapshots.lock();
        lockLifecycleVersion(billNo, expectedVersion);
        fulfillment.protectOrder(billNo);
        com.bld.erp.production.application.ProductionLinks.check(jdbcTemplate,"sales_order",billNo);
        return lifecycleService.transition(
            BILL_TABLE,
            billNo,
            BillStatus.AUDITED,
            BillStatus.DRAFT,
            "id::text AS id, bill_no AS \"billNo\", status, version",
            "SALES",
            "REVERSE",
            "sales_order",
            "销售订单不存在或不能反审核"
        );
    }

    @TenantTransactional
    public Map<String, Object> delete(String billNo, Long expectedVersion) {
        snapshots.lock();
        fulfillment.protectOrder(billNo);
        jdbcTemplate.lockRows("SELECT id FROM sales_order WHERE bill_no=? FOR UPDATE",billNo.trim());
        var keys=jdbcTemplate.queryForList("""
            SELECT a.storage_key FROM sales_order_attachment a JOIN sales_order s ON s.id=a.order_id WHERE s.bill_no=?
            """,String.class,billNo.trim());
        var result=lifecycleService.deleteDraft(LIFECYCLE_TARGET, billNo, expectedVersion, "只有草稿销售订单可以删除");
        com.bld.erp.shared.application.PrivateAttachmentStore.removeAfterCommit(keys);
        return result;
    }

    public Map<String, Object> detail(String billNo) {
        return orderPayload(billNo, "DETAIL");
    }

    public Map<String, Object> export(String billNo) {
        return orderPayload(billNo, "EXPORT");
    }

    public Map<String, Object> print(String billNo) {
        return orderPayload(billNo, "PRINT");
    }

    public Map<String, Object> selectableLines(String customerCode) {
        TenantContext.requireTenant();
        var rows = jdbcTemplate.queryForList("""
            SELECT l.customer_po_no AS "customerPoNo",so.bill_no AS "billNo",so.version AS "sourceVersion",
                   c.code AS "customerCode",
                   c.name AS customer,
                   to_char(so.bill_date, 'YYYY-MM-DD') AS "billDate",
                   so.department,
                   so.currency,
                   so.owner_name AS "ownerName",
                   l.line_no AS "lineNo",
                   l.product_id::text AS "productId",
                   COALESCE(l.product_code_snapshot, p.code) AS "productCode",
                   COALESCE(l.product_name_snapshot, p.name) AS "productName",
                   COALESCE(l.product_spec_snapshot, p.spec, '') AS spec,
                   COALESCE(l.product_unit_snapshot, p.unit, '') AS unit,
                   trim_scale(COALESCE(l.net_weight_snapshot, p.net_weight))::text AS "netWeight",
                   trim_scale(COALESCE(l.gross_weight_snapshot, p.gross_weight))::text AS "grossWeight",
                   w.code AS "warehouseCode",
                   l.qty AS "sourceQty",
                   l.shipped_qty AS "shippedQty",l.id AS "sourceOrderLineId",l.order_id AS "sourceOrderId",
                   l.closed_short_qty AS "closedShortQty",l.line_closed AS "lineClosed",l.reship_qty AS "reshipQty",
                   GREATEST(0, l.qty+l.reship_qty-l.closed_short_qty-l.shipped_qty - COALESCE(notice.noticed_qty, 0)) AS "remainingQty",
                   GREATEST(0, l.qty+l.reship_qty-l.closed_short_qty-l.shipped_qty - COALESCE(notice.noticed_qty, 0)) AS "availableNoticeQty",
                   l.line_close_status AS "lineCloseStatus",
                   l.line_frozen_status AS "lineFrozenStatus",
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
            FROM sales_order so
            JOIN md_customer c ON c.id = so.customer_id
            JOIN sales_order_line l ON l.order_id = so.id
            JOIN md_product p ON p.id = l.product_id
            LEFT JOIN md_warehouse w ON w.id = l.warehouse_id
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
                SELECT source_order_no, source_line_no, SUM(dnl.picking_qty+dnl.packed_qty) AS noticed_qty
                FROM delivery_notice_line dnl
                JOIN delivery_notice dn ON dn.id = dnl.bill_id
                WHERE dn.status = 'AUDITED'
                GROUP BY source_order_no, source_line_no
            ) notice ON notice.source_order_no = so.bill_no AND notice.source_line_no = l.line_no
            WHERE c.code = ?
              AND so.status = ?
              AND so.close_status = 'OPEN'
              AND so.frozen_status = 'NORMAL'
              AND l.line_close_status = 'OPEN'
              AND l.line_frozen_status = 'NORMAL'
              AND GREATEST(0, l.qty+l.reship_qty-l.closed_short_qty-l.shipped_qty - COALESCE(notice.noticed_qty, 0)) > 0
            ORDER BY so.bill_date DESC, so.bill_no DESC, l.line_no
            """, customerCode == null ? "" : customerCode.trim(), BillStatus.AUDITED.name());
        return Map.of("customerCode", customerCode == null ? "" : customerCode.trim(),
            "lines", DocumentSourceProjection.projectRows("sales-order-source-selector", rows));
    }

    private Map<String, Object> orderPayload(String billNo, String action) {
        TenantContext.requireTenant();
        var orderRows = jdbcTemplate.queryForList("""
            SELECT so.id::text AS id,
                   so.bill_no AS "billNo",
                   c.code AS "customerCode",
                   c.name AS customer,
                   to_char(so.bill_date, 'YYYY-MM-DD') AS "billDate",
                   so.department,
                   so.status,
                   so.version,
                   so.close_status AS "closeStatus",
                   so.close_mode AS "closeMode",
                   so.frozen_status AS "frozenStatus",
                   so.total_amount AS "totalAmount",
                   so.currency,
                   so.owner_name AS "ownerName",
                   COALESCE(so.created_by_name, so.owner_name, '') AS "createdByName",
                   COALESCE(so.remark, '') AS remark
            FROM sales_order so
            JOIN md_customer c ON c.id = so.customer_id
            WHERE so.bill_no = ?
            """, billNo);
        if (orderRows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "销售订单不存在");
        }
        var lines = jdbcTemplate.queryForList("""
            SELECT l.line_no AS "lineNo",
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
                   l.shipped_qty AS "shippedQty",l.id AS "sourceOrderLineId",l.order_id AS "sourceOrderId",
                   l.closed_short_qty AS "closedShortQty",l.line_closed AS "lineClosed",l.reship_qty AS "reshipQty",
                   GREATEST(0, l.qty+l.reship_qty-l.closed_short_qty-l.shipped_qty) AS "remainingQty",
                   GREATEST(0, l.qty+l.reship_qty-l.closed_short_qty-l.shipped_qty - COALESCE(notice.noticed_qty, 0)) AS "availableNoticeQty",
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
            FROM sales_order_line l
            JOIN sales_order so ON so.id = l.order_id
            JOIN md_product p ON p.id = l.product_id
            LEFT JOIN md_warehouse w ON w.id = l.warehouse_id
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
                SELECT source_order_no, source_line_no, SUM(dnl.picking_qty+dnl.packed_qty) AS noticed_qty
                FROM delivery_notice_line dnl
                JOIN delivery_notice dn ON dn.id = dnl.bill_id
                WHERE dn.status = 'AUDITED'
                GROUP BY source_order_no, source_line_no
            ) notice ON notice.source_order_no = so.bill_no AND notice.source_line_no = l.line_no
            WHERE so.bill_no = ?
            ORDER BY l.line_no
            """, billNo);
        var sourceOrderId = String.valueOf(orderRows.get(0).get("id"));
        var downstream = downstreamSalesOutDocs(sourceOrderId).stream()
            .collect(java.util.stream.Collectors.groupingBy(doc -> doc.get("sourceLineNo")));
        var enrichedLines = lines.stream().map(line -> {
            var copy = new HashMap<String, Object>(line);
            copy.put("downstreamDocs", downstream.getOrDefault(line.get("lineNo"),List.of()));
            return copy;
        }).toList();
        return snapshots.detail(KIND, billNo.trim(), Map.of("action", action, "order", orderRows.get(0), "lines", enrichedLines));
    }

    private List<Map<String, Object>> downstreamSalesOutDocs(String sourceOrderId) {
        var docs = jdbcTemplate.queryForList("""
            SELECT dn.bill_no AS "billNo",
                   'deliveryNotice' AS type,
                   '发货通知单' AS "typeLabel",
                   dn.status,
                   to_char(dn.bill_date, 'YYYY-MM-DD') AS "billDate",
                   COALESCE(l.source_line_no, l.line_no) AS "sourceLineNo",
                   l.line_no AS "downstreamLineNo",
                   l.picking_qty+l.packed_qty AS qty, l.qty AS "noticeQty",
                   l.amount,
                   l.price_tax_total AS "priceTaxTotal"
            FROM delivery_notice_line l
            JOIN delivery_notice dn ON dn.id = l.bill_id
            JOIN sales_order src ON src.bill_no = l.source_order_no
            WHERE src.id = ?::uuid
              AND dn.status = ?
            ORDER BY dn.bill_date DESC, dn.bill_no DESC, l.line_no
            """, sourceOrderId, BillStatus.AUDITED.name());
        return docs.stream().<Map<String, Object>>map(doc -> {
            var copy = new HashMap<String, Object>(doc);
            copy.put("riskLevel", "HIGH");
            copy.put("reverseImpact", "反审核发货通知将释放预留库存，并恢复源销售订单第 "
                + doc.get("sourceLineNo") + " 行可通知数量 " + doc.get("qty") + "。");
            copy.put("redReverseImpact", "发货通知单不支持红冲；如已下推出库需先处理销售出库。");
            return copy;
        }).toList();
    }

    public record SalesOrderDraftRequest(
        String billNo,
        String customerCode,
        String billDate,
        String department,
        String ownerName,
        String remark,
        @com.fasterxml.jackson.annotation.JsonAlias("currencyCode") String currency,
        List<SalesOrderLineRequest> lines,
        JsonNode expectedVersion,
        @JsonDeserialize(using=DecimalLiteral.class) BigDecimal exchangeRate,
        String fxStatus
    ) implements TradeSnapshots.Draft {
        public SalesOrderDraftRequest(String billNo,
                String customerCode,
                String billDate,
                String department,
                String ownerName,
                String remark,
                String currency,
                List<SalesOrderLineRequest> lines,
                JsonNode expectedVersion) {
            this(billNo, customerCode, billDate, department, ownerName, remark, currency, lines, expectedVersion, null, null);
        }

        public SalesOrderDraftRequest(String billNo, String customerCode, String billDate, String department,
                                      String ownerName, String remark, String currency, List<SalesOrderLineRequest> lines) {
            this(billNo, customerCode, billDate, department, ownerName, remark, currency, lines, null);
        }

        public SalesOrderDraftRequest(
            String billNo,
            String customerCode,
            String billDate,
            String department,
            String ownerName,
            String remark,
            List<SalesOrderLineRequest> lines
        ) {
            this(billNo, customerCode, billDate, department, ownerName, remark, "CNY", lines);
        }

        @com.fasterxml.jackson.annotation.JsonAnySetter
        public void checkHeader(String key, Object value) {
            if ("customerPoNo".equals(key))
                throw new LegacyPoException();
        }

        public SalesOrderDraftRequest {
            if (lines == null || lines.isEmpty()) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "至少需要一条分录");
            }
        }
    }

    public static final class LegacyPoException extends IllegalArgumentException {
        public LegacyPoException() { super("请刷新页面，使用最新的行级客户订单号格式"); }
    }

    // Jackson calls getAbsentValue only for missing creator properties. Explicit JSON null clears the PO.
    public static final class PoField extends com.fasterxml.jackson.databind.JsonDeserializer<String> {
        private static final String MISSING = new String();
        @Override public String getAbsentValue(com.fasterxml.jackson.databind.DeserializationContext context) {
            return MISSING;
        }
        @Override public String deserialize(com.fasterxml.jackson.core.JsonParser parser,
                com.fasterxml.jackson.databind.DeserializationContext context) throws java.io.IOException {
            if(!parser.hasToken(com.fasterxml.jackson.core.JsonToken.VALUE_STRING)) throw new LegacyPoException();
            return parser.getText();
        }
    }

    public record SalesOrderLineRequest(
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
        String fxStatus,
        @com.fasterxml.jackson.databind.annotation.JsonDeserialize(using=PoField.class) String customerPoNo
    ) implements TradeSnapshots.Line {
        public SalesOrderLineRequest(String productId,
                String productCode,
                String warehouseCode,
                String sourceOrderNo,
                Integer sourceLineNo,
                BigDecimal qty,
                BigDecimal unitPrice,
                BigDecimal taxRate,
                String customerMaterialCode,
                String customerOrderNo,
                String lineRemark,
                String planDeliveryDate) {
            this(productId, productCode, warehouseCode, sourceOrderNo, sourceLineNo, qty, unitPrice, taxRate, customerMaterialCode, customerOrderNo, lineRemark, planDeliveryDate, null);
        }

        public SalesOrderLineRequest(String productId, String productCode, String warehouseCode, String sourceOrderNo,
                Integer sourceLineNo, BigDecimal qty, BigDecimal unitPrice, BigDecimal taxRate, String customerMaterialCode,
                String customerOrderNo, String lineRemark, String planDeliveryDate, String customerPoNo) {
            this(productId, productCode, warehouseCode, sourceOrderNo, sourceLineNo, qty, unitPrice, taxRate,
                customerMaterialCode, customerOrderNo, lineRemark, planDeliveryDate, null, null, null, null, null,
                null, null, null, null, null, null, customerPoNo);
        }

    }

    private LocalDate optionalDate(String value) {
        return value == null || value.isBlank() ? null : LocalDate.parse(value);
    }

    private String normalizeCurrency(String value) {
        if (value == null) {
            return "CNY";
        }
        if (value.isBlank()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "请选择币种");
        }
        var currency = value.trim().toUpperCase(Locale.ROOT);
        return DocumentFxCalculator.currency(currency).name();
    }

}
