package com.bld.erp.purchase.application;

import java.math.BigDecimal;
import com.bld.erp.shared.application.OperationLogCommand;
import com.bld.erp.shared.application.OperationLogService;
import static com.bld.erp.shared.application.OperationLogCommand.StateField.*;
import com.bld.erp.shared.application.StockSnapshotQueryService;
import com.bld.erp.shared.application.TradeSnapshots;
import com.bld.erp.shared.application.DocumentFxCalculator;
import com.fasterxml.jackson.databind.annotation.JsonDeserialize;
import com.bld.erp.masterdata.application.PartnerPriceWriter.DecimalLiteral;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import com.bld.erp.shared.application.PurchaseOrderPlanSource;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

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
import com.bld.erp.system.tenant.TenantContext;
import com.bld.erp.system.security.CurrentSessionService;
import com.bld.erp.system.tenant.TenantJdbc;
import com.bld.erp.system.tenant.TenantTransactional;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

@Service
public class PurchaseOrderAppService {
    @org.springframework.beans.factory.annotation.Autowired
    private com.bld.erp.shared.application.DocumentDateGuard dateGuard;

    private static final String BILL_TABLE = "purchase_order";
    private static final BillLifecycleTarget LIFECYCLE_TARGET = new BillLifecycleTarget(BILL_TABLE, "purchase_order_line", "order_id", "PURCHASE", "purchase_order");

    private static final TradeSnapshots.Kind KIND = TradeSnapshots.Kind.PURCHASE_ORDER;
    private final CurrentSessionService currentSessionService;
    private final OperationLogService logs;
    private final StockSnapshotQueryService stocks;
    private final TradeSnapshots snapshots;
    private final TenantJdbc jdbcTemplate;
    private final LookupService lookupService;
    private final ValidationService validationService;
    private final BillLifecycleService lifecycleService;
    private final NumberingService numberingService;
    private final TaxAmountCalculator taxAmountCalculator;
    private final ProductSnapshotService productSnapshotService;

    public PurchaseOrderAppService(
        StockSnapshotQueryService stocks, CurrentSessionService currentSessionService,
        OperationLogService logs, TradeSnapshots snapshots, TenantJdbc jdbcTemplate,
        LookupService lookupService,
        ValidationService validationService,
        BillLifecycleService lifecycleService,
        NumberingService numberingService,
        TaxAmountCalculator taxAmountCalculator,
        ProductSnapshotService productSnapshotService
    ) {
        this.currentSessionService = currentSessionService;
        this.logs = logs;
        this.stocks = stocks;
        this.snapshots = snapshots;
        this.jdbcTemplate = jdbcTemplate;
        this.lookupService = lookupService;
        this.validationService = validationService;
        this.lifecycleService = lifecycleService;
        this.numberingService = numberingService;
        this.taxAmountCalculator = taxAmountCalculator;
        this.productSnapshotService = productSnapshotService;
    }

    public Map<String, Object> detail(String billNo) {
        TenantContext.requireTenant();
        var orderRows = jdbcTemplate.queryForList("""
            SELECT po.id::text AS id,
                   po.bill_no AS "billNo",
                   s.code AS "supplierCode",
                   s.name AS supplier,
                   to_char(po.bill_date, 'YYYY-MM-DD') AS "billDate",
                   po.department,
                   po.status,
                   po.close_status AS "closeStatus",
                   po.frozen_status AS "frozenStatus",
                   po.in_status AS "inStatus",
                   po.total_amount AS "totalAmount",
                   po.currency,
                   po.owner_name AS "ownerName",
                   COALESCE(po.remark, '') AS remark
            FROM purchase_order po
            JOIN md_supplier s ON s.id = po.supplier_id
            WHERE po.bill_no = ?
            """, billNo);
        if (orderRows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "采购订单不存在");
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
                   l.qty,
                   q.effective_received_qty AS "receivedQty",
                   q.remaining_qty AS "remainingQty", q.over_received_qty AS "overReceivedQty",
                   q.receivable_with_tolerance AS "receivableWithTolerance",
                   trim_scale(q.gross_received_qty)::text AS "grossReceivedQty",
                   trim_scale(q.total_returned_qty)::text AS "returnedQty",
                   trim_scale(q.net_received_qty)::text AS "netReceivedQty",
                   trim_scale(q.pending_review_qty)::text AS "pendingReviewQty",
                   l.line_close_status AS "lineCloseStatus",
                   l.line_frozen_status AS "lineFrozenStatus",
                   COALESCE(l.supplier_material_code, '') AS "supplierMaterialCode",
                   COALESCE(l.source_requisition_no, '') AS "sourceOrderNo",
                   (SELECT src.version FROM purchase_requisition src WHERE src.bill_no=l.source_requisition_no) AS "sourceVersion",
                   l.source_requisition_line_no AS "sourceLineNo", l.source_requisition_line_id::text AS "sourceRequisitionLineId",
                   COALESCE(l.source_purchase_plan_id::text, '') AS "sourcePurchasePlanId",
                   COALESCE(l.source_purchase_plan_line_id::text, '') AS "sourcePurchasePlanLineId",
                   COALESCE(l.source_purchase_plan_no, '') AS "sourcePurchasePlanNo",
                   l.source_purchase_plan_line_no AS "sourcePurchasePlanLineNo",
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
                   COALESCE(l.line_remark, '') AS "lineRemark",
                   to_char(l.plan_delivery_date, 'YYYY-MM-DD') AS "planDeliveryDate"
            FROM purchase_order_line l
            JOIN md_product p ON p.id = l.product_id
            LEFT JOIN md_warehouse w ON w.id = l.warehouse_id
            JOIN purchase_order po ON po.id = l.order_id
            JOIN (%s) q ON q.order_line_id = l.id
            WHERE po.bill_no = ?
            ORDER BY l.line_no
            """.formatted(PurchaseOrderExecutionQuery.receiptSources()), billNo);
        stocks.attach(lines);
        var sourceOrderId = String.valueOf(orderRows.get(0).get("id"));
        var enrichedLines = lines.stream().map(line -> {
            var copy = new HashMap<String, Object>(line);
            copy.put("downstreamDocs", downstreamPurchaseInDocs(sourceOrderId, line.get("lineNo")));
            return copy;
        }).toList();
        return snapshots.detail(KIND, billNo.trim(), Map.of("action", "DETAIL", "document", orderRows.get(0), "lines", enrichedLines));
    }

    private List<Map<String, Object>> downstreamPurchaseInDocs(String sourceOrderId, Object sourceLineNo) {
        var docs = jdbcTemplate.queryForList("""
            SELECT pi.bill_no AS "billNo", pi.version,
                   'purchaseIn' AS type,
                   '采购入库单' AS "typeLabel",
                   pi.status,
                   to_char(pi.bill_date, 'YYYY-MM-DD') AS "billDate",
                   l.source_line_no AS "sourceLineNo",
                   l.line_no AS "downstreamLineNo",
                   l.qty,
                   l.amount,
                   l.price_tax_total AS "priceTaxTotal"
            FROM purchase_in_line l
            JOIN purchase_in pi ON pi.id = l.bill_id
            JOIN purchase_order src ON src.bill_no = l.source_order_no
            WHERE src.id = ?::uuid
              AND l.source_line_no = ?
              AND pi.status = ?
            ORDER BY pi.bill_date DESC, pi.bill_no DESC, l.line_no
            """, sourceOrderId, sourceLineNo, BillStatus.AUDITED.name());
        return docs.stream().<Map<String, Object>>map(doc -> {
            var copy = new HashMap<String, Object>(doc);
            copy.put("riskLevel", "HIGH");
            copy.put("reverseImpact", "反审核将冲销采购入库库存流水，并把源采购订单第 "
                + doc.get("sourceLineNo") + " 行已入库数量减少 " + doc.get("qty") + "，随后重算入库状态。");
            copy.put("redReverseImpact", "红冲将生成负数采购入库单，在原单关联红字单，并同样回退源采购订单第 "
                + doc.get("sourceLineNo") + " 行已入库数量。");
            return copy;
        }).toList();
    }

    public Map<String, Object> selectableLines(String supplierCode) {
        TenantContext.requireTenant();
        var rows = jdbcTemplate.queryForList("""
            SELECT po.bill_no AS "billNo", po.version,
                   s.code AS "supplierCode",
                   s.name AS supplier,
                   to_char(po.bill_date, 'YYYY-MM-DD') AS "billDate",
                   po.department,
                   po.currency,
                   po.owner_name AS "ownerName",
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
                   q.effective_received_qty AS "receivedQty",
                   q.remaining_qty AS "remainingQty", q.over_received_qty AS "overReceivedQty",
                   q.receivable_with_tolerance AS "receivableWithTolerance",
                   trim_scale(q.gross_received_qty)::text AS "grossReceivedQty",
                   trim_scale(q.total_returned_qty)::text AS "returnedQty",
                   trim_scale(q.net_received_qty)::text AS "netReceivedQty",
                   trim_scale(q.pending_review_qty)::text AS "pendingReviewQty",
                   l.line_close_status AS "lineCloseStatus",
                   l.line_frozen_status AS "lineFrozenStatus",
                   COALESCE(l.supplier_material_code, '') AS "supplierMaterialCode",
                   l.currency_code AS "currencyCode", l.exchange_rate AS "exchangeRate", l.fx_status AS "fxStatus",
                   l.base_amount AS "baseAmount", l.base_net_amount AS "baseNetAmount", l.base_tax_amount AS "baseTaxAmount",
                   l.partner_mapping_id AS "partnerMappingId", l.partner_material_code AS "partnerMaterialCode",
                   l.partner_material_name AS "partnerMaterialName", l.tax_included AS "taxIncluded",
                   l.original_unit_price AS "originalUnitPrice", l.price_source AS "priceSource", l.price_version AS "priceVersion",
                   l.unit_price AS "unitPrice",
                   CASE WHEN l.tax_included THEN l.original_unit_price ELSE round(l.unit_price * (1 + COALESCE(l.tax_rate, 0) / 100), 6) END AS "taxInclusiveUnitPrice",
                   l.tax_rate AS "taxRate",
                   l.tax_amount AS "taxAmount",
                   l.price_tax_total AS "priceTaxTotal",
                   COALESCE(l.line_remark, '') AS "lineRemark",
                   to_char(l.plan_delivery_date, 'YYYY-MM-DD') AS "planDeliveryDate"
            FROM purchase_order po
            JOIN md_supplier s ON s.id = po.supplier_id
            JOIN purchase_order_line l ON l.order_id = po.id
            JOIN md_product p ON p.id = l.product_id
            LEFT JOIN md_warehouse w ON w.id = l.warehouse_id
            JOIN (%s) q ON q.order_line_id = l.id
            WHERE s.code = ?
              AND po.status = ?
              AND po.close_status = 'OPEN'
              AND po.frozen_status = 'NORMAL'
              AND l.line_close_status = 'OPEN'
              AND l.line_frozen_status = 'NORMAL'
              AND q.receivable_with_tolerance > 0 AND NOT q.invalid_basis
            ORDER BY po.bill_date DESC, po.bill_no DESC, l.line_no
            """.formatted(PurchaseOrderExecutionQuery.receiptSources()), supplierCode == null ? "" : supplierCode.trim(), BillStatus.AUDITED.name());
        return Map.of("supplierCode", supplierCode == null ? "" : supplierCode.trim(),
            "lines", DocumentSourceProjection.projectRows("purchase-order-source-selector", rows));
    }

    public Map<String, Object> selectableRequisitionLines(String supplierCode) {
        return selectableRequisitionLines(supplierCode,null);
    }

    @TenantTransactional(readOnly=true)
    public Map<String, Object> selectableRequisitionLines(String supplierCode,String editingBillNo) {
        TenantContext.requireTenant();
        var rows = jdbcTemplate.queryForList("""
            SELECT pr.bill_no AS "billNo", pr.version, l.id::text AS "sourceRequisitionLineId",
                   l.id AS "requisitionLineId",pr.version AS "requisitionVersion",l.unit_price IS NULL AS "unpriced",
                   l.supplier_id AS "supplierId",l.warehouse_id AS "warehouseId",
                   coalesce((SELECT sum(d.qty) FROM purchase_order_line d JOIN purchase_order o ON o.id=d.order_id
                     WHERE o.status='DRAFT' AND o.bill_no IS DISTINCT FROM ?::text AND (d.source_requisition_line_id=l.id OR
                       (d.source_requisition_line_id IS NULL AND d.source_requisition_no=pr.bill_no AND d.source_requisition_line_no=l.line_no))),0) AS "inFlightDraftQty",
                   COALESCE(l.supplier_code_snapshot, pr.supplier_code_snapshot, s.code) AS "supplierCode",
                   COALESCE(l.supplier_name_snapshot, pr.supplier_name_snapshot, s.name) AS supplier,
                   to_char(pr.bill_date, 'YYYY-MM-DD') AS "billDate",
                   pr.department,
                   pr.owner_name AS "ownerName",
                   l.line_no AS "lineNo",
                   l.product_id::text AS "productId",
                   COALESCE(l.product_code_snapshot, p.code) AS "productCode",
                   COALESCE(l.product_name_snapshot, p.name) AS "productName",
                   COALESCE(l.product_spec_snapshot, p.spec, '') AS spec,
                   COALESCE(l.product_unit_snapshot, p.unit, '') AS unit,
                   trim_scale(COALESCE(l.net_weight_snapshot, p.net_weight))::text AS "netWeight",
                   trim_scale(COALESCE(l.gross_weight_snapshot, p.gross_weight))::text AS "grossWeight",
                   COALESCE(w.code, '') AS "warehouseCode",
                   l.qty AS "sourceQty",
                   COALESCE(l.ordered_qty, 0) AS "receivedQty",
                   GREATEST(0, l.qty - COALESCE(l.ordered_qty, 0) - COALESCE(l.planned_qty, 0)) AS "remainingQty",
                   COALESCE(l.supplier_material_code, '') AS "supplierMaterialCode",
                   l.currency_code AS "currencyCode", l.exchange_rate AS "exchangeRate", l.fx_status AS "fxStatus",
                   l.base_amount AS "baseAmount", l.base_net_amount AS "baseNetAmount", l.base_tax_amount AS "baseTaxAmount",
                   l.partner_mapping_id AS "partnerMappingId", l.partner_material_code AS "partnerMaterialCode",
                   l.partner_material_name AS "partnerMaterialName", l.tax_included AS "taxIncluded",
                   l.original_unit_price AS "originalUnitPrice", l.price_source AS "priceSource", l.price_version AS "priceVersion",
                   l.unit_price AS "unitPrice",
                   CASE WHEN l.tax_included THEN l.original_unit_price ELSE round(l.unit_price * (1 + coalesce(l.tax_rate, 0) / 100), 6) END AS "taxInclusiveUnitPrice",
                   l.tax_rate AS "taxRate",
                   l.tax_amount AS "taxAmount",
                   l.price_tax_total AS "priceTaxTotal",
                   coalesce(l.line_remark,'') AS "lineRemark",
                   to_char(l.plan_delivery_date, 'YYYY-MM-DD') AS "planDeliveryDate"
            FROM purchase_requisition pr
            JOIN purchase_requisition_line l ON l.requisition_id = pr.id
            JOIN md_supplier s ON s.id = COALESCE(l.supplier_id, pr.supplier_id)
            JOIN md_product p ON p.id = l.product_id
            LEFT JOIN md_warehouse w ON w.id = l.warehouse_id
            WHERE s.code = ?
              AND pr.status = ? AND pr.source_type <> 'LEGACY_UNKNOWN'
              AND pr.fx_status='KNOWN' AND l.fx_status='KNOWN' AND pr.exchange_rate=l.exchange_rate
              AND pr.currency_code=l.currency_code AND p.enabled AND p.audit_status='AUDITED' AND p.is_purchase
              AND s.enabled AND s.audit_status='AUDITED'
              AND (l.warehouse_id IS NULL OR (w.enabled AND w.audit_status='AUDITED'))
              AND NOT EXISTS (SELECT 1 FROM purchase_plan p0 LEFT JOIN purchase_plan_line pl ON pl.plan_id=p0.id
                WHERE p0.retired_at IS NULL AND (p0.source_requisition_id=pr.id OR p0.source_requisition_no=pr.bill_no OR pl.source_requisition_line_id=l.id OR
                  (pl.source_requisition_no=pr.bill_no AND pl.source_requisition_line_no=l.line_no)))
              AND l.line_close_status = 'OPEN'
              AND l.line_frozen_status = 'NORMAL'
              AND GREATEST(0, l.qty - COALESCE(l.ordered_qty, 0) - COALESCE(l.planned_qty, 0)) > 0
            ORDER BY pr.bill_date DESC, pr.bill_no DESC, l.line_no
            """, editingBillNo, supplierCode == null ? "" : supplierCode.trim(), BillStatus.AUDITED.name());
        return Map.of("supplierCode", supplierCode == null ? "" : supplierCode.trim(),
            "lines", DocumentSourceProjection.projectRows("purchase-requisition-source-selector", rows));
    }

    @TenantTransactional
    public Map<String, Object> saveDraft(PurchaseOrderDraftRequest request) {
        TenantContext.requireTenant();
        var existingNo = validationService.optionalText(request.billNo());
        if (existingNo != null) {
            snapshots.lock();
            lockPurchaseOrderForAudit(existingNo);
            PurchaseOrderPlanSource.lock(jdbcTemplate, PurchaseOrderPlanSource.stored(jdbcTemplate, existingNo));
        }
        for (var line : request.lines()) {
            if (line.sourcePurchasePlanId() != null || line.sourcePurchasePlanLineId() != null
                    || line.sourcePurchasePlanNo() != null || line.sourcePurchasePlanLineNo() != null)
                throw new ResponseStatusException(HttpStatus.CONFLICT, "采购计划已退役，请从已审请购生成订单");
            boolean sourced = validationService.optionalText(line.sourceOrderNo()) != null;
            if (sourced != (line.sourceLineNo() != null) || sourced != (line.sourceRequisitionLineId() != null))
                throw new ResponseStatusException(HttpStatus.CONFLICT, "请重新选择完整的请购来源");
            validationService.positive(line.qty(), "采购订单数量");
        }
        var previous = snapshots.before(KIND, request);
        dateGuard.check("purchase_order",request.billNo(),request.billDate());
        var supplierId = lookupService.lookupEnabledIdForReference("md_supplier", request.supplierCode(), "供应商");
        var totalAmount = request.lines().stream()
            .map(line -> taxAmountCalculator.calculate(line.qty(), line.enteredPrice(), line.taxRate(), Boolean.TRUE.equals(line.taxIncluded())).priceTaxTotal())
            .reduce(BigDecimal.ZERO, BigDecimal::add);
        var currency = normalizeCurrency(request.currency());
        productSnapshotService.lockReferences(request.lines(), line -> line.productId(), line -> line.productCode());
        var products = request.lines().stream().map(line -> productSnapshotService.resolveForReference(
            line.productId(), line.productCode(), "商品", Capability.PURCHASE)).toList();
        var totals = new HashMap<UUID,BigDecimal>();
        for (int i = 0; i < request.lines().size(); i++) {
            var line = request.lines().get(i);
            if (line.sourceRequisitionLineId() == null) continue;
            var matches = jdbcTemplate.queryForList("""
                SELECT l.id FROM purchase_requisition r JOIN purchase_requisition_line l ON l.requisition_id=r.id
                WHERE r.bill_no=? AND l.line_no=? AND l.id=? AND l.product_id=?::uuid
                  AND coalesce(l.supplier_id,r.supplier_id)=?::uuid AND r.status='AUDITED'
                  AND r.source_type <> 'LEGACY_UNKNOWN' AND l.line_close_status='OPEN'
                  AND l.warehouse_id IS NOT DISTINCT FROM (SELECT id FROM md_warehouse WHERE code=?)

                  AND r.fx_status='KNOWN' AND l.fx_status='KNOWN'
                  AND l.currency_code=r.currency_code AND l.exchange_rate=r.exchange_rate
                  AND (coalesce(l.price_source='UNPRICED',l.unit_price IS NULL) OR (l.unit_price IS NOT NULL AND coalesce(l.original_unit_price,l.unit_price)=?
                  AND l.tax_rate=coalesce(?::numeric,l.tax_rate) AND l.tax_included=coalesce(?::boolean,l.tax_included)))
                  AND coalesce(l.product_unit_snapshot,'')=coalesce(?::text,'')
                  AND r.currency_code=? AND r.exchange_rate=coalesce(?::numeric,r.exchange_rate)
                  AND l.line_frozen_status='NORMAL' AND l.qty-coalesce((SELECT sum(ol.qty) FROM purchase_order_line ol JOIN purchase_order po
                    ON po.id=ol.order_id WHERE po.status='AUDITED' AND (ol.source_requisition_line_id=l.id OR
                    (ol.source_requisition_line_id IS NULL AND ol.source_requisition_no=r.bill_no
                     AND ol.source_requisition_line_no=l.line_no))),0)-coalesce(l.planned_qty,0)>=?
                  AND NOT EXISTS (SELECT 1 FROM purchase_plan p JOIN purchase_plan_line pl ON pl.plan_id=p.id
                    WHERE p.retired_at IS NULL AND (pl.source_requisition_line_id=l.id
                      OR (pl.source_requisition_no=r.bill_no AND pl.source_requisition_line_no=l.line_no)))
                """, line.sourceOrderNo().trim(), line.sourceLineNo(), line.sourceRequisitionLineId(),
                products.get(i).id(), supplierId, line.warehouseCode(),line.enteredPrice(),line.taxRate(),
                line.taxIncluded(),products.get(i).unit(),currency,
                request.exchangeRate()==null && "CNY".equals(currency)?BigDecimal.ONE:request.exchangeRate(),
                totals.merge(line.sourceRequisitionLineId(),line.qty(),BigDecimal::add));
            if (matches.size() != 1) throw new ResponseStatusException(HttpStatus.CONFLICT, "请购来源已变化，请重新选源");
        }
        var billNo = numberingService.assignBillNo("purchaseOrder", existingNo);
        var orders = jdbcTemplate.queryForList("""
            INSERT INTO purchase_order (bill_no, supplier_id, bill_date, department, status, in_status, total_amount, currency, owner_name, remark)
            VALUES (?, ?::uuid, ?, ?, ?, 'NOT_IN', ?, ?, ?, ?)
            ON CONFLICT (bill_no) DO UPDATE
            SET supplier_id = EXCLUDED.supplier_id,
                bill_date = EXCLUDED.bill_date,
                status = EXCLUDED.status,
                in_status = 'NOT_IN',
                close_status = 'OPEN',
                close_reason = NULL,
                closed_by = NULL,
                closed_at = NULL,
                frozen_status = 'NORMAL',
                frozen_reason = NULL,
                frozen_by = NULL,
                frozen_at = NULL,
                total_amount = EXCLUDED.total_amount,
                currency = EXCLUDED.currency,
                remark = EXCLUDED.remark,
                updated_at = now(),
                version = purchase_order.version + 1
            WHERE purchase_order.status = 'DRAFT'
            RETURNING id::text AS id, bill_no AS "billNo", total_amount AS "totalAmount", currency
            """,
            billNo,
            supplierId,
            LocalDate.parse(validationService.required(request.billDate(), "业务日期")),
            com.bld.erp.system.security.CurrentSessionService.tenantActorDepartment(),
            BillStatus.DRAFT.name(),
            totalAmount,
            currency,
            currentSessionService.currentDisplayName(),
            validationService.optionalText(request.remark())
        );
        if (orders.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "只有草稿采购订单可以保存");
        }
        var order = orders.get(0);
        var orderId = order.get("id");
        // The upsert holds the order header lock. Preserve source-line identities
        // for existing receipt drafts as well as audited downstream documents.
        requireNoActivePurchaseIn(billNo);
        jdbcTemplate.update("DELETE FROM purchase_order_line WHERE order_id = ?::uuid", orderId);
        var lineNo = 1;
        for (var line : request.lines()) {
            var product = products.get(lineNo - 1);
            var warehouseId = line.sourceRequisitionLineId()!=null && validationService.optionalText(line.warehouseCode())==null
                ? null : lookupService.lookupEnabledId("md_warehouse", line.warehouseCode(), "仓库");
            var amounts = taxAmountCalculator.calculate(line.qty(), line.enteredPrice(), line.taxRate(), Boolean.TRUE.equals(line.taxIncluded()));
            jdbcTemplate.update("""
                INSERT INTO purchase_order_line (order_id, line_no, product_id, product_code_snapshot, product_name_snapshot, product_spec_snapshot, warehouse_id, supplier_material_code, source_requisition_no, source_requisition_line_no, qty, unit_price, amount, tax_rate, tax_amount, price_tax_total, line_remark, plan_delivery_date, source_requisition_line_id)
                VALUES (?::uuid, ?, ?::uuid, ?, ?, ?, ?::uuid, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                orderId,
                lineNo,
                product.id(),
                product.code(),
                product.name(),
                product.spec(),
                warehouseId,
                optionalTextOrEmpty(line.supplierMaterialCode()),
                validationService.optionalText(line.sourceOrderNo()),
                line.sourceLineNo(),
                line.qty(),
                amounts.unitPrice(),
                amounts.amount(),
                amounts.taxRate(),
                amounts.taxAmount(),
                amounts.priceTaxTotal(),
                validationService.optionalText(line.lineRemark()),
                parseOptionalDate(line.planDeliveryDate()), line.sourceRequisitionLineId()
            );
            lineNo += 1;
        }
        var result=snapshots.save(KIND, billNo, request, previous, order);
        verifyRequisition(billNo);
        return result;
    }

    private void verifyRequisition(String billNo) {
        if (!jdbcTemplate.queryForList("""
            SELECT 1 FROM purchase_order o JOIN purchase_order_line l ON l.order_id=o.id
            LEFT JOIN purchase_requisition r ON r.bill_no=l.source_requisition_no
            LEFT JOIN purchase_requisition_line rl ON rl.requisition_id=r.id AND rl.line_no=l.source_requisition_line_no
            WHERE o.bill_no=? AND l.source_requisition_no IS NOT NULL AND
              (rl.id IS NULL OR r.source_type='LEGACY_UNKNOWN' OR rl.product_id<>l.product_id
               OR r.status<>'AUDITED' OR rl.line_close_status<>'OPEN' OR rl.line_frozen_status<>'NORMAL'
               OR coalesce(rl.product_unit_snapshot,'')<>coalesce(l.product_unit_snapshot,'')
               OR rl.warehouse_id IS DISTINCT FROM l.warehouse_id
               OR r.currency_code<>o.currency OR r.exchange_rate IS DISTINCT FROM o.exchange_rate
               OR r.fx_status<>'KNOWN' OR rl.fx_status<>'KNOWN'
               OR rl.currency_code<>l.currency_code OR rl.exchange_rate IS DISTINCT FROM l.exchange_rate
               OR (coalesce(rl.price_source='UNPRICED',rl.unit_price IS NULL) AND (l.unit_price IS NULL OR l.unit_price<0 OR l.tax_rate NOT BETWEEN 0 AND 100))
               OR (NOT coalesce(rl.price_source='UNPRICED',rl.unit_price IS NULL) AND (rl.unit_price IS NULL
               OR rl.partner_mapping_id IS DISTINCT FROM l.partner_mapping_id
               OR rl.partner_material_code IS DISTINCT FROM l.partner_material_code
               OR rl.partner_material_name IS DISTINCT FROM l.partner_material_name
               OR rl.price_version IS DISTINCT FROM l.price_version
               OR rl.original_unit_price IS DISTINCT FROM l.original_unit_price
               OR rl.tax_rate IS DISTINCT FROM l.tax_rate OR rl.tax_included IS DISTINCT FROM l.tax_included))
               OR EXISTS(SELECT FROM purchase_plan p LEFT JOIN purchase_plan_line pl ON p.id=pl.plan_id
                   WHERE p.retired_at IS NULL AND (p.source_requisition_id=r.id OR p.source_requisition_no=r.bill_no
                   OR pl.source_requisition_line_id=rl.id OR pl.source_requisition_no=r.bill_no))
               OR coalesce(rl.supplier_id,r.supplier_id) IS DISTINCT FROM o.supplier_id
               OR (l.source_requisition_line_id IS NOT NULL AND l.source_requisition_line_id<>rl.id))
            """,billNo).isEmpty())
            throw new ResponseStatusException(HttpStatus.CONFLICT,"请购来源不一致，请重新选源");
    }

    @TenantTransactional
    public Map<String,Object> delete(String billNo) {
        snapshots.lock();
        requireNoActivePurchaseIn(billNo);
        return lifecycleService.deleteDraft(LIFECYCLE_TARGET,billNo,"只能删除采购订单草稿");
    }

    public Map<String, Object> voidBill(String billNo, BillLifecycleService.VoidRequest request) {
        return lifecycleService.voidBill(LIFECYCLE_TARGET, billNo, request, () -> {
            snapshots.lock();
            TenantContext.requireTenant();
            lockPurchaseOrderForAudit(billNo);
            requireNoActivePurchaseIn(billNo);
            // A draft consumes no quota. Verify source identities without applying audit quantity checks.
            lockPurchaseRequisitionSources(purchaseRequisitionDemands(billNo));
            PurchaseOrderPlanSource.lock(jdbcTemplate, PurchaseOrderPlanSource.stored(jdbcTemplate, billNo));
        });
    }

    @TenantTransactional
    public Map<String, Object> audit(String rawBillNo) {
        var billNo = rawBillNo.trim();
        snapshots.known(KIND, billNo);
        TenantContext.requireTenant();
        var normalizedBillNo = validationService.required(billNo, "采购订单单号");
        var order = lockPurchaseOrderForAudit(normalizedBillNo);
        PurchaseOrderPlanSource.lock(jdbcTemplate, PurchaseOrderPlanSource.stored(jdbcTemplate, normalizedBillNo));
        productSnapshotService.requireForBill(LIFECYCLE_TARGET, normalizedBillNo, Capability.PURCHASE);
        lifecycleService.guardPositiveLineQuantities(LIFECYCLE_TARGET, normalizedBillNo, "采购订单数量必须大于 0");
        verifyRequisition(normalizedBillNo);
        var demands = purchaseRequisitionDemands(normalizedBillNo);
        var lockedSources = lockPurchaseRequisitionSources(demands);
        refreshAndGuardPurchaseRequisitionQuantities(lockedSources, normalizedBillNo);
        var row = lifecycleService.transition(
            BILL_TABLE,
            normalizedBillNo,
            BillStatus.DRAFT,
            BillStatus.AUDITED,
            "id::text AS id, bill_no AS \"billNo\", status",
            "PURCHASE",
            "AUDIT",
            "purchase_order",
            "采购订单不存在或已审核"
        );
        markPurchaseRequisitionOrdered(lockedSources);
        advanceRequisitionVersions(normalizedBillNo);
        return row;
    }

    @TenantTransactional
    public Map<String, Object> reverse(String billNo) {
        snapshots.lock();
        TenantContext.requireTenant();
        var normalizedBillNo = validationService.required(billNo, "采购订单单号");
        var order = lockPurchaseOrderForReverse(normalizedBillNo);
        PurchaseOrderPlanSource.lock(jdbcTemplate, PurchaseOrderPlanSource.stored(jdbcTemplate, normalizedBillNo));
        requireNoActivePurchaseIn(normalizedBillNo);
        if (!jdbcTemplate.queryForList("""
                SELECT 1 FROM purchase_order_line l JOIN purchase_order o ON o.id=l.order_id
                WHERE o.bill_no=? AND (l.line_close_status='CLOSED' OR l.line_frozen_status='FROZEN')
                """, normalizedBillNo).isEmpty())
            throw new ResponseStatusException(HttpStatus.CONFLICT, "请先逐行确认并重开或解冻，再反审核订单");
        verifyRequisition(normalizedBillNo);
        var requisitionSources = lockPurchaseRequisitionSources(purchaseRequisitionDemands(normalizedBillNo));
        var row = lifecycleService.transition(
            BILL_TABLE,
            normalizedBillNo,
            BillStatus.AUDITED,
            BillStatus.DRAFT,
            "id::text AS id, bill_no AS \"billNo\", status",
            "PURCHASE",
            "REVERSE",
            "purchase_order",
            "采购订单不存在、已关闭/冻结或状态已变化"
        );
        refreshPurchaseRequisitionQuantities(requisitionSources, normalizedBillNo);
        advanceRequisitionVersions(normalizedBillNo);
        return row;
    }

    public record PurchaseOrderDraftRequest(
        String billNo,
        String supplierCode,
        String billDate,
        String department,
        String ownerName,
        @com.fasterxml.jackson.annotation.JsonAlias("currencyCode") String currency,
        String remark,
        List<PurchaseOrderLineRequest> lines,
        @JsonDeserialize(using=DecimalLiteral.class) BigDecimal exchangeRate,
        String fxStatus
    ) implements TradeSnapshots.Draft {
        public PurchaseOrderDraftRequest(String billNo,
                String supplierCode,
                String billDate,
                String department,
                String ownerName,
                String currency,
                String remark,
                List<PurchaseOrderLineRequest> lines) {
            this(billNo, supplierCode, billDate, department, ownerName, currency, remark, lines, null, null);
        }

        public PurchaseOrderDraftRequest(
            String billNo,
            String supplierCode,
            String billDate,
            String department,
            String ownerName,
            String currency,
            List<PurchaseOrderLineRequest> lines
        ) {
            this(billNo, supplierCode, billDate, department, ownerName, currency, null, lines);
        }

        public PurchaseOrderDraftRequest(
            String billNo,
            String supplierCode,
            String billDate,
            String department,
            String ownerName,
            List<PurchaseOrderLineRequest> lines
        ) {
            this(billNo, supplierCode, billDate, department, ownerName, "CNY", null, lines);
        }

        public PurchaseOrderDraftRequest {
            if (lines == null || lines.isEmpty()) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "至少需要一条分录");
            }
        }
    }

    public record PurchaseOrderLineRequest(
        String productId,
        String productCode,
        String warehouseCode,
        @JsonDeserialize(using=DecimalLiteral.class) BigDecimal qty,
        @JsonDeserialize(using=DecimalLiteral.class) BigDecimal unitPrice,
        @JsonDeserialize(using=DecimalLiteral.class) BigDecimal taxRate,
        String lineRemark,
        String supplierMaterialCode,
        String sourceOrderNo,
        Integer sourceLineNo,
        String planDeliveryDate,
        @com.fasterxml.jackson.annotation.JsonAlias("source_purchase_plan_id") String sourcePurchasePlanId,
        @com.fasterxml.jackson.annotation.JsonAlias("source_purchase_plan_line_id") String sourcePurchasePlanLineId,
        @com.fasterxml.jackson.annotation.JsonAlias("source_purchase_plan_no") String sourcePurchasePlanNo,
        @com.fasterxml.jackson.annotation.JsonAlias("source_purchase_plan_line_no") Integer sourcePurchasePlanLineNo,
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
        String fxStatus, UUID sourceRequisitionLineId
    ) implements TradeSnapshots.Line {
        public PurchaseOrderLineRequest(String productId,
                String productCode,
                String warehouseCode,
                BigDecimal qty,
                BigDecimal unitPrice,
                BigDecimal taxRate,
                String lineRemark,
                String supplierMaterialCode,
                String sourceOrderNo,
                Integer sourceLineNo,
                String planDeliveryDate,
                String sourcePurchasePlanId,
                String sourcePurchasePlanLineId,
                String sourcePurchasePlanNo,
                Integer sourcePurchasePlanLineNo) {
            this(productId, productCode, warehouseCode, qty, unitPrice, taxRate, lineRemark, supplierMaterialCode, sourceOrderNo, sourceLineNo, planDeliveryDate, sourcePurchasePlanId, sourcePurchasePlanLineId, sourcePurchasePlanNo, sourcePurchasePlanLineNo, null, null, null, null, null, null, null, null, null, null, null, null);
        }

        public PurchaseOrderLineRequest(
            String productId, String productCode, String warehouseCode, BigDecimal qty,
            BigDecimal unitPrice, BigDecimal taxRate, String lineRemark,
            String supplierMaterialCode, String sourceOrderNo, Integer sourceLineNo,
            String planDeliveryDate
        ) {
            this(productId, productCode, warehouseCode, qty, unitPrice, taxRate, lineRemark,
                supplierMaterialCode, sourceOrderNo, sourceLineNo, planDeliveryDate,
                null, null, null, null);
        }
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

    private List<PurchaseRequisitionDemand> purchaseRequisitionDemands(String billNo) {
        var lines = jdbcTemplate.queryForList("""
            SELECT source_requisition_no AS "sourceBillNo",
                   source_requisition_line_no AS "sourceLineNo",
                   qty
            FROM purchase_order_line line
            JOIN purchase_order po ON po.id = line.order_id
            WHERE po.bill_no = ?
              AND line.source_purchase_plan_id IS NULL AND line.source_purchase_plan_line_id IS NULL
              AND line.source_purchase_plan_no IS NULL AND line.source_purchase_plan_line_no IS NULL
            ORDER BY line.line_no
            """, billNo);
        var grouped = new HashMap<String, PurchaseRequisitionDemand>();
        for (var line : lines) {
            var sourceBillNo = validationService.optionalText((String) line.get("sourceBillNo"));
            var sourceLineNo = line.get("sourceLineNo");
            if (sourceBillNo == null && sourceLineNo == null) {
                continue;
            }
            if (sourceBillNo == null || sourceLineNo == null) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "采购申请源单行不能为空");
            }
            if (!(sourceLineNo instanceof Number lineNumber) || lineNumber.intValue() <= 0) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "采购申请源单行不正确");
            }
            var qty = validationService.positive((BigDecimal) line.get("qty"), "采购订单数量");
            var normalizedSourceLineNo = lineNumber.intValue();
            var key = sourceKey(sourceBillNo, normalizedSourceLineNo);
            var existing = grouped.get(key);
            grouped.put(
                key,
                existing == null
                    ? new PurchaseRequisitionDemand(sourceBillNo, normalizedSourceLineNo, qty)
                    : new PurchaseRequisitionDemand(sourceBillNo, normalizedSourceLineNo, existing.qty().add(qty))
            );
        }
        return grouped.values().stream()
            .sorted(Comparator.comparing(PurchaseRequisitionDemand::sourceBillNo)
                .thenComparingInt(PurchaseRequisitionDemand::sourceLineNo))
            .toList();
    }

    private Map<String, Object> lockPurchaseOrderForAudit(String billNo) {
        var rows = jdbcTemplate.queryForList("""
            SELECT status, supplier_id::text AS "supplierId"
            FROM purchase_order
            WHERE bill_no = ?
            FOR UPDATE
            """, billNo);
        if (rows.isEmpty() || !BillStatus.DRAFT.name().equals(String.valueOf(rows.get(0).get("status")))) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "采购订单不存在或已审核");
        }
        return rows.get(0);
    }

    private Map<String, Object> lockPurchaseOrderForReverse(String billNo) {
        var rows = jdbcTemplate.queryForList("""
            SELECT status, supplier_id::text AS "supplierId", close_status AS "closeStatus", frozen_status AS "frozenStatus"
            FROM purchase_order
            WHERE bill_no = ?
            FOR UPDATE
            """, billNo);
        if (rows.isEmpty()
            || !BillStatus.AUDITED.name().equals(String.valueOf(rows.get(0).get("status")))
            || !"OPEN".equals(String.valueOf(rows.get(0).get("closeStatus")))
            || !"NORMAL".equals(String.valueOf(rows.get(0).get("frozenStatus")))) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "采购订单不存在、已关闭/冻结或状态已变化");
        }
        return rows.get(0);
    }

    private void requireNoActivePurchaseIn(String billNo) {
        var count = jdbcTemplate.queryForObject("""
            SELECT COUNT(*)
            FROM purchase_in
            LEFT JOIN purchase_in_line line ON purchase_in.id = line.bill_id
            WHERE (line.source_order_no = ? OR purchase_in.source_order_id=(SELECT id FROM purchase_order WHERE bill_no=?))
              AND purchase_in.status <> 'VOID'
            """, Integer.class, billNo,billNo);
        if (count != null && count > 0) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "已有未作废采购入库引用，请先处理下游单据后再修改采购订单");
        }
    }

    private List<LockedPurchaseRequisitionLine> lockPurchaseRequisitionSources(
        List<PurchaseRequisitionDemand> demands
    ) {
        if (demands.isEmpty()) {
            return List.of();
        }

        var referencesByBillNo = new LinkedHashMap<String, PurchaseRequisitionReference>();
        for (var demand : demands) {
            if (referencesByBillNo.containsKey(demand.sourceBillNo())) {
                continue;
            }
            var rows = jdbcTemplate.queryForList("""
                SELECT id::text AS id,
                       bill_no AS "billNo"
                FROM purchase_requisition
                WHERE bill_no = ?
                """, demand.sourceBillNo());
            if (rows.isEmpty()) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "采购申请源明细不存在或未审核");
            }
            var row = rows.get(0);
            referencesByBillNo.put(
                demand.sourceBillNo(),
                new PurchaseRequisitionReference(
                    UUID.fromString(String.valueOf(row.get("id"))),
                    demand.sourceBillNo()
                )
            );
        }
        var requisitions = referencesByBillNo.values().stream()
            .sorted((left, right) -> compareUuid(left.id(), right.id()))
            .toList();
        for (var requisition : requisitions) {
            var rows = jdbcTemplate.queryForList("""
                SELECT id::text AS id,
                       bill_no AS "billNo",
                       status
                FROM purchase_requisition
                WHERE id = ?::uuid
                """ + (com.bld.erp.shared.application.PurchaseAudit.graphLocked() ? "" : " FOR UPDATE"), requisition.id().toString());
            if (rows.isEmpty()) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "采购申请源明细不存在或未审核");
            }
            var locked = rows.get(0);
            if (!requisition.id().toString().equals(String.valueOf(locked.get("id")))
                || !requisition.billNo().equals(String.valueOf(locked.get("billNo")))
                || !BillStatus.AUDITED.name().equals(String.valueOf(locked.get("status")))) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "采购申请源明细不存在或未审核");
            }
        }

        var demandsBySource = new HashMap<String, PurchaseRequisitionDemand>();
        for (var demand : demands) {
            demandsBySource.put(sourceKey(demand.sourceBillNo(), demand.sourceLineNo()), demand);
        }
        var lockedBySource = new HashMap<String, LockedPurchaseRequisitionLine>();
        for (var requisition : requisitions) {
            var rows = jdbcTemplate.queryForList("""
                SELECT id::text AS id,
                       line_no AS "lineNo",
                       qty,
                       COALESCE(planned_qty, 0) AS "plannedQty",
                       line_close_status AS "lineCloseStatus",
                       line_frozen_status AS "lineFrozenStatus"
                FROM purchase_requisition_line
                WHERE requisition_id = ?::uuid
                ORDER BY id
                """ + (com.bld.erp.shared.application.PurchaseAudit.graphLocked() ? "" : " FOR UPDATE"), requisition.id().toString());
            for (var row : rows) {
                var lineNo = ((Number) row.get("lineNo")).intValue();
                var key = sourceKey(requisition.billNo(), lineNo);
                var demand = demandsBySource.get(key);
                if (demand == null) {
                    continue;
                }
                lockedBySource.put(key, new LockedPurchaseRequisitionLine(
                    demand,
                    String.valueOf(row.get("id")),
                    (BigDecimal) row.get("qty"),
                    (BigDecimal) row.get("plannedQty"),
                    String.valueOf(row.get("lineCloseStatus")),
                    String.valueOf(row.get("lineFrozenStatus"))
                ));
            }
        }

        return demands.stream().map(demand -> {
            var locked = lockedBySource.get(sourceKey(demand.sourceBillNo(), demand.sourceLineNo()));
            if (locked == null) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "采购申请源明细不存在或未审核");
            }
            return locked;
        }).toList();
    }

    private void refreshAndGuardPurchaseRequisitionQuantities(
        List<LockedPurchaseRequisitionLine> sources,
        String currentBillNo
    ) {
        for (var source : sources) {
            var demand = source.demand();
            var orderedQty = refreshPurchaseRequisitionQuantity(source, currentBillNo);
            var remaining = source.qty().subtract(orderedQty).subtract(source.plannedQty());
            if (!"OPEN".equals(source.lineCloseStatus())
                || !"NORMAL".equals(source.lineFrozenStatus())
                || remaining.compareTo(demand.qty()) < 0) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "采购订单数量不能超过采购申请剩余可订数量");
            }
        }
    }

    private void refreshPurchaseRequisitionQuantities(
        List<LockedPurchaseRequisitionLine> sources,
        String currentBillNo
    ) {
        for (var source : sources) {
            refreshPurchaseRequisitionQuantity(source, currentBillNo);
        }
    }

    private BigDecimal refreshPurchaseRequisitionQuantity(
        LockedPurchaseRequisitionLine source,
        String currentBillNo
    ) {
        var demand = source.demand();
        var authoritativeOrderedQty = jdbcTemplate.queryForObject("""
            SELECT COALESCE(SUM(po_line.qty), 0)
            FROM purchase_order_line po_line
            JOIN purchase_order po ON po.id = po_line.order_id
            WHERE po.status = 'AUDITED'
              AND po.bill_no <> ?
              AND (po_line.source_requisition_line_id=?::uuid OR (po_line.source_requisition_line_id IS NULL
              AND po_line.source_requisition_no = ? AND po_line.source_requisition_line_no = ?))
            """, BigDecimal.class, currentBillNo, source.id(), demand.sourceBillNo(), demand.sourceLineNo());
        var orderedQty = authoritativeOrderedQty == null ? BigDecimal.ZERO : authoritativeOrderedQty;
        var refreshed = jdbcTemplate.update("""
            UPDATE purchase_requisition_line
            SET ordered_qty = ?,
                updated_at = now()
            WHERE id = ?::uuid
            """, orderedQty, source.id());
        if (refreshed != 1) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "采购申请源占用已变化，本次操作已回滚");
        }
        return orderedQty;
    }

    private void advanceRequisitionVersions(String billNo) {
        var rows=jdbcTemplate.queryForList("""
            UPDATE purchase_requisition SET version=version+1, updated_at=now()
            WHERE bill_no IN (SELECT l.source_requisition_no FROM purchase_order_line l
              JOIN purchase_order o ON o.id=l.order_id WHERE o.bill_no=?)
            RETURNING id,bill_no,version
            """,billNo);
        for (var row:rows) {
            long version=(Long)row.get("version");
            logs.logCurrent(OperationLogCommand.success("PURCHASE","UPDATE_ORDERED","purchase_requisition",
                (UUID)row.get("id"),row.get("bill_no").toString(),OperationLogCommand.state(VERSION,version-1),
                OperationLogCommand.state(VERSION,version,SOURCE_NOS,List.of(billNo),CHANGE_REASON,"重算请购已订数量")));
        }
    }

    private void markPurchaseRequisitionOrdered(List<LockedPurchaseRequisitionLine> sources) {
        for (var source : sources) {
            var updated = jdbcTemplate.update("""
                UPDATE purchase_requisition_line
                SET ordered_qty = COALESCE(ordered_qty, 0) + ?,
                    updated_at = now()
                WHERE id = ?::uuid
                """, source.demand().qty(), source.id());
            if (updated != 1) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "采购申请源占用已变化，本次审核已回滚");
            }
        }
    }

    private String sourceKey(String sourceBillNo, int sourceLineNo) {
        return sourceBillNo + "\u0000" + sourceLineNo;
    }

    private int compareUuid(UUID left, UUID right) {
        var mostSignificant = Long.compareUnsigned(left.getMostSignificantBits(), right.getMostSignificantBits());
        return mostSignificant != 0
            ? mostSignificant
            : Long.compareUnsigned(left.getLeastSignificantBits(), right.getLeastSignificantBits());
    }

    private LocalDate parseOptionalDate(String value) {
        var text = validationService.optionalText(value);
        return text == null ? null : LocalDate.parse(text);
    }

    private String optionalTextOrEmpty(String value) {
        var text = validationService.optionalText(value);
        return text == null ? "" : text;
    }

    private record PurchaseRequisitionDemand(String sourceBillNo, int sourceLineNo, BigDecimal qty) {
    }

    private record PurchaseRequisitionReference(UUID id, String billNo) {
    }

    private record LockedPurchaseRequisitionLine(
        PurchaseRequisitionDemand demand,
        String id,
        BigDecimal qty,
        BigDecimal plannedQty,
        String lineCloseStatus,
        String lineFrozenStatus
    ) {
    }

}
