package com.bld.erp.system.application.list;

import com.bld.erp.system.security.CurrentPermissionService;
import java.util.List;
import java.util.Map;

import org.springframework.stereotype.Component;

@Component
public class ListExportColumnProvider {
    private final CurrentPermissionService permissions;

    public ListExportColumnProvider(CurrentPermissionService permissions) {
        this.permissions = permissions;
    }

    public static List<ListExportColumn> reportColumns(String key) {
        return switch (key) {
            case "purchase-order-tracking" -> List.of(
                new ListExportColumn("billNo", "订单号"),
                new ListExportColumn("lineNo", "行号"),
                new ListExportColumn("status", "执行态"),
                new ListExportColumn("remainingQty", "待收"),
                new ListExportColumn("overReceivedQty", "超收数量"),
                new ListExportColumn("receivableWithTolerance", "含容差可收数量"),
                new ListExportColumn("overdue", "逾期"),
                new ListExportColumn("warning", "异常提示"),
                new ListExportColumn("billDate", "下单日期"),
                new ListExportColumn("planDeliveryDate", "预计交期"),
                new ListExportColumn("supplierCode", "供应商编码"),
                new ListExportColumn("supplier", "供应商名称"),
                new ListExportColumn("currentSupplier", "供应商现名"),
                new ListExportColumn("productCode", "物料编码"),
                new ListExportColumn("productName", "物料名称"),
                new ListExportColumn("currentProduct", "物料现名"),
                new ListExportColumn("spec", "规格"),
                new ListExportColumn("partnerMaterialCode", "对方料号"),
                new ListExportColumn("partnerMaterialName", "对方名称"),
                new ListExportColumn("unit", "单位"),
                new ListExportColumn("orderQty", "订购量"),
                new ListExportColumn("grossReceivedQty", "已收含红冲"),
                new ListExportColumn("returnedQty", "退货量"),
                new ListExportColumn("creditedQty", "补货信用"),
                new ListExportColumn("pendingReviewQty", "待补货复核"),
                new ListExportColumn("netReceivedQty", "净已收"),
                new ListExportColumn("effectiveQty", "有效已占"),
                new ListExportColumn("differenceQty", "理论差额"),
                new ListExportColumn("warehouseCode", "仓库编码"),
                new ListExportColumn("warehouse", "仓库名称"),
                new ListExportColumn("currentWarehouse", "仓库现名"),
                new ListExportColumn("sourceBillNo", "请购号"),
                new ListExportColumn("sourceLineNo", "请购行号"),
                new ListExportColumn("sourcePlanNo", "历史计划号"),
                new ListExportColumn("closeStatus", "订单关闭"),
                new ListExportColumn("lineCloseStatus", "行关闭"),
                new ListExportColumn("frozenStatus", "订单冻结"),
                new ListExportColumn("lineFrozenStatus", "行冻结"),
                new ListExportColumn("allClosed", "全行关闭"),
                new ListExportColumn("currency", "币种"),
                new ListExportColumn("exchangeRate", "汇率"),
                new ListExportColumn("originalUnitPrice", "原始录入价"),
                new ListExportColumn("taxIncluded", "含税录入"),
                new ListExportColumn("unitPrice", "单价"),
                new ListExportColumn("taxInclusiveUnitPrice", "含税单价"),
                new ListExportColumn("taxRate", "税率"),
                new ListExportColumn("amount", "金额"),
                new ListExportColumn("taxAmount", "税额"),
                new ListExportColumn("priceTaxTotal", "含税金额"),
                new ListExportColumn("baseNetAmount", "本位币净额"),
                new ListExportColumn("baseAmount", "本位币含税参考"),
                new ListExportColumn("matched", "行数"),
                new ListExportColumn("orders", "单数"),
                new ListExportColumn("missingFxCount", "缺率行数"),
                new ListExportColumn("missingFxOrders", "缺率单数"));
            case "purchase-summary-report" -> List.of(
                new ListExportColumn("currentSupplier", "供应商现名"),
                new ListExportColumn("currentProduct", "物料现名"),
                new ListExportColumn("supplierCode", "供应商编码"),
                new ListExportColumn("supplier", "供应商名称"),
                new ListExportColumn("productCode", "物料编码"),
                new ListExportColumn("productName", "物料名称"),
                new ListExportColumn("spec", "规格型号"),
                new ListExportColumn("currency", "币种"),
                new ListExportColumn("unit", "单位"),
                new ListExportColumn("netWeight", "净重"),
                new ListExportColumn("grossWeight", "毛重"),
                new ListExportColumn("orderQty", "订单数量"),
                new ListExportColumn("inQty", "入库数量"),
                new ListExportColumn("returnQty", "退货数量"),
                new ListExportColumn("remainingQty", "待收"),
                new ListExportColumn("overReceivedQty", "超收数量"),
                new ListExportColumn("receivableWithTolerance", "含容差可收数量"),
                new ListExportColumn("pendingReviewQty", "历史待复核退货"),
                new ListExportColumn("orderAmount", "订单金额"),
                new ListExportColumn("inAmount", "入库金额"),
                new ListExportColumn("returnAmount", "退货金额"),
                new ListExportColumn("netPurchaseAmount", "净采购含税金额"),
                new ListExportColumn("knownBaseOrderAmount", "已知本位币订单含税金额"),
                new ListExportColumn("knownBaseNetPurchaseAmount", "已知本位币净采购含税金额"),
                new ListExportColumn("exchangeRates", "汇率"),
                new ListExportColumn("partnerMaterialCode", "对方物料编码"),
                new ListExportColumn("partnerMaterialName", "对方物料名称"),
                new ListExportColumn("missingFxCount", "缺汇率行数"));
            case "inventory-query-list" -> List.of(
                new ListExportColumn("code", "物料编码"),
                new ListExportColumn("name", "物料名称"),
                new ListExportColumn("spec", "规格型号"),
                new ListExportColumn("unit", "单位"),
                new ListExportColumn("netWeight", "净重"),
                new ListExportColumn("grossWeight", "毛重"),
                new ListExportColumn("warehouse", "仓库"),
                new ListExportColumn("onHand", "现存量"),
                new ListExportColumn("available", "可用量"),
                new ListExportColumn("status", "状态"));
            case "stock-alert-list" -> List.of(
                new ListExportColumn("productCode", "物料编码"),
                new ListExportColumn("productName", "物料名称"),
                new ListExportColumn("spec", "规格型号"),
                new ListExportColumn("productCategory", "物料分类"),
                new ListExportColumn("warehouseName", "仓库名称"),
                new ListExportColumn("unit", "基本单位"),
                new ListExportColumn("netWeight", "净重"),
                new ListExportColumn("grossWeight", "毛重"),
                new ListExportColumn("available", "可用量"),
                new ListExportColumn("safetyQty", "最低安全量"),
                new ListExportColumn("maxQty", "库存上限"),
                new ListExportColumn("diffQty", "预警差量"),
                new ListExportColumn("status", "安全库存状况"));
            default -> List.of();
        };
    }

    public List<ListExportColumn> columnsFor(String listKey, List<Map<String, ?>> rows) {
        return columnsFor(listKey, rows, null);
    }

    public List<ListExportColumn> columnsFor(String listKey, List<Map<String, ?>> rows, ListQueryRequest request) {
        var fixed = reportColumns(listKey);
        if (!fixed.isEmpty()) return fixed;
        if ("kit-analysis-list".equals(listKey)) {
            boolean task = request != null && "TASK".equalsIgnoreCase(request.analysisMode());
            var columns = new java.util.ArrayList<ListExportColumn>();
            if (task && "detail".equals(request.normalizedView())) {
                columns.addAll(List.of(new ListExportColumn("taskNo", "任务单号"), new ListExportColumn("planNo", "来源计划"),
                    new ListExportColumn("sourceLineNo", "用料行号"), new ListExportColumn("bomCode", "BOM"),
                    new ListExportColumn("bomVersionNo", "BOM版本"), new ListExportColumn("parentTaskNo", "上级任务")));
            } else if (!task) {
                columns.addAll(List.of(new ListExportColumn("planNo", "计划单号"), new ListExportColumn("bomCode", "BOM"),
                    new ListExportColumn("productCode", "成品编码"), new ListExportColumn("productName", "成品名称")));
            }
            columns.addAll(List.of(new ListExportColumn("materialCode", "子件编码"), new ListExportColumn("materialName", "子件名称"),
                new ListExportColumn("spec", "规格型号"), new ListExportColumn("unit", "单位"),
                new ListExportColumn("issueWarehouseCode", "发料仓库编码"), new ListExportColumn("issueWarehouse", "发料仓库"),
                new ListExportColumn("requiredQty", task ? "冻结总需求" : "需求数量")));
            if (task) columns.addAll(List.of(new ListExportColumn("netIssuedQty", "净已领数量"), new ListExportColumn("unissuedQty", "净未领数量"),
                new ListExportColumn("loss","独立损耗"),new ListExportColumn("lossShortage","损耗后缺料（补料评估）"),
                new ListExportColumn("unreconciled","未核销余料")));
            if (!task || !"detail".equals(request.normalizedView())) {
                columns.addAll(List.of(new ListExportColumn("availableQty", "可用库存"), new ListExportColumn("shortageQty", task ? "净未领缺口" : "缺料数量"),
                    new ListExportColumn("status", task ? "净未领齐套" : "齐套状态")));
                if (task) columns.addAll(List.of(new ListExportColumn("supportedSets","现货可支撑套数"),
                    new ListExportColumn("materialSets","本料可支撑套数"),new ListExportColumn("bottleneck","瓶颈料"),
                    new ListExportColumn("taskCount", "来源任务数"), new ListExportColumn("sourceCount", "用料分录数")));
            }
            return List.copyOf(columns);
        }
        if ("product-master-list".equals(listKey)) {
            // A stable business schema also applies to empty exports. Internal IDs,
            // versions, retired stock thresholds and hidden legacy prices stay out.
            return List.of(
                new ListExportColumn("systemNo", "系统编号"),
                new ListExportColumn("code", "物料编码"),
                new ListExportColumn("name", "物料名称"),
                new ListExportColumn("shortName", "物料简称"),
                new ListExportColumn("barcode", "条码"),
                new ListExportColumn("brand", "品牌"),
                new ListExportColumn("spec", "规格型号"),
                new ListExportColumn("category", "物料类别"),
                new ListExportColumn("productType", "物料类型"),
                new ListExportColumn("unit", "计量单位"),
                new ListExportColumn("netWeight", "净重"),
                new ListExportColumn("grossWeight", "毛重"),
                new ListExportColumn("surfaceTreatment", "表面处理"),
                new ListExportColumn("isPurchase", "可采购"),
                new ListExportColumn("isSale", "可销售"),
                new ListExportColumn("isInventory", "可库存"),
                new ListExportColumn("isProduce", "可自制"),
                new ListExportColumn("isSubcontract", "可委外"),
                new ListExportColumn("purchasePrice", "采购价"),
                new ListExportColumn("costPrice", "参考成本"),
                new ListExportColumn("minSalePrice", "最低销售价"),
                new ListExportColumn("taxRate", "进项/销项税率(%)"),
                new ListExportColumn("defaultWarehouseCode", "默认仓库编码"),
                new ListExportColumn("defaultSupplierCode", "默认供应商编码"),
                new ListExportColumn("defaultWorkshop", "默认生产车间"),
                new ListExportColumn("status", "状态"),
                new ListExportColumn("auditStatus", "审核状态"),
                new ListExportColumn("remark", "备注"),
                new ListExportColumn("updatedAt", "更新时间")
            );
        }
        if ("operation-log-list".equals(listKey)) {
            return List.of(
                new ListExportColumn("id", "日志ID"),
                new ListExportColumn("operatedAt", "操作时间"),
                new ListExportColumn("module", "模块"),
                new ListExportColumn("action", "动作"),
                new ListExportColumn("actorType", "主体类型"),
                new ListExportColumn("actorUsername", "操作人账号"),
                new ListExportColumn("actorDisplayName", "操作时姓名"),
                new ListExportColumn("operator", "操作人"),
                new ListExportColumn("accountSetId", "账套ID"),
                new ListExportColumn("accountSetCode", "账套编码"),
                new ListExportColumn("accountSetName", "账套名称"),
                new ListExportColumn("targetType", "对象类型"),
                new ListExportColumn("targetId", "对象ID"),
                new ListExportColumn("targetNo", "业务单号"),
                new ListExportColumn("status", "状态"),
                new ListExportColumn("reason", "失败原因"),
                new ListExportColumn("beforeState", "操作前状态"),
                new ListExportColumn("afterState", "操作后状态")
            );
        }
        if (rows.isEmpty() && !"task-track-report".equals(listKey)) {
            return List.of();
        }
        boolean hasSpecColumn = switch (listKey) {
            case "production-task-list", "production-task-form-list", "task-track-report",
                 "other-in-list", "other-in-form-list", "other-out-list", "other-out-form-list",
                 "stock-transfer-list", "stock-transfer-form-list", "outsourcing-work-order-list",
                 "outsourcing-issue-list", "outsourcing-receipt-list", "outsourcing-return-list",
                 "outsourcing-scrap-list" -> true;
            default -> false;
        };
        if ("task-track-report".equals(listKey)) {
            var result=new java.util.ArrayList<ListExportColumn>();
            String[] keys={"billNo","planNo","sourceKindLabel","productCode","productName","spec","qty","issuedQty","goodQty","scrapQty",
                "processedQty","reportableRemaining","netUnissued","loss","lossShortage","unreconciled","pendingReplenishQty",
                "completionBillNo","sourceScrapCompletionBillNo","heatLotNo","moldNo","status"};
            String[] titles={"任务单号","计划单号","任务来源","物料编码","物料名称","规格型号","计划数量","已领套数","良品","终废",
                "已处理","可报剩余","净未领","独立损耗","损耗后缺料（补料评估）","未核销余料","终废待补","完工单号","来源终废单号","炉批号","模具号","状态"};
            boolean documents=permissions.hasPermission("production.document.read");
            for (int i=0;i<keys.length;i++) {
                if (ListQueryContractRegistry.trackingField(keys[i],documents)) result.add(new ListExportColumn(keys[i],titles[i]));
            }
            return List.copyOf(result);
        }
        var productionTitles = listKey.matches("(production-.*|material-(issue|return|scrap).*|product-in.*|task-track-report|kit-analysis-list)")
            ? java.util.Map.of("currentProductName","物料现名参考","currentWarehouseName","仓库现名参考",
                "currentWorkshopName","车间现名参考","currentDepartmentName","部门现名参考",
                "workshopName","车间","departmentName","部门","heatLotNo","炉批号","moldNo","模具号","ownerName","经办人","auditorName","审核人")
            : java.util.Map.<String,String>of();
        return rows.get(0).keySet().stream()
            .filter(field -> !"id".equals(field))
            .filter(field -> !"bom-list".equals(listKey) || !"revision".equals(field))
            .map(field -> new ListExportColumn(field, hasSpecColumn && "spec".equals(field) ? "规格型号" : productionTitles.getOrDefault(field,field)))
            .toList();
    }
}
