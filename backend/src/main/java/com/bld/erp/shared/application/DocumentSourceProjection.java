package com.bld.erp.shared.application;

import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

/** Fixed entry purposes shared by old source GETs and their current list selectors. */
public final class DocumentSourceProjection {
    private static final Set<String> LINE_FIELDS = Set.of(
        "currencyCode", "exchangeRate", "fxStatus", "baseAmount", "baseNetAmount", "baseTaxAmount",
        "partnerMappingId", "partnerMaterialCode", "partnerMaterialName", "taxIncluded", "originalUnitPrice",
        "priceSource", "priceVersion", "billNo", "lineNo", "productId", "productCode", "productName", "spec", "unit",
        "netWeight", "grossWeight", "warehouseCode", "unitPrice", "amount", "taxInclusiveUnitPrice",
        "taxRate", "taxAmount", "priceTaxTotal", "lineRemark"
    );
    private static final Map<String, Set<String>> PURPOSES = Map.ofEntries(
        Map.entry("sales-quote-source-selector", lineFields(
            "customerId", "customerCode", "customer", "billDate", "validUntil", "department", "sourceQty",
            "customerMaterialCode", "customerOrderNo", "planDeliveryDate")),
        Map.entry("sales-order-source-selector", lineFields(
            "customerPoNo",
            "sourceOrderId","sourceOrderLineId","sourceVersion","availableNoticeQty",
            "customerCode", "customer", "billDate", "currency", "department", "remainingQty",
            "customerMaterialCode", "customerOrderNo", "planDeliveryDate")),
        Map.entry("delivery-notice-source-selector", lineFields(
            "customerPoNo",
            "sourceNoticeId","noticeLineId","sourceVersion","pickingQty","packedQty","cartonCount","shippingMark",
            "customerCode", "customer", "billDate", "currency", "department", "sourceOrderNo", "sourceLineNo",
            "sourceQty", "shippedQty", "remainingQty", "customerMaterialCode", "customerOrderNo", "planDeliveryDate",
            "stockOnHand", "stockReserved", "stockAvailable", "stockInTransit")),
        Map.entry("purchase-order-source-selector", lineFields(
            "version",
            "supplierCode", "supplier", "billDate", "currency", "department", "planDeliveryDate", "supplierMaterialCode",
            "sourceQty", "receivedQty", "remainingQty", "overReceivedQty", "receivableWithTolerance", "grossReceivedQty", "returnedQty", "netReceivedQty", "pendingReviewQty")),
        Map.entry("purchase-requisition-source-selector", lineFields(
            "version", "sourceRequisitionLineId", "requisitionLineId", "requisitionVersion",
            "supplierId","warehouseId","unpriced","inFlightDraftQty",
            "supplierCode", "supplier", "billDate", "department", "planDeliveryDate", "supplierMaterialCode",
            "sourceQty", "receivedQty", "remainingQty")),
        Map.entry("purchase-in-source-selector", lineFields(
            "version",
            "supplierCode", "supplier", "billDate", "department", "sourceQty", "returnedQty", "remainingQty")),
        Map.entry("sales-out-return-source-selector", lineFields(
            "customerPoNo",
            "sourceOutNo", "sourceLineNo", "sourceOutLineId", "customerId", "customerCode", "customer",
            "billDate", "currency", "warehouseId", "warehouse", "sourceQty", "returnedQty", "remainingQty")),
        Map.entry("production-task-source-selector", Set.of("parentLineId","parentLineNo","warehouseName","currentProductName","currentWarehouseName","currentDepartmentName","currentWorkshopName",
            "billNo", "planNo", "billDate", "department", "productCode", "productName", "spec", "unit", "warehouseCode",
            "bomCode", "bomVersionNo", "taskQty", "completedQty", "remainingProductQty", "requiredQty", "issuedQty", "remainingQty")),
        Map.entry("product-in-task-source-selector", Set.of("parentLineId","parentLineNo","warehouseName","currentProductName","currentWarehouseName","currentDepartmentName","currentWorkshopName",
            "billNo", "planNo", "billDate", "department", "productId", "productCode", "productName", "spec", "unit",
            "productLineRemark", "warehouseCode", "bomCode", "bomVersionNo", "taskQty", "completedQty", "issuedSets", "remainingProductQty", "completableQty")),
        Map.entry("material-return-source-selector", Set.of("parentLineNo","parentLineId","warehouseName","currentProductName","currentWarehouseName","currentDepartmentName","currentWorkshopName",
            "id", "sourceIssueLineId", "billNo", "sourceOrderNo", "taskNo", "billDate", "lineNo", "sourceLineNo",
            "productId", "productCode", "productName", "spec", "unit", "warehouseCode", "taskQty", "completedQty",
            "taskNetIssuedQty", "minimumRetainedQty", "sourceRemainingQty", "taskReturnableQty", "remainingQty",
            "returnedQty", "issueQty", "qty", "lineRemark", "department")),
        Map.entry("material-scrap-source-selector", Set.of("parentLineNo","sourceWarehouseName","currentProductName","currentWarehouseName","currentDepartmentName","currentWorkshopName",
            "id", "billNo", "billDate", "workshopCode", "workshopName", "lineNo", "productId", "productCode", "productName",
            "spec", "unit", "sourceWarehouseCode", "issueQty", "availableScrapQty", "sourceIssueLineId")),
        Map.entry("outsourcing-work-order-issue-source-selector", outsourcingFields()),
        Map.entry("outsourcing-work-order-receipt-source-selector", outsourcingFields()),
        Map.entry("outsourcing-receipt-return-source-selector", outsourcingFields()),
        Map.entry("outsourcing-receipt-scrap-source-selector", outsourcingFields()),
        Map.entry("material-issue-preview-document", Set.of("currentProductName","currentWarehouseName","currentDepartmentName","currentWorkshopName","sourceOrderNo", "billDate", "department")),
        Map.entry("material-issue-preview-product", Set.of("warehouseName","currentProductName","currentWarehouseName","currentDepartmentName","currentWorkshopName",
            "productCode", "productName", "spec", "unit", "warehouseCode", "taskQty", "remainingQty", "bomCode", "bomVersionNo", "productLineRemark")),
        Map.entry("material-issue-preview-lines", Set.of("materialLineId","warehouseName","currentProductName","currentWarehouseName","currentDepartmentName","currentWorkshopName",
            "lineNo", "sourceLineNo", "productId", "productCode", "productName", "spec", "unit", "netWeight", "grossWeight",
            "warehouseCode", "remainingQty", "qty", "stockOnHand", "stockReserved", "stockAvailable", "stockInTransit", "lineRemark")),
        Map.entry("material-return-preview-document", Set.of("currentProductName","currentWarehouseName","currentDepartmentName","currentWorkshopName","billNo", "sourceOrderNo", "taskNo", "billDate", "status", "department")),
        Map.entry("material-scrap-preview-document", Set.of("parentLineId","parentLineNo","currentProductName","currentWarehouseName","currentDepartmentName","currentWorkshopName","sourceIssueNo", "billDate", "businessType", "workshopId", "workshopCode", "workshopName", "status")),
        Map.entry("material-scrap-preview-lines", Set.of("sourceWarehouseName","currentProductName","currentWarehouseName","currentDepartmentName","currentWorkshopName",
            "id", "sourceLineNo", "sourceIssueLineId", "lineNo", "productId", "productCode", "productName", "spec", "unit",
            "sourceWarehouseId", "sourceWarehouseCode", "issueQty", "availableScrapQty", "scrapQty", "scrapReason", "reissueQty",
            "isStockIn", "targetWarehouseCode", "stockInStatus"))
    );

    private DocumentSourceProjection() {}

    public static boolean supports(String purpose) {
        return purpose != null && PURPOSES.containsKey(purpose);
    }

    public static Set<String> fields(String purpose) {
        var fields = purpose == null ? null : PURPOSES.get(purpose);
        if (fields == null) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "不支持的录单来源用途");
        return fields;
    }

    public static List<Map<String, Object>> projectRows(String purpose, List<? extends Map<String, ?>> rows) {
        var fields = fields(purpose);
        return rows.stream().map(row -> {
            Map<String, Object> projected = new LinkedHashMap<>();
            row.forEach((key, value) -> {
                if (fields.contains(key)) projected.put(key, value);
            });
            return projected;
        }).toList();
    }

    public static Map<String, Object> projectRow(String purpose, Map<String, ?> row) {
        return projectRows(purpose, List.of(row)).getFirst();
    }

    private static Set<String> outsourcingFields() {
        return Set.of("billNo", "sourceBillNo", "sourceLineNo", "billDate", "supplierCode", "supplierName",
            "productCode", "productName", "spec", "unit", "warehouseCode", "remainingQty", "lineRemark", "remark");
    }

    private static Set<String> lineFields(String... extra) {
        var fields = new LinkedHashSet<>(LINE_FIELDS);
        fields.addAll(Arrays.asList(extra));
        return Set.copyOf(fields);
    }
}
