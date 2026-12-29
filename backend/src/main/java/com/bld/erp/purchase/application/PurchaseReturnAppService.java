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
import java.util.Map;

import com.bld.erp.inventory.application.InventoryPostingService;
import com.bld.erp.inventory.application.InventoryPostingCommand;
import com.bld.erp.inventory.application.InventoryPostingCommand.PostingAction;
import com.bld.erp.shared.application.DocumentSourceProjection;
import com.bld.erp.shared.application.BillLifecycleService;
import com.bld.erp.shared.application.BillLifecycleService.BillLifecycleTarget;
import com.bld.erp.shared.application.BillLifecycleService.VoidRequest;
import com.bld.erp.shared.application.BillLifecycleService.SourceLineQuantityDemand;
import com.bld.erp.shared.application.BillLifecycleService.SourceLineQuantityGuard;
import com.bld.erp.shared.application.ConversionService.SourceExecutionSpec;
import com.bld.erp.shared.application.LookupService;
import com.bld.erp.shared.application.NumberingService;
import com.bld.erp.shared.application.PostingContext;
import com.bld.erp.shared.application.PostingPipeline;
import com.bld.erp.shared.application.ProductSnapshotService;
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
public class PurchaseReturnAppService {
    @org.springframework.beans.factory.annotation.Autowired
    private com.bld.erp.shared.application.DocumentDateGuard dateGuard;

    private static final String BILL_TABLE = "purchase_return";
    private static final BillLifecycleTarget LIFECYCLE_TARGET = new BillLifecycleTarget(BILL_TABLE, "purchase_return_line", "bill_id", "PURCHASE", "purchase_return");
    private static final SourceExecutionSpec PURCHASE_IN_RETURN_SPEC = new SourceExecutionSpec(
        "purchase_in",
        "purchase_in_line",
        "bill_id",
        "line_no",
        "qty",
        "qty",
        "in_status",
        "采购退货数量不能超过源采购入库剩余可退数量"
    );
    private static final SourceLineQuantityGuard PURCHASE_IN_RETURN_QUANTITY_GUARD = new SourceLineQuantityGuard(
        PURCHASE_IN_RETURN_SPEC,
        "purchase_return",
        "purchase_return_line",
        "bill_id",
        "source_in_no",
        "source_line_no",
        "qty",
        "采购退货源入库明细不存在或未审核",
        "采购退货数量不能超过源采购入库剩余可退数量"
    );

    private static final TradeSnapshots.Kind KIND = TradeSnapshots.Kind.PURCHASE_RETURN;
    private final CurrentSessionService currentSessionService;
    private final TradeSnapshots snapshots;
    private final TenantJdbc jdbcTemplate;
    private final LookupService lookupService;
    private final ValidationService validationService;
    private final BillLifecycleService lifecycleService;
    private final PostingPipeline postingPipeline;
    private final NumberingService numberingService;
    private final TaxAmountCalculator taxAmountCalculator;
    private final ProductSnapshotService productSnapshotService;
    private final PurchaseReceiptQuantityService receiptQuantities;

    public PurchaseReturnAppService(
        CurrentSessionService currentSessionService,
        TradeSnapshots snapshots, TenantJdbc jdbcTemplate,
        LookupService lookupService,
        ValidationService validationService,
        BillLifecycleService lifecycleService,
        PostingPipeline postingPipeline,
        NumberingService numberingService,
        TaxAmountCalculator taxAmountCalculator,
        ProductSnapshotService productSnapshotService,
        PurchaseReceiptQuantityService receiptQuantities
    ) {
        this.currentSessionService = currentSessionService;
        this.snapshots = snapshots;
        this.jdbcTemplate = jdbcTemplate;
        this.lookupService = lookupService;
        this.validationService = validationService;
        this.lifecycleService = lifecycleService;
        this.postingPipeline = postingPipeline;
        this.numberingService = numberingService;
        this.taxAmountCalculator = taxAmountCalculator;
        this.productSnapshotService = productSnapshotService;
        this.receiptQuantities = receiptQuantities;
    }

    public Map<String, Object> detail(String billNo) {
        TenantContext.requireTenant();
        var billRows = jdbcTemplate.queryForList("""
            SELECT pr.id::text AS id,
                   pr.bill_no AS "billNo",
                   s.code AS "supplierCode",
                   s.name AS supplier,
                   to_char(pr.bill_date, 'YYYY-MM-DD') AS "billDate",
                   pr.department,
                   pr.status,
                   pr.close_status AS "closeStatus",
                   pr.frozen_status AS "frozenStatus",
                   pr.total_amount AS "totalAmount",
                   pr.currency_code AS currency,
                   pr.owner_name AS "ownerName",
                   COALESCE(pr.remark, '') AS remark
            FROM purchase_return pr
            JOIN md_supplier s ON s.id = pr.supplier_id
            WHERE pr.bill_no = ?
            """, billNo);
        if (billRows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "采购退货单不存在");
        }
        var lines = jdbcTemplate.queryForList("""
            SELECT l.line_no AS "lineNo",
                   l.source_in_no AS "sourceOrderNo",
                   (SELECT src.version FROM purchase_in src WHERE src.bill_no=l.source_in_no) AS "sourceVersion",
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
                   COALESCE(l.line_remark, '') AS "lineRemark"
            FROM purchase_return_line l
            JOIN md_product p ON p.id = l.product_id
            JOIN md_warehouse w ON w.id = l.warehouse_id
            JOIN purchase_return pr ON pr.id = l.bill_id
            WHERE pr.bill_no = ?
            ORDER BY l.line_no
            """, billNo);
        return snapshots.detail(KIND, billNo.trim(), Map.of("action", "DETAIL", "document", billRows.get(0), "lines", lines, "replenishment", receiptQuantities.preview(billNo)));
    }

    public Map<String, Object> selectableLines(String supplierCode) {
        TenantContext.requireTenant();
        var rows = jdbcTemplate.queryForList("""
            SELECT pi.bill_no AS "billNo", pi.version,
                   s.code AS "supplierCode",
                   s.name AS supplier,
                   to_char(pi.bill_date, 'YYYY-MM-DD') AS "billDate",
                   pi.currency,
                   pi.department,
                   pi.owner_name AS "ownerName",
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
                   COALESCE(returned.returned_qty, 0) AS "returnedQty",
                   GREATEST(0, l.qty - COALESCE(returned.returned_qty, 0)) AS "remainingQty",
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
                   COALESCE(l.line_remark, '') AS "lineRemark"
            FROM purchase_in pi
            JOIN md_supplier s ON s.id = pi.supplier_id
            JOIN purchase_in_line l ON l.bill_id = pi.id
            JOIN md_product p ON p.id = l.product_id
            JOIN md_warehouse w ON w.id = l.warehouse_id
            LEFT JOIN (
                SELECT source_in_no, source_line_no, SUM(qty) AS returned_qty
                FROM purchase_return_line prl
                JOIN purchase_return pr ON pr.id = prl.bill_id
                WHERE pr.status = 'AUDITED'
                GROUP BY source_in_no, source_line_no
            ) returned ON returned.source_in_no = pi.bill_no AND returned.source_line_no = l.line_no
            WHERE s.code = ?
              AND pi.status = ?
              AND pi.red_source_bill_id IS NULL
              AND NOT EXISTS (SELECT 1 FROM purchase_in red WHERE red.red_source_bill_id=pi.id AND red.status<>'VOID')
              AND GREATEST(0, l.qty - COALESCE(returned.returned_qty, 0)) > 0
            ORDER BY pi.bill_date DESC, pi.bill_no DESC, l.line_no
            """, supplierCode == null ? "" : supplierCode.trim(), BillStatus.AUDITED.name());
        return Map.of("supplierCode", supplierCode == null ? "" : supplierCode.trim(),
            "lines", DocumentSourceProjection.projectRows("purchase-in-source-selector", rows));
    }

    @TenantTransactional
    public Map<String, Object> saveDraft(PurchaseReturnDraftRequest request) {
        var previous = snapshots.before(KIND, request);
        dateGuard.check("purchase_return",request.billNo(),request.billDate());
        TenantContext.requireTenant();
        request.lines().forEach(line -> {
            StockDecimal.quantity(line.qty(), "数量");
            if (line.enteredPrice() != null) StockDecimal.price(line.enteredPrice());
        });
        request.lines().forEach(line -> validationService.positive(line.qty(), "采购退货数量"));
        var existingNo = validationService.optionalText(request.billNo());
        var supplierId = lookupService.lookupEnabledIdForReference("md_supplier", request.supplierCode(), "供应商");
        var existingId = validateSourceCurrencies(existingNo, request.lines(), supplierId);
        lifecycleService.guardSourceLineQuantities(PURCHASE_IN_RETURN_QUANTITY_GUARD,
            request.lines().stream().map(line -> new SourceLineQuantityDemand(
                line.sourceOrderNo().trim(), line.sourceLineNo(), line.qty())).toList(), existingNo == null ? "" : existingNo);
        var totalAmount = request.lines().stream()
            .map(line -> taxAmountCalculator.calculate(line.qty(), line.enteredPrice(), line.taxRate(), Boolean.TRUE.equals(line.taxIncluded())).priceTaxTotal())
            .reduce(BigDecimal.ZERO, BigDecimal::add);
        var billDate = LocalDate.parse(validationService.required(request.billDate(), "业务日期"));
        // Always acquire the numbering row after the purchase source graph, as in red reversal.
        var billNo = numberingService.assignBillNo("purchaseReturn", existingNo);
        var bills = jdbcTemplate.queryForList("""
            INSERT INTO purchase_return (bill_no, supplier_id, bill_date, department, status, total_amount, owner_name, remark)
            VALUES (?, ?::uuid, ?, ?, ?, ?, ?, ?)
            ON CONFLICT (bill_no) DO UPDATE
            SET supplier_id = EXCLUDED.supplier_id,
                bill_date = EXCLUDED.bill_date,
                status = EXCLUDED.status,
                total_amount = EXCLUDED.total_amount,
                remark = EXCLUDED.remark,
                close_status = 'OPEN',
                frozen_status = 'NORMAL',
                updated_at = now(),
                version = purchase_return.version + 1
            WHERE purchase_return.status = 'DRAFT' AND purchase_return.id = ?::uuid
            RETURNING id::text AS id, bill_no AS "billNo", total_amount AS "totalAmount"
            """,
            billNo,
            supplierId,
            billDate,
            com.bld.erp.system.security.CurrentSessionService.tenantActorDepartment(),
            BillStatus.DRAFT.name(),
            totalAmount,
            currentSessionService.currentDisplayName(),
            validationService.optionalText(request.remark()),
            existingId
        );
        if (bills.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "只有草稿采购退货单可以覆盖保存");
        }
        var bill = bills.getFirst();
        var billId = bill.get("id");
        receiptQuantities.preservePolicyBeforeDraftReplacement(billId);
        jdbcTemplate.update("DELETE FROM purchase_return_line WHERE bill_id = ?::uuid", billId);
        insertLines(billId, request.lines());
        return snapshots.save(KIND, billNo, request, previous, bill);
    }

    @TenantTransactional
    public Map<String, Object> audit(String rawBillNo) {
        var billNo = rawBillNo.trim();
        snapshots.known(KIND, billNo);
        TenantContext.requireTenant();
        var context = receiptQuantities.lockReturn(billNo);
        if (!BillStatus.DRAFT.name().equals(context.header().get("status"))) throw new ResponseStatusException(HttpStatus.CONFLICT, "采购退货单不存在或已审核");
        lifecycleService.guardPositiveLineQuantities(LIFECYCLE_TARGET, billNo, "采购退货数量必须大于 0");
        var lines = postingLines(billNo);
        var sourceDemands = sourceLineDemands(lines);
        verifyAuditedSourcePurchaseIns(sourceDemands.stream().map(SourceLineQuantityDemand::sourceBillNo).toList());
        lifecycleService.guardSourceLineQuantities(PURCHASE_IN_RETURN_QUANTITY_GUARD, sourceDemands, billNo);
        var potentialDeltas = receiptQuantities.returnDeltas(billNo, false, false);
        snapshots.checkRefund(KIND, billNo.trim());
        var automatic = receiptQuantities.prepareReturnAudit(context);
        var deltas = automatic ? potentialDeltas : Map.<String, BigDecimal>of();
        receiptQuantities.guardDeltas(context, deltas);
        var row = lifecycleService.transition(
            BILL_TABLE,
            billNo,
            BillStatus.DRAFT,
            BillStatus.AUDITED,
            "id::text AS id, bill_no AS \"billNo\", supplier_id::text AS \"supplierId\", bill_date AS \"billDate\", total_amount AS \"totalAmount\", status",
            "PURCHASE",
            "AUDIT",
            "purchase_return",
            "采购退货单不存在或已审核"
        );
        receiptQuantities.applyDeltas(context, deltas);
        InventoryPostingService.lockPurchaseBalances(jdbcTemplate, billNo, false);
        for (var line : lines) {
            postingPipeline.post(inventoryContext(line, ((BigDecimal) line.get("qty")).negate(), "PURCHASE_RETURN", PostingAction.AUDIT));
        }
        return row;
    }

    @TenantTransactional
    public Map<String, Object> reverse(String billNo) {
        snapshots.lock();
        TenantContext.requireTenant();
        var context = receiptQuantities.lockReturn(billNo);
        if (!BillStatus.AUDITED.name().equals(context.header().get("status"))) throw new ResponseStatusException(HttpStatus.CONFLICT, "采购退货单不存在或不能反审核");
        var deltas = receiptQuantities.returnDeltas(billNo, true, true);
        receiptQuantities.guardDeltas(context, deltas);
        receiptQuantities.preserveLegacyOnReverse(context);
        var row = lifecycleService.transition(
            BILL_TABLE,
            billNo,
            BillStatus.AUDITED,
            BillStatus.DRAFT,
            "id::text AS id, bill_no AS \"billNo\", supplier_id::text AS \"supplierId\", bill_date AS \"billDate\", total_amount AS \"totalAmount\", status",
            "PURCHASE",
            "REVERSE",
            "purchase_return",
            "采购退货单不存在或不能反审核"
        );
        receiptQuantities.applyDeltas(context, deltas);
        InventoryPostingService.lockPurchaseBalances(jdbcTemplate, billNo, false);
        for (var line : postingLines(billNo)) {
            postingPipeline.post(inventoryContext(line, (BigDecimal) line.get("qty"), "PURCHASE_RETURN_REVERSE", PostingAction.REVERSE));
        }
        return row;
    }

    public Map<String, Object> voidBill(String billNo, VoidRequest request) {
        return lifecycleService.voidBill(LIFECYCLE_TARGET, billNo, request, () -> {
            snapshots.lock();
            var context = receiptQuantities.lockReturn(billNo);
            if (context.lines().isEmpty()) throw new ResponseStatusException(HttpStatus.CONFLICT, "采购退货缺少入库来源行");
        });
    }

    @TenantTransactional
    public Map<String, Object> delete(String billNo) {
        snapshots.lock();
        receiptQuantities.lockReturn(billNo);
        return lifecycleService.deleteDraft(LIFECYCLE_TARGET, billNo, "只有草稿采购退货单可以删除");
    }

    private void insertLines(Object billId, List<PurchaseReturnLineRequest> lines) {
        var lineNo = 1;
        for (var line : lines) {
            var product = productSnapshotService.resolveForReference(line.productId(), line.productCode(), "商品");
            var warehouseId = lookupService.lookupEnabledId("md_warehouse", line.warehouseCode(), "仓库");
            var amounts = taxAmountCalculator.calculate(line.qty(), line.enteredPrice(), line.taxRate(), Boolean.TRUE.equals(line.taxIncluded()));
            jdbcTemplate.update("""
                INSERT INTO purchase_return_line (bill_id, line_no, source_in_no, source_line_no, product_id, product_code_snapshot, product_name_snapshot, product_spec_snapshot, warehouse_id, qty, unit_price, amount, tax_rate, tax_amount, price_tax_total, line_remark)
                VALUES (?::uuid, ?, ?, ?, ?::uuid, ?, ?, ?, ?::uuid, ?, ?, ?, ?, ?, ?, ?)
                """,
                billId,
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
                validationService.optionalText(line.lineRemark())
            );
            lineNo += 1;
        }
    }

    private List<Map<String, Object>> postingLines(String billNo) {
        return productSnapshotService.lockPostingLines(jdbcTemplate.queryForList("""
            SELECT pr.id::text AS "sourceBillId",
                   l.id::text AS "sourceBillLineId",
                   pr.bill_no AS "sourceBillNo",
                   pr.bill_date AS "sourceBillDate",
                   l.line_no AS "lineNo",
                   l.source_in_no AS "sourceOrderNo",
                   l.source_line_no AS "sourceLineNo",
                   p.code AS "productCode",
                   w.code AS "warehouseCode",
                   l.qty
            FROM purchase_return_line l
            JOIN md_product p ON p.id = l.product_id
            JOIN md_warehouse w ON w.id = l.warehouse_id
            JOIN purchase_return pr ON pr.id = l.bill_id
            WHERE pr.bill_no = ?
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
            "PURCHASE_RETURN",
            line.get("sourceBillId"),
            line.get("sourceBillLineId"),
            String.valueOf(line.get("sourceBillNo")),
            line.get("sourceBillDate"),
            postingAction
        ));
    }

    private List<SourceLineQuantityDemand> sourceLineDemands(List<Map<String, Object>> lines) {
        return lines.stream()
            .map(line -> new SourceLineQuantityDemand(
                requiredStoredSource(line.get("sourceOrderNo"), "采购退货来源采购入库单号缺失"),
                requiredStoredSourceLine(line.get("sourceLineNo")),
                (BigDecimal) line.get("qty")
            ))
            .toList();
    }


    private Object validateSourceCurrencies(String billNo, List<PurchaseReturnLineRequest> lines, String supplierId) {
        var existingId = receiptQuantities.lockReturnDraft(billNo, lines.stream()
            .map(line -> requiredStoredSource(line.sourceOrderNo(), "采购退货必须选择来源采购入库单"))
            .toList());
        var currencies = new LinkedHashSet<String>();
        productSnapshotService.lockReferences(lines, line -> line.productId(), line -> line.productCode());
        for (var line : lines) {
            var sourceBillNo = requiredStoredSource(line.sourceOrderNo(), "采购退货必须选择来源采购入库单");
            var sourceLineNo = requiredStoredSourceLine(line.sourceLineNo());
            var rows = jdbcTemplate.queryForList(
                """
                SELECT pi.currency,
                       pi.supplier_id::text AS "supplierId",
                       pil.product_id::text AS "productId",
                       pil.warehouse_id::text AS "warehouseId"
                FROM purchase_in pi
                JOIN purchase_in_line pil ON pil.bill_id = pi.id AND pil.line_no = ?
                WHERE pi.bill_no = ?
                  AND pi.status = ?
                  AND pi.red_source_bill_id IS NULL
                  AND NOT EXISTS (SELECT 1 FROM purchase_in red WHERE red.red_source_bill_id=pi.id AND red.status<>'VOID')
                """,
                sourceLineNo,
                sourceBillNo,
                BillStatus.AUDITED.name()
            );
            if (rows.isEmpty()) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "来源入库行不存在、未审核、为红字或已有未作废红字单");
            }
            if (!supplierId.equals(String.valueOf(rows.getFirst().get("supplierId")))) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "采购退货供应商必须与来源采购入库一致");
            }
            var product = productSnapshotService.resolveForReference(line.productId(), line.productCode(), "商品");
            var warehouseId = lookupService.lookupEnabledId("md_warehouse", line.warehouseCode(), "仓库");
            if (!product.id().equals(String.valueOf(rows.getFirst().get("productId")))
                || !warehouseId.equals(String.valueOf(rows.getFirst().get("warehouseId")))) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "采购退货物料和仓库必须与来源采购入库行一致");
            }
            currencies.add(String.valueOf(rows.getFirst().get("currency")));
        }
        if (currencies.size() != 1) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "一张采购退货单不能混用不同币种的采购入库单");
        }
        return existingId;
    }

    private void verifyAuditedSourcePurchaseIns(List<String> sourceBillNos) {
        for (var sourceBillNo : sourceBillNos.stream().distinct().sorted().toList()) {
            var statuses = jdbcTemplate.queryForList(
                """
                SELECT status FROM purchase_in b WHERE bill_no=? AND red_source_bill_id IS NULL
                  AND NOT EXISTS (SELECT FROM purchase_in r WHERE r.red_source_bill_id=b.id AND r.status<>'VOID')
                """,
                String.class,
                sourceBillNo
            );
            if (statuses.size() != 1 || !BillStatus.AUDITED.name().equals(statuses.getFirst())) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "来源入库行不存在、未审核、为红字或已有未作废红字单");
            }
        }
    }

    private String requiredStoredSource(Object value, String reason) {
        if (value == null || String.valueOf(value).isBlank()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, reason);
        }
        return String.valueOf(value).trim();
    }

    private Integer requiredStoredSourceLine(Object value) {
        if (!(value instanceof Number number) || number.intValue() <= 0) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "采购退货必须选择有效来源采购入库行号");
        }
        return number.intValue();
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

    public Map<String, Object> replenishmentPreview(String billNo) {
        return receiptQuantities.preview(billNo);
    }

    @TenantTransactional
    public Map<String, Object> reviewReplenishment(String billNo, ReplenishmentReviewRequest request) {
        TenantContext.requireTenant();
        if (request == null) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "缺少复核内容");
        if (request.expectedVersion()==null) throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"缺少版本");
        return receiptQuantities.review(billNo, request.expectedVersion(), request.snapshotToken(), request.reason());
    }

    public record ReplenishmentReviewRequest(Long expectedVersion, String snapshotToken, String reason) {}

    public record PurchaseReturnDraftRequest(
        String billNo,
        String supplierCode,
        String billDate,
        String department,
        String ownerName,
        String remark,
        List<PurchaseReturnLineRequest> lines,
        @com.fasterxml.jackson.annotation.JsonAlias("currencyCode") String currency,
        @JsonDeserialize(using=DecimalLiteral.class) BigDecimal exchangeRate,
        String fxStatus
    ) implements TradeSnapshots.Draft {
        public PurchaseReturnDraftRequest(String billNo, String supplierCode, String billDate, String department, String ownerName, String remark, List<PurchaseReturnLineRequest> lines) {
            this(billNo, supplierCode, billDate, department, ownerName, remark, lines, null, null, null);
        }

        public PurchaseReturnDraftRequest {
            if (lines == null || lines.isEmpty()) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "至少需要一条分录");
            }
        }
    }

    public record PurchaseReturnLineRequest(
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
        public PurchaseReturnLineRequest(String productId, String productCode, String warehouseCode, String sourceOrderNo, Integer sourceLineNo, BigDecimal qty, BigDecimal unitPrice, BigDecimal taxRate, String lineRemark) {
            this(productId, productCode, warehouseCode, sourceOrderNo, sourceLineNo, qty, unitPrice, taxRate, lineRemark, null, null, null, null, null, null, null, null, null, null, null);
        }

    }
}
