package com.jdy.erp.masterdata.application;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

class MasterDataFieldsTest {
    @Test void workbookColumnsAreOrderedCreateFieldsWithCompatiblePatchTypes() {
        var registry = new MasterDataImportDefinitionRegistry();
        var keys = Map.of(
            "productCategory", "code name parentCode sortNo status remark",
            "unit", "code decimalPlaces sortNo status remark",
            "productName", "name remark",
            "customer", "code name contact phone region address status remark defaultCurrencyCode",
            "supplier", "code name contact phone address status remark defaultCurrencyCode",
            "product", "code name category spec unit netWeight grossWeight surfaceTreatment isSale isPurchase "
                + "isInventory isProduce isSubcontract purchasePrice costPrice minSalePrice taxRate minStockQty "
                + "safetyStockQty maxStockQty defaultWorkshop defaultWarehouseCode defaultSupplierCode"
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
                assertThat(column.required()).isEqualTo(!spec.nullable() && column.defaultValue() == null);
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
