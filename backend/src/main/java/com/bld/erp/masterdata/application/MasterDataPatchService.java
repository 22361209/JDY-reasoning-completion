package com.bld.erp.masterdata.application;

import static com.bld.erp.masterdata.application.MasterDataFields.*;

import java.math.BigDecimal;
import com.bld.erp.shared.application.CatalogWriteReceipts;
import com.bld.erp.system.security.CurrentPermissionService;
import com.bld.erp.system.application.BusinessParamsService;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;

import com.fasterxml.jackson.databind.JsonNode;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import com.bld.erp.system.tenant.TenantJdbc;
import com.bld.erp.system.tenant.TenantTransactional;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

@Service
public class MasterDataPatchService {
    private final TenantJdbc jdbcTemplate;

    private final ProductFitmentService fitment;

    private final CatalogWriteReceipts receipts;

    public MasterDataPatchService(TenantJdbc jdbcTemplate, ProductFitmentService fitment, CatalogWriteReceipts receipts) {
        this.receipts = receipts;
        this.fitment = fitment;
        this.jdbcTemplate = jdbcTemplate;
    }

    @TenantTransactional
    public PatchResult patch(String type, String code, long expectedVersion, Map<String, JsonNode> changes) {
        return patch(type,code,expectedVersion,changes,null,null);
    }

    public record PatchIdentity(String expectedId, String expectedParentId) {}

    @TenantTransactional
    public PatchResult patch(String type,String code,long expectedVersion,Map<String,JsonNode> changes,
                             String confirmation, PatchIdentity identity) {
        return apply(type,code,expectedVersion,changes,confirmation,false,false,identity);
    }

    public record Target(UUID id, JsonNode version) {}
    public record Batch(UUID requestId, List<Target> rows, Map<String,JsonNode> changes) {}
    public record Skipped(String code, String reason) {}
    public record BatchResult(int succeeded, List<Skipped> skipped) {}
    private static final Set<String> STRUCTURAL = Set.of("category","categoryId","categoryCode","name",
        "isPurchase","isSale","isInventory","isProduce","isSubcontract");
    private static final Set<String> COMMON = Set.of("catalogVisible","defaultWarehouseCode","defaultSupplierCode",
        "brand","surfaceTreatment","defaultWorkshop");

    @TenantTransactional
    public BatchResult attributes(Batch batch, java.util.function.Consumer<PatchResult> log) {
        if (batch.rows()==null || batch.rows().isEmpty() || batch.rows().size()>1000
            || batch.changes()==null || batch.changes().isEmpty()) throw badRequest("请选择 1 至 1000 条物料和要修改的属性");
        var changes=batch.changes();
        for (var key:changes.keySet()) {
            if (OVERRIDES.contains(key)) {
                CurrentPermissionService.requirePreparedAdmin("master.product.write");
                var node=changes.get(key);
                if (node!=null && !node.isNull() && !node.isTextual()) throw badRequest("比例请填写普通十进制文本");
            } else if (!COMMON.contains(key) && !STRUCTURAL.contains(key)) throw badRequest("不允许批量修改此属性");
        }
        return receipts.once(batch.requestId(), "PRODUCT_BATCH", batch, BatchResult.class, () -> applyBatch(batch,log));
    }

    private BatchResult applyBatch(Batch batch, java.util.function.Consumer<PatchResult> log) {
        var changes=batch.changes();
        var targets=new LinkedHashMap<UUID,Long>();
        var skipped=new ArrayList<Skipped>();
        for (var row:batch.rows()) {
            if (row==null || row.id()==null || row.version()==null || !row.version().isIntegralNumber()
                    || !row.version().canConvertToLong() || row.version().longValue()<0
                    || targets.put(row.id(),row.version().longValue())!=null) throw badRequest("物料或版本无效，请重新勾选");
        }
        FitmentWriteLock.acquire(jdbcTemplate);
        var locked=jdbcTemplate.queryForList("SELECT id,code FROM md_product WHERE id=ANY(?::uuid[]) ORDER BY id ASC FOR UPDATE",
            (Object)targets.keySet().toArray(UUID[]::new));
        var refs=Collections.disjoint(STRUCTURAL,changes.keySet()) ? Set.<UUID>of()
            : new MasterReferences(jdbcTemplate).referenced("md_product",targets.keySet());
        var tx=org.springframework.transaction.interceptor.TransactionAspectSupport.currentTransactionStatus();
        int succeeded=0;
        for (var row:locked) {
            var id=(UUID)row.get("id");
            String code=row.get("code").toString();
            // Preset validation runs after UPDATE. Revert that row, including any DB failure, before continuing.
            var point=tx.createSavepoint();
            PatchResult result;
            try {
                result=apply("product",code,targets.remove(id),changes,null,true,refs.contains(id),null);
            } catch (ResponseStatusException e) {
                if (!Set.of(400,404,409).contains(e.getStatusCode().value())) throw e;
                tx.rollbackToSavepoint(point);
                skipped.add(new Skipped(code,e.getReason()));
                continue;
            } catch (DataIntegrityViolationException e) {
                tx.rollbackToSavepoint(point);
                skipped.add(new Skipped(code,"属性与现有资料或业务约束冲突"));
                continue;
            } finally {
                tx.releaseSavepoint(point);
            }
            log.accept(result);
            succeeded++;
        }
        for (int i=0;i<batch.rows().size();i++) {
            if (targets.containsKey(batch.rows().get(i).id())) skipped.add(new Skipped("第 "+(i+1)+" 条","物料已不存在"));
        }
        return new BatchResult(succeeded,skipped);
    }

    private PatchResult apply(String type,String code,long expectedVersion,Map<String,JsonNode> changes,
                              String confirmation,boolean batch,boolean referenced,PatchIdentity identity) {
        var definition = DEFINITIONS.get(type);
        if (definition == null) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Unsupported master data type");
        }
        var normalizedCode = MasterCodePolicy.internal(code);
        if (normalizedCode.isBlank()) {
            throw badRequest("主数据编码不能为空");
        }
        if (expectedVersion < 0) {
            throw badRequest("version 必须为非负整数");
        }
        if (changes == null || changes.isEmpty()) {
            throw badRequest("changes 至少包含一个字段");
        }
        var staffField=StaffReferences.field(type);
        var staffCode=staffField==null ? null : staffField+"Code";
        for (var field : changes.keySet()) {
            if (field.equals(staffCode) && definition.patchable(staffField)) {
                if (changes.containsKey(staffField)) throw badRequest("请只提交员工或部门编码，不要同时提交名称");
                continue;
            }
            if (!definition.patchable(field)) {
                throw badRequest("不允许更新字段: " + field);
            }
        }

        if (changes.containsKey("defaultCurrencyCode")) {
            com.bld.erp.shared.application.DocumentFxCalculator.currency(changes.get("defaultCurrencyCode")==null ? "" : changes.get("defaultCurrencyCode").asText());
        }
        if ("product".equals(type) && MasterDataFields.OVERRIDES.stream().anyMatch(changes::containsKey))
            CurrentPermissionService.requirePreparedAdmin("master.product.write");
        boolean hasOe="product".equals(type) && changes.containsKey("oeNo");
        if (hasOe) fitment.requireManage();
        if (!batch && FitmentWriteLock.requiredFor(type)) FitmentWriteLock.acquire(jdbcTemplate);
        var financialColumns = "financialAccount".equals(type)
            ? ", account_type, bank_name, account_no, account_holder, currency"
            : "";
        var attachmentChange = "product".equals(type) && ProductAttachmentValidator.modifiesAttachments(changes.keySet());
        var attachmentColumns = attachmentChange
            ? ", drawing_file_name, drawing_file_data, image_file_names, image_file_data"
            : "";
        var measurements="product".equals(type)?", net_weight_kg, gross_weight_kg, product_category_id, is_purchase, is_sale, is_inventory, is_produce, is_subcontract":
            "productName".equals(type)?", is_universal":"";
        var staffColumn=staffField==null ? "" : ", "+staffField;
        var currentRows = jdbcTemplate.queryForList("""
            SELECT id::text AS id, code, name, version, audit_status, enabled%s
            FROM %s
            WHERE code = ?
            FOR UPDATE
            """.formatted(financialColumns + attachmentColumns + measurements + staffColumn, definition.table()), normalizedCode);
        if (currentRows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "主数据不存在");
        }
        var current = currentRows.getFirst();
        // A batch already locked its targets by UUID, before resolving codes.
        var expectedId = identity == null ? null : identity.expectedId();
        if (!batch && (expectedId != null || !Set.of("employee","financialAccount").contains(type)))
            ProductPresetRules.checkIdentity(expectedId, current.get("id"),
                "productCategory".equals(type) ? "物料分类" : "资料");
        var auditStatus = String.valueOf(current.get("audit_status"));
        var currentVersion = ((Number) current.get("version")).longValue();
        if (currentVersion != expectedVersion) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "资料已被其他操作更新，请刷新后重试");
        }
        if ("product".equals(type) && "AUDITED".equals(auditStatus)) {
            var protectedFields = changes.keySet().stream()
                .filter(field -> !(batch && STRUCTURAL.contains(field)) && !"oeNo".equals(field) && !AUDITED_PRODUCT_MAINTENANCE_FIELDS.contains(field))
                .sorted()
                .toList();
            if (!protectedFields.isEmpty()) {
                throw new ResponseStatusException(HttpStatus.CONFLICT,
                    "已审核物料不允许直接更新字段: "
                        + String.join(",", protectedFields));
            }
        } else if (!"DRAFT".equals(auditStatus)
            && !("productName".equals(type) && ProductPresetRules.SCOPE.containsAll(changes.keySet()))
            && !("productCategory".equals(type) && "AUDITED".equals(auditStatus)
                && changes.keySet().stream().allMatch(key -> "name".equals(key) || ProductPresetRules.DEFAULTS.contains(key)))) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "资料已审核，请先正式反审核后再编辑");
        }
        if ("productionDepartment".equals(type) && changes.containsKey("name")
                && !Objects.equals(current.get("name"),changes.get("name")==null ? null : changes.get("name").asText()))
            new MasterReferences(jdbcTemplate).requireWorkshopOutsideRoutes(normalizedCode);
        if ("productCategory".equals(type) && changes.containsKey("parentCode")) {
            var node = changes.get("parentCode");
            ProductPresetRules.validateCategoryParent(jdbcTemplate, normalizedCode, node == null ? null : node.asText(null), identity.expectedParentId(), true);
        }
        if ("financialAccount".equals(type)) {
            validateFinancialAccountShape(current, changes, definition);
        }
        if ("productName".equals(type) && changes.containsKey("name")) {
            requireUnusedProductName(normalizedCode);
        }
        if (attachmentChange) {
            ProductAttachmentValidator.validateChanges(changes, current);
        }

        if ("customer".equals(type) && !Collections.disjoint(changes.keySet(),Set.of("name","shortName","contact","phone"))) {
            java.util.function.Function<String,String> changed=key -> changes.get(key)==null?null:changes.get(key).asText(null);
            MasterDataCreateService.rejectProspect(jdbcTemplate,changed.apply("name"),changed.apply("shortName"),
                changed.apply("contact"),changed.apply("phone"),null);
        }
        if ("product".equals(type) && (changes.containsKey("netWeight") || changes.containsKey("grossWeight")))
            MasterDataFields.validateWeights(weight(changes,current,"netWeight","net_weight_kg"),
                weight(changes,current,"grossWeight","gross_weight_kg"));
        var assignments = new ArrayList<Assignment>();
        if ("product".equals(type) && !Collections.disjoint(changes.keySet(), CATEGORY_FIELDS)) {
            var fields = new LinkedHashMap<String, String>();
            for (var key : CATEGORY_FIELDS) {
                if (!changes.containsKey(key)) continue;
                var node = changes.get(key);
                if (node == null || !node.isTextual()) throw badRequest("物料分类必须为字符串");
                fields.put(key, node.textValue());
            }
            var category = ProductCategoryReference.resolve(jdbcTemplate, fields, true);
            assignments.add(new Assignment("category = ?", category.name()));
            assignments.add(new Assignment("product_category_id = ?::uuid", category.id()));
        }
        if ("productName".equals(type) && !Collections.disjoint(changes.keySet(),ProductPresetRules.SCOPE)) {
            var scope = ProductPresetRules.replaceScope(jdbcTemplate,current,changes);
            assignments.add(new Assignment("is_universal = ?",scope.universal()));
        }
        changes.forEach((field, node) -> {
            if ("productName".equals(type) && ProductPresetRules.SCOPE.contains(field)) return;
            if (("productCategory".equals(type) && Set.of("defaultUnitCode","defaultWarehouseCode").contains(field))
                    || ("product".equals(type) && ProductPresetRules.AUXILIARY_UNITS.contains(field)))
                ProductPresetRules.checkReference(jdbcTemplate,field,node == null ? null : node.asText(null),true);
            if (hasOe && "oeNo".equals(field)) {
                if (node!=null && !node.isNull() && !node.isTextual()) throw badRequest("OE 号必须为文本");
                fitment.legacy(UUID.fromString(current.get("id").toString()),node==null?null:node.textValue(),confirmation);
                return;
            }
            if ("product".equals(type) && CATEGORY_FIELDS.contains(field)) return;
            if (field.equals(staffField) || field.equals(staffCode)) {
                if (node!=null && !node.isNull() && !node.isTextual()) throw badRequest("员工或所属部门必须为文本");
                String input=node==null ? "" : node.asText("");
                boolean codeOnly=field.equals(staffCode);
                if (!codeOnly && input.equals(java.util.Objects.toString(current.get(field),""))) return;
                String resolved=StaffReferences.resolve(jdbcTemplate,staffField,input,true,codeOnly);
                assignments.add(new Assignment(staffField+" = ?",resolved.isEmpty()?null:resolved));
                return;
            }
            addAssignment(assignments, definition.fields().get(field), node);
        });

        if (referenced && "AUDITED".equals(auditStatus)) {
            for (var assignment:assignments) {
                var column=assignment.expression().split(" ")[0];
                if ((column.equals("name") || column.equals("product_category_id"))
                        && !String.valueOf(current.get(column)).equals(String.valueOf(assignment.value())))
                    throw badRequest("已审核物料已有业务引用，不能变更分类或名称");
                if (column.startsWith("is_") && Boolean.TRUE.equals(current.get(column)) && Boolean.FALSE.equals(assignment.value()))
                    throw badRequest("已审核物料已有业务引用，不能取消业务资格");
            }
        }
        var clauses = new ArrayList<String>();
        var arguments = new ArrayList<Object>();
        assignments.forEach(assignment -> {
            clauses.add(assignment.expression());
            arguments.add(assignment.value());
        });
        clauses.add("updated_at = now()");
        clauses.add("version = version + 1");
        arguments.add(current.get("id"));
        arguments.add(normalizedCode);
        arguments.add(expectedVersion);
        arguments.add(auditStatus);

        var systemNoColumn = hasSystemNo(type)
            ? "system_no::text AS \"systemNo\","
            : "";
        var sql = """
            UPDATE %s
            SET %s
            WHERE id = ?::uuid
              AND code = ?
              AND version = ?
              AND audit_status = ?
            RETURNING id::text AS id,
                      %s
                      code,
                      name,
                      version,
                      CASE WHEN audit_status = 'AUDITED' THEN '已审核' ELSE '草稿' END AS "auditStatus",
                      CASE WHEN enabled THEN '启用' ELSE '禁用' END AS status
            """.formatted(definition.table(), String.join(", ", clauses), systemNoColumn);

        final List<Map<String, Object>> updatedRows;
        try {
            updatedRows = jdbcTemplate.queryForList(sql, arguments.toArray());
        } catch (org.springframework.dao.DuplicateKeyException duplicate) {
            throw duplicate;
        } catch (DataIntegrityViolationException exception) {
            throw badRequest("字段值不符合主数据约束");
        }
        if (updatedRows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "资料已被其他操作更新，请刷新后重试");
        }
        if ("productCategory".equals(type) && changes.containsKey("name")) {
            // The tenant write lock precedes the category lock and ordered product locks.
            // Only the live projection changes. The controller logs this versioned PATCH in the same transaction.
            var name = updatedRows.getFirst().get("name");
            if (!Objects.equals(name,current.get("name"))) {
                jdbcTemplate.update("""
                    WITH affected AS MATERIALIZED (
                        SELECT id FROM md_product WHERE product_category_id=?::uuid ORDER BY id FOR UPDATE
                    )
                    UPDATE md_product p SET category=?, updated_at=now(), version=p.version+1
                    FROM affected a WHERE p.id=a.id
                    """,current.get("id"),name);
            }
        }
        // Check the effective pair, including unchanged fields, before committing the patch.
        if ("product".equals(type)) requireProductPresets(normalizedCode);
        var updated = normalizedRow(type, normalizedCode);
        ProductPresetRules.checkIdentity(current.get("id").toString(),updated.get("id"),"资料");
        var changedFields = changes.keySet().stream().sorted().toList();
        return new PatchResult(
            updated,
            UUID.fromString(String.valueOf(updated.get("id"))),
            definition.table(),
            normalizedCode,
            expectedVersion,
            ((Number) updated.get("version")).longValue(),
            auditStatus,
            Boolean.TRUE.equals(current.get("enabled")),
            "productCategory".equals(type) && changes.containsKey("name") ? String.valueOf(current.get("name")) : null,
            changedFields
        );
    }

    private void validateFinancialAccountShape(
        Map<String, Object> current,
        Map<String, JsonNode> changes,
        MasterDefinition definition
    ) {
        var accountType = enumAfterChange(current, changes, definition, "accountType", "account_type", Set.of("CASH", "BANK", "DEPOSIT"));
        enumAfterChange(current, changes, definition, "currency", "currency", Set.of("CNY", "USD"));
        var bankName = optionalTextAfterChange(current, changes, definition, "bankName", "bank_name");
        var accountNo = optionalTextAfterChange(current, changes, definition, "accountNo", "account_no");
        var accountHolder = optionalTextAfterChange(current, changes, definition, "accountHolder", "account_holder");
        if ("CASH".equals(accountType)) {
            if (bankName != null || accountNo != null || accountHolder != null) {
                throw badRequest("CASH 账户不得填写开户行、账号或户名");
            }
            return;
        }
        if (bankName == null || accountNo == null || accountHolder == null) {
            throw badRequest("BANK/DEPOSIT 账户必须填写开户行、账号和户名");
        }
    }

    public void requireUnusedProductName(String code) {
        ProductPresetRules.requireUnusedProductName(jdbcTemplate, code);
    }

    public void requireProductPresets(String code) {
        ProductPresetRules.requireProductPresets(jdbcTemplate, code);
    }

    private String enumAfterChange(
        Map<String, Object> current,
        Map<String, JsonNode> changes,
        MasterDefinition definition,
        String field,
        String column,
        Set<String> allowedValues
    ) {
        var node = changes.get(field);
        return node == null
            ? String.valueOf(current.get(column))
            : enumValue(node, definition.fields().get(field), allowedValues);
    }

    private String optionalTextAfterChange(
        Map<String, Object> current,
        Map<String, JsonNode> changes,
        MasterDefinition definition,
        String field,
        String column
    ) {
        if (!changes.containsKey(field)) {
            var value = current.get(column);
            return value == null ? null : String.valueOf(value);
        }
        var node = changes.get(field);
        if (node == null || node.isNull()) {
            return null;
        }
        return (String) normalizedText(node, definition.fields().get(field), true);
    }

    private boolean hasSystemNo(String type) {
        return switch (type) {
            case "product", "customer", "supplier", "warehouse", "productionDepartment", "employee", "financialAccount" -> true;
            default -> false;
        };
    }

    private Map<String, Object> normalizedRow(String type, String code) {
        var sql = switch (type) {
            case "product" -> """
                SELECT id::text AS id,
                       system_no::text AS "systemNo",
                       code,
                       name,
                       COALESCE(short_name, '') AS "shortName",
                       COALESCE(barcode, '') AS barcode,
                       COALESCE(brand, '') AS brand,
                       COALESCE(spec, '') AS spec,
                       category, product_category_id::text AS "categoryId",
                       product_type AS "productType",
                       unit,
                       trim_scale(net_weight_kg)::text AS "netWeight",
                       trim_scale(purchase_over_receipt_pct_override)::text AS "purchaseOverReceiptPctOverride",
                       trim_scale(production_over_completion_pct_override)::text AS "productionOverCompletionPctOverride",
                       trim_scale(gross_weight_kg)::text AS "grossWeight",
                       trim_scale(unit_volume_cbm)::text AS "unitVolumeCbm",
                       COALESCE(oe_no, '') AS "oeNo",
                       COALESCE(position_name, '') AS "positionName",
                       COALESCE(surface_treatment, '') AS "surfaceTreatment",
                       CASE WHEN is_purchase THEN '是' ELSE '否' END AS "isPurchase",
                       CASE WHEN is_sale THEN '是' ELSE '否' END AS "isSale",
                       CASE WHEN is_inventory THEN '是' ELSE '否' END AS "isInventory",
                       CASE WHEN is_produce THEN '是' ELSE '否' END AS "isProduce",
                       CASE WHEN catalog_visible THEN '是' ELSE '否' END AS "catalogVisible",
                       CASE WHEN is_subcontract THEN '是' ELSE '否' END AS "isSubcontract",
                       COALESCE(default_warehouse_code, '') AS "defaultWarehouseCode",
                       COALESCE(default_workshop, '') AS "defaultWorkshop",
                       COALESCE((SELECT department.code FROM md_production_department department
                                 WHERE department.id = md_product.default_workshop_id), '') AS "defaultWorkshopCode",
                       COALESCE(sale_unit, unit) AS "saleUnit",
                       COALESCE(purchase_unit, unit) AS "purchaseUnit",
                       COALESCE(bom_unit, unit) AS "bomUnit",
                       COALESCE(default_supplier_code, '') AS "defaultSupplierCode",
                       COALESCE(issue_warehouse_code, '') AS "issueWarehouseCode",
                       issue_method AS "issueMethod",
                       trim_scale(tax_rate)::text AS "taxRate",
                       default_sale_price::text AS "defaultSalePrice",
                       cost_price::text AS "costPrice",
                       min_sale_price::text AS "minSalePrice",
                       purchase_price::text AS "purchasePrice",
                       trim(to_char(max_purchase_price, 'FM9999999990.00')) AS "maxPurchasePrice",
                       trim(to_char(subcontract_price, 'FM9999999990.00')) AS "subcontractPrice",
                       trim(to_char(wholesale_price, 'FM9999999990.00')) AS "wholesalePrice",
                       trim(to_char(retail_price, 'FM9999999990.00')) AS "retailPrice",
                       trim(to_char(min_stock_qty, 'FM9999999990.####')) AS "minStockQty",
                       trim(to_char(safety_stock_qty, 'FM9999999990.####')) AS "safetyStockQty",
                       trim(to_char(max_stock_qty, 'FM9999999990.####')) AS "maxStockQty",
                       COALESCE(remark, '') AS remark,
                       COALESCE(drawing_file_name, '') AS "drawingFileName",
                       COALESCE(image_file_names, '') AS "imageFileNames",
                       version,
                       CASE WHEN enabled THEN '启用' ELSE '禁用' END AS status,
                       CASE WHEN audit_status = 'AUDITED' THEN '已审核' ELSE '未审核' END AS "auditStatus",
                       to_char(updated_at, 'YYYY-MM-DD HH24:MI') AS "updatedAt"
                FROM md_product
                WHERE code = ?
                """;
            case "customer" -> """
                SELECT id::text AS id,
                       system_no::text AS "systemNo",
                       code,
                       name,
                       COALESCE(short_name, '') AS "shortName",
                       default_currency_code AS "defaultCurrencyCode",
                       customer_level AS "customerLevel",
                       COALESCE(contact, '') AS contact,
                       COALESCE(phone, '') AS phone,
                       COALESCE(region, '') AS region,
                       COALESCE(tax_no, '') AS "taxNo",
                       COALESCE(address, '') AS address,
                       trim(to_char(credit_limit, 'FM9999999990.00')) AS "creditLimit",
                       settlement_method AS "settlementMethod",
                       COALESCE(owner_name, '') AS "ownerName",
                       COALESCE(remark, '') AS remark,
                       version,
                       CASE WHEN enabled THEN '启用' ELSE '禁用' END AS status,
                       CASE WHEN audit_status = 'AUDITED' THEN '已审核' ELSE '未审核' END AS "auditStatus"
                FROM md_customer
                WHERE code = ?
                """;
            case "supplier" -> """
                SELECT id::text AS id,
                       system_no::text AS "systemNo",
                       code,
                       name,
                       COALESCE(short_name, '') AS "shortName",
                       default_currency_code AS "defaultCurrencyCode",
                       supplier_level AS "supplierLevel",
                       COALESCE(contact, '') AS contact,
                       COALESCE(phone, '') AS phone,
                       COALESCE(tax_no, '') AS "taxNo",
                       COALESCE(address, '') AS address,
                       COALESCE(bank_account, '') AS "bankAccount",
                       settlement_method AS "settlementMethod",
                       COALESCE(owner_name, '') AS "ownerName",
                       COALESCE(remark, '') AS remark,
                       version,
                       CASE WHEN enabled THEN '启用' ELSE '禁用' END AS status,
                       CASE WHEN audit_status = 'AUDITED' THEN '已审核' ELSE '未审核' END AS "auditStatus"
                FROM md_supplier
                WHERE code = ?
                """;
            case "warehouse" -> """
                SELECT id::text AS id,
                       system_no::text AS "systemNo",
                       code,
                       name,
                       warehouse_type AS "warehouseType",
                       COALESCE(manager, '') AS manager,
                       COALESCE(phone, '') AS phone,
                       COALESCE(address, '') AS address,
                       COALESCE(remark, '') AS remark,
                       version,
                       CASE WHEN enabled THEN '启用' ELSE '禁用' END AS status,
                       CASE WHEN audit_status = 'AUDITED' THEN '已审核' ELSE '未审核' END AS "auditStatus"
                FROM md_warehouse
                WHERE code = ?
                """;
            case "productName" -> """
                SELECT id::text AS id,
                   is_universal AS "isUniversal",
                   COALESCE((SELECT string_agg(x.category_id::text,',' ORDER BY x.category_id)
                       FROM md_product_name_category x WHERE x.name_id=md_product_name.id),'') AS "categoryIds",
                   COALESCE((SELECT string_agg(c.name,'、' ORDER BY c.code::numeric,c.code)
                       FROM md_product_name_category x JOIN md_product_category c ON c.id=x.category_id
                       WHERE x.name_id=md_product_name.id),'') AS "categoryNames",
                   CASE WHEN is_universal THEN '通用' ELSE '限定分类' END AS "scopeLabel",
                   code, name, COALESCE(remark, '') AS remark, version,
                       CASE WHEN enabled THEN '启用' ELSE '禁用' END AS status,
                       CASE WHEN audit_status = 'AUDITED' THEN '已审核' ELSE '未审核' END AS "auditStatus"
                FROM md_product_name WHERE code = ?
                """;
            case "productCategory" -> """
                SELECT id::text AS id,
                   default_is_purchase AS "defaultIsPurchase",
                   default_is_sale AS "defaultIsSale",
                   default_is_inventory AS "defaultIsInventory",
                   default_is_produce AS "defaultIsProduce",
                   default_is_subcontract AS "defaultIsSubcontract",
                   (SELECT u.code FROM md_unit u WHERE u.code=md_product_category.default_unit_code
                       AND u.enabled AND u.audit_status='AUDITED') AS "defaultUnitCode",
                   (SELECT h.code FROM md_warehouse h WHERE h.code=md_product_category.default_warehouse_code
                       AND h.enabled AND h.audit_status='AUDITED') AS "defaultWarehouseCode",
                   code,
                       name,
                       COALESCE(parent_code, '') AS "parentCode",
                       (SELECT p.id::text FROM md_product_category p WHERE p.code=md_product_category.parent_code) AS "parentId",
                       (SELECT p.name FROM md_product_category p WHERE p.code=md_product_category.parent_code) AS "parentName",
                       id IN (SELECT catalog_default_categories()) AS "defaultCatalogVisible",
                       sort_no AS "sortNo",
                       COALESCE(remark, '') AS remark,
                       version,
                       CASE WHEN enabled THEN '启用' ELSE '禁用' END AS status,
                       CASE WHEN audit_status = 'AUDITED' THEN '已审核' ELSE '未审核' END AS "auditStatus",
                       to_char(updated_at, 'YYYY-MM-DD HH24:MI') AS "updatedAt"
                FROM md_product_category
                WHERE code = ?
                """;
            case "unit" -> """
                SELECT id::text AS id,
                       code,
                       name,
                       decimal_places AS "decimalPlaces",
                       sort_no AS "sortNo",
                       COALESCE(remark, '') AS remark,
                       version,
                       CASE WHEN enabled THEN '启用' ELSE '禁用' END AS status,
                       CASE WHEN audit_status = 'AUDITED' THEN '已审核' ELSE '未审核' END AS "auditStatus",
                       to_char(updated_at, 'YYYY-MM-DD HH24:MI') AS "updatedAt"
                FROM md_unit
                WHERE code = ?
                """;
            case "productionDepartment" -> """
                SELECT id::text AS id,
                       system_no::text AS "systemNo",
                       code,
                       name,
                       COALESCE(manager, '') AS manager,
                       COALESCE(remark, '') AS remark,
                       version,
                       CASE WHEN enabled THEN '启用' ELSE '禁用' END AS status,
                       CASE WHEN audit_status = 'AUDITED' THEN '已审核' ELSE '未审核' END AS "auditStatus",
                       to_char(updated_at, 'YYYY-MM-DD HH24:MI') AS "updatedAt"
                FROM md_production_department
                WHERE code = ?
                """;
            case "employee" -> """
                SELECT id::text AS id,
                       system_no::text AS "systemNo",
                       code,
                       name,
                       COALESCE(position, '') AS position,
                       COALESCE(department, '') AS department,
                       COALESCE(phone, '') AS phone,
                       COALESCE(email, '') AS email,
                       COALESCE(remark, '') AS remark,
                       version,
                       CASE WHEN enabled THEN '启用' ELSE '禁用' END AS status,
                       CASE WHEN audit_status = 'AUDITED' THEN '已审核' ELSE '未审核' END AS "auditStatus",
                       to_char(updated_at, 'YYYY-MM-DD HH24:MI') AS "updatedAt"
                FROM md_employee
                WHERE code = ?
                """;
            case "financialAccount" -> """
                SELECT id::text AS id,
                       system_no::text AS "systemNo",
                       code,
                       name,
                       account_type AS "accountType",
                       COALESCE(bank_name, '') AS "bankName",
                       COALESCE(account_no, '') AS "accountNo",
                       COALESCE(account_holder, '') AS "accountHolder",
                       currency,
                       COALESCE(remark, '') AS remark,
                       version,
                       CASE WHEN enabled THEN '启用' ELSE '禁用' END AS status,
                       CASE WHEN audit_status = 'AUDITED' THEN '已审核' ELSE '未审核' END AS "auditStatus",
                       to_char(updated_at, 'YYYY-MM-DD HH24:MI') AS "updatedAt"
                FROM md_financial_account
                WHERE code = ?
                """;
            default -> throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Unsupported master data type");
        };
        return jdbcTemplate.queryForMap(sql, code);
    }

    private void addAssignment(
        List<Assignment> assignments,
        FieldSpec spec,
        JsonNode node
    ) {
        if (spec.type() == ValueType.REFERENCE) {
            var reference = referenceValue(node, spec);
            assignments.add(new Assignment(spec.column() + " = ?", reference.displayValue()));
            assignments.add(new Assignment(spec.reference().idColumn() + " = ?::uuid", reference.id()));
            return;
        }
        var value = scalarValue(node, spec);
        assignments.add(new Assignment(spec.column() + " = ?", value));
    }

    private Object scalarValue(JsonNode node, FieldSpec spec) {
        if (node == null || node.isNull()) {
            if (spec.resetOnNull()) return spec.integerDefault();
            if (!spec.nullable()) {
                throw badRequest(spec.label() + "不能为 null");
            }
            return null;
        }
        if ("unit_volume_cbm".equals(spec.column()))
            return MasterDataFields.validateVolume(measurementValue(node, spec.label()));
        if (spec.column().endsWith("_pct_override")) return BusinessParamsService.percent(node.asText());
        return switch (spec.type()) {
            case TEXT -> normalizedText(node, spec, true);
            case RAW_TEXT -> normalizedText(node, spec, false);
            case DECIMAL -> ("net_weight_kg".equals(spec.column()) || "gross_weight_kg".equals(spec.column()))
                ? measurementValue(node, spec.label()) : decimalValue(node, spec.label());
            case REFERENCE_PRICE -> {
                if (node.isTextual()) {
                    yield ProductReferencePrice.parse(node.textValue(), spec.label());
                }
                if (!node.isNumber() || (node.isFloatingPointNumber() && !Double.isFinite(node.doubleValue()))) {
                    throw badRequest(spec.label() + "必须为十进制字符串或数值");
                }
                // DoubleNode can represent 0.000001 as 1.0E-6 (scale 7). Discard
                // only insignificant numeric zeros; exact string inputs stay strict.
                yield ProductReferencePrice.validate(node.decimalValue().stripTrailingZeros(), spec.label());
            }
            case INTEGER -> spec.patchInteger(node);
            case BOOLEAN -> {
                if (!node.isBoolean()) {
                    throw badRequest(spec.label() + "必须为布尔值");
                }
                yield node.booleanValue();
            }
            case ACCOUNT_TYPE -> enumValue(node, spec, Set.of("CASH", "BANK", "DEPOSIT"));
            case CURRENCY -> enumValue(node, spec, Set.of("CNY", "USD"));
            case REFERENCE -> throw new IllegalStateException("引用字段必须单独解析");
        };
    }

    private String enumValue(JsonNode node, FieldSpec spec, java.util.Set<String> allowedValues) {
        if (!node.isTextual()) {
            throw badRequest(spec.label() + "必须为字符串");
        }
        var value = node.textValue().trim();
        if (!allowedValues.contains(value)) {
            throw badRequest(spec.label() + "只允许 " + String.join("/", allowedValues));
        }
        return value;
    }

    private Object normalizedText(JsonNode node, FieldSpec spec, boolean trim) {
        if (!node.isTextual()) {
            throw badRequest(spec.label() + "必须为字符串");
        }
        var value = trim ? node.textValue().trim() : node.textValue();
        if (value.isBlank()) {
            if (spec.nullable()) {
                return null;
            }
            throw badRequest(spec.label() + "不能为空");
        }
        if (spec.maxLength() > 0 && value.length() > spec.maxLength()) {
            throw badRequest(spec.label() + "长度不能超过 " + spec.maxLength());
        }
        return value;
    }

    private BigDecimal weight(Map<String,JsonNode> changes,Map<String,Object> current,String field,String column) {
        if (!changes.containsKey(field)) return (BigDecimal)current.get(column);
        var node=changes.get(field);
        return node==null || node.isNull()?null:measurementValue(node, "重量");
    }

    private BigDecimal measurementValue(JsonNode node, String label) {
        if (!node.isTextual()) return decimalValue(node,label);
        if (!PartnerPriceWriter.DecimalLiteral.ordinary(node.textValue())) throw badRequest(label + "必须为普通非负十进制数");
        return new BigDecimal(node.textValue());
    }

    private BigDecimal decimalValue(JsonNode node, String label) {
        if (!node.isNumber()) {
            throw badRequest(label + "必须为数值");
        }
        var value = node.decimalValue();
        if (value.compareTo(BigDecimal.ZERO) < 0) {
            throw badRequest(label + "不能小于 0");
        }
        return value;
    }

    private ReferenceValue referenceValue(JsonNode node, FieldSpec spec) {
        if (node == null || node.isNull()) {
            if (!spec.nullable()) {
                throw badRequest(spec.label() + "不能为 null");
            }
            return ReferenceValue.empty();
        }
        if (!node.isTextual()) {
            throw badRequest(spec.label() + "必须为字符串");
        }
        var normalized = node.textValue().trim();
        if (normalized.isBlank()) {
            if (!spec.nullable()) {
                throw badRequest(spec.label() + "不能为空");
            }
            return ReferenceValue.empty();
        }
        var reference = spec.reference();
        var rows = jdbcTemplate.queryForList("""
            SELECT id::text AS id, code, name
            FROM %s
            WHERE enabled = TRUE
              AND audit_status = 'AUDITED'
              AND (code = ? OR name = ?)
            ORDER BY CASE WHEN code = ? THEN 0 ELSE 1 END, code
            LIMIT 2
            FOR SHARE
            """.formatted(reference.table()), normalized, normalized, normalized);
        if (rows.isEmpty()) {
            throw badRequest(spec.label() + "不存在、未审核或已禁用");
        }
        var hasExactCode = rows.stream().anyMatch(row -> normalized.equals(String.valueOf(row.get("code"))));
        if (rows.size() > 1 && !hasExactCode) {
            throw badRequest(spec.label() + "名称不唯一，请输入编码");
        }
        var row = rows.getFirst();
        var displayValue = reference.display() == ReferenceDisplay.CODE
            ? String.valueOf(row.get("code"))
            : String.valueOf(row.get("name"));
        return new ReferenceValue(String.valueOf(row.get("id")), displayValue);
    }

    private ResponseStatusException badRequest(String message) {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST, message);
    }

    public record PatchResult(
        Map<String, Object> body,
        UUID id,
        String targetType,
        String code,
        long previousVersion,
        long version,
        String auditStatus,
        boolean enabled,
        String previousCategoryName,
        List<String> changedFields
    ) {
        public PatchResult {
            body = Collections.unmodifiableMap(new LinkedHashMap<>(body));
            changedFields = List.copyOf(changedFields);
        }
    }

    private record Assignment(String expression, Object value) {
    }

    private record ReferenceValue(String id, String displayValue) {
        static ReferenceValue empty() {
            return new ReferenceValue(null, null);
        }
    }
}
