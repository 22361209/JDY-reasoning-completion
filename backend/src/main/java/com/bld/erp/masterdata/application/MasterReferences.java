package com.bld.erp.masterdata.application;

import com.bld.erp.system.tenant.TenantJdbc;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

/** Call with master records already locked. Resolve foreign keys once per batch. */
public record MasterReferences(TenantJdbc jdbcTemplate) {
    // Routing stores the resolved workshop name (including when selected by code).
    public void requireWorkshopOutsideRoutes(String code) {
        if (Boolean.TRUE.equals(jdbcTemplate.queryForObject("""
            SELECT EXISTS (SELECT FROM prod_routing_step s JOIN md_production_department d
              ON s.workshop=btrim(d.name) WHERE s.exec_mode='IN_HOUSE' AND d.code=?)
            """,Boolean.class,code)))
            throw new ResponseStatusException(HttpStatus.CONFLICT,"该车间已被工艺路线引用，请先调整责任车间");
    }

    public boolean customerHasShipmentPhotoTask(UUID id) {
        return Boolean.TRUE.equals(jdbcTemplate.queryForObject(
            "SELECT EXISTS (SELECT FROM shipment_photo_task WHERE customer_id=?)",Boolean.class,id));
    }

    public boolean customerHasExportTitle(UUID id) {
        return Boolean.TRUE.equals(jdbcTemplate.queryForObject(
            "SELECT EXISTS (SELECT FROM sales_export_consignee WHERE customer_id=?)",Boolean.class,id));
    }

    // Only two references are foreign keys. Frozen document units survive a later
    // product edit, so they must also be checked against the locked unit code.
    public boolean unitReferenced(UUID id) {
        return Boolean.TRUE.equals(jdbcTemplate.queryForObject("""
            SELECT EXISTS (
                SELECT FROM md_product WHERE unit_id=u.id OR u.code IN (unit,sale_unit,purchase_unit,bom_unit)
                UNION ALL SELECT FROM md_product_category WHERE default_unit_code=u.code
                UNION ALL SELECT FROM inv_transfer_item WHERE unit=u.code
                UNION ALL SELECT FROM delivery_notice_line WHERE product_unit_snapshot=u.code
                UNION ALL SELECT FROM other_stock_in_line WHERE product_unit_snapshot=u.code
                UNION ALL SELECT FROM other_stock_out_line WHERE product_unit_snapshot=u.code
                UNION ALL SELECT FROM outsourcing_material_issue_line WHERE product_unit_snapshot=u.code
                UNION ALL SELECT FROM outsourcing_receipt_line WHERE product_unit_snapshot=u.code
                UNION ALL SELECT FROM outsourcing_return_line WHERE product_unit_snapshot=u.code
                UNION ALL SELECT FROM outsourcing_scrap_line WHERE product_unit_snapshot=u.code
                UNION ALL SELECT FROM outsourcing_work_order_component WHERE product_unit_snapshot=u.code
                UNION ALL SELECT FROM outsourcing_work_order_line WHERE product_unit_snapshot=u.code
                UNION ALL SELECT FROM production_completion_line WHERE product_unit_snapshot=u.code
                UNION ALL SELECT FROM production_material_issue_line WHERE product_unit_snapshot=u.code
                UNION ALL SELECT FROM production_material_return_line WHERE product_unit_snapshot=u.code
                UNION ALL SELECT FROM production_material_scrap_line WHERE product_unit_snapshot=u.code
                UNION ALL SELECT FROM production_plan WHERE product_unit_snapshot=u.code
                UNION ALL SELECT FROM production_plan_line WHERE product_unit_snapshot=u.code
                UNION ALL SELECT FROM production_task WHERE product_unit_snapshot=u.code
                UNION ALL SELECT FROM production_task_material_snapshot WHERE product_unit_snapshot=u.code
                UNION ALL SELECT FROM purchase_in_line WHERE product_unit_snapshot=u.code
                UNION ALL SELECT FROM purchase_order_line WHERE product_unit_snapshot=u.code
                UNION ALL SELECT FROM purchase_plan_line WHERE product_unit_snapshot=u.code
                UNION ALL SELECT FROM purchase_requisition_line WHERE product_unit_snapshot=u.code
                UNION ALL SELECT FROM purchase_return_line WHERE product_unit_snapshot=u.code
                UNION ALL SELECT FROM sales_order_line WHERE product_unit_snapshot=u.code
                UNION ALL SELECT FROM sales_out_line WHERE product_unit_snapshot=u.code
                UNION ALL SELECT FROM sales_quote_line WHERE product_unit_snapshot=u.code
                UNION ALL SELECT FROM sales_return_line WHERE product_unit_snapshot=u.code
                UNION ALL SELECT FROM stock_count_gain_line WHERE product_unit_snapshot=u.code
                UNION ALL SELECT FROM stock_count_line WHERE product_unit_snapshot=u.code
                UNION ALL SELECT FROM stock_count_loss_line WHERE product_unit_snapshot=u.code
                UNION ALL SELECT FROM stock_transfer_line WHERE product_unit_snapshot=u.code
            ) FROM md_unit u WHERE u.id=?
            """, Boolean.class, id));
    }

    public Set<UUID> referenced(String targetTable, Collection<UUID> ids) {
        var results = new HashSet<UUID>();
        for (var reference : referenceColumns(targetTable)) {
            var table = safeIdentifier(String.valueOf(reference.get("table_name")));
            var column = safeIdentifier(String.valueOf(reference.get("column_name")));
            var pending = ids.stream().filter(id -> !results.contains(id)).toArray(UUID[]::new);
            if (pending.length == 0) break;
            results.addAll(jdbcTemplate.queryForList("SELECT DISTINCT " + column + " FROM " + table
                + " WHERE " + column + " = ANY(?::uuid[])", UUID.class, (Object)pending));
        }
        return results;
    }

    private List<Map<String, Object>> referenceColumns(String targetTable) {
        var safeTargetTable = safeIdentifier(targetTable);
        var references = jdbcTemplate.queryForList("""
            SELECT child.relname AS table_name,
                   child_attribute.attname AS column_name
            FROM pg_constraint constraint_row
            JOIN pg_class child ON child.oid = constraint_row.conrelid
            JOIN pg_namespace child_namespace ON child_namespace.oid = child.relnamespace
            JOIN pg_class parent ON parent.oid = constraint_row.confrelid
            JOIN pg_namespace parent_namespace ON parent_namespace.oid = parent.relnamespace
            JOIN LATERAL unnest(constraint_row.conkey) WITH ORDINALITY child_key(attnum, position) ON TRUE
            JOIN LATERAL unnest(constraint_row.confkey) WITH ORDINALITY parent_key(attnum, position)
              ON parent_key.position = child_key.position
            JOIN pg_attribute child_attribute
              ON child_attribute.attrelid = child.oid
             AND child_attribute.attnum = child_key.attnum
            JOIN pg_attribute parent_attribute
              ON parent_attribute.attrelid = parent.oid
             AND parent_attribute.attnum = parent_key.attnum
            WHERE constraint_row.contype = 'f'
              AND (constraint_row.confdeltype <> 'c' OR parent.relname <> 'md_product'
                   OR child.relname NOT IN ('md_product_vehicle', 'md_product_oe', 'sales_catalog_profile'))
              AND child_namespace.nspname = current_schema()
              AND parent_namespace.nspname = current_schema()
              AND parent.relname = ?
              AND parent_attribute.attname = 'id'
            ORDER BY child.relname, child_attribute.attname
            """, safeTargetTable);
        if (references.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR, "无法确认当前账套的主数据引用关系，操作已阻断");
        }
        return references;
    }

    private String safeIdentifier(String value) {
        if (!value.matches("[A-Za-z_][A-Za-z0-9_]*")) {
            throw new ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR, "invalid database identifier");
        }
        return value;
    }

}
