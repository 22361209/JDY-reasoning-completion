package com.bld.erp.masterdata.application;

import static com.bld.erp.masterdata.application.MasterDataImportDefinitionRegistry.*;

import com.fasterxml.jackson.databind.JsonNode;
import java.util.*;
import java.math.BigDecimal;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

/** Ordered write contracts. Only fields with a column participate in workbook import. */
public final class MasterDataFields {
    public static void validateWeights(BigDecimal net,BigDecimal gross) {
        for (var n:Arrays.asList(net,gross))
            if (n!=null && (n.signum()<0 || n.scale()>8 || (long)n.precision()-n.scale()>16))
                throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST,"重量须为非负数，最多 16 位整数、8 位小数");
        if (net!=null && gross!=null && net.compareTo(gross)>0)
            throw new ResponseStatusException(
                HttpStatus.BAD_REQUEST,"毛重不能小于净重");
    }

    public static BigDecimal validateVolume(BigDecimal volume) {
        if (volume != null && (volume.signum() < 0 || volume.scale() > 8
            || (long) volume.precision() - volume.scale() > 10))
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "单件体积须为非负数，最多 10 位整数、8 位小数");
        return volume;
    }

    private MasterDataFields() {}

    static final String ENABLED = "启用";
    private static final Map<String, String> PARTNER_DEFAULTS = Map.of(
        "customerLevel", "普通客户", "supplierLevel", "普通供应商", "settlementMethod", "月结",
        "contact", "", "phone", "", "region", ""
    );

    public static final Set<String> OVERRIDES = Set.of("purchaseOverReceiptPctOverride","productionOverCompletionPctOverride");
    static final Set<String> CATEGORY_FIELDS = Set.of("category", "categoryId", "categoryCode");
    static final Set<String> AUDITED_PRODUCT_MAINTENANCE_FIELDS = Set.of(
        "purchaseOverReceiptPctOverride", "productionOverCompletionPctOverride",
        "defaultSalePrice", "costPrice", "minSalePrice", "purchasePrice", "maxPurchasePrice",
        "subcontractPrice", "wholesalePrice", "retailPrice",
        "catalogVisible", "brand", "surfaceTreatment", "defaultWorkshop",
        "defaultWarehouseCode", "defaultSupplierCode",
        "minStockQty", "safetyStockQty", "maxStockQty",
        "drawingFileName", "drawingFileData", "imageFileNames", "imageFileData"
    );

    static final Map<String, MasterDefinition> DEFINITIONS = Map.of(
        "product", master("md_product",
            field("code", createOnlyText("物料编码", 80), textColumn(null, true)),
            field("name", requiredText("name", "物料名称", 200), textColumn(null, false)),
            field("category", categoryReference(), textColumn("物料分类编码", true)),
            field("spec", optionalText("spec", "规格型号", 200), textColumn(null, false)),
            field("unit", requiredReference("unit", "unit_id", "md_unit", "计量单位", ReferenceDisplay.CODE), textColumn("计量单位编码", true)),
            field("netWeight", optionalDecimal("net_weight_kg", "净重"), decimalColumn(24, 8, null)),
            field("grossWeight", optionalDecimal("gross_weight_kg", "毛重"), decimalColumn(24, 8, null)),
            field("unitVolumeCbm", optionalDecimal("unit_volume_cbm", "单件体积")),
            field("surfaceTreatment", optionalText("surface_treatment", "表面处理", 120), textColumn(null, false)),
            field("isSale", requiredBoolean("is_sale", "可销售"), flagColumn(true)),
            field("isPurchase", requiredBoolean("is_purchase", "可采购"), flagColumn(false)),
            field("isInventory", requiredBoolean("is_inventory", "可库存"), flagColumn(true)),
            field("isProduce", requiredBoolean("is_produce", "可自制"), flagColumn(true)),
            field("isSubcontract", requiredBoolean("is_subcontract", "可委外"), flagColumn(false)),
            field("purchasePrice", optionalReferencePrice("purchase_price", "采购价"), decimalColumn(18, 6, null)),
            field("costPrice", optionalReferencePrice("cost_price", "参考成本"), decimalColumn(18, 6, null)),
            field("minSalePrice", optionalReferencePrice("min_sale_price", "最低销售价"), decimalColumn(18, 6, null)),
            field("taxRate", requiredDecimal("tax_rate", "税率"), decimalColumn(8, 4, "13")),
            field("minStockQty", optionalDecimal("min_stock_qty", "最低库存数量"), decimalColumn(18, 4, null)),
            field("safetyStockQty", optionalDecimal("safety_stock_qty", "安全库存数量"), decimalColumn(18, 4, null)),
            field("maxStockQty", optionalDecimal("max_stock_qty", "最高库存数量"), decimalColumn(18, 4, null)),
            field("defaultWorkshop", optionalReference("default_workshop", "default_workshop_id", "md_production_department", "默认生产车间", ReferenceDisplay.NAME), textColumn("默认生产车间编码", true)),
            field("defaultWarehouseCode", optionalReference("default_warehouse_code", "default_warehouse_id", "md_warehouse", "默认仓库", ReferenceDisplay.CODE), textColumn("默认仓库编码", true)),
            field("defaultSupplierCode", optionalReference("default_supplier_code", "default_supplier_id", "md_supplier", "默认供应商", ReferenceDisplay.CODE), textColumn("默认供应商编码", true)),
            field("catalogVisible", requiredBoolean("catalog_visible", "产品目录显示"), (key,spec) -> bool(key,spec.label(),false,null)),
            field("purchaseOverReceiptPctOverride", optionalDecimal("purchase_over_receipt_pct_override","采购超收比例")),
            field("productionOverCompletionPctOverride", optionalDecimal("production_over_completion_pct_override","生产超产比例")),
            field("shortName", optionalText("short_name", "物料简称", 120)),
            field("barcode", optionalText("barcode", "条码", 120)),
            field("brand", optionalText("brand", "品牌", 120)),
            field("productType", requiredText("product_type", "物料类型", 80)),
            field("oeNo", optionalText("oe_no", "OE 号", 120)),
            field("positionName", optionalText("position_name", "位置", 120)),
            field("saleUnit", optionalText("sale_unit", "销售单位", 80)),
            field("purchaseUnit", optionalText("purchase_unit", "采购单位", 80)),
            field("bomUnit", optionalText("bom_unit", "BOM 单位", 80)),
            field("issueWarehouseCode", optionalText("issue_warehouse_code", "发料仓库", 80)),
            field("issueMethod", requiredText("issue_method", "发料方式", 80)),
            field("defaultSalePrice", optionalReferencePrice("default_sale_price", "标准销售价")),
            field("maxPurchasePrice", optionalDecimal("max_purchase_price", "最高采购价")),
            field("subcontractPrice", optionalDecimal("subcontract_price", "委外价")),
            field("wholesalePrice", optionalDecimal("wholesale_price", "批发价")),
            field("retailPrice", optionalDecimal("retail_price", "零售价")),
            field("remark", optionalText("remark", "备注", 0)),
            field("drawingFileName", optionalText("drawing_file_name", "图纸名称", 255)),
            field("drawingFileData", optionalRawText("drawing_file_data", "图纸内容")),
            field("imageFileNames", optionalText("image_file_names", "图片名称", 0)),
            field("imageFileData", optionalRawText("image_file_data", "图片内容"))
        ),
        "customer", master("md_customer",
            field("code", createOnlyText("客户编码", 80), textColumn(null, true)),
            field("name", requiredText("name", "客户名称", 200), textColumn(null, false)),
            field("contact", optionalText("contact", "联系人", 120), textColumn(null, false)),
            field("phone", optionalText("phone", "电话", 80), textColumn(null, true)),
            field("region", optionalText("region", "地区", 160), textColumn(null, false)),
            field("address", optionalText("address", "地址", 300), textColumn(null, false)),
            field("status", createOnlyText("状态", 0), statusColumn()),
            field("remark", optionalText("remark", "备注", 0), textColumn(null, false)),
            field("defaultCurrencyCode", requiredText("default_currency_code", "默认币种", 3), partnerCurrency()),
            field("shortName", optionalText("short_name", "客户简称", 120)),
            field("customerLevel", requiredText("customer_level", "客户等级", 80)),
            field("taxNo", optionalText("tax_no", "税号", 120)),
            field("creditLimit", optionalDecimal("credit_limit", "信用额度")),
            field("settlementMethod", requiredText("settlement_method", "结算方式", 80)),
            field("ownerName", optionalText("owner_name", "负责人", 120))
        ),
        "supplier", master("md_supplier",
            field("code", createOnlyText("供应商编码", 80), textColumn(null, true)),
            field("name", requiredText("name", "供应商名称", 200), textColumn(null, false)),
            field("contact", optionalText("contact", "联系人", 120), textColumn(null, false)),
            field("phone", optionalText("phone", "电话", 80), textColumn(null, true)),
            field("address", optionalText("address", "地址", 300), textColumn(null, false)),
            field("status", createOnlyText("状态", 0), statusColumn()),
            field("remark", optionalText("remark", "备注", 0), textColumn(null, false)),
            field("defaultCurrencyCode", requiredText("default_currency_code", "默认币种", 3), partnerCurrency()),
            field("shortName", optionalText("short_name", "供应商简称", 120)),
            field("supplierLevel", requiredText("supplier_level", "供应商等级", 80)),
            field("taxNo", optionalText("tax_no", "税号", 120)),
            field("bankAccount", optionalText("bank_account", "银行账户", 200)),
            field("settlementMethod", requiredText("settlement_method", "结算方式", 80)),
            field("ownerName", optionalText("owner_name", "负责人", 120))
        ),
        "warehouse", new MasterDefinition("md_warehouse", Map.ofEntries(
            Map.entry("name", requiredText("name", "仓库名称", 200)),
            Map.entry("warehouseType", requiredText("warehouse_type", "仓库类型", 80)),
            Map.entry("manager", optionalText("manager", "仓管员", 120)),
            Map.entry("phone", optionalText("phone", "电话", 80)),
            Map.entry("address", optionalText("address", "地址", 300)),
            Map.entry("remark", optionalText("remark", "备注", 0))
        )),
        "productName", master("md_product_name",
            field("name", requiredText("name", "物料名称", 200), textColumn(null, false)),
            field("remark", optionalText("remark", "备注", 0), textColumn(null, false)),
            field("isUniversal", requiredBoolean("is_universal", "是否通用"), flagColumn(true)),
            field("categoryIds", optionalText(null, "适用分类编码（逗号分隔）", 0), textColumn(null, true)),
            field("code", createOnlyText("物料名称编码", 200))
        ),
        "productCategory", master("md_product_category",
            field("code", createOnlyText("分类编码", 80), textColumn(null, true)),
            field("name", requiredText("name", "分类名称", 120), textColumn(null, false)),
            field("parentCode", optionalText("parent_code", "上级分类", 80), (key,spec) -> text(key,"上级分类（编码或名称）",false,120,true)),
            field("sortNo", resettableInteger("sort_no", "排序")),
            field("status", createOnlyText("状态", 0), statusColumn()),
            field("remark", optionalText("remark", "备注", 0), textColumn(null, false)),
            field("defaultIsPurchase", new FieldSpec("default_is_purchase", "默认可采购", ValueType.BOOLEAN, true, 0, null), (key,spec) -> bool(key,spec.label(),false,null)),
            field("defaultIsSale", new FieldSpec("default_is_sale", "默认可销售", ValueType.BOOLEAN, true, 0, null), (key,spec) -> bool(key,spec.label(),false,null)),
            field("defaultIsInventory", new FieldSpec("default_is_inventory", "默认可库存", ValueType.BOOLEAN, true, 0, null), (key,spec) -> bool(key,spec.label(),false,null)),
            field("defaultIsProduce", new FieldSpec("default_is_produce", "默认可自制", ValueType.BOOLEAN, true, 0, null), (key,spec) -> bool(key,spec.label(),false,null)),
            field("defaultIsSubcontract", new FieldSpec("default_is_subcontract", "默认可委外", ValueType.BOOLEAN, true, 0, null), (key,spec) -> bool(key,spec.label(),false,null)),
            field("defaultUnitCode", optionalText("default_unit_code","默认单位编码",80), textColumn(null,true)),
            field("defaultWarehouseCode", optionalText("default_warehouse_code","默认仓库编码",80), textColumn(null,true))
        ),
        "unit", master("md_unit",
            field("code", createOnlyText("单位名称/编码", 80), textColumn(null, true)),
            field("decimalPlaces", requiredInteger("decimal_places", "数量小数位"), integerColumn()),
            field("sortNo", requiredInteger("sort_no", "排序"), integerColumn()),
            field("status", createOnlyText("状态", 0), statusColumn()),
            field("remark", optionalText("remark", "备注", 0), textColumn(null, false)),
            field("name", requiredText("name", "单位名称", 120))
        ),
        "productionDepartment", new MasterDefinition("md_production_department", Map.ofEntries(
            Map.entry("name", requiredText("name", "部门名称", 200)),
            Map.entry("manager", optionalText("manager", "负责人", 120)),
            Map.entry("remark", optionalText("remark", "备注", 0))
        )),
        "employee", new MasterDefinition("md_employee", Map.ofEntries(
            Map.entry("name", requiredText("name", "员工姓名", 200)),
            Map.entry("position", optionalText("position", "岗位", 120)),
            Map.entry("department", optionalText("department", "部门", 160)),
            Map.entry("phone", optionalText("phone", "手机", 80)),
            Map.entry("email", optionalText("email", "邮箱", 200)),
            Map.entry("remark", optionalText("remark", "备注", 0))
        )),
        "financialAccount", new MasterDefinition("md_financial_account", Map.ofEntries(
            Map.entry("name", requiredText("name", "账户名称", 200)),
            Map.entry("accountType", accountType("account_type", "账户类型")),
            Map.entry("bankName", optionalText("bank_name", "开户行", 200)),
            Map.entry("accountNo", optionalText("account_no", "账号", 120)),
            Map.entry("accountHolder", optionalText("account_holder", "户名", 200)),
            Map.entry("currency", currency("currency", "币种")),
            Map.entry("remark", optionalText("remark", "备注", 0))
        ))
    );

    static ImportDefinition importDefinition(String type) {
        var columns = DEFINITIONS.get(type).columns();
        return switch (type) {
            case "productCategory" -> definition(type, "物料分类", "product-category.xlsx", columns, Map.of());
            case "unit" -> definition(type, "计量单位", "unit.xlsx", columns, Map.of());
            case "customer" -> definition(type, "客户", "customer.xlsx", columns, Map.of());
            case "supplier" -> definition(type, "供应商", "supplier.xlsx", columns, Map.of());
            case "product" -> definition(type, "物料", "product.xlsx", columns, Map.of("productType", "普通", "issueMethod", "按单领料"));
            case "productName" -> definition(type, "物料名称", "product-name.xlsx", columns, Map.of());
            default -> throw new IllegalArgumentException(type);
        };
    }

    private record Field(String key, FieldSpec spec, Column column) {}

    private interface Column {
        FieldDefinition bind(String key, FieldSpec spec);
    }

    private static Field field(String key, FieldSpec spec) {
        return field(key, spec, null);
    }

    private static Field field(String key, FieldSpec spec, Column column) {
        return new Field(key, spec, column);
    }

    private static MasterDefinition master(String table, Field... fields) {
        var writable = new LinkedHashMap<String, FieldSpec>();
        var create = new LinkedHashMap<String, FieldSpec>();
        var columns = new ArrayList<FieldDefinition>();
        for (var field : fields) {
            var spec = field.spec();
            if (create.put(field.key(), spec) != null) throw new IllegalArgumentException(field.key());
            if (spec.column() != null) writable.put(field.key(), spec);
            if (field.column() != null) columns.add(field.column().bind(field.key(), spec));
        }
        return new MasterDefinition(table, Map.copyOf(writable), Collections.unmodifiableMap(create), List.copyOf(columns));
    }

    private static FieldSpec createOnlyText(String label, int length) {
        return requiredText(null, label, length);
    }

    // Category selectors are resolved as a group by ProductCategoryReference.
    private static FieldSpec categoryReference() {
        return requiredText(null, "物料分类", 80);
    }

    private static Column textColumn(String header, boolean textOnly) {
        return (key, spec) -> {
            int length = spec.maxLength();
            if (spec.reference() != null) length = spec.reference().table().equals("md_unit") ? 40 : 80;
            return text(key, header == null ? spec.label() : header, !spec.nullable(),
                length == 0 ? MAX_CELL_CHARACTERS : length, textOnly);
        };
    }

    private static Column integerColumn() {
        return (key, spec) -> integer(key, spec.label(), false, Integer.toString(spec.integerDefault()));
    }

    private static Column decimalColumn(int precision, int scale, String fallback) {
        return (key, spec) -> decimal(key, "taxRate".equals(key) ? "税率(%)" : spec.label(),
            false, precision, scale, fallback);
    }

    private static Column flagColumn(boolean fallback) {
        return (key, spec) -> bool(key, spec.label(), false, fallback ? "是" : "否");
    }

    private static Column statusColumn() {
        return (key, spec) -> enumeration(key, spec.label(), false, Set.of(ENABLED, "禁用"), ENABLED);
    }

    private static Column partnerCurrency() {
        return (key, spec) -> enumeration(key, spec.label(), false,
            Arrays.stream(com.bld.erp.shared.application.DocumentFxCalculator.Currency.values())
                .map(Enum::name).collect(java.util.stream.Collectors.toSet()), "CNY");
    }

    static String partnerValue(String type, Map<String, String> payload, String key) {
        var field = DEFINITIONS.get(type).createFields().get(key);
        if (field == null || field.type() != ValueType.TEXT) throw new IllegalArgumentException(key);
        return payload.getOrDefault(key, Objects.requireNonNull(PARTNER_DEFAULTS.get(key), key));
    }

    static FieldSpec product(String key) {
        return DEFINITIONS.get("product").createFields().get(key);
    }

    private static final Map<String, String> PRODUCT_DEFAULTS = importDefinition("product").defaults();

    static String productDefault(String key) {
        return Objects.requireNonNull(PRODUCT_DEFAULTS.get(key), key);
    }

    // Legacy manual HTTP omission differs from explicit form and template presets.
    static boolean manualFlag(String key) {
        return !Set.of("isSale", "isProduce").contains(key) && "是".equals(productDefault(key));
    }

    public static int integerValue(String type, Map<String, String> payload, String key) {
        var spec = DEFINITIONS.get(type).createFields().get(key);
        if (spec == null || spec.type() != ValueType.INTEGER) throw new IllegalArgumentException(key);
        var value = Objects.toString(payload.get(key), "").trim();
        if (value.isBlank()) return spec.integerDefault();
        try {
            return spec.nonNegative(Integer.parseInt(value));
        } catch (NumberFormatException ex) {
            throw invalid(spec.label() + "格式不正确");
        }
    }

    private static ResponseStatusException invalid(String message) {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST, message);
    }

    private static FieldSpec requiredText(String column, String label, int maxLength) {
        return new FieldSpec(column, label, ValueType.TEXT, false, maxLength, null);
    }

    private static FieldSpec optionalText(String column, String label, int maxLength) {
        return new FieldSpec(column, label, ValueType.TEXT, true, maxLength, null);
    }

    private static FieldSpec optionalRawText(String column, String label) {
        return new FieldSpec(column, label, ValueType.RAW_TEXT, true, 0, null);
    }

    private static FieldSpec requiredDecimal(String column, String label) {
        return new FieldSpec(column, label, ValueType.DECIMAL, false, 0, null);
    }

    private static FieldSpec optionalDecimal(String column, String label) {
        return new FieldSpec(column, label, ValueType.DECIMAL, true, 0, null);
    }

    private static FieldSpec optionalReferencePrice(String column, String label) {
        return new FieldSpec(column, label, ValueType.REFERENCE_PRICE, true, 0, null);
    }

    private static FieldSpec resettableInteger(String column, String label) {
        return new FieldSpec(column, label, ValueType.INTEGER, false, 0, null, true);
    }

    private static FieldSpec requiredInteger(String column, String label) {
        return new FieldSpec(column, label, ValueType.INTEGER, false, 0, null);
    }

    private static FieldSpec requiredBoolean(String column, String label) {
        return new FieldSpec(column, label, ValueType.BOOLEAN, false, 0, null);
    }

    private static FieldSpec accountType(String column, String label) {
        return new FieldSpec(column, label, ValueType.ACCOUNT_TYPE, false, 0, null);
    }

    private static FieldSpec currency(String column, String label) {
        return new FieldSpec(column, label, ValueType.CURRENCY, false, 0, null);
    }

    private static FieldSpec requiredReference(
        String displayColumn,
        String idColumn,
        String table,
        String label,
        ReferenceDisplay display
    ) {
        return new FieldSpec(displayColumn, label, ValueType.REFERENCE, false, 0, new ReferenceSpec(table, idColumn, display));
    }

    private static FieldSpec optionalReference(
        String displayColumn,
        String idColumn,
        String table,
        String label,
        ReferenceDisplay display
    ) {
        return new FieldSpec(displayColumn, label, ValueType.REFERENCE, true, 0, new ReferenceSpec(table, idColumn, display));
    }

    record MasterDefinition(String table, Map<String, FieldSpec> fields,
                            Map<String, FieldSpec> createFields, List<FieldDefinition> columns) {
        MasterDefinition(String table, Map<String, FieldSpec> fields) {
            this(table, fields, Map.of(), List.of());
        }

        boolean patchable(String key) {
            return fields.containsKey(key) || (table.equals("md_product_name") && key.equals("categoryIds")) || (table.equals("md_product") && CATEGORY_FIELDS.contains(key));
        }
    }

    record FieldSpec(
        String column,
        String label,
        ValueType type,
        boolean nullable,
        int maxLength,
        ReferenceSpec reference,
        boolean resetOnNull
    ) {
        FieldSpec(String column, String label, ValueType type, boolean nullable, int maxLength, ReferenceSpec reference) {
            this(column, label, type, nullable, maxLength, reference, false);
        }

        int integerDefault() {
            if (type != ValueType.INTEGER) throw new IllegalStateException(label);
            return 0;
        }

        int patchInteger(JsonNode node) {
            if (!node.isIntegralNumber() || !node.canConvertToInt()) throw invalid(label + "必须为非负整数");
            return nonNegative(node.intValue());
        }

        int nonNegative(int value) {
            if (value < 0) throw invalid(label + "不能小于 0");
            return value;
        }
    }

    record ReferenceSpec(String table, String idColumn, ReferenceDisplay display) {
    }

    enum ValueType {
        TEXT,
        RAW_TEXT,
        DECIMAL,
        REFERENCE_PRICE,
        INTEGER,
        BOOLEAN,
        ACCOUNT_TYPE,
        CURRENCY,
        REFERENCE
    }

    enum ReferenceDisplay {
        CODE,
        NAME
    }
}
