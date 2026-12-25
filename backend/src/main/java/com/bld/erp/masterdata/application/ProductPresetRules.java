package com.bld.erp.masterdata.application;

import com.bld.erp.system.tenant.TenantJdbc;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

/** Name dictionary and category invariants shared by write and lifecycle operations. */
final class ProductPresetRules {
    private ProductPresetRules() {}

    static void requireAuditedProductName(TenantJdbc jdbcTemplate, String name, boolean lockReferences) {
        var lockClause = lockReferences ? " FOR SHARE" : "";
        var rows = jdbcTemplate.queryForList("""
            SELECT id
            FROM md_product_name
            WHERE name = ?
              AND enabled = TRUE
              AND audit_status = 'AUDITED'
            %s
            """.formatted(lockClause), name);
        if (rows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "物料名称不存在、未审核或已禁用");
        }
    }

    // Caller holds the name row FOR UPDATE, which serializes this check with product writes.
    static void requireUnusedProductName(TenantJdbc jdbcTemplate, String code) {
        if (!jdbcTemplate.queryForList("""
            SELECT 1 FROM md_product p JOIN md_product_name n ON n.name = p.name
            WHERE n.code = ? LIMIT 1
            """, code).isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "该名称已被物料使用，不能改名、反审核、禁用或删除");
        }
    }

    static void requireProductPresets(TenantJdbc jdbcTemplate, String code) {
        if (jdbcTemplate.queryForList("""
            SELECT p.id FROM md_product p
            JOIN md_product_category c ON c.id = p.product_category_id AND c.name = p.category
            JOIN md_product_name n ON n.name = p.name
            WHERE p.code = ? AND c.enabled AND c.audit_status = 'AUDITED'
              AND n.enabled AND n.audit_status = 'AUDITED'
            FOR SHARE OF c, n
            """, code).isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "请重新选择已审核且启用的物料类别和物料名称");
        }
    }
}
