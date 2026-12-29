package com.bld.erp.shared.application;

import com.bld.erp.system.tenant.TenantContext;
import com.bld.erp.system.tenant.TenantJdbc;
import com.fasterxml.jackson.annotation.JsonAlias;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

@Service
public class StockSnapshotQueryService {
    public record Line(UUID productId, @JsonAlias("materialCode") String productCode, String warehouseCode) {}

    private static final int LIMIT = 200;
    private static final ObjectMapper JSON = new ObjectMapper();
    private final TenantJdbc jdbc;

    public StockSnapshotQueryService(TenantJdbc jdbc) {
        this.jdbc = jdbc;
    }

    // requested(position, product_id, warehouse_id). Sum each source independently so that
    // multiple open orders never multiply balances. A missing warehouse means all warehouses.
    private static final String SNAPSHOTS = """
        , pairs AS (
            SELECT DISTINCT product_id, warehouse_id FROM requested
        ), balances AS (
            SELECT k.product_id, k.warehouse_id, SUM(b.qty_on_hand) AS on_hand,
                   SUM(b.qty_reserved) AS reserved, SUM(b.qty_available) AS available
            FROM pairs k JOIN inv_stock_balance b ON b.product_id = k.product_id
                AND (k.warehouse_id IS NULL OR b.warehouse_id = k.warehouse_id)
            GROUP BY k.product_id, k.warehouse_id
        ), transit AS (
            SELECT k.product_id, k.warehouse_id, SUM(GREATEST(0, pol.qty - pol.received_qty)) AS qty
            FROM pairs k JOIN purchase_order_line pol ON pol.product_id = k.product_id
                AND (k.warehouse_id IS NULL OR pol.warehouse_id = k.warehouse_id)
            JOIN purchase_order po ON po.id = pol.order_id
            WHERE po.status = 'AUDITED' AND pol.qty > pol.received_qty
            GROUP BY k.product_id, k.warehouse_id
        )
        SELECT r.position, trim_scale(COALESCE(b.on_hand, 0))::text AS "stockOnHand",
               trim_scale(COALESCE(b.reserved, 0))::text AS "stockReserved",
               trim_scale(COALESCE(b.available, 0))::text AS "stockAvailable",
               trim_scale(COALESCE(t.qty, 0))::text AS "stockInTransit"
        FROM requested r
        LEFT JOIN balances b ON b.product_id = r.product_id AND b.warehouse_id IS NOT DISTINCT FROM r.warehouse_id
        LEFT JOIN transit t ON t.product_id = r.product_id AND t.warehouse_id IS NOT DISTINCT FROM r.warehouse_id
        """;

    private static final String PREVIEW = """
        WITH requested AS (
            SELECT i.ordinality - 1 AS position, p.id AS product_id, w.id AS warehouse_id
            FROM ROWS FROM (jsonb_to_recordset(?::jsonb) AS
                ("productId" uuid, "productCode" text, "warehouseCode" text)) WITH ORDINALITY AS i
            JOIN md_product p ON p.id = i."productId"
                OR (i."productId" IS NULL AND p.code = btrim(i."productCode"))
            LEFT JOIN md_warehouse w ON w.code = NULLIF(btrim(i."warehouseCode"), '')
            WHERE NULLIF(btrim(i."warehouseCode"), '') IS NULL OR w.id IS NOT NULL
        )
        """ + SNAPSHOTS;

    public List<Map<String, Object>> preview(List<Line> lines) {
        TenantContext.requireTenant();
        if (lines == null || lines.isEmpty() || lines.size() > LIMIT)
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "每次库存查询限 1 至 200 行");
        for (var line : lines) {
            if (line == null || (line.productId() == null && (line.productCode() == null || line.productCode().isBlank()))
                    || invalid(line.productCode()) || invalid(line.warehouseCode()))
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "请检查物料和仓库编码");
        }
        return jdbc.queryForList(PREVIEW, JSON.valueToTree(lines).toString());
    }

    /** Enrich the exact detail rows just read, without re-reading a draft that may have changed. */
    public void attach(List<Map<String, Object>> rows) {
        for (int start = 0; start < rows.size(); start += LIMIT) {
            var batch = rows.subList(start, Math.min(start + LIMIT, rows.size()));
            var pairs = batch.stream().map(row -> new Line(UUID.fromString((String) row.get("productId")),
                null, (String) row.get("warehouseCode"))).toList();
            for (var snapshot : preview(pairs)) {
                var row = batch.get(((Number) snapshot.get("position")).intValue());
                for (var key : List.of("stockOnHand", "stockReserved", "stockAvailable", "stockInTransit"))
                    row.put(key, snapshot.get(key));
            }
        }
    }

    private static boolean invalid(String code) {
        return code != null && (code.length() > 256 || code.indexOf(0) >= 0);
    }
}
