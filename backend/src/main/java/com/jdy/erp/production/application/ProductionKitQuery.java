package com.jdy.erp.production.application;

import java.util.List;
import java.util.Map;
import org.springframework.jdbc.core.JdbcTemplate;

/** Read-only, per-plan material demand. The same stock pool is compared once per plan. */
public final class ProductionKitQuery {
    private ProductionKitQuery() { }

    public static List<Map<String, Object>> rows(JdbcTemplate jdbc, String accountSetId, String planNo, boolean list) {
        return jdbc.queryForList(sql(list), planNo, planNo, list, accountSetId);
    }

    public static String sql(boolean list) {
        return """
            WITH demand AS (
                SELECT pl.id AS plan_id, pl.bill_no, pl.updated_at,
                       material.id AS material_id, material.code AS material_code,
                       material.name AS material_name, COALESCE(material.spec, '') AS spec,
                       COALESCE(material.unit, '') AS unit,
                       COALESCE(s.issue_warehouse_id, material.default_warehouse_id) AS warehouse_id,
                       MIN(plan_line.line_no) AS plan_line_no, MIN(s.line_no) AS line_no,
                       string_agg(DISTINCT b.code, '、' ORDER BY b.code) AS bom_code,
                       string_agg(DISTINCT COALESCE(plan_line.product_code_snapshot, finished.code), '、'
                           ORDER BY COALESCE(plan_line.product_code_snapshot, finished.code)) AS product_code,
                       string_agg(DISTINCT COALESCE(plan_line.product_name_snapshot, finished.name), '、'
                           ORDER BY COALESCE(plan_line.product_name_snapshot, finished.name)) AS product_name,
                       SUM(COALESCE(s.unit_qty, s.qty) * plan_line.planned_qty
                           + COALESCE(s.fixed_loss_qty, 0)
                           + COALESCE(s.unit_qty, s.qty) * plan_line.planned_qty * COALESCE(s.loss_rate, 0) / 100) AS required_qty
                FROM production_plan pl
                JOIN production_plan_line plan_line ON plan_line.plan_id = pl.id
                JOIN prod_bom b ON b.id = plan_line.bom_id
                JOIN md_product finished ON finished.id = plan_line.product_id
                JOIN prod_bom_line s ON s.bom_id = b.id
                JOIN md_product material ON material.id = s.material_id
                WHERE (?::text IS NULL OR pl.bill_no = ?) AND (NOT ? OR pl.status = 'AUDITED')
                GROUP BY pl.id, pl.bill_no, pl.updated_at, material.id, material.code,
                         material.name, material.spec, material.unit,
                         COALESCE(s.issue_warehouse_id, material.default_warehouse_id)
            ), stock AS (
                SELECT balance.product_id, balance.warehouse_id, SUM(balance.qty_available) AS available_qty
                FROM inv_stock_balance balance
                JOIN md_warehouse warehouse ON warehouse.id = balance.warehouse_id
                    AND warehouse.enabled = TRUE AND warehouse.audit_status = 'AUDITED'
                WHERE balance.account_set_id = ?::uuid
                GROUP BY balance.product_id, balance.warehouse_id
            ), analysis AS (
                SELECT demand.*, COALESCE(stock.available_qty, 0) AS available_qty,
                       GREATEST(required_qty - COALESCE(stock.available_qty, 0), 0) AS shortage_qty,
                       COALESCE(warehouse.code, '') AS warehouse_code,
                       COALESCE(warehouse.name, '未指定发料仓') AS warehouse_name
                FROM demand
                LEFT JOIN stock ON stock.product_id = demand.material_id AND stock.warehouse_id = demand.warehouse_id
                LEFT JOIN md_warehouse warehouse ON warehouse.id = demand.warehouse_id
            )
            SELECT plan_id::text || ':' || material_id::text || ':' || COALESCE(warehouse_id::text, 'none') AS id,
                   bill_no AS "planNo", plan_line_no AS "planLineNo", line_no AS "lineNo",
                   bom_code AS "bomCode", product_code AS "productCode", product_code AS "planProductCode",
                   product_name AS "productName", material_code AS "materialCode", material_name AS "materialName",
                   spec, unit, warehouse_code AS "issueWarehouseCode", warehouse_name AS "issueWarehouse",
                   %s AS "requiredQty", %s AS "availableQty", %s AS "shortageQty",
                   CASE WHEN shortage_qty = 0 THEN '齐套' ELSE '缺料' END AS status
            FROM analysis
            ORDER BY updated_at DESC, bill_no, material_code, warehouse_code, material_id, warehouse_id
            """.formatted(quantity("required_qty", list), quantity("available_qty", list), quantity("shortage_qty", list));
    }

    private static String quantity(String column, boolean formatted) {
        return formatted ? "trim(to_char(" + column + ", 'FM9999999990.####'))" : column;
    }
}
