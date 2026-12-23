package com.jdy.erp.masterdata.application;

import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

@Component
public final class MasterDataImportDefinitionRegistry {
    public static final int TEMPLATE_VERSION = 1;
    public static final int MAX_DATA_ROWS = 5_000;
    public static final int MAX_COLUMNS = 64;
    public static final long MAX_FILE_BYTES = 10L * 1024 * 1024;
    public static final long MAX_EXPANDED_BYTES = 50L * 1024 * 1024;
    public static final int MAX_CELL_CHARACTERS = 32_767;
    public static final String DATA_SHEET = "导入数据";
    public static final String GUIDE_SHEET = "填写说明";
    public static final String META_SHEET = "__meta";

    private final Map<String, ImportDefinition> definitions;

    public MasterDataImportDefinitionRegistry() {
        var ordered = new LinkedHashMap<String, ImportDefinition>();
        register(ordered, MasterDataFields.importDefinition("productCategory"));
        register(ordered, MasterDataFields.importDefinition("unit"));
        register(ordered, MasterDataFields.importDefinition("customer"));
        register(ordered, MasterDataFields.importDefinition("supplier"));
        register(ordered, definition(
            "warehouse", "仓库", "warehouse.xlsx",
            List.of(
                text("code", "仓库编码", true, 80, true),
                text("name", "仓库名称", true, 200, false),
                enumeration(
                    "warehouseType", "仓库类型", false,
                    Set.of("普通仓", "成品仓", "原料仓", "半成品仓", "不良品仓", "虚拟仓"), "普通仓"
                ),
                text("manager", "仓管员", false, 120, false),
                text("address", "仓库地址", false, 300, false),
                enumeration("status", "状态", false, Set.of("启用", "禁用"), "启用"),
                text("remark", "备注", false, MAX_CELL_CHARACTERS, false)
            ),
            Map.of()
        ));
        register(ordered, definition(
            "employee", "员工", "employee.xlsx",
            List.of(
                text("code", "员工编码", true, 80, true),
                text("name", "员工姓名", true, 200, false),
                text("position", "岗位", false, 120, false),
                text("department", "部门", false, 160, false),
                text("phone", "手机", false, 80, true),
                text("email", "邮箱", false, 200, false),
                enumeration("status", "状态", false, Set.of("启用", "禁用"), "启用"),
                text("remark", "备注", false, MAX_CELL_CHARACTERS, false)
            ),
            Map.of()
        ));
        register(ordered, definition(
            "financialAccount", "账户资料", "financial-account.xlsx",
            List.of(
                text("code", "账户编码", true, 80, true),
                text("name", "账户名称", true, 200, false),
                enumeration("accountType", "账户类型", true, Set.of("CASH", "BANK", "DEPOSIT"), null),
                enumeration("currency", "币种", true, Set.of("CNY", "USD"), null),
                text("bankName", "开户行", false, 200, false),
                text("accountNo", "账号", false, 120, true),
                text("accountHolder", "户名", false, 200, false),
                enumeration("status", "状态", false, Set.of("启用", "禁用"), "启用"),
                text("remark", "备注", false, MAX_CELL_CHARACTERS, false)
            ),
            Map.of()
        ));
        register(ordered, MasterDataFields.importDefinition("product"));
        register(ordered, MasterDataFields.importDefinition("productName"));
        for (boolean customer : List.of(true,false)) {
            String type = customer ? "customerMaterialPrice" : "supplierMaterialPrice";
            String label = customer ? "客户" : "供应商";
            register(ordered,definition(type,label+"物料与价格",type+".xlsx",List.of(
                text("code",label+"编码",true,80,true), text("product","我方物料编码",true,80,true),
                text("external","对方编码",true,120,true), text("name","对方名称",false,240,false),
                text("preferred","是否默认",true,5,false), text("currency","币种",true,3,false),
                text("price","单价",true,32,false), text("included","是否含税",true,5,false),
                text("rate","税率",true,16,false), text("reason","调价原因",true,MAX_CELL_CHARACTERS,false)
            ),Map.of()));
        }
        for (boolean vehicle : List.of(true,false)) {
            String type = vehicle ? "productVehicle" : "productOe";
            var fields = new java.util.ArrayList<FieldDefinition>();
            fields.add(text("code","物料编码",true,80,true));
            if (vehicle) {
                fields.add(text("nameZh","中文车型",false,160,false));
                fields.add(text("nameEn","英文车型",false,160,false));
            } else fields.add(text("oeNo","OE 号",true,120,true));
            fields.add(enumeration("primary",vehicle?"主车型（是/否）":"主 OE（是/否）",false,Set.of("是","否"),"否"));
            fields.add(integer("sortNo","排序",false,"0"));
            fields.add(text("remark","备注",false,500,false));
            register(ordered,definition(type,vehicle?"适配车型":"OE 互换码",type+".xlsx",fields,Map.of()));
        }
        var bomFields = List.of(
            text("code", "母件编码", true, 80, true),
            text("child", "子件编码", true, 80, true),
            decimal("qty", "子件用量", true, 18, 4, null),
            decimal("base", "母件基准数量", false, 18, 4, "1"),
            text("name", "母件名称", false, 200, false),
            text("childName", "子件名称", false, 200, false),
            integer("line", "行号", false, null),
            enumeration("method", "发料方式", false, Set.of("按单领料", "倒冲领料", "不领料"), "按单领料"),
            text("warehouse", "发料仓库编码", false, 80, true),
            text("category", "BOM 分类", false, 120, false),
            text("remark", "备注", false, MAX_CELL_CHARACTERS, false),
            text("unit", "子件单位", false, 40, false),
            text("parentUnit", "母件单位", false, 40, false)
        );
        register(ordered, definition("bom", "BOM 仅新增", "bom.xlsx", bomFields, Map.of()));
        register(ordered, definition("bomUpgrade", "BOM 新增或自动升版", "bom.xlsx", bomFields, Map.of()));
        definitions = Collections.unmodifiableMap(ordered);
    }

    public List<ImportDefinition> all() {
        return List.copyOf(definitions.values());
    }

    public ImportDefinition require(String type) {
        var definition = definitions.get(type);
        if (definition == null) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "不支持的主数据导入类型");
        }
        return definition;
    }

    static ImportDefinition definition(
        String type,
        String title,
        String fileName,
        List<FieldDefinition> fields,
        Map<String, String> hiddenDefaults
    ) {
        return new ImportDefinition(type, title, fileName, fields, hiddenDefaults);
    }

    private static void register(Map<String, ImportDefinition> target, ImportDefinition definition) {
        if (target.put(definition.type(), definition) != null) {
            throw new IllegalStateException("重复导入类型: " + definition.type());
        }
    }

    static FieldDefinition text(
        String key,
        String header,
        boolean required,
        int maxLength,
        boolean textOnly
    ) {
        return new FieldDefinition(key, header, required, FieldKind.TEXT, Set.of(), null, maxLength, 0, 0, textOnly);
    }

    static FieldDefinition integer(String key, String header, boolean required, String defaultValue) {
        return new FieldDefinition(key, header, required, FieldKind.INTEGER, Set.of(), defaultValue, 0, 10, 0, false);
    }

    static FieldDefinition decimal(
        String key,
        String header,
        boolean required,
        int precision,
        int scale,
        String defaultValue
    ) {
        return new FieldDefinition(key, header, required, FieldKind.DECIMAL, Set.of(), defaultValue, 0, precision, scale, false);
    }

    static FieldDefinition bool(String key, String header, boolean required, String defaultValue) {
        return new FieldDefinition(
            key, header, required, FieldKind.BOOLEAN, Set.of("是", "否", "true", "false"), defaultValue, 0, 0, 0, false
        );
    }

    static FieldDefinition enumeration(
        String key,
        String header,
        boolean required,
        Set<String> values,
        String defaultValue
    ) {
        return new FieldDefinition(key, header, required, FieldKind.ENUM, values, defaultValue, 0, 0, 0, false);
    }

    public enum FieldKind {
        TEXT,
        INTEGER,
        DECIMAL,
        BOOLEAN,
        ENUM
    }

    public record FieldDefinition(
        String key,
        String header,
        boolean required,
        FieldKind kind,
        Set<String> allowedValues,
        String defaultValue,
        int maxLength,
        int precision,
        int scale,
        boolean textOnly
    ) {
        public FieldDefinition {
            allowedValues = Set.copyOf(allowedValues);
        }

        public String workbookHeader() {
            return required ? "*" + header : header;
        }
    }

    public record ImportDefinition(
        String type,
        String title,
        String fileName,
        List<FieldDefinition> fields,
        Map<String, String> hiddenDefaults
    ) {
        public ImportDefinition {
            fields = List.copyOf(fields);
            hiddenDefaults = Map.copyOf(hiddenDefaults);
            var seenKeys = new java.util.HashSet<String>();
            var seenHeaders = new java.util.HashSet<String>();
            for (var field : fields) {
                if (!seenKeys.add(field.key()) || !seenHeaders.add(field.workbookHeader())) {
                    throw new IllegalArgumentException("导入定义包含重复字段或表头: " + type);
                }
            }
        }

        public boolean partner() {
            return type.equals("customerMaterialPrice") || type.equals("supplierMaterialPrice");
        }

        public boolean fitment() {
            return type.equals("productVehicle") || type.equals("productOe");
        }

        public boolean bomImport() {
            return type.equals("bom") || type.equals("bomUpgrade");
        }

        public String resourcePath() {
            return "master-data-import/" + fileName;
        }

        public List<String> headers() {
            if (partner()) return fields.stream().map(FieldDefinition::header).toList();
            if (fitment()) return fields.stream().map(f -> f.header()+(f.required()?"*":"")).toList();
            return fields.stream().map(FieldDefinition::workbookHeader).toList();
        }

        public Map<String, String> defaults() {
            var result = new LinkedHashMap<String, String>();
            fields.stream()
                .filter(field -> field.defaultValue() != null)
                .forEach(field -> result.put(field.key(), field.defaultValue()));
            result.putAll(hiddenDefaults);
            return Collections.unmodifiableMap(result);
        }
    }
}
