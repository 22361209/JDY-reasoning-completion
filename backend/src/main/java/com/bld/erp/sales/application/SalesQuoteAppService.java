package com.bld.erp.sales.application;

import java.math.BigDecimal;
import com.bld.erp.shared.application.TradeSnapshots;
import com.bld.erp.shared.application.DocumentFxCalculator;
import com.fasterxml.jackson.databind.annotation.JsonDeserialize;
import com.bld.erp.masterdata.application.PartnerPriceWriter.DecimalLiteral;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;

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
import com.bld.erp.system.tenant.TenantJdbc;
import com.bld.erp.system.tenant.TenantTransactional;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

@Service
public class SalesQuoteAppService {
    @org.springframework.beans.factory.annotation.Autowired
    private com.bld.erp.shared.application.DocumentDateGuard dateGuard;

    private static final String BILL_TABLE = "sales_quote";
    private static final BillLifecycleTarget LIFECYCLE_TARGET = new BillLifecycleTarget(BILL_TABLE, "sales_quote_line", "quote_id", "SALES", "sales_quote");

    private static final TradeSnapshots.Kind KIND = TradeSnapshots.Kind.SALES_QUOTE;
    private final TradeSnapshots snapshots;
    private final TenantJdbc jdbcTemplate;
    private final LookupService lookupService;
    private final ValidationService validationService;
    private final BillLifecycleService lifecycleService;
    private final NumberingService numberingService;
    private final CurrentSessionService currentSessionService;
    private final TaxAmountCalculator taxAmountCalculator;
    private final ProductSnapshotService productSnapshotService;

    public SalesQuoteAppService(
        TradeSnapshots snapshots, TenantJdbc jdbcTemplate,
        LookupService lookupService,
        ValidationService validationService,
        BillLifecycleService lifecycleService,
        NumberingService numberingService,
        CurrentSessionService currentSessionService,
        TaxAmountCalculator taxAmountCalculator,
        ProductSnapshotService productSnapshotService
    ) {
        this.snapshots = snapshots;
        this.jdbcTemplate = jdbcTemplate;
        this.lookupService = lookupService;
        this.validationService = validationService;
        this.lifecycleService = lifecycleService;
        this.numberingService = numberingService;
        this.currentSessionService = currentSessionService;
        this.taxAmountCalculator = taxAmountCalculator;
        this.productSnapshotService = productSnapshotService;
    }

    @TenantTransactional
    public Map<String, Object> saveDraft(SalesQuoteDraftRequest request) {
        var previous = snapshots.before(KIND, request);
        dateGuard.check("sales_quote",request.billNo(),request.billDate());
        request.lines().forEach(line -> validationService.positive(line.qty(), "报价数量"));
        lifecycleService.requireDraftVersion("sales_quote", request.billNo(), request.expectedVersion());
        var billNo = numberingService.assignBillNo("salesQuote", request.billNo());
        var customerId = lookupService.lookupEnabledId("md_customer", request.customerCode(), "客户");
        var validUntil = LocalDate.parse(validationService.required(request.validUntil(), "报价有效期"));
        var totalAmount = request.lines().stream()
            .map(line -> taxAmountCalculator.calculate(line.qty(), line.enteredPrice(), line.taxRate(), Boolean.TRUE.equals(line.taxIncluded())).priceTaxTotal())
            .reduce(BigDecimal.ZERO, BigDecimal::add);
        var ownerName = currentSessionService.currentDisplayName();
        var createdBy = currentSessionService.currentUserId();
        var quotes = jdbcTemplate.queryForList("""
            INSERT INTO sales_quote (bill_no, customer_id, bill_date, valid_until, department, status, enabled, total_amount, owner_name, remark, created_by, created_by_name)
            VALUES (?, ?::uuid, ?, ?, ?, ?, TRUE, ?, ?, ?, ?::uuid, ?)
            ON CONFLICT (bill_no) DO UPDATE
            SET customer_id = EXCLUDED.customer_id,
                bill_date = EXCLUDED.bill_date,
                valid_until = EXCLUDED.valid_until,
                status = EXCLUDED.status,
                total_amount = EXCLUDED.total_amount,
                owner_name = EXCLUDED.owner_name,
                remark = EXCLUDED.remark,
                updated_at = now(),
                version = sales_quote.version + 1
            WHERE sales_quote.status = 'DRAFT' AND sales_quote.version = ?
            RETURNING version, id::text AS id, bill_no AS "billNo", total_amount AS "totalAmount"
            """,
            billNo,
            customerId,
            LocalDate.parse(validationService.required(request.billDate(), "业务日期")),
            validUntil,
            com.bld.erp.system.security.CurrentSessionService.tenantActorDepartment(),
            BillStatus.DRAFT.name(),
            totalAmount,
            ownerName,
            validationService.optionalText(request.remark()),
            createdBy, currentSessionService.currentDisplayName(), request.expectedVersion()
        );
        if (quotes.size() != 1) throw new ResponseStatusException(HttpStatus.CONFLICT, "报价单已变化");
        var quote = quotes.getFirst();
        var quoteId = quote.get("id");
        jdbcTemplate.update("DELETE FROM sales_quote_line WHERE quote_id = ?::uuid", quoteId);
        var lineNo = 1;
        productSnapshotService.lockReferences(request.lines(), line -> line.productId(), line -> line.productCode());
        for (var line : request.lines()) {
            var product = productSnapshotService.resolveForReference(line.productId(), line.productCode(), "商品", Capability.SALE);
            var warehouseId = optionalWarehouseId(line.warehouseCode());
            var amounts = taxAmountCalculator.calculate(line.qty(), line.enteredPrice(), line.taxRate(), Boolean.TRUE.equals(line.taxIncluded()));
            jdbcTemplate.update("""
                INSERT INTO sales_quote_line (quote_id, line_no, product_id, product_code_snapshot, product_name_snapshot, product_spec_snapshot, warehouse_id, qty, unit_price, amount, tax_rate, tax_amount, price_tax_total, customer_material_code, customer_order_no, line_remark, plan_delivery_date)
                VALUES (?::uuid, ?, ?::uuid, ?, ?, ?, ?::uuid, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                quoteId,
                lineNo,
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
        return snapshots.save(KIND, billNo, request, previous, quote);
    }

    @TenantTransactional
    public Map<String, Object> audit(String rawBillNo, Long expectedVersion) {
        var billNo = rawBillNo.trim();
        snapshots.known(KIND, billNo);
        productSnapshotService.requireForBill(LIFECYCLE_TARGET, billNo, Capability.SALE);
        lifecycleService.guardPositiveLineQuantities(LIFECYCLE_TARGET, billNo, "报价数量必须大于 0");
        return lifecycleService.transitionVersioned(expectedVersion,
            BILL_TABLE,
            billNo,
            BillStatus.DRAFT,
            BillStatus.AUDITED,
            "id::text AS id, bill_no AS \"billNo\", status",
            "SALES",
            "AUDIT",
            "sales_quote",
            "销售报价单不存在或状态不允许操作"
        );
    }

    @TenantTransactional
    public Map<String, Object> reverse(String billNo, Long expectedVersion) {
        snapshots.lock();
        if (!jdbcTemplate.queryForList("""
            SELECT 1 FROM sales_order_line l JOIN sales_order o ON o.id=l.order_id
            WHERE l.source_order_no=? AND o.status<>'VOID'
            """,billNo.trim()).isEmpty()) throw new ResponseStatusException(HttpStatus.CONFLICT,"已有非作废销售订单引用，不能反审核报价");
        return lifecycleService.transitionVersioned(expectedVersion,
            BILL_TABLE,
            billNo,
            BillStatus.AUDITED,
            BillStatus.DRAFT,
            "id::text AS id, bill_no AS \"billNo\", status",
            "SALES",
            "REVERSE",
            "sales_quote",
            "销售报价单不存在或不能反审核"
        );
    }

    @TenantTransactional
    public Map<String, Object> delete(String billNo, Long expectedVersion) {
        snapshots.lock();
        return lifecycleService.deleteDraft(LIFECYCLE_TARGET, billNo, expectedVersion, "只有草稿销售报价单可以删除");
    }

    public Map<String, Object> setValid(String billNo, boolean valid) {
        if (valid) {
            var expired = jdbcTemplate.queryForObject("""
                SELECT COUNT(*)
                FROM sales_quote
                WHERE bill_no = ?
                  AND status = ?
                  AND valid_until < CURRENT_DATE
                """, Integer.class, billNo, BillStatus.AUDITED.name());
            if (expired != null && expired > 0) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "报价已超过有效期，需先延长有效期后重新保存");
            }
        }
        var rows = jdbcTemplate.queryForList("""
            UPDATE sales_quote
            SET enabled = ?, updated_at = now(), version = version + 1
            WHERE bill_no = ?
              AND status = ?
            RETURNING id::text AS id, bill_no AS "billNo", enabled, version
            """, valid, billNo, BillStatus.AUDITED.name());
        if (rows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "只有已审核销售报价单可以设为有效或失效");
        }
        return Map.of("action", valid ? "VALID" : "INVALID", "document", rows.get(0));
    }

    public Map<String, Object> detail(String billNo) {
        var rows = jdbcTemplate.queryForList("""
            SELECT sq.id::text AS id,
                   sq.bill_no AS "billNo",
                   c.code AS "customerCode",
                   c.name AS customer,
                   to_char(sq.bill_date, 'YYYY-MM-DD') AS "billDate",
                   to_char(sq.valid_until, 'YYYY-MM-DD') AS "validUntil",
                   sq.department,
                   sq.status, sq.version,
                   sq.enabled,
                   sq.total_amount AS "totalAmount",
                   sq.owner_name AS "ownerName",
                   COALESCE(sq.created_by_name, sq.owner_name, '') AS "createdByName",
                   COALESCE(sq.remark, '') AS remark
            FROM sales_quote sq
            JOIN md_customer c ON c.id = sq.customer_id
            WHERE sq.bill_no = ?
            """, billNo);
        if (rows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "销售报价单不存在");
        }
        var lines = detailLines(billNo);
        return snapshots.detail(KIND, billNo.trim(), Map.of("action", "DETAIL", "document", rows.get(0), "lines", lines));
    }

    public Map<String, Object> selectableLines(String customerCode) {
        var rows = jdbcTemplate.queryForList("""
            SELECT sq.bill_no AS "billNo",
                   c.code AS "customerCode",
                   c.name AS customer,
                   to_char(sq.bill_date, 'YYYY-MM-DD') AS "billDate",
                   to_char(sq.valid_until, 'YYYY-MM-DD') AS "validUntil",
                   sq.department,
                   sq.owner_name AS "ownerName",
                   l.line_no AS "lineNo",
                   l.product_id::text AS "productId",
                   COALESCE(l.product_code_snapshot, p.code) AS "productCode",
                   COALESCE(l.product_name_snapshot, p.name) AS "productName",
                   COALESCE(l.product_spec_snapshot, p.spec, '') AS spec,
                   COALESCE(l.product_unit_snapshot, p.unit, '') AS unit,
                   trim_scale(COALESCE(l.net_weight_snapshot, p.net_weight))::text AS "netWeight",
                   trim_scale(COALESCE(l.gross_weight_snapshot, p.gross_weight))::text AS "grossWeight",
                   COALESCE(w.code, default_w.code, '') AS "warehouseCode",
                   l.qty AS "sourceQty",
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
                   COALESCE(l.customer_material_code, '') AS "customerMaterialCode",
                   COALESCE(l.customer_order_no, '') AS "customerOrderNo",
                   COALESCE(l.line_remark, '') AS "lineRemark",
                   to_char(l.plan_delivery_date, 'YYYY-MM-DD') AS "planDeliveryDate"
            FROM sales_quote sq
            JOIN md_customer c ON c.id = sq.customer_id
            JOIN sales_quote_line l ON l.quote_id = sq.id
            JOIN md_product p ON p.id = l.product_id
            LEFT JOIN md_warehouse w ON w.id = l.warehouse_id AND w.enabled AND w.audit_status='AUDITED'
            LEFT JOIN md_warehouse default_w ON default_w.id=p.default_warehouse_id
              AND default_w.enabled AND default_w.audit_status='AUDITED'
            WHERE c.code = ?
              AND sq.status = ?
              AND sq.enabled = TRUE
              AND sq.valid_until >= CURRENT_DATE
              AND NOT EXISTS (
                  SELECT 1
                  FROM sales_order_line sol
                  JOIN sales_order so ON so.id = sol.order_id
                  WHERE sol.source_order_no = sq.bill_no
                    AND sol.source_line_no = l.line_no
                    AND so.status <> 'VOID'
              )
            ORDER BY sq.bill_date DESC, sq.updated_at DESC, sq.bill_no DESC, l.line_no
            """, customerCode == null ? "" : customerCode.trim(), BillStatus.AUDITED.name());
        return Map.of("customerCode", customerCode == null ? "" : customerCode.trim(),
            "lines", DocumentSourceProjection.projectRows("sales-quote-source-selector", rows));
    }

    private List<Map<String, Object>> detailLines(String billNo) {
        return jdbcTemplate.queryForList("""
            SELECT l.line_no AS "lineNo",
                   l.product_id::text AS "productId",
                   COALESCE(l.product_code_snapshot, p.code) AS "productCode",
                   COALESCE(l.product_name_snapshot, p.name) AS "productName",
                   COALESCE(l.product_spec_snapshot, p.spec, '') AS spec,
                   COALESCE(l.product_unit_snapshot, p.unit, '') AS unit,
                   trim_scale(COALESCE(l.net_weight_snapshot, p.net_weight))::text AS "netWeight",
                   trim_scale(COALESCE(l.gross_weight_snapshot, p.gross_weight))::text AS "grossWeight",
                   COALESCE(w.code, default_w.code, '') AS "warehouseCode",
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
                   to_char(l.plan_delivery_date, 'YYYY-MM-DD') AS "planDeliveryDate"
            FROM sales_quote_line l
            JOIN sales_quote sq ON sq.id = l.quote_id
            JOIN md_product p ON p.id = l.product_id
            LEFT JOIN md_warehouse w ON w.id = l.warehouse_id AND w.enabled AND w.audit_status='AUDITED'
            LEFT JOIN md_warehouse default_w ON default_w.id=p.default_warehouse_id
              AND default_w.enabled AND default_w.audit_status='AUDITED'
            WHERE sq.bill_no = ?
            ORDER BY l.line_no
            """, billNo);
    }

    private String optionalWarehouseId(String warehouseCode) {
        var code = validationService.optionalText(warehouseCode);
        if (code == null) {
            return null;
        }
        return lookupService.lookupEnabledId("md_warehouse", code, "仓库");
    }

    private LocalDate optionalDate(String dateText) {
        var normalized = validationService.optionalText(dateText);
        return normalized == null ? null : LocalDate.parse(normalized);
    }

    public record SalesQuoteDraftRequest(
        String billNo,
        String customerCode,
        String billDate,
        String department,
        String ownerName,
        String remark,
        String validUntil,
        List<SalesQuoteLineRequest> lines,
        @com.fasterxml.jackson.annotation.JsonAlias("currencyCode") String currency,
        @JsonDeserialize(using=DecimalLiteral.class) BigDecimal exchangeRate,
        String fxStatus,
        Long expectedVersion
    ) implements TradeSnapshots.Draft {
        public SalesQuoteDraftRequest(String billNo,
                String customerCode,
                String billDate,
                String department,
                String ownerName,
                String remark,
                String validUntil,
                List<SalesQuoteLineRequest> lines) {
            this(billNo, customerCode, billDate, department, ownerName, remark, validUntil, lines, null, null, null, null);
        }

        public SalesQuoteDraftRequest {
            if (lines == null || lines.isEmpty()) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "至少需要一条报价明细");
            }
        }
    }

    public record SalesQuoteLineRequest(
        String productId,
        String productCode,
        String warehouseCode,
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
        String fxStatus
    ) implements TradeSnapshots.Line {
        public SalesQuoteLineRequest(String productId,
                String productCode,
                String warehouseCode,
                BigDecimal qty,
                BigDecimal unitPrice,
                BigDecimal taxRate,
                String customerMaterialCode,
                String customerOrderNo,
                String lineRemark,
                String planDeliveryDate) {
            this(productId, productCode, warehouseCode, qty, unitPrice, taxRate, customerMaterialCode, customerOrderNo, lineRemark, planDeliveryDate, null, null, null, null, null, null, null, null, null, null, null);
        }

    }
}
