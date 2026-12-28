package com.bld.erp.inventory.api;

import java.math.BigDecimal;
import com.fasterxml.jackson.databind.annotation.JsonDeserialize;
import com.bld.erp.masterdata.application.PartnerPriceWriter.DecimalLiteral;
import java.util.List;
import java.util.Map;

import com.bld.erp.shared.application.BillLifecycleService;
import com.bld.erp.shared.application.LookupService;
import com.bld.erp.shared.application.OperationLogCommand;
import com.bld.erp.shared.application.OperationLogService;
import com.bld.erp.system.security.RequirePermission;
import com.fasterxml.jackson.databind.JsonNode;
import java.util.UUID;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import com.bld.erp.system.tenant.TenantJdbc;
import com.bld.erp.system.tenant.TenantTransactional;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/inventory/stock-alert-settings")
public class StockAlertSettingController {
    private final TenantJdbc jdbcTemplate;
    private final LookupService lookupService;
    private final OperationLogService operationLogService;

    public StockAlertSettingController(
        TenantJdbc jdbcTemplate,
        LookupService lookupService,
        OperationLogService operationLogService
    ) {
        this.jdbcTemplate = jdbcTemplate;
        this.lookupService = lookupService;
        this.operationLogService = operationLogService;
    }

    @GetMapping
    @RequirePermission("inventory.stock.view")
    public List<Map<String, Object>> list() {
        return jdbcTemplate.queryForList("""
            SELECT s.id::text AS id,
                   s.version AS version,
                   p.code AS "productCode",
                   p.name AS "productName",
                   COALESCE(p.spec, '') AS spec,
                   p.unit,
                   w.code AS "warehouseCode",
                   w.name AS "warehouseName",
                   trim_scale(s.safety_qty)::text AS "safetyQty",
                   trim_scale(s.max_qty)::text AS "maxQty",
                   to_char(s.updated_at, 'YYYY-MM-DD HH24:MI') AS "updatedAt"
            FROM inv_safety_stock_setting s
            JOIN md_product p ON p.id = s.product_id
            JOIN md_warehouse w ON w.id = s.warehouse_id
            ORDER BY p.code, w.code
            """);
    }

    @PutMapping
    @RequirePermission("inventory.stock_alert.manage")
    @TenantTransactional
    public Map<String, Object> upsert(@RequestBody StockAlertSettingRequest request) {
        var productId = lookupService.lookupEnabledIdForReference("md_product", request.productCode(), "商品");
        var warehouseId = lookupService.lookupEnabledId("md_warehouse", request.warehouseCode(), "仓库");
        var safetyQty = positiveOrZero(request.safetyQty(), "最低安全量不能小于 0");
        var maxQty = request.maxQty();
        for (var qty : new BigDecimal[]{safetyQty, maxQty}) {
            if (qty != null && (qty.scale() > 4 || qty.precision() - qty.scale() > 14))
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "库存数量整数最多14位，小数最多4位");
        }
        if (maxQty != null && maxQty.compareTo(safetyQty) < 0) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "最高库存不能小于最低安全量");
        }
        if ((request.id() == null) != (request.expectedVersion() == null)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "编辑安全库存须同时提供原记录标识和版本");
        }
        var rows = request.expectedVersion() == null ? jdbcTemplate.queryForList("""
            INSERT INTO inv_safety_stock_setting (product_id, warehouse_id, safety_qty, max_qty)
            VALUES (?::uuid, ?::uuid, ?, ?)
            ON CONFLICT (product_id, warehouse_id) DO NOTHING
            RETURNING id::text AS id, version
            """, productId, warehouseId, safetyQty, maxQty) : jdbcTemplate.queryForList("""
            UPDATE inv_safety_stock_setting SET safety_qty=?, max_qty=?, updated_at=now(), version=version+1
            WHERE product_id=?::uuid AND warehouse_id=?::uuid AND id=? AND version=?
            RETURNING id::text AS id, version
            """, safetyQty, maxQty, productId, warehouseId, request.id(), request.expectedVersion());
        if (rows.isEmpty()) throw new ResponseStatusException(HttpStatus.CONFLICT, "安全库存设置已变化，请刷新后重新编辑");
        return rows.getFirst();
    }

    @DeleteMapping("/{id}")
    @RequirePermission("inventory.stock_alert.manage")
    @TenantTransactional
    public Map<String, Object> delete(
        @PathVariable String id,
        @RequestParam(required = false) String expectedVersion,
        @RequestBody(required = false) JsonNode body
    ) {
        var version = BillLifecycleService.parseExpectedVersion(body, expectedVersion);
        UUID targetId;
        try {
            targetId = UUID.fromString(id == null ? "" : id.trim());
        } catch (IllegalArgumentException invalid) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "安全库存设置标识无效");
        }
        var rows = jdbcTemplate.queryForList("""
            SELECT s.id::text AS id,
                   s.version AS version,
                   p.code AS product_code,
                   w.code AS warehouse_code
            FROM inv_safety_stock_setting s
            JOIN md_product p ON p.id = s.product_id
            JOIN md_warehouse w ON w.id = s.warehouse_id
            WHERE s.id = ?
            FOR UPDATE OF s
            """, targetId);
        if (rows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "安全库存设置不存在");
        }
        var row = rows.getFirst();
        if (((Number) row.get("version")).longValue() != version) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "安全库存设置已变化，请刷新后重试");
        }
        var deleted = jdbcTemplate.update(
            "DELETE FROM inv_safety_stock_setting WHERE id = ? AND version = ?",
            targetId,
            version
        );
        if (deleted != 1) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "安全库存设置已变化，请刷新后重试");
        }
        var targetNo = row.get("product_code") + "@" + row.get("warehouse_code");
        operationLogService.logCurrent(OperationLogCommand.success(
            "INVENTORY",
            "DELETE",
            "inv_safety_stock_setting",
            targetId,
            targetNo,
            OperationLogCommand.state(OperationLogCommand.StateField.VERSION, version),
            OperationLogCommand.state(OperationLogCommand.StateField.STATUS, "DELETED")
        ));
        return Map.of("deleted", true);
    }

    private BigDecimal positiveOrZero(BigDecimal value, String message) {
        if (value == null || value.compareTo(BigDecimal.ZERO) < 0) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, message);
        }
        return value;
    }

    @ExceptionHandler(DataIntegrityViolationException.class)
    @ResponseStatus(HttpStatus.BAD_REQUEST)
    public Map<String, Object> handleDataIntegrity(DataIntegrityViolationException exception) {
        return Map.of("message", "安全库存设置不符合库存阈值约束");
    }

    public record StockAlertSettingRequest(
        String productCode,
        String warehouseCode,
        @JsonDeserialize(using = DecimalLiteral.Measurement.class) BigDecimal safetyQty,
        @JsonDeserialize(using = DecimalLiteral.Measurement.class) BigDecimal maxQty,
        UUID id,
        Long expectedVersion
    ) {
    }
}
