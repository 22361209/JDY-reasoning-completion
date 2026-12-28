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
            "productCategory", "code name parentCode sortNo status remark defaultIsPurchase defaultIsSale defaultIsInventory defaultIsProduce defaultIsSubcontract defaultUnitCode defaultWarehouseCode",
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
