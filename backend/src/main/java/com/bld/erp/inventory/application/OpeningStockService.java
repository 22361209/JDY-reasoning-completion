package com.bld.erp.inventory.application;

import com.bld.erp.shared.application.StockDecimal;

import java.math.BigDecimal;
import com.fasterxml.jackson.databind.annotation.JsonDeserialize;
import com.bld.erp.masterdata.application.PartnerPriceWriter.DecimalLiteral;
import java.util.HashSet;
import java.util.List;
import java.util.Map;

import com.bld.erp.shared.application.LookupService;
import com.bld.erp.shared.application.ProductSnapshotService;
import com.bld.erp.shared.application.ProductSnapshotService.Capability;
import com.bld.erp.shared.application.ValidationService;
import com.bld.erp.system.security.CurrentSessionService;
import com.bld.erp.system.application.AccountSetInventoryActivationService;
import com.bld.erp.system.tenant.TenantJdbc;
import com.bld.erp.system.tenant.TenantTransactional;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.http.HttpStatus;

@Service
public class OpeningStockService {
    private final TenantJdbc jdbcTemplate;
    private final LookupService lookupService;
    private final ProductSnapshotService productSnapshotService;
    private final ValidationService validationService;
    private final CurrentSessionService currentSessionService;
    private final AccountSetInventoryActivationService activationService;

    public OpeningStockService(
        TenantJdbc jdbcTemplate,
        LookupService lookupService,
        ProductSnapshotService productSnapshotService,
        ValidationService validationService,
        CurrentSessionService currentSessionService,
        AccountSetInventoryActivationService activationService
    ) {
        this.jdbcTemplate = jdbcTemplate;
        this.lookupService = lookupService;
        this.productSnapshotService = productSnapshotService;
        this.validationService = validationService;
        this.currentSessionService = currentSessionService;
        this.activationService = activationService;
    }

    public List<Map<String, Object>> rows() {
        return jdbcTemplate.queryForList("""
            SELECT o.id::text AS id, b.version::text AS version,
                   p.code AS "originalProductCode", w.code AS "originalWarehouseCode",
                   p.code AS "productCode",
                   p.name AS "productName",
                   COALESCE(p.spec, '') AS spec,
                   COALESCE(p.unit, '') AS unit,
                   w.code AS "warehouseCode",
                   w.name AS "warehouseName",
                   o.qty::text AS qty,
                   o.unit_cost::text AS "unitCost",
                   o.amount::text AS amount,
                   COALESCE(o.remark, '') AS remark,
                   COALESCE(o.updated_by_name, '') AS "updatedByName",
                   to_char(o.updated_at AT TIME ZONE (SELECT default_time_zone FROM sys_business_params WHERE id=1), 'YYYY-MM-DD HH24:MI:SS') AS "updatedAt"
            FROM inv_stock_opening o
            JOIN md_product p ON p.id = o.product_id
            JOIN md_warehouse w ON w.id = o.warehouse_id
            JOIN inv_stock_balance b ON b.product_id=o.product_id AND b.warehouse_id=o.warehouse_id
            ORDER BY p.code, w.code
            """);
    }

    @TenantTransactional
    public Map<String, Object> saveRows(List<OpeningStockLineRequest> lines) {
        return saveRows(lines, null);
    }

    @TenantTransactional
    public Map<String, Object> saveRows(List<OpeningStockLineRequest> lines, String expectedAccountSetId) {
        if (lines == null || lines.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "请至少录入一行期初库存");
        }
        activationService.assertOpeningEditable(expectedAccountSetId);
        var userId = currentSessionService.currentUserId();
        var keys = new HashSet<List<String>>();
        for (var line : lines) {
            if (line == null) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "期初行不能为空");
            var key = List.of(validationService.required(line.productCode(), "物料编码"),
                validationService.required(line.warehouseCode(), "仓库编码"));
            if (!keys.add(key)) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "同一物料和仓库只能录入一行");
        }
        productSnapshotService.lockReferences(lines, line -> null, OpeningStockLineRequest::productCode);
        for (var line : lines) {
            saveLine(userId, line);
        }
        return Map.of("ok", true, "rows", rows(), "activation", activationService.currentActivation());
    }

    private void saveLine(String userId, OpeningStockLineRequest line) {
        var productCode = validationService.required(line.productCode(), "物料编码");
        var warehouseCode = validationService.required(line.warehouseCode(), "仓库编码");
        var qty = StockDecimal.quantity(line.qty(), "期初数量");
        var unitCost = qty.signum() == 0 || line.unitCost() == null ? null : StockDecimal.price(line.unitCost());
        var amount = unitCost == null ? null : StockDecimal.amount(qty, unitCost);
        var productId = productSnapshotService.resolveForReference(null, productCode, "物料", Capability.INVENTORY).id();
        var warehouseId = lookupService.lookupEnabledId("md_warehouse", warehouseCode, "仓库");
        jdbcTemplate.update("""
            INSERT INTO inv_stock_balance (
                product_id, warehouse_id,
                qty_on_hand, qty_available, qty_reserved
            )
            VALUES (?::uuid, ?::uuid, 0, 0, 0)
            ON CONFLICT (product_id, warehouse_id) DO NOTHING
            """, productId, warehouseId);
        var oldRows = jdbcTemplate.queryForList("""
            SELECT version, qty_on_hand,
                   qty_reserved,
                   amount
            FROM inv_stock_balance
            WHERE product_id = ?::uuid
              AND warehouse_id = ?::uuid
            FOR UPDATE
            """, productId, warehouseId);
        var oldQty = BigDecimal.class.cast(oldRows.getFirst().get("qty_on_hand"));
        var oldReserved = BigDecimal.class.cast(oldRows.getFirst().get("qty_reserved"));
        var oldAmount = oldRows.getFirst().get("amount") == null
            ? BigDecimal.ZERO
            : BigDecimal.class.cast(oldRows.getFirst().get("amount"));
        if (qty.compareTo(oldReserved) < 0) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "期初数量不能小于已预留数量");
        }
        // The balance version changes in this transaction even for a remark-only save.
        String openingId;
        if (line.id() == null) {
            if (line.expectedVersion() != null || line.originalProductCode() != null || line.originalWarehouseCode() != null)
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "请提供完整的期初行身份");
            var inserted = jdbcTemplate.queryForList("""
                INSERT INTO inv_stock_opening (product_id, warehouse_id, qty, unit_cost, amount, remark, updated_by, updated_by_name)
                VALUES (?::uuid, ?::uuid, ?, ?, ?, ?, ?::uuid, ?)
                ON CONFLICT (product_id, warehouse_id) DO NOTHING RETURNING id::text
                """, String.class, productId, warehouseId, qty, unitCost, amount, line.remark(), userId, currentSessionService.currentDisplayName());
            if (inserted.isEmpty()) throw stale();
            openingId = inserted.getFirst();
        } else {
            openingId = StockCountBaselineService.uuid(line.id(), "期初行");
            if (line.originalProductCode() == null || line.originalWarehouseCode() == null)
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "请提供原物料和仓库");
            var expected = StockCountBaselineService.version(line.expectedVersion());
            if (!productCode.equals(line.originalProductCode()) || !warehouseCode.equals(line.originalWarehouseCode())
                || expected != ((Number) oldRows.getFirst().get("version")).longValue()) throw stale();
            if (jdbcTemplate.update("""
                UPDATE inv_stock_opening SET qty=?, unit_cost=?, amount=?, remark=?, updated_by=?::uuid,
                    updated_by_name=?, updated_at=now()
                WHERE id=?::uuid AND product_id=?::uuid AND warehouse_id=?::uuid
                """, qty, unitCost, amount, line.remark(), userId, currentSessionService.currentDisplayName(),
                openingId, productId, warehouseId) != 1) throw stale();
        }
        jdbcTemplate.update("""
            UPDATE inv_stock_balance
            SET qty_on_hand = ?,
                qty_available = ?,
                unit_cost = ?,
                amount = ?,
                updated_at = now(),
                version = version + 1
            WHERE product_id = ?::uuid
              AND warehouse_id = ?::uuid
            """, qty, qty.subtract(oldReserved), qty.signum() == 0 ? null : unitCost, amount, productId, warehouseId);
        var qtyDelta = qty.subtract(oldQty);
        var amountDelta = amount == null && oldRows.getFirst().get("amount") == null
            ? null : (amount == null ? BigDecimal.ZERO : amount).subtract(oldAmount);
        jdbcTemplate.update("""
            INSERT INTO inv_stock_txn (
                txn_type, product_id, warehouse_id, qty_delta,
                source_bill_type, source_bill_id, source_bill_line_id,
                source_bill_no, source_bill_date, posting_action,
                qty_on_hand_after, trace_quality, unit_cost, amount, occurred_at
            )
            SELECT
                'OPENING_STOCK', ?::uuid, ?::uuid, ?,
                'OPENING_STOCK', ?::uuid, ?::uuid,
                ?, (fact_clock.occurred_at AT TIME ZONE (SELECT default_time_zone FROM sys_business_params WHERE id=1))::date,
                'AUDIT', ?, 'CONTROLLED', ?, ?, fact_clock.occurred_at
            FROM (SELECT clock_timestamp() AS occurred_at) fact_clock
            """,
            productId, warehouseId, qtyDelta,
            openingId, openingId, "OPENING-" + openingId,
            qty, unitCost, amountDelta
        );
    }

    private ResponseStatusException stale() {
        return new ResponseStatusException(HttpStatus.CONFLICT, "期初行已变化或物料仓库不匹配，请刷新后重新录入");
    }

    public record OpeningStockLineRequest(String productCode, String warehouseCode, @JsonDeserialize(using = DecimalLiteral.Measurement.class) BigDecimal qty,
        @JsonDeserialize(using = DecimalLiteral.Measurement.class) BigDecimal unitCost,
        String remark, String id, String originalProductCode, String originalWarehouseCode, String expectedVersion) {
        public OpeningStockLineRequest(String productCode, String warehouseCode, BigDecimal qty, BigDecimal cost, String remark) {
            this(productCode, warehouseCode, qty, cost, remark, null, null, null, null);
        }
    }
}
