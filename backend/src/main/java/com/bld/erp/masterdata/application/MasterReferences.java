package com.bld.erp.masterdata.application;

import com.bld.erp.system.tenant.TenantJdbc;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

/** Call with master records already locked. Resolve foreign keys once per batch. */
public record MasterReferences(TenantJdbc jdbcTemplate) {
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
