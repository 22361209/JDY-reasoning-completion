package com.bld.erp.masterdata.api;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.bld.erp.masterdata.application.FitmentWriteLock;
import com.bld.erp.masterdata.application.ProductPresetRules;
import com.bld.erp.masterdata.application.MasterDataCreateService;
import com.bld.erp.masterdata.application.MasterDataFields;
import com.bld.erp.masterdata.application.MasterDataPatchService;
import com.bld.erp.masterdata.application.ProductReferencePrice;
import com.bld.erp.shared.application.OperationLogCommand;
import com.bld.erp.shared.application.OperationLogService;
import com.bld.erp.system.security.RequirePermission;
import org.springframework.http.HttpStatus;
import org.springframework.dao.DataIntegrityViolationException;
import com.bld.erp.system.tenant.TenantContext;
import com.bld.erp.system.tenant.TenantJdbc;
import com.bld.erp.system.tenant.TenantTransactional;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/master-data")
public class MasterDataController {
    // Local to master data writes; never changes the application's Jackson mapper.
    private static final ObjectMapper CREATE_REQUEST_MAPPER = new ObjectMapper()
        .setNodeFactory(JsonNodeFactory.withExactBigDecimals(true));
    private static final Set<String> PRODUCT_REFERENCE_PRICES = Set.of("defaultSalePrice", "purchasePrice", "costPrice", "minSalePrice");
    private static final Set<String> A140_MASTER_TYPES = Set.of("employee", "financialAccount");
    private static final Set<String> SPARSE_PATCH_TYPES = Set.of(
        "product", "productCategory", "customer", "supplier", "warehouse", "unit", "productionDepartment", "employee", "financialAccount"
    );

    private final TenantJdbc jdbcTemplate;
    private final MasterDataCreateService masterDataCreateService;
    private final MasterDataPatchService masterDataPatchService;
    private final OperationLogService operationLogService;

    public MasterDataController(
        TenantJdbc jdbcTemplate,
        MasterDataCreateService masterDataCreateService,
        MasterDataPatchService masterDataPatchService,
        OperationLogService operationLogService
    ) {
        this.jdbcTemplate = jdbcTemplate;
        this.masterDataCreateService = masterDataCreateService;
        this.masterDataPatchService = masterDataPatchService;
        this.operationLogService = operationLogService;
    }

    @PostMapping(value = "/{type}", consumes = {"application/json", "application/*+json"})
    @RequirePermission(value = "master.data.manage", product = "master.product.write")
    @ResponseStatus(HttpStatus.CREATED)
    @TenantTransactional
    public Map<String, Object> create(@PathVariable String type, @RequestBody String requestBody) {
        final Map<String, String> payload;
        try {
            JsonNode node = CREATE_REQUEST_MAPPER.reader()
                .with(DeserializationFeature.USE_BIG_DECIMAL_FOR_FLOATS)
                .with(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
                .readTree(requestBody);
            if (node == null || !node.isObject()) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "请求体必须为 JSON 对象");
            }
            // Keep the previous Map<String,String> scalar conversion for every other field.
            payload = "productName".equals(type) ? legacyPayload(node)
                : CREATE_REQUEST_MAPPER.readValue(requestBody, new TypeReference<Map<String, String>>() {});
            if ("product".equals(type)) {
                for (var field : PRODUCT_REFERENCE_PRICES) {
                    var value = node.get(field);
                    if (value != null && value.isNumber()) {
                        // Check before expanding exponent notation into plain decimal text.
                        payload.put(field, ProductReferencePrice.validate(value.decimalValue(), "参考价格").toPlainString());
                    }
                }
            }
        } catch (JsonProcessingException exception) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "请求体必须为合法的 JSON 标量对象");
        }
        return create(type, payload);
    }

    // Internal callers keep the existing typed create service contract; this is not an HTTP mapping.
    @RequirePermission(value = "master.data.manage", product = "master.product.write")
    @TenantTransactional
    public Map<String, Object> create(String type, Map<String, String> payload) {
        var result = masterDataCreateService.create(type, payload);
        var enabled = result.containsKey("status")
            ? "启用".equals(String.valueOf(result.get("status")))
            : !"禁用".equals(payload.getOrDefault("status", "启用"));
        logMasterDataChange(
            "CREATE_MASTER_DATA",
            type,
            result,
            Map.of(),
            masterState("DRAFT", enabled),
            "fields=" + String.join(",", payload.keySet().stream().sorted().toList()) + "; version=0"
        );
        return result;
    }

    @PutMapping("/{type}/{code}")
    @RequirePermission(value = "master.data.manage", product = "master.product.write")
    @TenantTransactional
    public Map<String, Object> update(@PathVariable String type, @PathVariable String code, @RequestBody JsonNode requestBody) {
        if (SPARSE_PATCH_TYPES.contains(type)) {
            throw new ResponseStatusException(HttpStatus.METHOD_NOT_ALLOWED, "该主数据类型只允许使用带 version 的 PATCH 更新");
        }
        if (!Set.of("productName", "unit", "productionDepartment").contains(type)) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Unsupported master data type");
        }
        var payload = legacyPayload(requestBody);
        var name = "unit".equals(type) ? payload.getOrDefault("name", code).trim() : required(payload, "name");
        if (name.isBlank()) {
            name = code;
        }
        var enabled = !"禁用".equals(payload.getOrDefault("status", "启用"));
        return switch (type) {
            case "productName" -> updateProductName(code, requestBody);
            case "unit" -> updateUnit(code, name, payload, enabled);
            case "productionDepartment" -> updateProductionDepartment(code, name, payload, enabled);
            default -> throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Unsupported master data type");
        };
    }

    @PatchMapping("/{type}/{code}")
    @RequirePermission(value = "master.data.manage", product = "master.product.write")
    @TenantTransactional
    public Map<String, Object> patchHttp(@PathVariable String type, @PathVariable String code, @RequestBody String raw) {
        try {
            var body=CREATE_REQUEST_MAPPER.reader().with(DeserializationFeature.USE_BIG_DECIMAL_FOR_FLOATS)
                .with(DeserializationFeature.FAIL_ON_TRAILING_TOKENS).readTree(raw);
            if ("product".equals(type)) {
                // Read the original tokens before Jackson canonicalizes numeric exponents.
                try (var parser=CREATE_REQUEST_MAPPER.createParser(raw)) {
                    while (parser.nextToken()!=null)
                        if (parser.currentToken().isNumeric() && (parser.currentName()!=null && MasterDataFields.OVERRIDES.contains(parser.currentName()) || "netWeight".equals(parser.currentName()) || "grossWeight".equals(parser.currentName()) || "unitVolumeCbm".equals(parser.currentName()))
                            && !com.bld.erp.masterdata.application.PartnerPriceWriter.DecimalLiteral.ordinary(parser.getText()))
                            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"重量和比例必须为普通非负十进制数");
                }
            }
            return patch(type,code,body);
        } catch (java.io.IOException ex) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"请求参数格式无效");
        }
    }

    @RequirePermission(value = "master.data.manage", product = "master.product.write")
    @TenantTransactional
    public Map<String,Object> patch(String type,String code,JsonNode requestBody) {
        var request = patchRequest(requestBody);
        var result = masterDataPatchService.patch(type, code, request.version(), request.changes(),
            requestBody.path("fitmentConfirmation").textValue());
        var state = OperationLogCommand.state(
            OperationLogCommand.StateField.AUDIT_STATUS, result.auditStatus(),
            OperationLogCommand.StateField.ENABLED, result.enabled()
        );
        operationLogService.logCurrent(OperationLogCommand.success(
            "MASTER_DATA",
            "PATCH_MASTER_DATA",
            result.targetType(),
            result.id(),
            result.code(),
            OperationLogCommand.ActorMode.CURRENT_USER,
            null,
            state,
            state,
            "fields=" + String.join(",", result.changedFields())
                + "; version=" + result.previousVersion() + "->" + result.version()
        ));
        return result.body();
    }

    @PatchMapping("/{type}/{code}/status")
    @RequirePermission(value = "master.data.manage", product = "master.product.write")
    @TenantTransactional
    public Map<String, Object> updateStatus(@PathVariable String type, @PathVariable String code, @RequestBody Map<String, String> payload,
        @RequestParam(required = false) Long expectedVersion) {
        var enabled = A140_MASTER_TYPES.contains(type)
            ? enabledStatus(payload)
            : !"禁用".equals(payload.getOrDefault("status", "启用"));
        return setEnabled(type, code, enabled, expectedVersion);
    }

    @RequirePermission(value = "master.data.manage", product = "master.product.audit")
    @TenantTransactional
    public Map<String, Object> audit(String type, String code, Long expectedVersion) {
        return audit(type, code, expectedVersion, null);
    }

    @PostMapping("/{type}/{code}/audit")
    @RequirePermission(value = "master.data.manage", product = "master.product.audit")
    @TenantTransactional
    public Map<String, Object> audit(@PathVariable String type, @PathVariable String code,
        @RequestParam(required = false) Long expectedVersion,
        @RequestParam(required = false) String expectedId) {
        checkNameVersion(type, code, expectedVersion);
        return setAuditStatus(type, code, "AUDITED", expectedVersion, expectedId);
    }

    @RequirePermission(value = "master.data.manage", product = "master.product.audit")
    @TenantTransactional
    public Map<String, Object> reverseAudit(String type, String code) {
        return reverseAudit(type, code, null);
    }

    @PostMapping("/{type}/{code}/reverse")
    @RequirePermission(value = "master.data.manage", product = "master.product.audit")
    @TenantTransactional
    public Map<String, Object> reverseAudit(@PathVariable String type, @PathVariable String code,
        @RequestParam(required = false) Long expectedVersion) {
        checkNameVersion(type, code, expectedVersion);
        return setAuditStatus(type, code, "DRAFT", null, null);
    }

    @DeleteMapping("/{type}/{code}")
    @RequirePermission(value = "master.data.manage", product = "master.product.delete")
    @TenantTransactional
    public Map<String, Object> delete(@PathVariable String type, @PathVariable String code,
        @RequestParam(required = false) Long expectedVersion) {
        if (A140_MASTER_TYPES.contains(type)) {
            throw new ResponseStatusException(HttpStatus.METHOD_NOT_ALLOWED, "该主数据不允许删除，请使用正式禁用动作");
        }
        if (expectedVersion == null || expectedVersion < 0)
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"请提供资料版本 expectedVersion");
        if (!Set.of("product","warehouse","customer","supplier","productionDepartment","productCategory","productName").contains(type)) {
            var current = lockMasterData(type, code);
            if (((Number) current.get("version")).longValue() != expectedVersion)
                throw new ResponseStatusException(HttpStatus.CONFLICT, "资料已变化，请刷新后重试");
            return setEnabled(type, code, false, expectedVersion);
        }
        if (FitmentWriteLock.requiredFor(type)) FitmentWriteLock.acquire(jdbcTemplate);
        var row = lockMasterData(type, code);
        if (!"DRAFT".equals(row.get("audit_status")))
            throw new ResponseStatusException(HttpStatus.CONFLICT, "仅草稿可删除，请先反审核");
        if (((Number)row.get("version")).longValue() != expectedVersion)
            throw new ResponseStatusException(HttpStatus.CONFLICT, "资料已变化，请刷新后重试");
        var table = tableName(type);
        var id = row.get("id").toString();
        try {
            if (!"product".equals(type)) assertNotReferencedByProduct(type, code, "删除");
            if ("productCategory".equals(type) && Boolean.TRUE.equals(jdbcTemplate.queryForObject(
                "SELECT EXISTS(SELECT FROM md_product_category WHERE parent_code=?)", Boolean.class, code)))
                throw referenced();
            if ("productName".equals(type))
                jdbcTemplate.update("DELETE FROM md_product_name_category WHERE name_id=?::uuid", id);
            if (referenceCount(table, id) != 0) throw referenced();
            var deleted=updateAndReturn("DELETE FROM " + table + " WHERE id=?::uuid AND audit_status='DRAFT' RETURNING " + returningFor(type), id);
            logMasterDataChange("DELETE",type,row,masterState("DRAFT",Boolean.TRUE.equals(row.get("enabled"))),Map.of(),null);
            return deleted;
        } catch (ResponseStatusException ex) {
            if (ex.getStatusCode().value() == 409) throw referenced();
            throw ex;
        }
    }

    private static ResponseStatusException referenced() {
        return new ResponseStatusException(HttpStatus.CONFLICT, "该资料已被业务引用，无法删除，请改用停用");
    }

    private Map<String, Object> updateProductName(String code, JsonNode body) {
        // Legacy PUT goes through the same draft-only, versioned update as the editor.
        var request = CREATE_REQUEST_MAPPER.createObjectNode();
        request.set("version", body.has("expectedVersion") ? body.get("expectedVersion") : body.get("version"));
        var changes = request.putObject("changes");
        changes.set("name", body.get("name"));
        if (!body.path("categoryCodes").asText("").isBlank())
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "更新名称请使用适用类别 ID，通用名称请清空适用类别");
        for (String key : java.util.List.of("categoryIds","isUniversal"))
            if (body.has(key)) changes.set(key,body.get(key));
        if (body.has("remark")) changes.set("remark", body.get("remark"));
        return patch("productName", code, request);
    }

    private void checkNameVersion(String type, String code, Long expectedVersion) {
        if (!"productName".equals(type)) return;
        if (expectedVersion == null || expectedVersion < 0) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "请提供物料名称版本 expectedVersion");
        }
        FitmentWriteLock.acquire(jdbcTemplate);
        var current = lockMasterData(type, code);
        if (((Number) current.get("version")).longValue() != expectedVersion) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "物料名称已变化，请刷新后重试");
        }
    }

    private Map<String, Object> updateUnit(String code, String name, Map<String, String> payload, boolean enabled) {
        lockMasterData("unit",code);
        if (!jdbcTemplate.queryForList("SELECT 1 FROM md_product_category WHERE default_unit_code=? LIMIT 1",code).isEmpty())
            throw new ResponseStatusException(HttpStatus.CONFLICT,"已被物料类别模板引用，请先移除默认单位");
        return updateAndReturn("""
            UPDATE md_unit
            SET name = ?, decimal_places = ?, sort_no = ?, remark = ?, enabled = ?, audit_status = 'DRAFT', updated_at = now(), version = version + 1
            WHERE code = ?
            RETURNING id::text AS id, code, name
            """,
            name,
            MasterDataFields.integerValue("unit", payload, "decimalPlaces"),
            MasterDataFields.integerValue("unit", payload, "sortNo"),
            optional(payload, "remark"),
            enabled,
            code
        );
    }

    private void validateProductReferencesBeforeAudit(String code) {
        var rows = jdbcTemplate.queryForList("""
            SELECT p.code
            FROM md_product p
            LEFT JOIN md_product_category category ON category.id = p.product_category_id
            LEFT JOIN md_unit unit_ref ON unit_ref.id = p.unit_id
            LEFT JOIN md_warehouse warehouse ON warehouse.id = p.default_warehouse_id
            LEFT JOIN md_supplier supplier ON supplier.id = p.default_supplier_id
            LEFT JOIN md_production_department department ON department.id = p.default_workshop_id
            WHERE p.code = ?
              AND (
                   category.id IS NULL OR category.enabled = FALSE OR category.audit_status <> 'AUDITED'
                OR unit_ref.id IS NULL OR unit_ref.enabled = FALSE OR unit_ref.audit_status <> 'AUDITED'
                OR (p.default_warehouse_id IS NOT NULL AND (warehouse.id IS NULL OR warehouse.enabled = FALSE OR warehouse.audit_status <> 'AUDITED'))
                OR (p.default_supplier_id IS NOT NULL AND (supplier.id IS NULL OR supplier.enabled = FALSE OR supplier.audit_status <> 'AUDITED'))
                OR (p.default_workshop_id IS NOT NULL AND (department.id IS NULL OR department.enabled = FALSE OR department.audit_status <> 'AUDITED'))
              )
            """, code);
        if (!rows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "物料引用的类别、单位、默认仓库、默认供应商或默认生产车间不存在、未审核或已禁用");
        }
    }

    private void assertNotReferencedByProduct(String type, String code, String action) {
        if ("productionDepartment".equals(type) && !"禁用".equals(action) && Boolean.TRUE.equals(jdbcTemplate.queryForObject("""
            SELECT EXISTS(SELECT FROM production_plan WHERE department_code=?)
                OR EXISTS(SELECT FROM production_plan_line WHERE department_code=?)
                OR EXISTS(SELECT FROM production_task WHERE department_code=?)
            """,Boolean.class,code,code,code))) throw new ResponseStatusException(HttpStatus.CONFLICT,"生产部门已被生产计划或任务引用，无法"+action);
        if ("productName".equals(type)) {
            masterDataPatchService.requireUnusedProductName(code);
            return;
        }
        var referenceColumn = productReferenceColumn(type);
        if (referenceColumn == null) {
            return;
        }
        var table = tableName(type);
        var rows = jdbcTemplate.queryForList("SELECT id::text AS id FROM " + table + " WHERE code = ? FOR UPDATE", code);
        if (rows.isEmpty()) {
            return;
        }
        var id = String.valueOf(rows.get(0).get("id"));
        var inPreset = switch (type) {
            case "productCategory" -> "SELECT 1 FROM md_product_name_category WHERE category_id=?::uuid LIMIT 1";
            case "warehouse" -> "SELECT 1 FROM md_product_category WHERE default_warehouse_code=? LIMIT 1";
            case "unit" -> "SELECT 1 FROM md_product_category WHERE default_unit_code=? LIMIT 1";
            default -> null;
        };
        if (inPreset != null && !jdbcTemplate.queryForList(inPreset,"productCategory".equals(type) ? id : code).isEmpty())
            throw new ResponseStatusException(HttpStatus.CONFLICT,"已被物料类别模板或名称范围引用，不能"+action);
        var count = jdbcTemplate.queryForObject(
            "SELECT COUNT(*) FROM md_product WHERE " + referenceColumn + " = ?::uuid",
            Long.class,
            id
        );
        if (count != null && count > 0) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "该主数据已被物料资料引用，不能" + action + "；请先调整引用它的物料。");
        }
    }

    private String productReferenceColumn(String type) {
        return switch (type) {
            case "productCategory" -> "product_category_id";
            case "unit" -> "unit_id";
            case "warehouse" -> "default_warehouse_id";
            case "supplier" -> "default_supplier_id";
            case "productionDepartment" -> "default_workshop_id";
            default -> null;
        };
    }

    private Map<String, Object> updateProductionDepartment(String code, String name, Map<String, String> payload, boolean enabled) {
        return updateAndReturn("""
            UPDATE md_production_department
            SET name = ?, manager = ?, remark = ?, enabled = ?, audit_status = 'DRAFT', updated_at = now(), version = version + 1
            WHERE code = ?
            RETURNING id::text AS id, system_no::text AS "systemNo", code, name, CASE WHEN audit_status = 'AUDITED' THEN '已审核' ELSE '草稿' END AS "auditStatus"
            """,
            name,
            optional(payload, "manager"),
            optional(payload, "remark"),
            enabled,
            code
        );
    }

    private Map<String, Object> setEnabled(String type, String code, boolean enabled, Long expectedVersion) {
        if (expectedVersion == null || expectedVersion < 0)
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "请提供资料版本 expectedVersion");
        if (FitmentWriteLock.requiredFor(type)) FitmentWriteLock.acquire(jdbcTemplate);
        var current = lockMasterData(type, code);
        if (((Number) current.get("version")).longValue() != expectedVersion)
            throw new ResponseStatusException(HttpStatus.CONFLICT, "资料已变化，请刷新后重试");
        var beforeEnabled = Boolean.TRUE.equals(current.get("enabled"));
        var beforeAuditStatus = String.valueOf(current.get("audit_status"));
        if (!enabled && !"supplier".equals(type)) {
            assertNotReferencedByProduct(type, code, "禁用");
        }
        var table = tableName(type);
        var result = updateAndReturn("UPDATE " + table + " SET enabled = ?, updated_at = now(), version = version + 1 WHERE code = ? AND enabled = ? RETURNING " + returningFor(type),
            enabled,
            code,
            beforeEnabled
        );
        logMasterDataChange(
            enabled ? "ENABLE_MASTER_DATA" : "DISABLE_MASTER_DATA",
            type,
            result,
            masterState(beforeAuditStatus, beforeEnabled),
            masterState(beforeAuditStatus, enabled),
            "version=" + current.get("version") + "->" + result.get("version")
        );
        return result;
    }

    private Map<String, Object> setAuditStatus(String type, String code, String auditStatus,
        Long expectedVersion, String expectedId) {
        if (FitmentWriteLock.requiredFor(type)) FitmentWriteLock.acquire(jdbcTemplate);
        var current = lockMasterData(type, code);
        // Legacy category actions pass neither precondition. A bound request must include its version.
        if ("productCategory".equals(type) && (expectedVersion != null || expectedId != null)) {
            if (expectedVersion == null || expectedVersion < 0) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "请提供物料类别版本 expectedVersion");
            }
            if ((expectedId != null && !expectedId.equals(current.get("id")))
                || ((Number) current.get("version")).longValue() != expectedVersion) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "物料类别已变化，请刷新后重试");
            }
        }
        var beforeAuditStatus = String.valueOf(current.get("audit_status"));
        var expectedBefore = "AUDITED".equals(auditStatus) ? "DRAFT" : "AUDITED";
        if (!expectedBefore.equals(beforeAuditStatus)) {
            throw new ResponseStatusException(
                HttpStatus.CONFLICT,
                "AUDITED".equals(auditStatus) ? "只有草稿资料可以审核" : "只有已审核资料可以反审核"
            );
        }
        if ("product".equals(type) && "AUDITED".equals(auditStatus)) {
            masterDataPatchService.requireProductPresets(code);
            validateProductReferencesBeforeAudit(code);
        }
        if ("DRAFT".equals(auditStatus)) {
            if (Set.of("product", "supplier").contains(type)) {
                assertMasterDataNotReferenced(type, String.valueOf(current.get("id")), "反审核");
            } else {
                if ("customer".equals(type) && Boolean.TRUE.equals(jdbcTemplate.queryForObject(
                    "SELECT EXISTS(SELECT FROM md_product_partner_code WHERE customer_id=?::uuid)",
                    Boolean.class, current.get("id")))) {
                    throw new ResponseStatusException(HttpStatus.CONFLICT, "客户已有物料对照，停用对照后仍不能反审核");
                }
                assertNotReferencedByProduct(type, code, "反审核");
            }
        }
        var table = tableName(type);
        var enabled = Boolean.TRUE.equals(current.get("enabled"));
        var result = updateAndReturn("UPDATE " + table + " SET audit_status = ?, updated_at = now(), version = version + 1 WHERE code = ? AND audit_status = ? RETURNING " + returningFor(type),
            auditStatus,
            code,
            expectedBefore
        );
        logMasterDataChange(
            "AUDITED".equals(auditStatus) ? "AUDIT_MASTER_DATA" : "REVERSE_MASTER_DATA",
            type,
            result,
            masterState(beforeAuditStatus, enabled),
            masterState(auditStatus, enabled),
            "version=" + current.get("version") + "->" + result.get("version")
        );
        return result;
    }

    private long referenceCount(String targetTable, String targetId) {
        var references = referenceColumns(targetTable);
        long count = 0;
        for (var reference : references) {
            var table = safeIdentifier(String.valueOf(reference.get("table_name")));
            var column = safeIdentifier(String.valueOf(reference.get("column_name")));
            var value = jdbcTemplate.queryForObject("SELECT COUNT(*) FROM " + table + " WHERE " + column + " = ?::uuid", Long.class, targetId);
            count += value == null ? 0 : value;
            if (count > 0) {
                return count;
            }
        }
        return count;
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

    private void assertMasterDataNotReferenced(String type, String id, String action) {
        if (referenceCount(tableName(type), id) > 0) {
            var label = "product".equals(type) ? "物料" : "供应商";
            var referenceLabel = "product".equals(type)
                ? "BOM、生产、委外、库存或其他业务"
                : "物料、采购、委外、应付或其他业务";
            throw new ResponseStatusException(
                HttpStatus.CONFLICT,
                "该" + label + "已有" + referenceLabel + "引用，不能" + action + "；请改为禁用。"
            );
        }
    }

    private String safeIdentifier(String value) {
        if (!value.matches("[A-Za-z_][A-Za-z0-9_]*")) {
            throw new ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR, "invalid database identifier");
        }
        return value;
    }

    private String returningFor(String type) {
        var draftLabel = A140_MASTER_TYPES.contains(type) ? "未审核" : "草稿";
        var auditStatus = "CASE WHEN audit_status = 'AUDITED' THEN '已审核' ELSE '" + draftLabel + "' END AS \"auditStatus\"";
        var status = "CASE WHEN enabled THEN '启用' ELSE '禁用' END AS status";
        return hasSystemNo(type)
            ? "id::text AS id, system_no::text AS \"systemNo\", code, name, version, " + auditStatus + ", " + status
            : "id::text AS id, code, name, version, " + auditStatus + ", " + status;
    }

    private Map<String, Object> updateAndReturn(String sql, Object... args) {
        var rows = jdbcTemplate.queryForList(sql, args);
        if (rows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "master data not found");
        }
        return rows.get(0);
    }

    private String tableName(String type) {
        return switch (type) {
            case "product" -> "md_product";
            case "customer" -> "md_customer";
            case "supplier" -> "md_supplier";
            case "warehouse" -> "md_warehouse";
            case "productName" -> "md_product_name";
            case "productCategory" -> "md_product_category";
            case "unit" -> "md_unit";
            case "productionDepartment" -> "md_production_department";
            case "employee" -> "md_employee";
            case "financialAccount" -> "md_financial_account";
            default -> throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Unsupported master data type");
        };
    }

    private boolean hasSystemNo(String type) {
        return switch (type) {
            case "product", "customer", "supplier", "warehouse", "productionDepartment", "employee", "financialAccount" -> true;
            default -> false;
        };
    }

    private Map<String, Object> lockMasterData(String type, String code) {
        var rows = jdbcTemplate.queryForList(
            "SELECT id::text AS id, code, audit_status, enabled, version FROM " + tableName(type) + " WHERE code = ? FOR UPDATE",
            code
        );
        if (rows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "master data not found");
        }
        return rows.getFirst();
    }

    private Map<OperationLogCommand.StateField, Object> masterState(String auditStatus, boolean enabled) {
        return OperationLogCommand.state(
            OperationLogCommand.StateField.AUDIT_STATUS, auditStatus,
            OperationLogCommand.StateField.ENABLED, enabled
        );
    }

    private void logMasterDataChange(
        String action,
        String type,
        Map<String, Object> result,
        Map<OperationLogCommand.StateField, Object> beforeState,
        Map<OperationLogCommand.StateField, Object> afterState,
        String reason
    ) {
        // Direct service/controller fixtures do not represent an HTTP operation and intentionally have no request scope.
        if (TenantContext.current().isEmpty()) {
            return;
        }
        operationLogService.logCurrent(OperationLogCommand.success(
            "MASTER_DATA",
            action,
            tableName(type),
            UUID.fromString(String.valueOf(result.get("id"))),
            String.valueOf(result.get("code")),
            OperationLogCommand.ActorMode.CURRENT_USER,
            null,
            beforeState,
            afterState,
            reason
        ));
    }

    private boolean enabledStatus(Map<String, String> payload) {
        if (payload == null || payload.size() != 1 || !payload.containsKey("status")) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "status 只允许“启用”或“禁用”");
        }
        return switch (String.valueOf(payload.get("status")).trim()) {
            case "启用" -> true;
            case "禁用" -> false;
            default -> throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "status 只允许“启用”或“禁用”");
        };
    }

    private PatchRequest patchRequest(JsonNode requestBody) {
        if (requestBody == null || !requestBody.isObject()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "请求体必须为 JSON 对象");
        }
        requestBody.fieldNames().forEachRemaining(field -> {
            if ("fitmentConfirmation".equals(field) && requestBody.path("changes").has("oeNo") &&
                requestBody.path(field).isTextual()) return;
            if (!Set.of("version", "changes").contains(field)) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "请求外层不允许字段: " + field);
            }
        });
        var versionNode = requestBody.get("version");
        if (versionNode == null || !versionNode.isIntegralNumber() || !versionNode.canConvertToLong() || versionNode.longValue() < 0) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "version 必须存在且为非负整数");
        }
        var changesNode = requestBody.get("changes");
        if (changesNode == null || !changesNode.isObject() || changesNode.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "changes 必须是至少包含一个字段的对象");
        }
        var changes = new LinkedHashMap<String, JsonNode>();
        changesNode.fields().forEachRemaining(entry -> changes.put(entry.getKey(), entry.getValue()));
        return new PatchRequest(versionNode.longValue(), changes);
    }

    private Map<String, String> legacyPayload(JsonNode requestBody) {
        if (requestBody == null || !requestBody.isObject()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "请求体必须为 JSON 对象");
        }
        var payload = new LinkedHashMap<String, String>();
        requestBody.fields().forEachRemaining(entry -> {
            var value = entry.getValue();
            if ("categoryIds".equals(entry.getKey()) && value.isArray()) {
                payload.put("categoryIds",ProductPresetRules.ids(value));
                return;
            }
            if (value != null && !value.isNull() && !value.isValueNode()) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, entry.getKey() + " 必须为标量");
            }
            payload.put(entry.getKey(), value == null || value.isNull() ? null : value.asText());
        });
        return payload;
    }

    private record PatchRequest(long version, Map<String, JsonNode> changes) {
    }

    private String required(Map<String, String> payload, String field) {
        var raw = payload == null ? null : payload.get(field);
        var value = raw == null ? "" : raw.trim();
        if (value.isBlank()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, field + " is required");
        }
        return value;
    }

    private String optional(Map<String, String> payload, String field) {
        var raw = payload == null ? null : payload.get(field);
        var value = raw == null ? "" : raw.trim();
        return value.isBlank() ? null : value;
    }

    @ExceptionHandler(DataIntegrityViolationException.class)
    @ResponseStatus(HttpStatus.CONFLICT)
    public Map<String, String> conflict(DataIntegrityViolationException failure) {
        var cause = failure.getMostSpecificCause();
        if (cause instanceof java.sql.SQLException sql) {
            if ("23503".equals(sql.getSQLState())) return Map.of("message", referenced().getReason());
            if ("23505".equals(sql.getSQLState())) {
                var text = String.valueOf(sql.getMessage());
                var match = java.util.regex.Pattern.compile("\\((name|code)\\)=\\(([^\\r\\n]{1,160})\\)").matcher(text);
                if (match.find())
                    return Map.of("message", ("name".equals(match.group(1)) ? "名称" : "编码") + "“" + match.group(2) + "”已存在");
                if (text.contains("_name_key")) return Map.of("message", "名称已存在");
                if (text.contains("_code_key")) return Map.of("message", "编码已存在");
            }
        }
        return Map.of("message", "资料与现有记录冲突，请检查后重试");
    }
}
