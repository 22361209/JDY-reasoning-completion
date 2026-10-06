package com.jdy.erp.shared.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.math.BigDecimal;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;

class DocumentSourceProjectionTest {
    @Test
    void sourceProjectionPreservesEntryDefaultsAndAmountsButDropsUnrelatedStaff() {
        var input = new LinkedHashMap<String, Object>();
        input.put("billNo", "CGDD-ENTRY"); input.put("lineNo", 2); input.put("productId", "actual-product-uuid");
        input.put("department", "采购部"); input.put("unitPrice", new BigDecimal("0.123456"));
        input.put("pendingReviewQty", new BigDecimal("2.1250")); input.put("remainingQty", new BigDecimal("10.2500"));
        input.put("ownerName", "upstream-operator"); input.put("privateExtraField", "hidden");
        input.put("lineRemark", null);
        var output = DocumentSourceProjection.projectRows("purchase-order-source-selector", List.of(input)).getFirst();
        var expected = new LinkedHashMap<>(input);
        expected.remove("ownerName"); expected.remove("privateExtraField");
        assertThat(output).containsExactlyInAnyOrderEntriesOf(expected);
        assertThat(input).containsKey("ownerName").containsKey("privateExtraField");
        assertThat(output).containsEntry("unitPrice", new BigDecimal("0.123456")).containsEntry("lineRemark", null);
    }

    @Test
    void materialReturnKeepsEveryVisibleQuantityBasisAndDropsInternalPostingFields() {
        var input = new LinkedHashMap<String, Object>();
        input.put("sourceIssueLineId", "actual-line-uuid");
        for (var field : List.of("taskQty", "completedQty", "issueQty", "returnedQty", "sourceRemainingQty",
            "taskNetIssuedQty", "minimumRetainedQty", "taskReturnableQty", "remainingQty")) input.put(field, new BigDecimal("2.2500"));
        for (var field : List.of("sourceIssueId", "warehouseId", "currentProductCode", "currentWarehouseCode", "unitPrice")) input.put(field, "internal");
        var result = DocumentSourceProjection.projectRow("material-return-source-selector", input);
        assertThat(result).hasSize(10).containsEntry("sourceIssueLineId", "actual-line-uuid");
        assertThat(result).doesNotContainKeys("sourceIssueId", "warehouseId", "currentProductCode", "currentWarehouseCode", "unitPrice");
        assertThat(input).hasSize(15);
    }

    @Test
    void productInKeepsRemainingProductsDistinctFromMaterialLimitedCompletion() {
        var quantities = Map.<String, Object>of(
            "taskQty", new BigDecimal("10.0001"), "completedQty", new BigDecimal("4.0000"),
            "issuedSets", new BigDecimal("8.0000"), "remainingProductQty", new BigDecimal("6.0001"),
            "completableQty", new BigDecimal("4.0000"));
        var input = new LinkedHashMap<String, Object>(quantities);
        input.put("ownerName", "upstream-operator");
        input.put("requiredQty", new BigDecimal("10.0001"));
        input.put("issuedQty", new BigDecimal("8.0000"));
        input.put("privateExtraField", "hidden");

        var result = DocumentSourceProjection.projectRow("product-in-task-source-selector", input);

        assertThat(result).containsExactlyInAnyOrderEntriesOf(quantities);
        assertThat(input).hasSize(9);
        assertThat(DocumentSourceProjection.projectRow("material-issue-preview-document", quantities)).isEmpty();
    }

    @Test
    void previewDocumentDoesNotReturnTheFullSourceTaskHeaderOrInventFields() {
        var output = DocumentSourceProjection.projectRow("material-issue-preview-document",
            Map.of("sourceOrderNo", "SCTASK-1", "billDate", "2026-10-06", "department", "车间",
                "id", "source-task-uuid", "status", "AUDITED", "ownerName", "upstream-operator"));
        assertThat(output).containsOnlyKeys("sourceOrderNo", "billDate", "department");
        assertThat(DocumentSourceProjection.projectRow("material-issue-preview-document", Map.of("sourceOrderNo", "SCTASK-1")))
            .containsExactlyInAnyOrderEntriesOf(Map.of("sourceOrderNo", "SCTASK-1"));
    }

    @Test
    void arbitraryClientPurposeCannotRequestWholeSourceObjects() {
        for (var purpose : List.of("purchaseOrder", "finance.settle", "admin", "", "purchase-order-form-list")) {
            assertThatThrownBy(() -> DocumentSourceProjection.projectRow(purpose, Map.of("ownerName", "hidden")))
                .isInstanceOf(ResponseStatusException.class);
        }
    }
}
