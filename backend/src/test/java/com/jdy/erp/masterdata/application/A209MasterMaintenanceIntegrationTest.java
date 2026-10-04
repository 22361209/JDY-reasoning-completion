package com.jdy.erp.masterdata.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.math.BigDecimal;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.jdy.erp.masterdata.api.MasterDataController;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@SpringBootTest
@Transactional
class A209MasterMaintenanceIntegrationTest {
    @Autowired
    private MasterDataPatchService service;

    @Autowired
    private MasterDataController controller;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @Autowired
    private ObjectMapper objectMapper;

    @Test
    void auditedDisabledProductMaintainsAllAllowedFieldsWithoutChangingIdentityOrLifecycle() {
        var code = createProduct("MAINTAIN", "成品总成");
        controller.audit("product", code);
        jdbcTemplate.update("UPDATE md_product SET enabled = FALSE WHERE code = ?", code);
        var before = productRow(code);
        var version = ((Number) before.get("version")).longValue();
        var result = service.patch("product", code, version, changes(
            "defaultSalePrice", new BigDecimal("12.345678"),
            "costPrice", new BigDecimal("8.123456"),
            "minSalePrice", BigDecimal.ZERO,
            "purchasePrice", new BigDecimal("9.123456"),
            "maxPurchasePrice", new BigDecimal("10.123456"),
            "subcontractPrice", new BigDecimal("3.123456"),
            "wholesalePrice", new BigDecimal("11.123456"),
            "retailPrice", new BigDecimal("13.123456"),
            "defaultWarehouseCode", "CK-002",
            "defaultSupplierCode", null,
            "minStockQty", BigDecimal.ZERO,
            "safetyStockQty", new BigDecimal("2.5000"),
            "maxStockQty", new BigDecimal("10.0000"),
            "drawingFileName", "A209 drawing.pdf",
            "drawingFileData", com.jdy.erp.masterdata.ProductAttachmentTestFiles.pdfGroup("A209 drawing.pdf"),
            "imageFileNames", "A209.png",
            "imageFileData", com.jdy.erp.masterdata.ProductAttachmentTestFiles.pngGroup("A209.png")
        ));
        var after = productRow(code);
        assertThat(result.auditStatus()).isEqualTo("AUDITED");
        assertThat(result.enabled()).isFalse();
        assertThat(result.previousVersion()).isEqualTo(version);
        assertThat(result.version()).isEqualTo(version + 1);
        assertThat(result.body()).containsEntry("auditStatus", "已审核").containsEntry("status", "禁用");
        assertThat(result.changedFields()).hasSize(17).doesNotContain("name", "enabled", "auditStatus");
        assertThat((BigDecimal) after.get("purchase_price")).isEqualByComparingTo("9.123456");
        assertThat((BigDecimal) after.get("min_stock_qty")).isZero();
        assertThat(after.get("default_warehouse_code")).isEqualTo("CK-002");
        assertThat(after.get("default_warehouse_id")).isEqualTo(jdbcTemplate.queryForObject(
            "SELECT id FROM md_warehouse WHERE code = 'CK-002'", java.util.UUID.class
        ));
        assertThat(after.get("default_supplier_code")).isNull();
        assertThat(after.get("default_supplier_id")).isNull();
        var changedColumns = Set.of(
            "default_sale_price", "cost_price", "min_sale_price", "purchase_price", "max_purchase_price",
            "subcontract_price", "wholesale_price", "retail_price", "default_warehouse_code", "default_warehouse_id",
            "default_supplier_code", "default_supplier_id", "min_stock_qty", "safety_stock_qty", "max_stock_qty",
            "drawing_file_name", "drawing_file_data", "image_file_names", "image_file_data", "version", "updated_at"
        );
        assertThat(without(after, changedColumns)).isEqualTo(without(before, changedColumns));
        assertStatus(HttpStatus.CONFLICT, () -> service.patch("product", code, version, changes("purchasePrice", 99)));
        assertThat(productRow(code)).isEqualTo(after);
    }

    @Test
    void everyProtectedProductFieldRejectsMixedMaintenanceAtomically() {
        var code = createProduct("PROTECTED", "成品总成");
        controller.audit("product", code);
        var before = productRow(code);
        var version = ((Number) before.get("version")).longValue();
        for (var field : List.of(
            "name", "shortName", "barcode", "brand", "spec", "category", "productType", "unit",
            "netWeight", "grossWeight", "oeNo", "positionName", "surfaceTreatment",
            "isPurchase", "isSale", "isInventory", "isProduce", "isSubcontract", "defaultWorkshop",
            "saleUnit", "purchaseUnit", "bomUnit", "issueWarehouseCode", "issueMethod", "taxRate", "remark"
        )) {
            assertStatus(HttpStatus.CONFLICT, () -> service.patch(
                "product", code, version, changes("purchasePrice", 99, field, "不应写入")
            ));
            assertThat(productRow(code)).as("protected field %s", field).isEqualTo(before);
        }
        for (var field : List.of("code", "auditStatus", "status", "enabled", "version", "unknownField")) {
            assertStatus(HttpStatus.BAD_REQUEST, () -> service.patch(
                "product", code, version, changes("purchasePrice", 99, field, "不应写入")
            ));
            assertThat(productRow(code)).as("unsupported field %s", field).isEqualTo(before);
        }
    }

    @Test
    void auditedProductInvalidReferenceRejectsPriceAndReferenceTogether() {
        var code = createProduct("BADREF", "成品总成");
        controller.audit("product", code);
        var before = productRow(code);
        var version = ((Number) before.get("version")).longValue();
        assertStatus(HttpStatus.BAD_REQUEST, () -> service.patch(
            "product", code, version, changes("purchasePrice", 99, "defaultWarehouseCode", "A209-NOT-FOUND")
        ));
        assertStatus(HttpStatus.BAD_REQUEST, () -> service.patch(
            "product", code, version, changes("purchasePrice", -1)
        ));
        assertStatus(HttpStatus.BAD_REQUEST, () -> service.patch(
            "product", code, version, changes("purchasePrice", "9.9")
        ));
        assertThat(productRow(code)).isEqualTo(before);
    }

    @Test
    void maintenanceOfReferencedProductPreservesHistoricalPurchaseAndFrozenBomRows() {
        var code = createProduct("HISTORY", "成品总成");
        var parentCode = createProduct("PARENT", "成品总成");
        controller.audit("product", code);
        controller.audit("product", parentCode);
        var orderId = jdbcTemplate.queryForObject("""
            INSERT INTO purchase_order (bill_no, supplier_id, bill_date, status, total_amount)
            SELECT ?, id, CURRENT_DATE, 'AUDITED', 12.50 FROM md_supplier WHERE code = 'GYS-001'
            RETURNING id::text
            """, String.class, "PO-" + code);
        jdbcTemplate.update("""
            INSERT INTO purchase_order_line (
                order_id, line_no, product_id, warehouse_id, qty, unit_price, amount,
                product_code_snapshot, product_name_snapshot, product_spec_snapshot, product_unit_snapshot
            )
            SELECT ?::uuid, 1, product.id, warehouse.id, 2, 6.25, 12.50,
                   product.code, '历史名称快照', '历史规格快照', '只'
            FROM md_product product CROSS JOIN md_warehouse warehouse
            WHERE product.code = ? AND warehouse.code = 'CK-001'
            """, orderId, code);
        var bomId = jdbcTemplate.queryForObject("""
            INSERT INTO prod_bom (code, product_id, qty, enabled, audit_status, bom_category, is_current)
            SELECT ?, id, 1, FALSE, 'AUDITED', '标准BOM', FALSE FROM md_product WHERE code = ?
            RETURNING id::text
            """, String.class, "BOM-" + code, parentCode);
        jdbcTemplate.update("""
            INSERT INTO prod_bom_line (bom_id, line_no, material_id, qty, unit_qty, issue_warehouse_id)
            SELECT ?::uuid, 1, product.id, 2, 2, warehouse.id
            FROM md_product product CROSS JOIN md_warehouse warehouse
            WHERE product.code = ? AND warehouse.code = 'CK-001'
            """, bomId, code);
        var purchaseBefore = jdbcTemplate.queryForMap("SELECT * FROM purchase_order WHERE id = ?::uuid", orderId);
        var purchaseLinesBefore = jdbcTemplate.queryForList("SELECT * FROM purchase_order_line WHERE order_id = ?::uuid", orderId);
        var bomBefore = jdbcTemplate.queryForMap("SELECT * FROM prod_bom WHERE id = ?::uuid", bomId);
        var bomLinesBefore = jdbcTemplate.queryForList("SELECT * FROM prod_bom_line WHERE bom_id = ?::uuid", bomId);
        var version = ((Number) productRow(code).get("version")).longValue();

        var attachment = com.jdy.erp.masterdata.ProductAttachmentTestFiles.pdfGroup("在用物料图纸.pdf");
        var result = service.patch("product", code, version, changes("purchasePrice", 25, "defaultWarehouseCode", "CK-002",
            "drawingFileName", "在用物料图纸.pdf", "drawingFileData", attachment));

        assertThat(result.version()).isEqualTo(version + 1);
        assertThat(result.auditStatus()).isEqualTo("AUDITED");
        assertThat(result.enabled()).isTrue();
        assertThat(productRow(code)).containsEntry("drawing_file_name", "在用物料图纸.pdf")
            .containsEntry("drawing_file_data", attachment);
        assertThat(jdbcTemplate.queryForMap("SELECT * FROM purchase_order WHERE id = ?::uuid", orderId)).isEqualTo(purchaseBefore);
        assertThat(jdbcTemplate.queryForList("SELECT * FROM purchase_order_line WHERE order_id = ?::uuid", orderId)).isEqualTo(purchaseLinesBefore);
        assertThat(jdbcTemplate.queryForMap("SELECT * FROM prod_bom WHERE id = ?::uuid", bomId)).isEqualTo(bomBefore);
        assertThat(jdbcTemplate.queryForList("SELECT * FROM prod_bom_line WHERE bom_id = ?::uuid", bomId)).isEqualTo(bomLinesBefore);
    }

    @Test
    void categorySparsePatchReturnsVersionAndCannotRevertAuditedReferencedCategory() {
        var code = "CAT-A209-" + suffix();
        controller.create("productCategory", Map.of(
            "code", code, "name", code, "parentCode", "CPZC", "sortNo", "7", "remark", "类别原备注"
        ));
        var result = service.patch("productCategory", code, 0, changes("sortNo", 8));
        assertThat(result.auditStatus()).isEqualTo("DRAFT");
        assertThat(result.body()).containsEntry("version", 1L).containsEntry("sortNo", 8)
            .containsEntry("parentCode", "CPZC").containsEntry("name", code).containsEntry("remark", "类别原备注");
        var clearedSort = service.patch("productCategory", code, 1, changes("sortNo", null));
        assertThat(clearedSort.body()).containsEntry("version", 2L).containsEntry("sortNo", 0)
            .containsEntry("parentCode", "CPZC").containsEntry("name", code).containsEntry("remark", "类别原备注");
        assertThat(jdbcTemplate.queryForObject("SELECT sort_no FROM md_product_category WHERE code = ?", Integer.class, code)).isZero();
        var renamed = service.patch("productCategory", code, 2, changes("name", code + " 新名称", "parentCode", null, "remark", null));
        assertThat(renamed.body()).containsEntry("version", 3L).containsEntry("name", code + " 新名称")
            .containsEntry("parentCode", "").containsEntry("remark", "");
        controller.audit("productCategory", code);
        createProduct("CATEGORY-REF", code);
        var afterAudit = jdbcTemplate.queryForMap("SELECT * FROM md_product_category WHERE code = ?", code);
        assertStatus(HttpStatus.CONFLICT, () -> service.patch("productCategory", code, 3, changes("remark", "旧版本写入")));
        assertStatus(HttpStatus.CONFLICT, () -> service.patch(
            "productCategory", code, ((Number) afterAudit.get("version")).longValue(), changes("name", "已审核写入")
        ));
        assertStatus(HttpStatus.BAD_REQUEST, () -> service.patch("productCategory", code, 3, changes("code", code + "-NEW")));
        assertThat(jdbcTemplate.queryForMap("SELECT * FROM md_product_category WHERE code = ?", code)).isEqualTo(afterAudit);
        assertThat(afterAudit.get("audit_status")).isEqualTo("AUDITED");
    }

    private String createProduct(String label, String category) {
        var code = "CP-A209-" + label + "-" + suffix();
        controller.create("productName", Map.of("code", code, "name", code));
        controller.audit("productName", code);
        controller.create("product", Map.ofEntries(
            Map.entry("code", code), Map.entry("name", code), Map.entry("category", category),
            Map.entry("unit", "只"), Map.entry("spec", "A209 原规格"), Map.entry("purchasePrice", "6.25"),
            Map.entry("defaultWarehouseCode", "CK-001"), Map.entry("defaultSupplierCode", "GYS-001"),
            Map.entry("remark", "不可随参考资料改写的备注")
        ));
        return code;
    }

    private Map<String, Object> productRow(String code) {
        return jdbcTemplate.queryForMap("SELECT * FROM md_product WHERE code = ?", code);
    }

    private Map<String, Object> without(Map<String, Object> row, Set<String> excluded) {
        var copy = new LinkedHashMap<>(row);
        excluded.forEach(copy::remove);
        return copy;
    }

    private Map<String, JsonNode> changes(Object... pairs) {
        var result = new LinkedHashMap<String, JsonNode>();
        for (var index = 0; index < pairs.length; index += 2) {
            result.put(String.valueOf(pairs[index]), objectMapper.valueToTree(pairs[index + 1]));
        }
        return result;
    }

    private void assertStatus(HttpStatus status, Runnable operation) {
        assertThatThrownBy(operation::run).isInstanceOf(ResponseStatusException.class)
            .satisfies(exception -> assertThat(((ResponseStatusException) exception).getStatusCode()).isEqualTo(status));
    }

    private String suffix() {
        return Long.toUnsignedString(System.nanoTime(), 36).toUpperCase();
    }
}
