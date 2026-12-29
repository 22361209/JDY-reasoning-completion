package com.bld.erp.system.application.list;

import java.util.List;
import java.util.Set;

import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

@Component
public class ListQueryContractRegistry {
    private static final Set<String> TRACKING_FIELDS = Set.of(
        "billNo","planNo","sourceKind","sourceKindLabel","sourceLevel","parentTaskNo","rootTaskNo","bomCode",
        "productCode","productName","spec","unit","warehouse","qty","issuedQty","goodQty","scrapQty","processedQty",
        "reportableRemaining","netUnissued","loss","lossShortage","unreconciled","pendingReplenishQty","status",
        "currentProductName","currentWarehouseName","ownerName","auditorName","departmentName","currentDepartmentName",
        "workshopName","currentWorkshopName","awaitingIssue","lossMissing","awaitingReplenish");
    private static final Set<String> DOCUMENT_FIELDS = Set.of(
        "completionBillNo","sourceScrapCompletionBillNo","heatLotNo","moldNo");
    private static final com.fasterxml.jackson.databind.ObjectReader TRACKING_FILTERS =
        new com.fasterxml.jackson.databind.ObjectMapper().reader()
            .with(com.fasterxml.jackson.databind.DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
            .with(com.fasterxml.jackson.databind.DeserializationFeature.FAIL_ON_READING_DUP_TREE_KEY);

    static boolean trackingField(String key, boolean documents) {
        return TRACKING_FIELDS.contains(key) || documents && DOCUMENT_FIELDS.contains(key);
    }

    static void validateTracking(ListQueryRequest request, boolean documents) {
        validateProductionReport(request);
        try {
            if (request.sortField()!=null && !request.sortField().isBlank() && !trackingField(request.sortField(),documents))
                throw new IllegalArgumentException();
            if (request.columnFiltersJson()==null || request.columnFiltersJson().isEmpty()) return;
            var root=TRACKING_FILTERS.readTree(request.columnFiltersJson());
            if (root==null || !root.isObject()) throw new IllegalArgumentException();
            for (var entry : root.properties()) {
                var node=entry.getValue();
                if (!trackingField(entry.getKey(),documents) || !node.isObject()) throw new IllegalArgumentException();
                for (var pair : node.properties())
                    if (!Set.of("operator","value").contains(pair.getKey()) || !pair.getValue().isTextual())
                        throw new IllegalArgumentException();
                String op=node.path("operator").asText("包含");
                if (!Set.of("包含","不包含","等于","不等于","以……开始","以……结束","为空","不为空").contains(op)
                    || !node.has("value") && !Set.of("为空","不为空").contains(op)) throw new IllegalArgumentException();
            }
        } catch (java.io.IOException | IllegalArgumentException invalid) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"跟踪筛选或排序字段无效");
        }
    }

    static void validateProductionReport(ListQueryRequest request) {
        if (request.scope()!=null && !request.scope().isBlank() && !"current".equalsIgnoreCase(request.scope())
                || request.sortOrder()!=null && !request.sortOrder().isBlank()
                    && !java.util.Set.of("asc","desc").contains(request.sortOrder().toLowerCase(java.util.Locale.ROOT))
                || request.sortField()!=null && !request.sortField().matches("[A-Za-z0-9_]*"))
            throw new org.springframework.web.server.ResponseStatusException(
                org.springframework.http.HttpStatus.BAD_REQUEST,"生产查询范围或排序无效");
    }

    private static final Set<String> MASTER_LIST_KEYS = Set.of(
        "product-master-list",
        "unit-master-list",
        "customer-master-list",
        "supplier-master-list",
        "warehouse-master-list",
        "employee-master-list",
        "financial-account-master-list"
    );

    private static final Set<String> MASTER_SELECTOR_KEYS = Set.of(
        "customer-master-selector",
        "warehouse-master-selector",
        "unit-master-selector",
        "production-department-selector",
        "product-name-selector",
        "product-category-selector",

        "product-master-selector",
        "supplier-master-selector",
        "employee-master-selector",
        "financial-account-master-selector",
        "financial-account-settlement-selector"
    );

    private static final Set<String> SOURCE_SELECTOR_KEYS = Set.of(
        "sales-quote-source-selector",
        "sales-order-source-selector",
        "delivery-notice-source-selector",
        "sales-out-return-source-selector",
        "purchase-requisition-source-selector",
        "purchase-order-source-selector",
        "purchase-in-source-selector",
        "production-task-source-selector",
        "product-in-task-source-selector",
        "outsourcing-work-order-issue-source-selector",
        "outsourcing-work-order-receipt-source-selector",
        "outsourcing-receipt-return-source-selector",
        "outsourcing-receipt-scrap-source-selector"
    );

    private static final Set<String> GENERIC_LIST_KEYS = Set.of(
        "product-category-list",
        "product-name-list",
        "production-department-list",
        "purchase-requisition-list",
        "other-in-list",
        "other-in-form-list",
        "other-out-list",
        "other-out-form-list",
        "stock-transfer-list",
        "stock-transfer-form-list",
        "bom-list",
        "production-plan-list",
        "kit-analysis-list",
        "material-issue-list",
        "material-issue-form-list",
        "product-in-list",
        "product-in-form-list",
        "outsourcing-work-order-list",
        "outsourcing-issue-list",
        "outsourcing-receipt-list",
        "outsourcing-return-list",
        "outsourcing-scrap-list",
        "role-list",
        "user-role-list"
    );

    public ListQueryContract contractFor(String listKey, String view) {
        if (listKey == null || listKey.isBlank()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Unknown list key: " + listKey);
        }
        var normalizedView = "detail".equalsIgnoreCase(view) ? "detail" : "header";
        if (MASTER_SELECTOR_KEYS.contains(listKey)) {
            return masterSelectorContract(listKey, normalizedView);
        }
        if (MASTER_LIST_KEYS.contains(listKey)) {
            if ("employee-master-list".equals(listKey) || "financial-account-master-list".equals(listKey)) {
                return a140MasterContract(listKey, normalizedView);
            }
            return new ListQueryContract(
                listKey,
                normalizedView,
                listKey.equals("product-category-list") ? List.of("code","name","parentName")
                    : List.of("code", "name", "spec", "category", "contact", "phone", "warehouseCode", "warehouseName"),
                "updatedAt",
                "row",
                normalizedView,
                "default",
                true
            );
        }
        if ("sales-order-form-list".equals(listKey)) {
            return salesOrderContract(normalizedView);
        }
        if ("material-return-form-list".equals(listKey) || "material-return-source-selector".equals(listKey)) {
            var returnView = "material-return-source-selector".equals(listKey) ? "detail" : normalizedView;
            return new ListQueryContract(listKey, returnView,
                List.of("billNo", "sourceOrderNo", "taskNo", "productCode", "productName", "spec", "warehouse", "warehouseCode", "remark"),
                "billDate", "row", returnView, "materialReturn", true);
        }
        if ("material-scrap-form-list".equals(listKey)) {
            return new ListQueryContract(
                listKey,
                normalizedView,
                List.of("billNo", "sourceIssueNo", "businessType", "workshopCode", "workshopName", "productCode", "productName", "spec", "scrapReason"),
                "billDate",
                "header".equals(normalizedView) ? "exists" : "join",
                normalizedView,
                "materialScrap",
                true
            );
        }
        if ("material-scrap-source-selector".equals(listKey)) {
            return new ListQueryContract(
                listKey,
                "detail",
                List.of("billNo", "workshopCode", "workshopName", "productCode", "productName", "spec", "unit", "sourceWarehouseCode"),
                "billDate",
                "row",
                "detail",
                "materialScrap",
                true
            );
        }
        if (SOURCE_SELECTOR_KEYS.contains(listKey)) {
            return new ListQueryContract(
                listKey,
                "detail",
                List.of(
                    "billNo",
                    "sourceBillNo",
                    "sourceOrderNo",
                    "customerCode",
                    "customer",
                    "supplierCode",
                    "supplier",
                    "supplierName",
                    "productCode",
                    "productName",
                    "spec",
                    "unit",
                    "warehouseCode",
                    "customerMaterialCode",
                    "customerOrderNo",
                    "customerPoNo",
                    "supplierMaterialCode",
                    "partyId",
                    "partyCode",
                    "partyName",
                    "currency",
                    "lineRemark"
                ),
                "billDate",
                "row",
                "detail",
                "sourceSelector",
                false
            );
        }
        return switch (listKey == null ? "" : listKey) {
            case "kit-analysis-list" -> new ListQueryContract(
                listKey, normalizedView,
                List.of("planNo", "taskNo", "taskBillNo", "bomCode", "productCode", "productName", "materialCode", "materialName", "spec", "issueWarehouseCode", "issueWarehouse"),
                "", "row", normalizedView, "kitAnalysis", true
            );
            case "operation-log-list" -> new ListQueryContract(
                listKey,
                normalizedView,
                List.of("id", "module", "action", "actorType", "actorUsername", "actorDisplayName", "operator", "accountSetCode", "accountSetName", "targetType", "targetId", "targetNo", "reason", "operatedAt"),
                "operatedAt",
                "row",
                normalizedView,
                "operationLog",
                true
            );
            case "sales-quote-form-list", "delivery-notice-form-list", "sales-out-list", "sales-out-form-list" ->
                new ListQueryContract(listKey, normalizedView, List.of("billNo", "customerCode", "customer", "partner", "productCode", "productName", "spec", "customerMaterialCode", "customerOrderNo", "customerPoNo", "remark", "lineRemark"), "billDate", "exists", normalizedView, "default", true);
            case "sales-return-form-list" ->
                new ListQueryContract(listKey, normalizedView, List.of("billNo", "customerPoNo", "sourceBillNo", "customerCode", "customer", "partner", "currency", "productCode", "productName", "spec", "remark", "lineRemark"), "billDate", "exists", normalizedView, "default", true);
            case "purchase-order-form-list", "purchase-in-list", "purchase-in-form-list", "purchase-return-list", "purchase-return-form-list" ->
                new ListQueryContract(listKey, normalizedView, List.of("billNo", "supplierCode", "supplier", "partner", "productCode", "productName", "spec", "sourceBillNo", "lineRemark"), "billDate", "exists", normalizedView, "default", true);
            case "purchase-requisition-list" ->
                new ListQueryContract(listKey, normalizedView, List.of("billNo", "sourcePlanNo", "suppliers"), "billDate", "row", normalizedView, "default", true);
            case "inventory-query-list", "stock-alert-list" ->
                new ListQueryContract(listKey, normalizedView, List.of("code", "name", "productCode", "productName", "spec", "warehouse", "warehouseCode", "warehouseName", "status"), "", "row", normalizedView, "default", true);
            case "purchase-order-tracking" ->
                new ListQueryContract(listKey, normalizedView, List.of("billNo","sourceBillNo","productCode","productName","supplier","partnerMaterialCode","partnerMaterialName"), "billDate", "row", normalizedView, listKey, true);
            case "purchase-summary-report" ->
                new ListQueryContract(listKey, normalizedView, List.of("supplierCode", "supplier", "productCode", "productName", "spec"), "", "row", normalizedView, "default", true);
            case "stock-count-list", "stock-count-form-list" ->
                new ListQueryContract(listKey, normalizedView, List.of("billNo", "businessType", "department", "productCode", "productName", "warehouse"), "billDate", "row", normalizedView, "default", true);
            case "stock-count-gain-list", "stock-count-gain-form-list", "stock-count-loss-list", "stock-count-loss-form-list" ->
                new ListQueryContract(listKey, normalizedView, List.of("billNo", "sourceBillNo", "productCode", "productName", "warehouse"), "billDate", "row", normalizedView, "default", true);
            case "production-task-list", "production-task-form-list", "task-track-report" ->
                new ListQueryContract(listKey, normalizedView, List.of("billNo", "planNo", "bomCode", "productCode", "productName", "spec", "warehouse", "completionBillNo", "sourceScrapCompletionBillNo", "heatLotNo", "moldNo", "sourceKindLabel"), "", "row", normalizedView, "default", true);
            default -> genericContractOrThrow(listKey, normalizedView);
        };
    }

    private ListQueryContract genericContractOrThrow(String listKey, String view) {
        if (!GENERIC_LIST_KEYS.contains(listKey)) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Unknown list key: " + listKey);
        }
        // Generic lists search all projected fields (including spec) in ListSqlQuery.
        return new ListQueryContract(listKey, view, List.of(), "", "row", view, "default", true);
    }

    private ListQueryContract a140MasterContract(String listKey, String view) {
        var employee = "employee-master-list".equals(listKey);
        return new ListQueryContract(
            listKey,
            view,
            employee
                ? List.of("code", "name", "position", "department", "phone", "email")
                : List.of("code", "name", "accountType", "bankName", "accountNo", "accountHolder", "currency"),
            "updatedAt",
            "row",
            view,
            "default",
            true
        );
    }

    private ListQueryContract masterSelectorContract(String listKey, String view) {
        var warehouse = "warehouse-master-selector".equals(listKey);
        var supplier = "supplier-master-selector".equals(listKey);
        var employee = "employee-master-selector".equals(listKey);
        var settlementAccount = "financial-account-settlement-selector".equals(listKey);
        return new ListQueryContract(
            listKey,
            view,
            "product-master-selector".equals(listKey)
                ? List.of("code", "name", "spec", "barcode", "oeNo", "shortName", "brand")
                : warehouse
                ? List.of("code", "name", "warehouseType")
                : listKey.equals("product-category-selector") ? List.of("code", "name", "parentCode", "parentName")
                : supplier
                    ? List.of("code", "name")
                : employee
                    ? List.of("code", "name", "position", "department")
                : settlementAccount
                    ? List.of("code", "name", "accountType", "bankName", "currency")
                    : List.of("code", "name", "accountType", "bankName", "accountNo", "accountHolder", "currency"),
            "updatedAt",
            "row",
            view,
            settlementAccount ? "snapshotPaging" : "default",
            !settlementAccount
        );
    }

    private ListQueryContract salesOrderContract(String view) {
        return new ListQueryContract(
            "sales-order-form-list",
            view,
            List.of("billNo", "customerCode", "customer", "partner", "productCode", "productName", "spec", "customerMaterialCode", "customerOrderNo", "customerPoNo", "remark", "lineRemark"),
            "billDate",
            "header".equals(view) ? "exists" : "join",
            view,
            "salesOrder",
            true
        );
    }
}
