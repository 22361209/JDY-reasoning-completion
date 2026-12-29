package com.bld.erp.masterdata.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.bld.erp.masterdata.api.MasterDataImportController;
import java.util.List;
import java.util.Map;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;

class MasterDataFieldsTest {
    @Test void staffReferencesRequireAnUnambiguousActiveEmployeeOrDepartment() {
        var db=mock(com.bld.erp.system.tenant.TenantJdbc.class);
        var employee=Map.<String,Object>of("code","E1","name","张师傅","usable",true);
        var other=Map.<String,Object>of("code","E2","name","张师傅","usable",true);
        var inactive=Map.<String,Object>of("code","E1","name","张师傅","usable",false);
        when(db.queryForList(org.mockito.ArgumentMatchers.contains("ORDER BY id"),
            org.mockito.ArgumentMatchers.eq("E1"),org.mockito.ArgumentMatchers.eq("E1"),org.mockito.ArgumentMatchers.eq("E1")))
            .thenReturn(List.of(employee)).thenReturn(List.of(inactive,other)).thenReturn(List.of(employee,other));
        assertThat(StaffReferences.resolve(db,"manager"," E1 ",true)).isEqualTo("张师傅");
        assertThatThrownBy(()->StaffReferences.resolve(db,"manager","E1",true)).hasMessageContaining("已停用");
        assertThatThrownBy(()->StaffReferences.resolve(db,"manager","E1",true)).hasMessageContaining("重复");
        assertThatThrownBy(()->StaffReferences.resolve(db,"manager","不存在",true)).hasMessageContaining("不存在");
        assertThat(StaffReferences.resolve(db,"manager"," ",true)).isEmpty();
        when(db.queryForList(org.mockito.ArgumentMatchers.contains("ORDER BY id"),
            org.mockito.ArgumentMatchers.eq("张师傅"),org.mockito.ArgumentMatchers.eq("张师傅"),org.mockito.ArgumentMatchers.eq("张师傅")))
            .thenReturn(List.of(employee));
        assertThatThrownBy(()->StaffReferences.resolve(db,"manager","张师傅",true,true)).hasMessageContaining("不存在");
        assertThatThrownBy(()->StaffReferences.activeEmployees(db,"长".repeat(201))).hasMessageContaining("200");
        var longPath="公司 / "+"分部 / ".repeat(40)+"装配";
        var longDept=com.bld.erp.system.security.CurrentSessionService.Department.of(
            java.util.UUID.fromString("00000000-0000-0000-0000-000000000001"),"装配",longPath,false,true);
        assertThat(longDept.snapshot()).startsWith("装配").contains(longDept.code()).hasSizeLessThanOrEqualTo(160);
        assertThat(longDept.code()).isEqualTo(com.bld.erp.system.security.CurrentSessionService.Department.of(
            java.util.UUID.fromString("00000000-0000-0000-0000-000000000001"),"仓库","公司 / 仓库",true,true).code())
            .isEqualTo("BM-1");
        try (var session=org.mockito.Mockito.mockStatic(com.bld.erp.system.security.CurrentSessionService.class)) {
            session.when(com.bld.erp.system.security.CurrentSessionService::companyDepartments).thenReturn(List.of(
                new com.bld.erp.system.security.CurrentSessionService.Department("BM-2","装配","公司 / 甲厂 / 装配","公司 / 甲厂 / 装配"),
                longDept));
            assertThat(StaffReferences.resolve(db,"department",longDept.code(),true,true)).isEqualTo(longDept.snapshot());
            assertThat(StaffReferences.resolve(db,"department",longPath,false)).isEqualTo(longDept.snapshot());
            assertThat(StaffReferences.resolve(db,"department",longDept.snapshot(),true)).isEqualTo(longDept.snapshot());
            assertThatThrownBy(()->StaffReferences.resolve(db,"department","装配",true,true)).hasMessageContaining("不存在");
            assertThatThrownBy(()->StaffReferences.resolve(db,"department","装配",false)).hasMessageContaining("重名");
            assertThatThrownBy(()->StaffReferences.resolve(db,"department","仓储",false)).hasMessageContaining("不存在");
            assertThat(StaffReferences.resolve(db,"department","公司 / 甲厂 / 装配",true)).isEqualTo("公司 / 甲厂 / 装配");
            assertThat(StaffReferences.resolve(db,"department",null,true)).isEmpty();
        }
    }

    @Test void downloadedWorkbookHeadersMatchAllSixContracts() throws Exception {
        var registry = new MasterDataImportDefinitionRegistry();
        var service = mock(MasterDataImportService.class);
        var controller = new MasterDataImportController(service);
        for (var type : List.of("product", "unit", "productName", "productCategory", "customer", "supplier")) {
            var definition = registry.require(type);
            when(service.template(type)).thenReturn(definition);
            // The download endpoint appends the optional currency header to legacy partner resources.
            try (var input = controller.template(type).getBody().getInputStream();
                 var workbook = new XSSFWorkbook(input)) {
                var header = workbook.getSheet(MasterDataImportDefinitionRegistry.DATA_SHEET).getRow(1);
                assertThat((int) header.getLastCellNum()).as(type).isEqualTo(definition.headers().size());
                for (int i = 0; i < header.getLastCellNum(); i++) {
                    assertThat(header.getCell(i).getStringCellValue()).as("%s column %d", type, i)
                        .isEqualTo(definition.headers().get(i));
                }
            }
        }
    }

    @Test void categoryWorkbookRejectsLossyCodesAndReadsOldHeaders() throws Exception {
        var registry=new MasterDataImportDefinitionRegistry();
        var parser=new MasterDataImportWorkbookService(registry);
        var service=mock(MasterDataImportService.class);
        when(service.template("productCategory")).thenReturn(registry.require("productCategory"));
        for (boolean legacy:List.of(false,true)) {
            try (var input=legacy ? getClass().getResourceAsStream("/master-data-import/product-category.xlsx")
                     : new MasterDataImportController(service).template("productCategory").getBody().getInputStream();
                 var book=new XSSFWorkbook(input); var bytes=new java.io.ByteArrayOutputStream()) {
                var sheet=book.getSheet("导入数据");
                int index=2;
                for (var code:List.of("000481"," 481","481 ","1e3","1-2","ABC","４８１","numeric")) {
                    var row=sheet.createRow(index++);
                    if (code.equals("numeric")) row.createCell(0).setCellValue(481);
                    else row.createCell(0).setCellValue(code);
                    row.createCell(1).setCellValue("分类"+index);
                    row.createCell(2).setCellValue("紧固件");
                    row.createCell(legacy ? 5 : 4).setCellValue("保留");
                }
                for (double value:List.of(1.0,1E3)) {
                    var row=sheet.createRow(index++);
                    row.createCell(0).setCellValue("000"+index);
                    row.createCell(1).setCellValue("数值上级"+index);
                    row.createCell(2).setCellValue(value);
                }
                book.write(bytes);
                var rows=parser.parse("productCategory","分类.xlsx",bytes.size(),
                    new java.io.ByteArrayInputStream(bytes.toByteArray())).rows();
                assertThat(rows).hasSize(10);
                assertThat(rows.subList(8,10)).allMatch(row -> row.errors().stream().anyMatch(error -> error.field().equals("parentCode")));
                assertThat(rows.getFirst().errors()).isEmpty();
                assertThat(rows.getFirst().payload()).containsEntry("code","000481").containsEntry("parentCode","紧固件")
                    .containsEntry("remark","保留");
                assertThat(rows.subList(1,8)).allMatch(row -> row.errors().stream().anyMatch(error -> error.field().equals("code")));
            }
        }
    }

    @Test void integerBoundariesForCreateAndPatch() throws Exception {
        var mapper = new ObjectMapper();
        for (var type : List.of("unit", "productCategory")) {
            var fields = MasterDataFields.DEFINITIONS.get(type).fields();
            for (var key : type.equals("unit") ? List.of("decimalPlaces", "sortNo") : List.of("sortNo")) {
                var spec = fields.get(key);
                for (int value : List.of(0, Integer.MAX_VALUE)) {
                    var input = Integer.toString(value);
                    assertThat(MasterDataFields.integerValue(type, Map.of(key, input), key)).isEqualTo(value);
                    assertThat(spec.patchInteger(mapper.readTree(input))).isEqualTo(value);
                }
                for (var invalid : List.of("-1", "1.5", "2147483648", "1e2")) {
                    var node = mapper.readTree(invalid);
                    assertThatThrownBy(() -> MasterDataFields.integerValue(type, Map.of(key, invalid), key))
                        .isInstanceOf(ResponseStatusException.class);
                    assertThatThrownBy(() -> spec.patchInteger(node)).isInstanceOf(ResponseStatusException.class);
                }
            }
        }
        var dictionary = MasterDataFields.DEFINITIONS.get("productName").createFields();
        assertThat(dictionary.get("code").maxLength()).isEqualTo(200).isEqualTo(dictionary.get("name").maxLength());
    }

    @Test void workbookColumnsAreOrderedCreateFieldsWithCompatiblePatchTypes() {
        var registry = new MasterDataImportDefinitionRegistry();
        var keys = Map.of(
            "productCategory", "code name parentCode status remark defaultIsPurchase defaultIsSale defaultIsInventory defaultIsProduce defaultIsSubcontract defaultUnitCode defaultWarehouseCode",
            "unit", "code decimalPlaces sortNo status remark",
            "productName", "name remark isUniversal categoryIds",
            "customer", "code name contact phone region address status remark defaultCurrencyCode",
            "supplier", "code name contact phone address status remark defaultCurrencyCode",
            "product", "code name category spec unit netWeight grossWeight surfaceTreatment isSale isPurchase "
                + "isInventory isProduce isSubcontract purchasePrice costPrice minSalePrice taxRate minStockQty "
                + "safetyStockQty maxStockQty defaultWorkshop defaultWarehouseCode defaultSupplierCode catalogVisible"
        );
        keys.forEach((type, order) -> {
            var contract = MasterDataFields.DEFINITIONS.get(type);
            var columns = registry.require(type).fields();
            assertThat(columns).extracting(c -> c.key()).containsExactly(order.split(" "));
            for (var column : columns) {
                var key = column.key();
                var spec = contract.createFields().get(key);
                assertThat(spec).as(type + "." + key).isNotNull();
                assertThat(contract.patchable(key)).isEqualTo(!List.of("code", "status").contains(key));
                assertThat(column.kind().name()).isEqualTo(switch (spec.type()) {
                    case INTEGER, BOOLEAN -> spec.type().name();
                    case DECIMAL, REFERENCE_PRICE -> "DECIMAL";
                    case REFERENCE, TEXT -> column.allowedValues().isEmpty() ? "TEXT" : "ENUM";
                    default -> throw new AssertionError(key);
                });
                assertThat(column.required()).isEqualTo(!spec.nullable() && column.defaultValue() == null && !"catalogVisible".equals(key));
            }
            assertThat(contract.patchable("code")).isFalse();
            assertThat(contract.patchable("systemNo")).isFalse();
        });
        assertThat(registry.require("unit").defaults()).containsEntry("decimalPlaces", "0");
        assertThat(registry.require("product").defaults()).containsEntry("isSale", "是").containsEntry("isProduce", "是");
        assertThat(MasterDataFields.manualFlag("isSale")).isFalse();
        assertThat(MasterDataFields.manualFlag("isProduce")).isFalse();
    }
}
