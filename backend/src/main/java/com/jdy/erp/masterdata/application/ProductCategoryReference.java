package com.jdy.erp.masterdata.application;

import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.server.ResponseStatusException;

/** Shared by manual create, Excel validation/confirmation and sparse edits. */
record ProductCategoryReference(String id, String code, String name) {
    static ProductCategoryReference resolveImport(JdbcTemplate db, Map<String, String> payload, boolean confirming) {
        var input = value(payload, "category");
        if (input == null) throw invalid("必填");
        // Keep the Excel cell intact. Recheck ambiguity as well as identity even if a new
        // category now uniquely matches the old text. Confirmation and insert share a transaction.
        var category = resolve(db, Map.of("category", input), confirming);
        if (confirming) {
            if (!category.id().equals(payload.get("categoryId"))
                || !category.code().equals(payload.get("categoryCode"))
                || !category.name().equals(payload.get("categoryName"))) {
                throw invalid("与预检时的身份、编码或名称不一致，请重新预检");
            }
        } else {
            payload.put("categoryId", category.id());
            payload.put("categoryCode", category.code());
            payload.put("categoryName", category.name());
        }
        return category;
    }

    static ProductCategoryReference resolve(JdbcTemplate db, Map<String, String> fields, boolean lock) {
        var id = value(fields, "categoryId");
        var code = value(fields, "categoryCode");
        var text = value(fields, "category");
        if (id == null && code == null && text == null) throw invalid("必填");
        // A disabled or draft row must not silently redirect an old text value to another identity.
        var condition = id != null ? "id::text = ?" : code != null ? "code = ?" : "(code = ? OR name = ?)";
        var args = id != null ? new Object[]{id} : code != null ? new Object[]{code} : new Object[]{text, text};
        var rows = db.queryForList("""
            SELECT id::text AS id, code, name, enabled, audit_status FROM md_product_category
            WHERE %s ORDER BY id LIMIT 2%s
            """.formatted(condition, lock ? " FOR SHARE" : ""), args);
        if (rows.size() > 1) throw invalid("编码和名称分别命中不同类别，存在歧义，请明确选择类别或调整字典后导入");
        if (rows.isEmpty()) throw invalid("不存在、未审核或已禁用");
        var row = rows.getFirst();
        if (!Boolean.TRUE.equals(row.get("enabled")) || !"AUDITED".equals(row.get("audit_status"))) {
            throw invalid("不存在、未审核或已禁用");
        }
        if ((code != null && !code.equals(row.get("code")))
            || ((id != null || code != null) && text != null && !text.equals(row.get("name")))) {
            throw invalid("身份与所选编码或名称不一致，请重新选择");
        }
        return new ProductCategoryReference((String) row.get("id"), (String) row.get("code"), (String) row.get("name"));
    }

    private static String value(Map<String, String> fields, String key) {
        if (!fields.containsKey(key)) return null;
        var value = fields.get(key);
        if (value == null || value.isBlank()) throw invalid("身份或名称不能为空");
        return value.trim();
    }

    private static ResponseStatusException invalid(String message) {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST, "物料类别" + message);
    }
}
