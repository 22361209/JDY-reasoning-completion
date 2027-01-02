package com.bld.erp.masterdata.application;

import com.bld.erp.system.tenant.TenantJdbc;
import java.util.*;
import com.fasterxml.jackson.databind.JsonNode;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

/** Name dictionary and category invariants shared by write and lifecycle operations. */
public final class ProductPresetRules {
    private ProductPresetRules() {}

    static void requireAuditedProductName(TenantJdbc jdbcTemplate, String name, String categoryId, boolean lockReferences) {
        var lockClause = lockReferences ? " FOR SHARE" : "";
        var rows = jdbcTemplate.queryForList("""
            SELECT id, is_universal
            FROM md_product_name
            WHERE name = ?
              AND enabled = TRUE
              AND audit_status = 'AUDITED'
            %s
            """.formatted(lockClause), name);
        if (rows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "物料名称不存在、未审核或已禁用");
        }
        var row = rows.getFirst();
        // Read bindings in a second statement, after any concurrent scope writer has released the name.
        if (!Boolean.TRUE.equals(row.get("is_universal")) && jdbcTemplate.queryForList("""
            SELECT 1 FROM md_product_name_category WHERE name_id=? AND category_id=?::uuid
            """, row.get("id"), categoryId).isEmpty())
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "该名称不适用于所选物料分类，请调整名称的适用分类");
    }

    static final Set<String> SCOPE = Set.of("isUniversal", "categoryIds");
    static final Set<String> DEFAULTS = Set.of("defaultIsPurchase","defaultIsSale","defaultIsInventory",
        "defaultIsProduce","defaultIsSubcontract","defaultUnitCode","defaultWarehouseCode");

    static Boolean flag(String value) {
        if (value == null || value.isBlank()) return null;
        return switch (value.trim()) {
            case "true","是" -> true;
            case "false","否" -> false;
            default -> throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"预设特性与通用标记只能填写是或否");
        };
    }

    static final List<String> AUXILIARY_UNITS = List.of("saleUnit", "purchaseUnit", "bomUnit");

    static void checkReference(TenantJdbc db, String field, String code, boolean lock) {
        if (code == null || code.isBlank()) return;
        boolean unit = field.equals("defaultUnitCode") || AUXILIARY_UNITS.contains(field);
        String sql = unit
            ? "SELECT id FROM md_unit WHERE code=? AND enabled AND audit_status='AUDITED'"
            : "SELECT id FROM md_warehouse WHERE code=? AND enabled AND audit_status='AUDITED'";
        if (db.queryForList(sql + (lock ? " FOR SHARE" : ""), code.trim()).isEmpty())
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,(AUXILIARY_UNITS.contains(field) ? MasterDataFields.product(field).label() : unit ? "默认单位" : "默认仓库")
                + "必须是已审核且启用的编码");
    }

    record Scope(boolean universal, List<UUID> ids) {
        String csv() { return String.join(",",ids.stream().map(UUID::toString).toList()); }
        void replace(TenantJdbc db, String nameId) {
            db.update("DELETE FROM md_product_name_category WHERE name_id=?::uuid", nameId);
            for (var id : ids) db.update("INSERT INTO md_product_name_category(name_id,category_id) VALUES (?::uuid,?)",nameId,id);
        }
    }

    // Writers already own the tenant FitmentWriteLock through INSERT (including imports).
    static String categoryCode(TenantJdbc db, String raw, boolean manual) {
        if (manual && (raw == null || raw.isEmpty())) {
            String next = db.queryForObject(
                "SELECT (coalesce(max(code::numeric),0)+1)::text FROM md_product_category", String.class);
            raw = "0".repeat(Math.max(0, 3-next.length())) + next;
        }
        if (raw == null || raw.length() > 80 || !raw.matches("[0-9]+"))
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"物料分类编码只能填写 1 至 80 位数字");
        return raw;
    }

    public static void checkIdentity(String expected, Object actual, String label) {
        if (expected == null || expected.isBlank())
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, label + "缺少身份信息，请刷新后重试");
        if (!expected.equals(actual.toString()))
            throw new ResponseStatusException(HttpStatus.CONFLICT, label + "已变化，请刷新后重试");
    }

    static void validateCategoryParent(TenantJdbc db, String code, String parentCode, String expectedParentId, boolean lock) {
        var visited = new HashSet<String>();
        visited.add(code);
        var parent = Objects.toString(parentCode, "").trim();
        while (!parent.isEmpty()) {
            if (!visited.add(parent))
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "上级分类不能引用自身或形成循环");
            var rows = db.queryForList("SELECT id, parent_code FROM md_product_category WHERE code=?"
                + (lock ? " FOR SHARE" : ""), parent);
            if (rows.isEmpty()) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "上级分类编码不存在");
            if (visited.size() == 2) checkIdentity(expectedParentId,rows.getFirst().get("id"),"上级分类");
            parent = Objects.toString(rows.getFirst().get("parent_code"), "").trim();
        }
    }

    static Scope scope(TenantJdbc db, Boolean universal, String ids, String codes, boolean lock) {
        boolean byCode = codes != null && !codes.isBlank();
        boolean byId = ids != null && !ids.isBlank();
        if (Boolean.TRUE.equals(universal)) {
            if (byId || byCode) throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                "通用名称不能填写适用分类，请清空分类或选择限定范围");
            return new Scope(true,List.of());
        }
        if (byCode && byId) throw invalidScope();
        var keys = new LinkedHashSet<String>();
        for (String raw : Objects.toString(byCode ? codes : ids, "").split("[,，;；]")) {
            if (!raw.isBlank()) keys.add(raw.trim());
        }
        if (keys.isEmpty()) throw invalidScope();
        var column = byCode ? "code" : "id::text";
        var selected = db.queryForList("SELECT id FROM md_product_category WHERE " + column
            + " = ANY(string_to_array(?,',')) AND enabled AND audit_status='AUDITED' ORDER BY id"
            + (lock ? " FOR SHARE" : ""), UUID.class, String.join(",",keys));
        if (selected.size()!=keys.size()) throw invalidScope();
        return new Scope(false,List.copyOf(selected));
    }

    private static ResponseStatusException invalidScope() {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST,"限定名称须选择至少一个已审核且启用的物料分类");
    }

    public static String ids(JsonNode node) {
        if (node == null || node.isNull()) return "";
        if (node.isTextual()) return node.textValue();
        if (!node.isArray()) throw invalidScope();
        var parts = new ArrayList<String>();
        for (var child : node) {
            if (!child.isTextual() || child.textValue().isBlank()) throw invalidScope();
            parts.add(child.textValue());
        }
        return String.join(",",parts);
    }

    // The caller owns FOR UPDATE on the name, acquired before any membership changes.
    static Scope replaceScope(TenantJdbc db, Map<String,Object> current, Map<String,JsonNode> changes) {
        var flag = changes.get("isUniversal");
        if (flag != null && !flag.isBoolean()) throw invalidScope();
        boolean universal = flag == null ? Boolean.TRUE.equals(current.get("is_universal")) : flag.booleanValue();
        var id = current.get("id").toString();
        var keys = changes.containsKey("categoryIds") ? ids(changes.get("categoryIds"))
            : universal ? null : db.queryForObject("SELECT string_agg(category_id::text,',') FROM md_product_name_category WHERE name_id=?::uuid",String.class,id);
        var scope = scope(db,universal,keys,null,true);
        if (!universal && !db.queryForList("""
            SELECT 1 FROM md_product WHERE name=? AND NOT (product_category_id=ANY(string_to_array(?,',')::uuid[])) LIMIT 1
            """, current.get("name"), scope.csv()).isEmpty())
            throw new ResponseStatusException(HttpStatus.CONFLICT,"该名称已被范围外的物料引用，不能移除其适用分类");
        scope.replace(db,id);
        return scope;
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
        var presets = jdbcTemplate.queryForList("""
            SELECT p.id,p.name,c.id::text AS category FROM md_product p
            JOIN md_product_category c ON c.id = p.product_category_id AND c.name = p.category
            JOIN md_product_name n ON n.name = p.name
            WHERE p.code = ? AND c.enabled AND c.audit_status = 'AUDITED'
              AND n.enabled AND n.audit_status = 'AUDITED'
            FOR SHARE OF c, n
            """, code);
        if (presets.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "请重新选择已审核且启用的物料分类和物料名称");
        }
        var row = presets.getFirst();
        requireAuditedProductName(jdbcTemplate,row.get("name").toString(),row.get("category").toString(),true);
    }
}
