package com.bld.erp.masterdata.application;

import java.math.BigDecimal;
import com.bld.erp.system.security.CurrentPermissionService;
import com.bld.erp.system.application.BusinessParamsService;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;

import org.springframework.http.HttpStatus;
import com.bld.erp.system.tenant.TenantJdbc;
import com.bld.erp.system.tenant.TenantTransactional;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

@Service
public class MasterDataCreateService {
    private static final Set<String> A140_MASTER_TYPES = Set.of("employee", "financialAccount");
    private static final Set<String> EMPLOYEE_CREATE_FIELDS = Set.of(
        "code", "name", "position", "department", "phone", "email", "remark", "status"
    );
    private static final Set<String> FINANCIAL_ACCOUNT_CREATE_FIELDS = Set.of(
        "code", "name", "accountType", "bankName", "accountNo", "accountHolder", "currency", "remark", "status"
    );

    private final TenantJdbc jdbcTemplate;

    private final ProductFitmentService fitment;

    public MasterDataCreateService(TenantJdbc jdbcTemplate, ProductFitmentService fitment) {
        this.fitment = fitment;
        this.jdbcTemplate = jdbcTemplate;
    }

    /**
     * Validates and normalizes a create request without writing a master-data row or consuming a sequence.
     * Database reads are limited to current-tenant duplicate and reference checks through the routed data source.
     */
    public ValidatedCreate validateCreate(String type, Map<String, String> payload) {
        return validateCreate(type, payload, CreateOptions.manual());
    }

    public ValidatedCreate validateCreate(String type, Map<String, String> payload, CreateOptions options) {
        return prepare(type, payload, options, false).validated();
    }

    ValidatedCreate validateImportRow(String type, Map<String, String> payload, CreateOptions options, boolean confirming) {
        // An old preview without a category snapshot must be uploaded again, never rebound.
        return prepare(type, payload, options, confirming && Set.of("product","productCategory","productName").contains(type)).validated();
    }

    @TenantTransactional(readOnly=true)
    public List<Map<String,Object>> activeEmployees(String q) {
        return StaffReferences.activeEmployees(jdbcTemplate,q);
    }

    @TenantTransactional
    public Map<String, Object> create(String type, Map<String, String> payload) {
        return create(type, payload, CreateOptions.manual());
    }

    @TenantTransactional
    public Map<String, Object> create(String type, Map<String, String> payload, CreateOptions options) {
        if ("product".equals(type) && payload!=null && payload.containsKey("oeNo")) fitment.requireManage();
        if (FitmentWriteLock.requiredFor(type)) FitmentWriteLock.acquire(jdbcTemplate);
        return insert(prepare(type, payload, options, true));
    }

    private PreparedCreate prepare(
        String type,
        Map<String, String> payload,
        CreateOptions options,
        boolean lockReferences
    ) {
        return prepare(type,payload,options,lockReferences,null);
    }

    static void rejectProspect(TenantJdbc db,String name,String shortName,String contact,String phone,java.util.UUID promoting) {
        var keys = new FitmentNormalizer(db);
        if (keys.activeProspectContact(promoting,contact,phone))
            throw new ResponseStatusException(HttpStatus.CONFLICT,"已有相同联系方式的活跃潜客，请从潜在客户池转正");
        String fullKey = name == null ? null : keys.name(name);
        String shortKey = shortName == null ? null : keys.name(shortName);
        if (Boolean.TRUE.equals(db.queryForObject("""
            SELECT EXISTS (SELECT FROM sales_prospect WHERE status='ACTIVE' AND id IS DISTINCT FROM ?::uuid
                AND name_key IN (?,?))
            """,Boolean.class,promoting,fullKey,shortKey)))
            throw new ResponseStatusException(HttpStatus.CONFLICT,"已有同名活跃潜客，请从潜在客户池转正");
    }

    @TenantTransactional
    public Map<String,Object> promoteCustomer(java.util.UUID prospect,Map<String,String> payload) {
        FitmentWriteLock.acquire(jdbcTemplate);
        return insert(prepare("customer",payload,CreateOptions.manual(),true,prospect));
    }

    private PreparedCreate prepare(String type,Map<String,String> payload,CreateOptions options,
                                   boolean lockReferences,java.util.UUID promoting) {
        if (!MasterDataFields.DEFINITIONS.containsKey(type)) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Unsupported master data type");
        }
        var effectivePayload = effectivePayload(payload, options);
        var reference=StaffReferences.field(type);
        if (reference!=null && effectivePayload.containsKey(reference+"Code")) {
            var code=effectivePayload.remove(reference+"Code");
            // The quick form sends both fields when clearing an optional selection.
            boolean clear=(code==null || code.isBlank()) && "".equals(effectivePayload.get(reference));
            effectivePayload.put(reference,clear ? "" : StaffReferences.resolve(jdbcTemplate,reference,code,lockReferences,true));
        } else if (reference!=null && effectivePayload.containsKey(reference)) {
            var resolved=StaffReferences.resolve(jdbcTemplate,reference,effectivePayload.get(reference),lockReferences);
            // Keep the original employee code through preview and revalidation. Normalize at insertion only.
            if (lockReferences || reference.equals("department")) effectivePayload.put(reference,resolved);
        }
        if ("warehouse".equals(type) && (effectivePayload.containsKey("stockPolicy") || effectivePayload.containsKey("allowNegativeStock")
                || effectivePayload.containsKey("allow_negative_stock")))
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"仓库不支持负库存策略");
        if ("product".equals(type) && MasterDataFields.OVERRIDES.stream().anyMatch(effectivePayload::containsKey))
            CurrentPermissionService.requirePreparedAdmin("master.product.write");
        if ("customer".equals(type) || "supplier".equals(type)) {
            effectivePayload.put("defaultCurrencyCode", com.bld.erp.shared.application.DocumentFxCalculator
                .currency(optional(effectivePayload, "defaultCurrencyCode")).name());
        }
        var code = "productCategory".equals(type)
            ? ProductPresetRules.categoryCode(jdbcTemplate, effectivePayload.get("code"), options.referenceMode() != ReferenceMode.CODE_ONLY)
            : MasterCodePolicy.internal(effectivePayload.get("code"));
        if ("productCategory".equals(type)) effectivePayload.put("code",code);
        if (code.isBlank()) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "code is required");
        var name = "unit".equals(type)
            ? valueOrDefault(effectivePayload, "name", code).trim()
            : required(effectivePayload, "name");
        if (name.isBlank()) {
            name = code;
        }
        var enabled = A140_MASTER_TYPES.contains(type)
            ? createEnabledStatus(effectivePayload)
            : legacyEnabledStatus(effectivePayload);

        // Workbook previews validate the complete parent graph, including rows later in the file.
        if ("productCategory".equals(type) && options.referenceMode() != ReferenceMode.CODE_ONLY)
            ProductPresetRules.validateCategoryParent(jdbcTemplate,code,effectivePayload.get("parentCode"),effectivePayload.get("expectedParentId"),lockReferences);
        var values = switch (type) {
            case "product" -> productValues(effectivePayload, options.referenceMode(), lockReferences);
            case "customer" -> customerValues(effectivePayload);
            case "supplier" -> supplierValues(effectivePayload);
            case "warehouse" -> Map.<String,Object>of();
            case "productName" -> {
                var universal=ProductPresetRules.flag(effectivePayload.get("isUniversal"));
                if (effectivePayload.containsKey("isUniversal") && universal==null)
                    throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"请指定物料名称是否通用");
                var scope = ProductPresetRules.scope(jdbcTemplate, universal == null || universal,
                    effectivePayload.get("categoryIds"),effectivePayload.get("categoryCodes"),lockReferences);
                yield Map.<String,Object>of("scope",scope);
            }
            case "productCategory" -> productCategoryValues(effectivePayload,lockReferences);
            case "unit" -> unitValues(effectivePayload);
            case "productionDepartment" -> productionDepartmentValues(effectivePayload);
            case "employee" -> employeeValues(effectivePayload, code, name);
            case "financialAccount" -> financialAccountValues(effectivePayload, code, name);
            default -> throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Unsupported master data type");
        };

        if ("employee".equals(type)) {
            code = String.valueOf(values.get("code"));
            name = String.valueOf(values.get("name"));
        } else if ("financialAccount".equals(type)) {
            code = String.valueOf(values.get("code"));
            name = String.valueOf(values.get("name"));
        }
        if ("product".equals(type)) {
            MasterDataFields.validateWeights((BigDecimal)values.get("netWeight"),(BigDecimal)values.get("grossWeight"));
            MasterDataFields.validateVolume((BigDecimal)values.get("unitVolumeCbm"));
            ProductAttachmentValidator.validateCreate(effectivePayload);
            ProductPresetRules.requireAuditedProductName(jdbcTemplate, name, reference(values,"category").id(), lockReferences);
        }
        if ("customer".equals(type)) rejectProspect(jdbcTemplate,name,effectivePayload.get("shortName"),
            effectivePayload.get("contact"),effectivePayload.get("phone"),promoting);
        assertCreateUnique(type, code, name);
        var normalizedPayload = immutablePayload(effectivePayload);
        return new PreparedCreate(
            new ValidatedCreate(type, code, name, enabled, normalizedPayload),
            Collections.unmodifiableMap(new LinkedHashMap<>(values))
        );
    }

    private Map<String, String> effectivePayload(Map<String, String> payload, CreateOptions options) {
        Objects.requireNonNull(options, "options");
        var effective = new LinkedHashMap<String, String>();
        if (payload != null) {
            effective.putAll(payload);
        }
        options.explicitDefaults().forEach((field, defaultValue) -> {
            var current = effective.get(field);
            if (current == null || current.trim().isBlank()) {
                effective.put(field, defaultValue);
            }
        });
        return effective;
    }

    private Map<String, String> immutablePayload(Map<String, String> payload) {
        return Collections.unmodifiableMap(new LinkedHashMap<>(payload));
    }

    private Map<String, Object> productValues(
        Map<String, String> payload,
        ReferenceMode referenceMode,
        boolean lockReferences
    ) {
        var category = referenceMode == ReferenceMode.CODE_ONLY
            ? ProductCategoryReference.resolveImport(jdbcTemplate, payload, lockReferences)
            : ProductCategoryReference.resolve(jdbcTemplate, payload, lockReferences);
        var unit = productReference(payload, "unit", referenceMode, lockReferences);
        var defaultWarehouse = productReference(payload, "defaultWarehouseCode", referenceMode, lockReferences);
        var defaultSupplier = productReference(payload, "defaultSupplierCode", referenceMode, lockReferences);
        var defaultWorkshop = productReference(payload, "defaultWorkshop", referenceMode, lockReferences);
        var values = new LinkedHashMap<String, Object>();
        values.put("category", new MasterReference(category.id(), category.code(), category.name()));
        values.put("unit", unit);
        for (var field : ProductPresetRules.AUXILIARY_UNITS) {
            var code = optional(payload, field);
            if (code != null && !code.equals(unit.code()))
                ProductPresetRules.checkReference(jdbcTemplate, field, code, lockReferences);
            values.put(field, code == null ? unit.code() : code);
        }
        values.put("defaultWarehouse", defaultWarehouse);
        values.put("defaultSupplier", defaultSupplier);
        values.put("defaultWorkshop", defaultWorkshop);
        MasterDataFields.DEFINITIONS.get("product").createFields().forEach((key, spec) -> {
            if (MasterDataFields.OVERRIDES.contains(key)) {
                values.put(key, payload.get(key)==null ? null : BusinessParamsService.percent(payload.get(key)));
                return;
            }
            if ("catalogVisible".equals(key)) {
                var explicit = ProductPresetRules.flag(payload.get(key));
                values.put(key, explicit != null ? explicit : jdbcTemplate.queryForObject(
                    "SELECT ?::uuid IN (SELECT catalog_default_categories())", Boolean.class, category.id()));
                return;
            }
            switch (spec.type()) {
                case BOOLEAN -> values.put(key, checked(payload, key));
                case DECIMAL -> values.put(key, spec.nullable()
                    ? optionalDecimal(payload, key, spec.label())
                    : decimalOrDefault(payload, key, new BigDecimal(MasterDataFields.productDefault(key))));
                case REFERENCE_PRICE -> values.put(key, optionalReferencePrice(payload, key, spec.label()));
                default -> { /* Text and references are bound separately. */ }
            }
        });
        return values;
    }

    private Map<String, Object> customerValues(Map<String, String> payload) {
        var values = new LinkedHashMap<String, Object>();
        values.put("creditLimit", optionalDecimal(payload, "creditLimit",
            MasterDataFields.DEFINITIONS.get("customer").createFields().get("creditLimit").label()));
        return values;
    }

    private Map<String, Object> supplierValues(Map<String, String> payload) {
        return Map.of();
    }

    private Map<String, Object> productCategoryValues(Map<String, String> payload, boolean lock) {
        var values = new LinkedHashMap<String,Object>();
        values.put("sortNo",MasterDataFields.integerValue("productCategory",payload,"sortNo"));
        for (var field : ProductPresetRules.DEFAULTS) {
            var raw = optional(payload,field);
            if (field.startsWith("defaultIs")) values.put(field,ProductPresetRules.flag(raw));
            else {
                ProductPresetRules.checkReference(jdbcTemplate,field,raw,lock);
                values.put(field,raw);
            }
        }
        return values;
    }

    private Map<String, Object> unitValues(Map<String, String> payload) {
        return Map.of(
            "decimalPlaces", MasterDataFields.integerValue("unit", payload, "decimalPlaces"),
            "sortNo", MasterDataFields.integerValue("unit", payload, "sortNo")
        );
    }

    private Map<String, Object> productionDepartmentValues(Map<String, String> payload) {
        return Map.of();
    }

    private Map<String, Object> employeeValues(Map<String, String> payload, String code, String name) {
        assertOnlyFields(payload, EMPLOYEE_CREATE_FIELDS);
        var values = new LinkedHashMap<String, Object>();
        values.put("code", boundedRequired(code, "员工编码", 80));
        values.put("name", boundedRequired(name, "员工姓名", 200));
        values.put("position", boundedOptional(payload, "position", "岗位", 120));
        values.put("department", boundedOptional(payload, "department", "部门", 160));
        values.put("phone", boundedOptional(payload, "phone", "手机", 80));
        values.put("email", boundedOptional(payload, "email", "邮箱", 200));
        return values;
    }

    private Map<String, Object> financialAccountValues(Map<String, String> payload, String code, String name) {
        assertOnlyFields(payload, FINANCIAL_ACCOUNT_CREATE_FIELDS);
        var values = new LinkedHashMap<String, Object>();
        values.put("code", boundedRequired(code, "账户编码", 80));
        values.put("name", boundedRequired(name, "账户名称", 200));
        var accountType = requiredOneOf(payload, "accountType", Set.of("CASH", "BANK", "DEPOSIT"));
        var currency = requiredOneOf(payload, "currency", Set.of("CNY", "USD"));
        var bankName = boundedOptional(payload, "bankName", "开户行", 200);
        var accountNo = boundedOptional(payload, "accountNo", "账号", 120);
        var accountHolder = boundedOptional(payload, "accountHolder", "户名", 200);
        if ("CASH".equals(accountType)) {
            if (bankName != null || accountNo != null || accountHolder != null) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "CASH 账户不得填写开户行、账号或户名");
            }
        } else if (bankName == null || accountNo == null || accountHolder == null) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "BANK/DEPOSIT 账户必须填写开户行、账号和户名");
        }
        values.put("accountType", accountType);
        values.put("currency", currency);
        values.put("bankName", bankName);
        values.put("accountNo", accountNo);
        values.put("accountHolder", accountHolder);
        return values;
    }

    private Map<String, Object> insert(PreparedCreate prepared) {
        var validated = prepared.validated();
        return switch (validated.type()) {
            case "product" -> insertProduct(validated, prepared.values());
            case "customer" -> insertCustomer(validated, prepared.values());
            case "supplier" -> insertSupplier(validated);
            case "warehouse" -> insertWarehouse(validated, prepared.values());
            case "productName" -> insertProductName(validated,(ProductPresetRules.Scope)prepared.values().get("scope"));
            case "productCategory" -> insertProductCategory(validated, prepared.values());
            case "unit" -> insertUnit(validated, prepared.values());
            case "productionDepartment" -> insertProductionDepartment(validated);
            case "employee" -> insertEmployee(validated, prepared.values());
            case "financialAccount" -> insertFinancialAccount(validated, prepared.values());
            default -> throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Unsupported master data type");
        };
    }

    private Map<String, Object> insertProduct(ValidatedCreate validated, Map<String, Object> values) {
        var payload = validated.normalizedPayload();
        var category = reference(values, "category");
        var unit = reference(values, "unit");
        var defaultWarehouse = reference(values, "defaultWarehouse");
        var defaultSupplier = reference(values, "defaultSupplier");
        var defaultWorkshop = reference(values, "defaultWorkshop");
        var created = jdbcTemplate.queryForMap("""
            INSERT INTO md_product (
                code, name, short_name, barcode, brand, spec, category, product_category_id, product_type, unit, unit_id, net_weight_kg, gross_weight_kg, unit_volume_cbm,
                purchase_over_receipt_pct_override, production_over_completion_pct_override, oe_no, position_name, surface_treatment,
                is_purchase, is_sale, is_inventory, is_produce, is_subcontract,
                default_warehouse_code, default_warehouse_id, default_workshop, default_workshop_id, sale_unit, purchase_unit, bom_unit,
                default_supplier_code, default_supplier_id, issue_warehouse_code, issue_method,
                tax_rate, default_sale_price, cost_price, min_sale_price, purchase_price, max_purchase_price, subcontract_price, wholesale_price, retail_price,
                min_stock_qty, safety_stock_qty, max_stock_qty, remark, drawing_file_name, drawing_file_data, image_file_names, image_file_data, catalog_visible, enabled
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?::uuid, ?, ?, ?::uuid, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?::uuid, ?, ?::uuid, ?, ?, ?, ?, ?::uuid, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            RETURNING id::text AS id, system_no::text AS "systemNo", code, name,
                      CASE WHEN catalog_visible THEN '是' ELSE '否' END AS "catalogVisible",
                      product_category_id::text AS "categoryId", category,
                      purchase_price::text AS "purchasePrice", cost_price::text AS "costPrice",
                      trim_scale(purchase_over_receipt_pct_override)::text AS "purchaseOverReceiptPctOverride",
                      trim_scale(production_over_completion_pct_override)::text AS "productionOverCompletionPctOverride",
                      min_sale_price::text AS "minSalePrice"
            """,
            validated.code(),
            validated.name(),
            optional(payload, "shortName"),
            optional(payload, "barcode"),
            optional(payload, "brand"),
            valueOrDefault(payload, "spec", ""),
            category.name(),
            category.id(),
            valueOrDefault(payload, "productType", MasterDataFields.productDefault("productType")),
            unit.code(),
            unit.id(),
            values.get("netWeight"),
            values.get("grossWeight"),
            values.get("unitVolumeCbm"),
            values.get("purchaseOverReceiptPctOverride"),
            values.get("productionOverCompletionPctOverride"),
            null,
            optional(payload, "positionName"),
            optional(payload, "surfaceTreatment"),
            values.get("isPurchase"),
            values.get("isSale"),
            values.get("isInventory"),
            values.get("isProduce"),
            values.get("isSubcontract"),
            defaultWarehouse.codeOrNull(),
            defaultWarehouse.idOrNull(),
            defaultWorkshop.nameOrNull(),
            defaultWorkshop.idOrNull(),
            values.get("saleUnit"),
            values.get("purchaseUnit"),
            values.get("bomUnit"),
            defaultSupplier.codeOrNull(),
            defaultSupplier.idOrNull(),
            optional(payload, "issueWarehouseCode"),
            valueOrDefault(payload, "issueMethod", MasterDataFields.productDefault("issueMethod")),
            values.get("taxRate"),
            values.get("defaultSalePrice"),
            values.get("costPrice"),
            values.get("minSalePrice"),
            values.get("purchasePrice"),
            values.get("maxPurchasePrice"),
            values.get("subcontractPrice"),
            values.get("wholesalePrice"),
            values.get("retailPrice"),
            values.get("minStockQty"),
            values.get("safetyStockQty"),
            values.get("maxStockQty"),
            optional(payload, "remark"),
            optional(payload, "drawingFileName"),
            optional(payload, "drawingFileData"),
            optional(payload, "imageFileNames"),
            optional(payload, "imageFileData"),
            values.get("catalogVisible"),
            validated.enabled()
        );
        if (payload.containsKey("oeNo")) fitment.legacy(java.util.UUID.fromString(created.get("id").toString()),
            payload.get("oeNo"),payload.get("fitmentConfirmation"));
        return created;
    }

    private Map<String, Object> insertProductName(ValidatedCreate validated, ProductPresetRules.Scope scope) {
        var payload = validated.normalizedPayload();
        var row = jdbcTemplate.queryForMap("""
            INSERT INTO md_product_name (code, name, remark, enabled, is_universal)
            VALUES (?, ?, ?, ?, ?)
            RETURNING id::text AS id, code, name, version, '未审核' AS "auditStatus",
                      CASE WHEN enabled THEN '启用' ELSE '禁用' END AS status
            """,
            validated.code(),
            validated.name(),
            optional(payload, "remark"),
            validated.enabled(), scope.universal()
        );
        scope.replace(jdbcTemplate,row.get("id").toString());
        row.put("isUniversal",scope.universal());
        row.put("categoryIds",scope.csv());
        return row;
    }

    private Map<String, Object> insertCustomer(ValidatedCreate validated, Map<String, Object> values) {
        var payload = validated.normalizedPayload();
        return jdbcTemplate.queryForMap("""
            INSERT INTO md_customer (
                code, name, short_name, customer_level, contact, phone, region, tax_no,
                address, credit_limit, settlement_method, owner_name, remark, enabled, default_currency_code
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            RETURNING id::text AS id, system_no::text AS "systemNo", code, name, default_currency_code AS "defaultCurrencyCode"
            """,
            validated.code(),
            validated.name(),
            optional(payload, "shortName"),
            MasterDataFields.partnerValue(validated.type(), payload, "customerLevel"),
            MasterDataFields.partnerValue(validated.type(), payload, "contact"),
            MasterDataFields.partnerValue(validated.type(), payload, "phone"),
            MasterDataFields.partnerValue(validated.type(), payload, "region"),
            optional(payload, "taxNo"),
            optional(payload, "address"),
            values.get("creditLimit"),
            MasterDataFields.partnerValue(validated.type(), payload, "settlementMethod"),
            optional(payload, "ownerName"),
            optional(payload, "remark"),
            validated.enabled(), payload.get("defaultCurrencyCode")
        );
    }

    private Map<String, Object> insertSupplier(ValidatedCreate validated) {
        var payload = validated.normalizedPayload();
        return jdbcTemplate.queryForMap("""
            INSERT INTO md_supplier (
                code, name, short_name, supplier_level, contact, phone, tax_no,
                address, bank_account, settlement_method, owner_name, remark, enabled, default_currency_code
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            RETURNING id::text AS id, system_no::text AS "systemNo", code, name, default_currency_code AS "defaultCurrencyCode"
            """,
            validated.code(),
            validated.name(),
            optional(payload, "shortName"),
            MasterDataFields.partnerValue(validated.type(), payload, "supplierLevel"),
            MasterDataFields.partnerValue(validated.type(), payload, "contact"),
            MasterDataFields.partnerValue(validated.type(), payload, "phone"),
            optional(payload, "taxNo"),
            optional(payload, "address"),
            optional(payload, "bankAccount"),
            MasterDataFields.partnerValue(validated.type(), payload, "settlementMethod"),
            optional(payload, "ownerName"),
            optional(payload, "remark"),
            validated.enabled(), payload.get("defaultCurrencyCode")
        );
    }

    private Map<String, Object> insertWarehouse(ValidatedCreate validated, Map<String, Object> values) {
        var payload = validated.normalizedPayload();
        return jdbcTemplate.queryForMap("""
            INSERT INTO md_warehouse (code, name, warehouse_type, manager, phone, address, remark, enabled)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            RETURNING id::text AS id, system_no::text AS "systemNo", code, name, COALESCE(manager, '') AS manager
            """,
            validated.code(),
            validated.name(),
            valueOrDefault(payload, "warehouseType", "普通仓"),
            optional(payload, "manager"),
            optional(payload, "phone"),
            optional(payload, "address"),
            optional(payload, "remark"),
            validated.enabled()
        );
    }

    private Map<String, Object> insertEmployee(ValidatedCreate validated, Map<String, Object> values) {
        var payload = validated.normalizedPayload();
        return jdbcTemplate.queryForMap("""
            INSERT INTO md_employee (code, name, position, department, phone, email, remark, enabled)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            RETURNING id::text AS id,
                      system_no::text AS "systemNo",
                      code,
                      name,
                      COALESCE(position, '') AS position,
                      COALESCE(department, '') AS department,
                      COALESCE(phone, '') AS phone,
                      COALESCE(email, '') AS email,
                      COALESCE(remark, '') AS remark,
                      version,
                      CASE WHEN audit_status = 'AUDITED' THEN '已审核' ELSE '未审核' END AS "auditStatus",
                      CASE WHEN enabled THEN '启用' ELSE '禁用' END AS status,
                      to_char(updated_at, 'YYYY-MM-DD HH24:MI') AS "updatedAt"
            """,
            validated.code(),
            validated.name(),
            values.get("position"),
            values.get("department"),
            values.get("phone"),
            values.get("email"),
            optional(payload, "remark"),
            validated.enabled()
        );
    }

    private Map<String, Object> insertFinancialAccount(ValidatedCreate validated, Map<String, Object> values) {
        var payload = validated.normalizedPayload();
        return jdbcTemplate.queryForMap("""
            INSERT INTO md_financial_account (
                code, name, account_type, bank_name, account_no, account_holder, currency, remark, enabled
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            RETURNING id::text AS id,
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
                      CASE WHEN audit_status = 'AUDITED' THEN '已审核' ELSE '未审核' END AS "auditStatus",
                      CASE WHEN enabled THEN '启用' ELSE '禁用' END AS status,
                      to_char(updated_at, 'YYYY-MM-DD HH24:MI') AS "updatedAt"
            """,
            validated.code(),
            validated.name(),
            values.get("accountType"),
            values.get("bankName"),
            values.get("accountNo"),
            values.get("accountHolder"),
            values.get("currency"),
            optional(payload, "remark"),
            validated.enabled()
        );
    }

    private Map<String, Object> insertProductCategory(ValidatedCreate validated, Map<String, Object> values) {
        var payload = validated.normalizedPayload();
        return jdbcTemplate.queryForMap("""
            INSERT INTO md_product_category (code, name, parent_code, sort_no, remark, enabled,
                default_is_purchase, default_is_sale, default_is_inventory, default_is_produce, default_is_subcontract, default_unit_code, default_warehouse_code)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            RETURNING id::text AS id, code, name, version,
                      COALESCE(parent_code, '') AS "parentCode", sort_no AS "sortNo",
                      (SELECT p.name FROM md_product_category p WHERE p.code=md_product_category.parent_code) AS "parentName",
                      parent_code IN (SELECT code FROM md_product_category WHERE id IN (SELECT catalog_default_categories()))
                          IS TRUE AS "defaultCatalogVisible",
                   default_is_purchase AS "defaultIsPurchase",
                   default_is_sale AS "defaultIsSale",
                   default_is_inventory AS "defaultIsInventory",
                   default_is_produce AS "defaultIsProduce",
                   default_is_subcontract AS "defaultIsSubcontract",
                   default_unit_code AS "defaultUnitCode",
                   default_warehouse_code AS "defaultWarehouseCode",
                      COALESCE(remark, '') AS remark,
                      CASE WHEN enabled THEN '启用' ELSE '禁用' END AS status,
                      CASE WHEN audit_status = 'AUDITED' THEN '已审核' ELSE '未审核' END AS "auditStatus"
            """,
            validated.code(),
            validated.name(),
            optional(payload, "parentCode"),
            values.get("sortNo"),
            optional(payload, "remark"),
            validated.enabled(),
            values.get("defaultIsPurchase"),
            values.get("defaultIsSale"),
            values.get("defaultIsInventory"),
            values.get("defaultIsProduce"),
            values.get("defaultIsSubcontract"),
            values.get("defaultUnitCode"),
            values.get("defaultWarehouseCode")
        );
    }

    private Map<String, Object> insertUnit(ValidatedCreate validated, Map<String, Object> values) {
        var payload = validated.normalizedPayload();
        return jdbcTemplate.queryForMap("""
            INSERT INTO md_unit (code, name, decimal_places, sort_no, remark, enabled)
            VALUES (?, ?, ?, ?, ?, ?)
            RETURNING id::text AS id,
                      code,
                      name,
                      decimal_places AS "decimalPlaces",
                      sort_no AS "sortNo",
                      COALESCE(remark, '') AS remark,
                      version,
                      CASE WHEN enabled THEN '启用' ELSE '禁用' END AS status,
                      CASE WHEN audit_status = 'AUDITED' THEN '已审核' ELSE '未审核' END AS "auditStatus"
            """,
            validated.code(),
            validated.name(),
            values.get("decimalPlaces"),
            values.get("sortNo"),
            optional(payload, "remark"),
            validated.enabled()
        );
    }

    private Map<String, Object> insertProductionDepartment(ValidatedCreate validated) {
        var payload = validated.normalizedPayload();
        return jdbcTemplate.queryForMap("""
            INSERT INTO md_production_department (code, name, manager, remark, enabled, audit_status)
            VALUES (?, ?, ?, ?, ?, 'DRAFT')
            RETURNING id::text AS id,
                      system_no::text AS "systemNo",
                      code,
                      name,
                      COALESCE(manager, '') AS manager,
                      version,
                      CASE WHEN enabled THEN '启用' ELSE '禁用' END AS status,
                      CASE WHEN audit_status = 'AUDITED' THEN '已审核' ELSE '未审核' END AS "auditStatus"
            """,
            validated.code(),
            validated.name(),
            optional(payload, "manager"),
            optional(payload, "remark"),
            validated.enabled()
        );
    }

    private void assertCreateUnique(String type, String code, String name) {
        var table = MasterDataFields.DEFINITIONS.get(type).table();
        if ("productName".equals(type)
            && !jdbcTemplate.queryForList("SELECT 1 FROM md_product_name WHERE name = ? LIMIT 1", name).isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "名称“" + name + "”已存在，请到物料名称中调整适用分类");
        }
        if (!jdbcTemplate.queryForList("SELECT 1 FROM " + table + " WHERE code = ? LIMIT 1", code).isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                "productName".equals(type) ? "物料名称对应编码已存在" : "编码“" + code + "”已存在");
        }
        if (Set.of("productCategory", "unit").contains(type)
            && !jdbcTemplate.queryForList("SELECT 1 FROM " + table + " WHERE name = ? LIMIT 1", name).isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "名称“" + name + "”已存在");
        }
    }

    private MasterReference productReference(Map<String, String> payload, String key, ReferenceMode mode, boolean lock) {
        var spec = MasterDataFields.product(key);
        var value = spec.nullable() ? optional(payload, key) : required(payload, key);
        return resolveReference(spec.reference().table(), value, spec.label(), !spec.nullable(), mode, lock);
    }

    private MasterReference resolveReference(
        String table,
        String value,
        String label,
        boolean required,
        ReferenceMode referenceMode,
        boolean lockReference
    ) {
        if (!isSupportedReferenceTable(table)) {
            throw new IllegalArgumentException("Unsupported reference table: " + table);
        }
        var normalized = value == null ? "" : value.trim();
        if (normalized.isBlank()) {
            if (required) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, label + "必填");
            }
            return MasterReference.empty();
        }
        var lockClause = lockReference ? " FOR SHARE" : "";
        final List<Map<String, Object>> rows;
        if (referenceMode == ReferenceMode.CODE_ONLY) {
            rows = jdbcTemplate.queryForList("""
                SELECT id::text AS id, code, name
                FROM %s
                WHERE enabled = TRUE
                  AND audit_status = 'AUDITED'
                  AND code = ?
                LIMIT 1%s
                """.formatted(table, lockClause), normalized);
        } else {
            rows = jdbcTemplate.queryForList("""
                SELECT id::text AS id, code, name
                FROM %s
                WHERE enabled = TRUE
                  AND audit_status = 'AUDITED'
                  AND (code = ? OR name = ?)
                ORDER BY CASE WHEN code = ? THEN 0 ELSE 1 END, code
                LIMIT 2%s
                """.formatted(table, lockClause), normalized, normalized, normalized);
        }
        if (rows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, label + "不存在、未审核或已禁用");
        }
        var hasExactCode = rows.stream().anyMatch(row -> normalized.equals(String.valueOf(row.get("code"))));
        if (rows.size() > 1 && !hasExactCode) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, label + "名称不唯一，请输入编码");
        }
        var row = rows.getFirst();
        return new MasterReference(
            String.valueOf(row.get("id")),
            String.valueOf(row.get("code")),
            String.valueOf(row.get("name"))
        );
    }

    private boolean isSupportedReferenceTable(String table) {
        return switch (table) {
            case "md_product_category", "md_product_name", "md_unit", "md_warehouse", "md_supplier", "md_production_department" -> true;
            default -> false;
        };
    }

    private MasterReference reference(Map<String, Object> values, String field) {
        return (MasterReference) values.get(field);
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

    private String valueOrDefault(Map<String, String> payload, String field, String defaultValue) {
        return payload.getOrDefault(field, defaultValue);
    }

    private String boundedRequired(String value, String label, int maxLength) {
        var normalized = value == null ? "" : value.trim();
        if (normalized.isBlank()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, label + "不能为空");
        }
        if (normalized.length() > maxLength) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, label + "不能超过" + maxLength + "个字符");
        }
        return normalized;
    }

    private String boundedOptional(Map<String, String> payload, String field, String label, int maxLength) {
        var value = optional(payload, field);
        if (value != null && value.length() > maxLength) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, label + "不能超过" + maxLength + "个字符");
        }
        return value;
    }

    private String requiredOneOf(Map<String, String> payload, String field, Set<String> allowed) {
        var value = required(payload, field);
        if (!allowed.contains(value)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, field + " 只允许 " + String.join("/", allowed));
        }
        return value;
    }

    private void assertOnlyFields(Map<String, String> payload, Set<String> allowed) {
        if (payload == null) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "请求体必须为 JSON 对象");
        }
        payload.keySet().stream()
            .filter(field -> !allowed.contains(field))
            .findFirst()
            .ifPresent(field -> {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "不允许创建字段: " + field);
            });
    }

    private boolean checked(Map<String, String> payload, String field) {
        boolean defaultValue = MasterDataFields.manualFlag(field);
        var value = payload.get(field);
        if (value == null || value.isBlank()) {
            return defaultValue;
        }
        return "true".equalsIgnoreCase(value) || "是".equals(value) || "1".equals(value) || "on".equalsIgnoreCase(value);
    }

    private BigDecimal decimalOrDefault(Map<String, String> payload, String field, BigDecimal defaultValue) {
        var value = valueOrDefault(payload, field, "").trim();
        if (value.isBlank()) {
            return defaultValue;
        }
        return parseNonNegativeDecimal(value, field);
    }

    private BigDecimal optionalDecimal(Map<String, String> payload, String field, String label) {
        var value = valueOrDefault(payload, field, "").trim();
        if (value.isBlank()) {
            return null;
        }
        return parseNonNegativeDecimal(value, label);
    }

    private BigDecimal optionalReferencePrice(Map<String, String> payload, String field, String label) {
        var value = payload.get(field);
        return value == null || value.isBlank() ? null : ProductReferencePrice.parse(value, label);
    }

    private BigDecimal parseNonNegativeDecimal(String value, String label) {
        try {
            if (!PartnerPriceWriter.DecimalLiteral.ordinary(value)) throw new NumberFormatException();
            var decimal = new BigDecimal(value);
            if (decimal.compareTo(BigDecimal.ZERO) < 0) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, label + "不能小于 0");
            }
            return decimal;
        } catch (NumberFormatException ex) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, label + "格式不正确");
        }
    }

    private boolean legacyEnabledStatus(Map<String, String> payload) {
        return !"禁用".equals(valueOrDefault(payload, "status", MasterDataFields.ENABLED));
    }

    private boolean createEnabledStatus(Map<String, String> payload) {
        if (!payload.containsKey("status")) {
            return true;
        }
        return switch (String.valueOf(payload.get("status")).trim()) {
            case "启用" -> true;
            case "禁用" -> false;
            default -> throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "status 只允许“启用”或“禁用”");
        };
    }

    public enum ReferenceMode {
        CODE_OR_NAME,
        CODE_ONLY
    }

    public record CreateOptions(ReferenceMode referenceMode, Map<String, String> explicitDefaults) {
        public CreateOptions {
            Objects.requireNonNull(referenceMode, "referenceMode");
            Objects.requireNonNull(explicitDefaults, "explicitDefaults");
            explicitDefaults = Collections.unmodifiableMap(new LinkedHashMap<>(explicitDefaults));
        }

        public static CreateOptions manual() {
            return new CreateOptions(ReferenceMode.CODE_OR_NAME, Map.of());
        }

        public static CreateOptions importStrict(Map<String, String> explicitDefaults) {
            return new CreateOptions(ReferenceMode.CODE_ONLY, explicitDefaults);
        }
    }

    public record ValidatedCreate(
        String type,
        String code,
        String name,
        boolean enabled,
        Map<String, String> normalizedPayload
    ) {
    }

    private record PreparedCreate(ValidatedCreate validated, Map<String, Object> values) {
    }

    private record MasterReference(String id, String code, String name) {
        static MasterReference empty() {
            return new MasterReference(null, null, null);
        }

        String idOrNull() {
            return id;
        }

        String codeOrNull() {
            return code;
        }

        String nameOrNull() {
            return name;
        }
    }
}
