package com.bld.erp.system.application.list;

import com.bld.erp.system.security.CurrentPermissionService;
import java.util.List;
import java.util.Map;
import java.util.Set;

import org.springframework.stereotype.Component;

@Component
public class ListExportColumnProvider {
    private static final Set<String> INTERNAL_TECHNICAL_FIELDS = Set.of(
        "id", "version", "documentId", "partnerMappingId", "statusCode", "pendingTodo",
        "fxStatus", "categoryIds", "revision", "closeStatus", "frozenStatus", "currencyCode",
        "isUniversal", "auditStatusCode", "sourceOrderId", "sourceOrderLineId", "parentLineId"
    );

    private final CurrentPermissionService permissions;

    public ListExportColumnProvider(CurrentPermissionService permissions) {
        this.permissions = permissions;
    }

    private static ListExportColumn col(String field, String title) {
        return new ListExportColumn(field, title);
    }

    public static List<ListExportColumn> reportColumns(String key) {
        return switch (key) {
            case "purchase-order-tracking" -> List.of(
                col("billNo", "订单号"),
                col("lineNo", "行号"),
                col("status", "执行态"),
                col("remainingQty", "待收"),
                col("overReceivedQty", "超收数量"),
                col("receivableWithTolerance", "含容差可收数量"),
                col("overdue", "逾期"),
                col("warning", "异常提示"),
                col("billDate", "下单日期"),
                col("planDeliveryDate", "预计交期"),
                col("supplierCode", "供应商编码"),
                col("supplier", "供应商名称"),
                col("currentSupplier", "供应商现名"),
                col("productCode", "物料编码"),
                col("productName", "物料名称"),
                col("currentProduct", "物料现名"),
                col("spec", "规格"),
                col("partnerMaterialCode", "供应商料号"),
                col("partnerMaterialName", "供应商品名"),
                col("unit", "单位"),
                col("orderQty", "订购量"),
                col("grossReceivedQty", "已收含红冲"),
                col("returnedQty", "退货量"),
                col("creditedQty", "补货信用"),
                col("pendingReviewQty", "待补货复核"),
                col("netReceivedQty", "净已收"),
                col("effectiveQty", "有效已占"),
                col("differenceQty", "理论差额"),
                col("warehouseCode", "仓库编码"),
                col("warehouse", "仓库名称"),
                col("currentWarehouse", "仓库现名"),
                col("sourceBillNo", "请购号"),
                col("sourceLineNo", "请购行号"),
                col("sourcePlanNo", "历史计划号"),
                col("closeStatus", "订单关闭"),
                col("lineCloseStatus", "行关闭"),
                col("frozenStatus", "订单冻结"),
                col("lineFrozenStatus", "行冻结"),
                col("allClosed", "全行关闭"),
                col("currency", "币种"),
                col("exchangeRate", "汇率"),
                col("originalUnitPrice", "原始录入价"),
                col("taxIncluded", "含税录入"),
                col("unitPrice", "单价"),
                col("taxInclusiveUnitPrice", "含税单价"),
                col("taxRate", "税率"),
                col("amount", "金额"),
                col("taxAmount", "税额"),
                col("priceTaxTotal", "含税金额"),
                col("baseNetAmount", "本位币净额"),
                col("baseAmount", "本位币含税参考"),
                col("matched", "行数"),
                col("orders", "单数"),
                col("missingFxCount", "缺率行数"),
                col("missingFxOrders", "缺率单数"));
            case "purchase-summary-report" -> List.of(
                col("currentSupplier", "供应商现名"),
                col("currentProduct", "物料现名"),
                col("supplierCode", "供应商编码"),
                col("supplier", "供应商名称"),
                col("productCode", "物料编码"),
                col("productName", "物料名称"),
                col("spec", "规格型号"),
                col("currency", "币种"),
                col("unit", "单位"),
                col("netWeight", "净重"),
                col("grossWeight", "毛重"),
                col("orderQty", "订单数量"),
                col("inQty", "入库数量"),
                col("returnQty", "退货数量"),
                col("remainingQty", "待收"),
                col("overReceivedQty", "超收数量"),
                col("receivableWithTolerance", "含容差可收数量"),
                col("pendingReviewQty", "历史待复核退货"),
                col("orderAmount", "订单金额"),
                col("inAmount", "入库金额"),
                col("returnAmount", "退货金额"),
                col("netPurchaseAmount", "净采购含税金额"),
                col("knownBaseOrderAmount", "已知本位币订单含税金额"),
                col("knownBaseNetPurchaseAmount", "已知本位币净采购含税金额"),
                col("exchangeRates", "汇率"),
                col("partnerMaterialCode", "供应商料号"),
                col("partnerMaterialName", "供应商品名"),
                col("missingFxCount", "缺汇率行数"));
            case "inventory-query-list" -> List.of(
                col("code", "物料编码"),
                col("name", "物料名称"),
                col("spec", "规格型号"),
                col("unit", "单位"),
                col("netWeight", "净重"),
                col("grossWeight", "毛重"),
                col("warehouse", "仓库"),
                col("onHand", "现存量"),
                col("available", "可用量"),
                col("status", "状态"));
            case "stock-alert-list" -> List.of(
                col("productCode", "物料编码"),
                col("productName", "物料名称"),
                col("spec", "规格型号"),
                col("productCategory", "物料分类"),
                col("warehouseName", "仓库名称"),
                col("unit", "基本单位"),
                col("netWeight", "净重"),
                col("grossWeight", "毛重"),
                col("available", "可用量"),
                col("safetyQty", "最低安全量"),
                col("maxQty", "库存上限"),
                col("diffQty", "预警差量"),
                col("status", "安全库存状况"));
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
                columns.addAll(List.of(col("taskNo", "任务单号"), col("planNo", "来源计划"),
                    col("sourceLineNo", "用料行号"), col("bomCode", "BOM"),
                    col("bomVersionNo", "BOM版本"), col("parentTaskNo", "上级任务")));
            } else if (!task) {
                columns.addAll(List.of(col("planNo", "计划单号"), col("bomCode", "BOM"),
                    col("productCode", "成品编码"), col("productName", "成品名称")));
            }
            columns.addAll(List.of(col("materialCode", "子件编码"), col("materialName", "子件名称"),
                col("spec", "规格型号"), col("unit", "单位"),
                col("issueWarehouseCode", "发料仓库编码"), col("issueWarehouse", "发料仓库"),
                col("requiredQty", task ? "冻结总需求" : "需求数量")));
            if (task) columns.addAll(List.of(col("netIssuedQty", "净已领数量"), col("unissuedQty", "净未领数量"),
                col("loss", "独立损耗"), col("lossShortage", "损耗后缺料（补料评估）"),
                col("unreconciled", "未核销余料")));
            if (!task || !"detail".equals(request.normalizedView())) {
                columns.addAll(List.of(col("availableQty", "可用库存"), col("shortageQty", task ? "净未领缺口" : "缺料数量"),
                    col("status", task ? "净未领齐套" : "齐套状态")));
                if (task) columns.addAll(List.of(col("supportedSets", "现货可支撑套数"),
                    col("materialSets", "本料可支撑套数"), col("bottleneck", "瓶颈料"),
                    col("taskCount", "来源任务数"), col("sourceCount", "用料分录数")));
            }
            return List.copyOf(columns);
        }
        if ("task-track-report".equals(listKey)) {
            var result = new java.util.ArrayList<ListExportColumn>();
            String[] keys = {"billNo", "planNo", "sourceKindLabel", "productCode", "productName", "spec", "qty", "issuedQty", "goodQty", "scrapQty",
                "processedQty", "reportableRemaining", "netUnissued", "loss", "lossShortage", "unreconciled", "pendingReplenishQty",
                "completionBillNo", "sourceScrapCompletionBillNo", "heatLotNo", "moldNo", "status"};
            String[] titles = {"任务单号", "计划单号", "任务来源", "物料编码", "物料名称", "规格型号", "计划数量", "已领套数", "良品", "终废",
                "已处理", "可报剩余", "净未领", "独立损耗", "损耗后缺料（补料评估）", "未核销余料", "终废待补", "完工单号", "来源终废单号", "炉批号", "模具号", "状态"};
            boolean documents = permissions.hasPermission("production.document.read");
            for (int i = 0; i < keys.length; i++) {
                if (ListQueryContractRegistry.trackingField(keys[i], documents)) result.add(col(keys[i], titles[i]));
            }
            return List.copyOf(result);
        }
        boolean detail = request != null && "detail".equalsIgnoreCase(request.normalizedView());
        var staticColumns = staticBusinessColumns(listKey, detail);
        if (!staticColumns.isEmpty()) {
            return staticColumns;
        }
        if (rows == null || rows.isEmpty()) {
            return List.of();
        }
        return rows.get(0).keySet().stream()
            .filter(field -> !INTERNAL_TECHNICAL_FIELDS.contains(field))
            .map(field -> col(field, fallbackChineseTitle(field)))
            .toList();
    }

    public static List<ListExportColumn> staticBusinessColumns(String listKey, boolean detail) {
        if (listKey == null) return List.of();
        return switch (listKey) {
            // 10 类基础资料
            case "product-master-list" -> List.of(
                col("systemNo", "系统编号"), col("code", "物料编码"), col("name", "物料名称"), col("shortName", "物料简称"),
                col("barcode", "条码"), col("brand", "品牌"), col("spec", "规格型号"), col("category", "物料类别"),
                col("productType", "物料类型"), col("unit", "计量单位"), col("netWeight", "净重"), col("grossWeight", "毛重"),
                col("surfaceTreatment", "表面处理"), col("isPurchase", "可采购"), col("isSale", "可销售"),
                col("catalogVisible", "产品目录显示"), col("isInventory", "可库存"), col("isProduce", "可自制"), col("isSubcontract", "可委外"),
                col("purchasePrice", "采购价"), col("costPrice", "参考成本"), col("minSalePrice", "最低销售价"),
                col("taxRate", "进项/销项税率(%)"), col("defaultWarehouseCode", "默认仓库编码"),
                col("defaultSupplierCode", "默认供应商编码"), col("defaultWorkshop", "默认生产车间"),
                col("status", "状态"), col("auditStatus", "审核状态"), col("remark", "备注"), col("updatedAt", "更新时间")
            );
            case "product-category-list" -> List.of(
                col("code", "类别编码"), col("name", "类别名称"), col("parentCode", "上级类别编码"),
                col("defaultIsPurchase", "默认可采购"), col("defaultIsSale", "默认可销售"),
                col("defaultIsInventory", "默认可库存"), col("defaultIsProduce", "默认可自制"),
                col("defaultIsSubcontract", "默认可委外"), col("defaultUnitCode", "默认单位"),
                col("defaultWarehouseCode", "默认仓库"), col("sortNo", "排序"),
                col("status", "状态"), col("auditStatus", "审核状态"), col("remark", "备注"), col("updatedAt", "最近更新时间")
            );
            case "product-name-list" -> List.of(
                col("name", "物料名称"), col("scopeLabel", "适用范围"), col("categoryNames", "适用类别"),
                col("status", "状态"), col("auditStatus", "审核状态"), col("remark", "备注"), col("updatedAt", "最近更新时间")
            );
            case "unit-master-list" -> List.of(
                col("code", "单位名称"), col("decimalPlaces", "数量小数位"), col("sortNo", "排序"),
                col("status", "状态"), col("auditStatus", "审核状态"), col("remark", "备注"), col("updatedAt", "最近更新时间")
            );
            case "customer-master-list" -> List.of(
                col("systemNo", "系统编号"), col("code", "客户编码"), col("name", "客户名称"), col("shortName", "客户简称"),
                col("defaultCurrencyCode", "默认币种"), col("customerLevel", "客户等级"), col("contact", "联系人"),
                col("phone", "电话"), col("region", "地区"), col("taxNo", "税号"), col("address", "地址"),
                col("creditLimit", "信用额度"), col("settlementMethod", "结算方式"), col("ownerName", "负责人"),
                col("status", "状态"), col("auditStatus", "审核状态"), col("remark", "备注")
            );
            case "supplier-master-list" -> List.of(
                col("systemNo", "系统编号"), col("code", "供应商编码"), col("name", "供应商名称"), col("shortName", "供应商简称"),
                col("defaultCurrencyCode", "默认币种"), col("supplierLevel", "供应商等级"), col("contact", "联系人"),
                col("phone", "电话"), col("taxNo", "税号"), col("address", "地址"), col("bankAccount", "银行账号"),
                col("settlementMethod", "结算方式"), col("ownerName", "负责人"),
                col("status", "状态"), col("auditStatus", "审核状态"), col("remark", "备注")
            );
            case "warehouse-master-list" -> List.of(
                col("systemNo", "系统编号"), col("code", "仓库编码"), col("name", "仓库名称"),
                col("warehouseType", "仓库类型"), col("manager", "仓管员"), col("address", "仓库地址"),
                col("status", "状态"), col("auditStatus", "审核状态"), col("remark", "备注")
            );
            case "production-department-list" -> List.of(
                col("systemNo", "系统编号"), col("code", "部门编码"), col("name", "部门名称"), col("manager", "负责人"),
                col("status", "状态"), col("auditStatus", "审核状态"), col("remark", "备注"), col("updatedAt", "最近更新时间")
            );
            case "employee-master-list" -> List.of(
                col("systemNo", "系统编号"), col("code", "员工编码"), col("name", "员工姓名"),
                col("position", "岗位"), col("department", "部门"), col("phone", "手机"), col("email", "邮箱"),
                col("status", "状态"), col("auditStatus", "审核状态"), col("remark", "备注"), col("updatedAt", "最近更新时间")
            );
            case "financial-account-master-list" -> List.of(
                col("systemNo", "系统编号"), col("code", "账户编码"), col("name", "账户名称"),
                col("accountType", "账户类型"), col("bankName", "开户行"), col("accountNo", "账号"),
                col("accountHolder", "户名"), col("currency", "币种"),
                col("status", "状态"), col("auditStatus", "审核状态"), col("remark", "备注"), col("updatedAt", "最近更新时间")
            );
            // BOM 与系统列表
            case "bom-list" -> List.of(
                col("code", "BOM编码"), col("bomCategory", "BOM分类"), col("productCode", "母件编码"),
                col("productName", "母件名称"), col("spec", "规格型号"), col("unit", "单位"),
                col("netWeight", "净重"), col("grossWeight", "毛重"), col("qty", "母件数量"),
                col("versionNo", "版本号"), col("isCurrent", "当前版本"), col("auditStatus", "审核状态"),
                col("status", "启用状态"), col("updatedBy", "最后修改人"), col("updatedAt", "最后修改时间"), col("remark", "BOM备注")
            );
            case "operation-log-list" -> List.of(
                col("id", "日志ID"), col("operatedAt", "操作时间"), col("module", "模块"), col("action", "动作"),
                col("actorType", "主体类型"), col("actorUsername", "操作人账号"), col("actorDisplayName", "操作时姓名"),
                col("operator", "操作人"), col("accountSetId", "账套ID"), col("accountSetCode", "账套编码"),
                col("accountSetName", "账套名称"), col("targetType", "对象类型"), col("targetId", "对象ID"),
                col("targetNo", "业务单号"), col("status", "状态"), col("reason", "失败原因"),
                col("beforeState", "操作前状态"), col("afterState", "操作后状态")
            );
            case "role-list", "user-role-list" -> List.of(
                col("code", "角色编码"), col("name", "角色名称"), col("permissions", "权限码"), col("status", "状态")
            );
            // 销售单据（整单与明细）
            case "sales-quote-form-list" -> detail ? List.of(
                col("billNo", "单据编号"), col("currency", "币种"), col("customerCode", "客户编码"), col("partner", "客户名称"),
                col("customerMaterialCode", "客户料号"), col("customerOrderNo", "客户订单号"), col("billDate", "单据日期"),
                col("planDeliveryDate", "预计交期"), col("status", "审核状态"), col("lineNo", "行号"),
                col("productCode", "物料编码"), col("productName", "物料名称"), col("spec", "规格型号"), col("unit", "单位"),
                col("netWeight", "净重"), col("grossWeight", "毛重"), col("warehouse", "仓库"), col("qty", "数量"),
                col("unitPrice", "单价"), col("taxRate", "税率"), col("amount", "金额"), col("priceTaxTotal", "含税金额"),
                col("lineRemark", "行备注")
            ) : List.of(
                col("billNo", "单据编号"), col("currency", "币种"), col("customerCode", "客户编码"), col("customer", "客户名称"),
                col("billDate", "单据日期"), col("status", "状态"), col("validUntil", "报价有效期"), col("validStatus", "有效状态"),
                col("qty", "数量"), col("amount", "报价金额"), col("priceTaxTotal", "含税金额"),
                col("remark", "整单备注"), col("owner", "经办人")
            );
            case "sales-order-form-list" -> detail ? List.of(
                col("billNo", "单据编号"), col("customerPoNo", "客户订单号"), col("currency", "币种"), col("customerCode", "客户编码"), col("partner", "客户名称"),
                col("customerMaterialCode", "客户料号"), col("customerOrderNo", "原分录订单号"), col("billDate", "单据日期"),
                col("planDeliveryDate", "预计交期"), col("status", "审核状态"), col("lineNo", "行号"),
                col("productCode", "物料编码"), col("productName", "物料名称"), col("spec", "规格型号"), col("unit", "单位"),
                col("netWeight", "净重"), col("grossWeight", "毛重"), col("warehouse", "仓库"), col("qty", "数量"),
                col("shippedQty", "已出库数量"), col("remainingQty", "未出库数量"), col("unitPrice", "单价"),
                col("taxRate", "税率"), col("amount", "金额"), col("priceTaxTotal", "含税金额"),
                col("lineRemark", "行备注"), col("sourceBillNo", "源单号"), col("sourceLineNo", "源行号")
            ) : List.of(
                col("billNo", "单据编号"), col("customerPoNo", "客户订单号"), col("currency", "币种"), col("customerCode", "客户编码"), col("customer", "客户名称"),
                col("billDate", "单据日期"), col("status", "状态"), col("outStatus", "出库状态"), col("qty", "数量"),
                col("shippedQty", "已出库数量"), col("remainingQty", "未出库数量"), col("amount", "金额"),
                col("priceTaxTotal", "含税金额"), col("exchangeRate", "汇率"), col("baseAmount", "本位币含税金额"),
                col("remark", "整单备注"), col("owner", "经办人")
            );
            case "delivery-notice-form-list" -> detail ? List.of(
                col("billNo", "单据编号"), col("customerPoNo", "客户订单号"), col("currency", "币种"), col("customerCode", "客户编码"), col("partner", "客户名称"),
                col("customerMaterialCode", "客户料号"), col("customerOrderNo", "原分录订单号"), col("billDate", "单据日期"),
                col("planDeliveryDate", "预计交期"), col("status", "审核状态"), col("lineNo", "行号"),
                col("productCode", "物料编码"), col("productName", "物料名称"), col("spec", "规格型号"), col("unit", "单位"),
                col("netWeight", "净重"), col("grossWeight", "毛重"), col("warehouse", "仓库"), col("qty", "数量"),
                col("unitPrice", "单价"), col("taxRate", "税率"), col("amount", "金额"), col("priceTaxTotal", "含税金额"),
                col("lineRemark", "行备注"), col("sourceBillNo", "源单号"), col("sourceLineNo", "源行号")
            ) : List.of(
                col("billNo", "单据编号"), col("customerPoNo", "客户订单号"), col("currency", "币种"), col("packingStatus", "打包进度"), col("totalCartons", "总箱数"),
                col("pickingQty", "待拣打包中"), col("packedQty", "已打包待发"), col("releasedQty", "已释放"),
                col("cartonCount", "行箱数合计"), col("shippingMark", "唛头"), col("customerCode", "客户编码"),
                col("customer", "客户名称"), col("billDate", "单据日期"), col("planDeliveryDate", "预计交期"),
                col("status", "状态"), col("amount", "金额"), col("priceTaxTotal", "含税金额"),
                col("remark", "整单备注"), col("sourceBillNo", "源销售订单"), col("warehouse", "仓库")
            );
            case "sales-out-list", "sales-out-form-list" -> detail ? List.of(
                col("billNo", "单据编号"), col("customerPoNo", "客户订单号"), col("currency", "币种"), col("customerCode", "客户编码"), col("partner", "客户名称"),
                col("customerMaterialCode", "客户料号"), col("customerOrderNo", "原分录订单号"), col("billDate", "单据日期"),
                col("planDeliveryDate", "预计交期"), col("status", "审核状态"), col("lineNo", "行号"),
                col("productCode", "物料编码"), col("productName", "物料名称"), col("spec", "规格型号"), col("unit", "单位"),
                col("netWeight", "净重"), col("grossWeight", "毛重"), col("warehouse", "仓库"), col("qty", "数量"),
                col("unitPrice", "单价"), col("taxRate", "税率"), col("amount", "金额"), col("priceTaxTotal", "含税金额"),
                col("lineRemark", "行备注"), col("sourceBillNo", "源单号"), col("sourceLineNo", "源行号")
            ) : List.of(
                col("billNo", "单据编号"), col("customerPoNo", "客户订单号"), col("currency", "币种"), col("customerCode", "客户编码"), col("customer", "客户名称"),
                col("billDate", "单据日期"), col("status", "状态"), col("amount", "金额"), col("priceTaxTotal", "含税金额"),
                col("exchangeRate", "汇率"), col("baseAmount", "本位币含税金额"), col("remark", "整单备注"), col("warehouse", "仓库")
            );
            case "sales-return-form-list" -> detail ? List.of(
                col("billNo", "单据编号"), col("customerPoNo", "客户订单号"), col("currency", "币种"), col("customerCode", "客户编码"), col("partner", "客户名称"),
                col("billDate", "单据日期"), col("status", "审核状态"), col("lineNo", "行号"),
                col("sourceBillNo", "源销售出库单"), col("sourceLineNo", "源行号"), col("productCode", "物料编码"),
                col("productName", "物料名称"), col("spec", "规格型号"), col("unit", "单位"),
                col("netWeight", "净重"), col("grossWeight", "毛重"), col("warehouse", "原出库仓"),
                col("qty", "退货数量"), col("unitPrice", "单价"), col("taxRate", "税率"), col("taxAmount", "税额"),
                col("amount", "金额"), col("priceTaxTotal", "含税金额"), col("lineRemark", "行备注")
            ) : List.of(
                col("billNo", "单据编号"), col("customerPoNo", "客户订单号"), col("currency", "币种"), col("customerCode", "客户编码"), col("customer", "客户名称"),
                col("billDate", "单据日期"), col("status", "状态"), col("qty", "退货数量"), col("amount", "金额"),
                col("priceTaxTotal", "含税金额"), col("exchangeRate", "汇率"), col("baseAmount", "本位币含税金额"),
                col("sourceBillNo", "源销售出库单"), col("warehouse", "仓库"), col("remark", "整单备注"), col("owner", "经办人")
            );
            // 采购单据（整单与明细）
            case "purchase-requisition-list" -> List.of(
                col("billNo", "申请单号"), col("sourcePlanNo", "来源计划"), col("billDate", "单据日期"),
                col("lineCount", "分录数"), col("supplierCount", "供应商数"), col("missingSupplierCount", "缺供应商行"),
                col("totalQty", "申请数量"), col("plannedQty", "历史占用数量"), col("remainingQty", "待转订数量"), col("status", "状态")
            );
            case "purchase-order-form-list" -> detail ? List.of(
                col("billNo", "单据编号"), col("currency", "币种"), col("supplierCode", "供应商编码"), col("partner", "供应商名称"),
                col("billDate", "单据日期"), col("supplierMaterialCode", "供应商料号"), col("planDeliveryDate", "预计交期"),
                col("status", "审核状态"), col("lineNo", "行号"), col("productCode", "物料编码"), col("productName", "物料名称"),
                col("spec", "规格型号"), col("unit", "单位"), col("netWeight", "净重"), col("grossWeight", "毛重"),
                col("warehouse", "仓库"), col("qty", "数量"), col("receivedQty", "订单净已入库"), col("remainingQty", "待收"),
                col("overReceivedQty", "超收"), col("receivableWithTolerance", "含容差可收"),
                col("grossReceivedQty", "累计入库数量"), col("returnedQty", "已退货数量"), col("netReceivedQty", "实际净入库"),
                col("pendingReviewQty", "历史待复核退货"), col("unitPrice", "单价"), col("taxRate", "税率"),
                col("amount", "金额"), col("priceTaxTotal", "含税金额"), col("lineRemark", "行备注")
            ) : List.of(
                col("billNo", "单据编号"), col("currency", "币种"), col("supplierCode", "供应商编码"), col("supplier", "供应商名称"),
                col("billDate", "单据日期"), col("status", "状态"), col("inStatus", "入库状态"), col("qty", "数量"),
                col("receivedQty", "订单净已入库"), col("remainingQty", "待收"), col("overReceivedQty", "超收"),
                col("receivableWithTolerance", "含容差可收"), col("grossReceivedQty", "累计入库数量"),
                col("returnedQty", "已退货数量"), col("netReceivedQty", "实际净入库"), col("pendingReviewQty", "历史待复核退货"),
                col("amount", "金额"), col("priceTaxTotal", "含税金额"), col("owner", "经办人")
            );
            case "purchase-in-list", "purchase-in-form-list" -> detail ? List.of(
                col("billNo", "单据编号"), col("currency", "币种"), col("supplierCode", "供应商编码"), col("partner", "供应商名称"),
                col("billDate", "单据日期"), col("status", "审核状态"), col("lineNo", "行号"),
                col("productCode", "物料编码"), col("productName", "物料名称"), col("spec", "规格型号"), col("unit", "单位"),
                col("netWeight", "净重"), col("grossWeight", "毛重"), col("warehouse", "仓库"), col("qty", "入库数量"),
                col("unitPrice", "单价"), col("amount", "金额"), col("priceTaxTotal", "含税金额"),
                col("lineRemark", "行备注"), col("sourceBillNo", "源单号"), col("sourceLineNo", "源行号")
            ) : List.of(
                col("billNo", "单据编号"), col("currency", "币种"), col("supplierCode", "供应商编码"), col("supplier", "供应商名称"),
                col("billDate", "单据日期"), col("status", "状态"), col("qty", "入库数量"), col("amount", "金额"),
                col("priceTaxTotal", "含税金额"), col("warehouse", "仓库")
            );
            case "purchase-return-list", "purchase-return-form-list" -> detail ? List.of(
                col("billNo", "单据编号"), col("currency", "币种"), col("supplierCode", "供应商编码"), col("partner", "供应商名称"),
                col("billDate", "单据日期"), col("status", "审核状态"), col("lineNo", "行号"),
                col("productCode", "物料编码"), col("productName", "物料名称"), col("spec", "规格型号"), col("unit", "单位"),
                col("netWeight", "净重"), col("grossWeight", "毛重"), col("warehouse", "仓库"), col("qty", "退货数量"),
                col("unitPrice", "单价"), col("amount", "金额"), col("priceTaxTotal", "含税金额"),
                col("lineRemark", "行备注"), col("sourceBillNo", "源单号"), col("sourceLineNo", "源行号")
            ) : List.of(
                col("billNo", "单据编号"), col("currency", "币种"), col("supplierCode", "供应商编码"), col("supplier", "供应商名称"),
                col("billDate", "单据日期"), col("status", "状态"), col("qty", "退货数量"), col("amount", "金额"),
                col("priceTaxTotal", "含税金额"), col("sourceBillNo", "源采购入库单"), col("warehouse", "仓库"),
                col("remark", "整单备注"), col("owner", "经办人")
            );
            // 库存单据（整单与明细）
            case "other-in-list", "other-in-form-list" -> detail ? List.of(
                col("billNo", "单据编号"), col("billDate", "单据日期"), col("businessType", "业务类型"), col("status", "审核状态"),
                col("lineNo", "行号"), col("productCode", "物料编码"), col("productName", "物料名称"), col("spec", "规格型号"),
                col("unit", "单位"), col("netWeight", "净重"), col("grossWeight", "毛重"), col("warehouse", "仓库"),
                col("qty", "数量"), col("unitPrice", "单价"), col("amount", "金额"), col("lineRemark", "行备注")
            ) : List.of(
                col("billDate", "单据日期"), col("billNo", "单据编号"), col("businessType", "业务类型"), col("status", "审核状态"),
                col("department", "部门"), col("productCode", "物料编码"), col("productName", "物料名称"), col("spec", "规格型号"),
                col("warehouse", "仓库"), col("unit", "单位"), col("netWeight", "净重"), col("grossWeight", "毛重"),
                col("qty", "数量"), col("unitCost", "单位成本"), col("inCost", "入库成本")
            );
            case "other-out-list", "other-out-form-list" -> detail ? List.of(
                col("billNo", "单据编号"), col("billDate", "单据日期"), col("businessType", "业务类型"), col("status", "审核状态"),
                col("lineNo", "行号"), col("productCode", "物料编码"), col("productName", "物料名称"), col("spec", "规格型号"),
                col("unit", "单位"), col("netWeight", "净重"), col("grossWeight", "毛重"), col("warehouse", "仓库"),
                col("qty", "数量"), col("unitPrice", "单价"), col("amount", "金额"), col("lineRemark", "行备注")
            ) : List.of(
                col("billDate", "单据日期"), col("billNo", "单据编号"), col("businessType", "业务类型"), col("status", "审核状态"),
                col("department", "部门"), col("productCode", "物料编码"), col("productName", "物料名称"), col("spec", "规格型号"),
                col("warehouse", "仓库"), col("unit", "单位"), col("netWeight", "净重"), col("grossWeight", "毛重"),
                col("qty", "数量"), col("unitCost", "单位成本"), col("outCost", "出库成本")
            );
            case "stock-transfer-list", "stock-transfer-form-list" -> detail ? List.of(
                col("billNo", "单据编号"), col("billDate", "单据日期"), col("status", "审核状态"), col("lineNo", "行号"),
                col("productCode", "物料编码"), col("productName", "物料名称"), col("spec", "规格型号"), col("unit", "单位"),
                col("netWeight", "净重"), col("grossWeight", "毛重"), col("warehouse", "源仓库"), col("targetWarehouse", "目标仓库"),
                col("qty", "数量"), col("lineRemark", "行备注")
            ) : List.of(
                col("billDate", "单据日期"), col("billNo", "单据编号"), col("businessType", "业务类型"), col("status", "审核状态"),
                col("department", "部门"), col("productCode", "物料编码"), col("productName", "物料名称"), col("spec", "规格型号"),
                col("sourceWarehouse", "源仓库"), col("targetWarehouse", "目标仓库"), col("unit", "单位"),
                col("netWeight", "净重"), col("grossWeight", "毛重"), col("qty", "数量")
            );
            case "stock-count-list", "stock-count-form-list" -> detail ? List.of(
                col("billNo", "单据编号"), col("billDate", "单据日期"), col("status", "审核状态"), col("lineNo", "行号"),
                col("productCode", "物料编码"), col("productName", "物料名称"), col("spec", "规格型号"), col("unit", "单位"),
                col("netWeight", "净重"), col("grossWeight", "毛重"), col("warehouse", "仓库"), col("qty", "实盘数量"),
                col("lineRemark", "行备注")
            ) : List.of(
                col("billDate", "单据日期"), col("billNo", "单据编号"), col("businessType", "业务类型"), col("status", "审核状态"),
                col("department", "部门"), col("productCode", "物料编码"), col("productName", "物料名称"), col("warehouse", "仓库"),
                col("unit", "单位"), col("netWeight", "净重"), col("grossWeight", "毛重"),
                col("systemQty", "系统库存"), col("countedQty", "实盘数量"), col("diffQty", "差异")
            );
            case "stock-count-gain-list", "stock-count-gain-form-list" -> detail ? List.of(
                col("billNo", "单据编号"), col("billDate", "单据日期"), col("status", "审核状态"), col("lineNo", "行号"),
                col("productCode", "物料编码"), col("productName", "物料名称"), col("spec", "规格型号"), col("unit", "单位"),
                col("netWeight", "净重"), col("grossWeight", "毛重"), col("warehouse", "仓库"), col("qty", "盘盈数量"),
                col("amount", "金额"), col("lineRemark", "行备注")
            ) : List.of(
                col("billDate", "单据日期"), col("billNo", "单据编号"), col("sourceBillNo", "源盘点单"), col("status", "审核状态"),
                col("productCode", "物料编码"), col("productName", "物料名称"), col("warehouse", "仓库"), col("unit", "单位"),
                col("netWeight", "净重"), col("grossWeight", "毛重"), col("qty", "盘盈数量"), col("amount", "金额")
            );
            case "stock-count-loss-list", "stock-count-loss-form-list" -> detail ? List.of(
                col("billNo", "单据编号"), col("billDate", "单据日期"), col("status", "审核状态"), col("lineNo", "行号"),
                col("productCode", "物料编码"), col("productName", "物料名称"), col("spec", "规格型号"), col("unit", "单位"),
                col("netWeight", "净重"), col("grossWeight", "毛重"), col("warehouse", "仓库"), col("qty", "盘亏数量"),
                col("amount", "金额"), col("lineRemark", "行备注")
            ) : List.of(
                col("billDate", "单据日期"), col("billNo", "单据编号"), col("sourceBillNo", "源盘点单"), col("status", "审核状态"),
                col("productCode", "物料编码"), col("productName", "物料名称"), col("warehouse", "仓库"), col("unit", "单位"),
                col("netWeight", "净重"), col("grossWeight", "毛重"), col("qty", "盘亏数量"), col("amount", "金额")
            );
            // 生产单据（整单与明细）
            case "production-plan-list" -> List.of(
                col("billNo", "计划单号"), col("lineCount", "型号数"), col("bomCode", "BOM"), col("bomVersionNo", "BOM版本"),
                col("productCode", "物料编码"), col("productName", "物料名称"), col("currentProductName", "物料现名参考"),
                col("unit", "单位"), col("netWeight", "净重"), col("grossWeight", "毛重"),
                col("warehouse", "完工仓库"), col("currentWarehouseName", "仓库现名参考"),
                col("departmentCode", "生产部门编码"), col("departmentName", "部门"), col("currentDepartmentName", "部门现名参考"),
                col("qty", "计划总数"), col("planDeliveryDate", "交期"), col("inProgressQty", "在制未完工"),
                col("assignedQty", "已分解数"), col("remainingQty", "未分解数"), col("sourceType", "计划来源"),
                col("status", "状态"), col("ownerName", "经办人"), col("auditorName", "审核人")
            );
            case "production-task-list", "production-task-form-list" -> List.of(
                col("billNo", "任务单号"), col("planNo", "来源计划"), col("sourceKindLabel", "任务来源"),
                col("sourceLevel", "BOM层级"), col("parentTaskNo", "上级任务"), col("bomCode", "BOM"),
                col("productCode", "物料编码"), col("productName", "物料名称"), col("currentProductName", "物料现名参考"),
                col("spec", "规格型号"), col("unit", "单位"), col("netWeight", "净重"), col("grossWeight", "毛重"),
                col("warehouse", "完工仓库"), col("currentWarehouseName", "仓库现名参考"),
                col("departmentName", "部门"), col("currentDepartmentName", "部门现名参考"),
                col("qty", "计划数"), col("issuedQty", "已领套数"), col("completedQty", "完工数"),
                col("status", "领料状态"), col("auditStatus", "审核状态"), col("closeStatusLabel", "关闭状态"),
                col("frozenStatusLabel", "冻结状态"), col("ownerName", "经办人"), col("auditorName", "审核人")
            );
            case "material-issue-list", "material-issue-form-list" -> detail ? List.of(
                col("billNo", "单据编号"), col("partner", "生产任务单号"), col("billDate", "单据日期"), col("status", "审核状态"),
                col("lineNo", "行号"), col("productCode", "物料编码"), col("productName", "物料名称"),
                col("currentProductName", "物料现名参考"), col("spec", "规格型号"), col("unit", "单位"),
                col("netWeight", "净重"), col("grossWeight", "毛重"), col("warehouse", "仓库"),
                col("currentWarehouseName", "仓库现名参考"), col("qty", "数量"), col("unitPrice", "单价"), col("amount", "金额"),
                col("heatLotNo", "炉批号"), col("ownerName", "经办人"), col("auditorName", "审核人"), col("lineRemark", "行备注")
            ) : List.of(
                col("billNo", "单据编号"), col("sourceOrderNo", "生产任务单"), col("billDate", "日期"), col("status", "状态"),
                col("amount", "金额"), col("warehouse", "仓库"), col("currentWarehouseName", "仓库现名参考"),
                col("workshopName", "车间"), col("currentWorkshopName", "车间现名参考"), col("heatLotNo", "炉批号"),
                col("ownerName", "经办人"), col("auditorName", "审核人")
            );
            case "material-return-form-list" -> detail ? List.of(
                col("billNo", "退料单号"), col("billDate", "日期"), col("sourceOrderNo", "来源领料单"), col("taskNo", "生产任务单"),
                col("lineNo", "行号"), col("productCode", "物料编码"), col("productName", "物料名称"),
                col("currentProductName", "物料现名参考"), col("spec", "规格型号"), col("unit", "单位"),
                col("warehouse", "原领料仓库"), col("currentWarehouseName", "仓库现名参考"),
                col("qty", "退料数量"), col("status", "状态"), col("ownerName", "经办人"), col("auditorName", "审核人"),
                col("lineRemark", "行备注")
            ) : List.of(
                col("billNo", "退料单号"), col("billDate", "日期"), col("sourceOrderNo", "来源领料单"), col("taskNo", "生产任务单"),
                col("productCode", "物料编码"), col("productName", "物料名称"), col("currentProductName", "物料现名参考"),
                col("spec", "规格型号"), col("warehouse", "原领料仓库"), col("warehouseName", "仓库名称"),
                col("currentWarehouseName", "仓库现名参考"), col("workshopName", "车间"), col("currentWorkshopName", "车间现名参考"),
                col("qty", "退料数量"), col("status", "状态"), col("ownerName", "经办人"), col("auditorName", "审核人")
            );
            case "material-scrap-form-list" -> detail ? List.of(
                col("billNo", "报废单号"), col("billDate", "单据日期"), col("sourceIssueNo", "来源生产领料单"),
                col("workshopCode", "车间编码"), col("workshopName", "生产车间"), col("currentWorkshopName", "车间现名参考"),
                col("status", "状态"), col("lineNo", "行号"), col("productCode", "物料编码"), col("productName", "物料名称"),
                col("currentProductName", "物料现名参考"), col("spec", "规格型号"), col("unit", "单位"),
                col("sourceWarehouseCode", "来源领料仓"), col("sourceWarehouseName", "来源仓名称"),
                col("currentWarehouseName", "仓库现名参考"), col("issueQty", "领料数量"), col("availableScrapQty", "可报废数量"),
                col("scrapQty", "报废数量"), col("scrapReason", "报废原因"), col("reissueQty", "报废重发数量"),
                col("isStockIn", "是否入库"), col("targetWarehouseCode", "目标报废仓"), col("targetWarehouseName", "目标仓名称"),
                col("currentTargetWarehouseName", "目标仓现名参考"), col("stockInStatus", "报废入库状态"),
                col("ownerName", "经办人"), col("auditorName", "审核人")
            ) : List.of(
                col("billNo", "报废单号"), col("billDate", "单据日期"), col("sourceIssueNo", "来源生产领料单"),
                col("workshopCode", "车间编码"), col("workshopName", "生产车间"), col("currentWorkshopName", "车间现名参考"),
                col("productCode", "物料编码"), col("productName", "物料名称"), col("currentProductName", "物料现名参考"),
                col("spec", "规格型号"), col("scrapQty", "报废数量"), col("reissueQty", "报废重发数量"),
                col("stockInStatus", "报废入库状态"), col("status", "状态"), col("ownerName", "经办人"), col("auditorName", "审核人")
            );
            case "product-in-list", "product-in-form-list" -> detail ? List.of(
                col("billNo", "单据编号"), col("partner", "生产任务单号"), col("billDate", "单据日期"), col("status", "审核状态"),
                col("lineNo", "行号"), col("productCode", "物料编码"), col("productName", "物料名称"),
                col("currentProductName", "物料现名参考"), col("spec", "规格型号"), col("unit", "单位"),
                col("netWeight", "净重"), col("grossWeight", "毛重"), col("warehouse", "仓库"),
                col("currentWarehouseName", "仓库现名参考"), col("qty", "数量"), col("unitPrice", "单价"), col("amount", "金额"),
                col("moldNo", "模具号"), col("ownerName", "经办人"), col("auditorName", "审核人"), col("lineRemark", "行备注")
            ) : List.of(
                col("billNo", "单据编号"), col("sourceOrderNo", "生产任务单"), col("billDate", "日期"), col("status", "状态"),
                col("amount", "金额"), col("warehouse", "仓库"), col("currentWarehouseName", "仓库现名参考"),
                col("workshopName", "车间"), col("currentWorkshopName", "车间现名参考"), col("moldNo", "模具号"),
                col("ownerName", "经办人"), col("auditorName", "审核人")
            );
            // 委外 5 单
            case "outsourcing-work-order-list" -> List.of(
                col("billNo", "单据编号"), col("sourceBillNo", "源产品入库单"), col("supplierCode", "供应商编码"),
                col("supplierName", "供应商名称"), col("productCode", "母件物料编码"), col("productName", "母件物料名称"),
                col("spec", "规格型号"), col("bomCode", "BOM"), col("bomVersion", "BOM版本"), col("unit", "单位"),
                col("qty", "委外数量"), col("issuedQty", "子件已发/计划"), col("receivedQty", "已入库数"),
                col("planDeliveryDate", "预计交期"), col("status", "状态")
            );
            case "outsourcing-issue-list" -> List.of(
                col("billNo", "单据编号"), col("sourceOrderNo", "委外加工单"), col("supplierName", "供应商名称"),
                col("productCode", "子件物料编码"), col("productName", "子件物料名称"), col("spec", "规格型号"),
                col("warehouse", "发料仓库"), col("unit", "单位"), col("qty", "发料数量"), col("status", "状态")
            );
            case "outsourcing-receipt-list" -> List.of(
                col("billNo", "单据编号"), col("sourceOrderNo", "委外加工单"), col("supplierName", "供应商名称"),
                col("productCode", "母件物料编码"), col("productName", "母件物料名称"), col("spec", "规格型号"),
                col("warehouse", "入库仓库"), col("unit", "单位"), col("qty", "入库数量"), col("status", "状态")
            );
            case "outsourcing-return-list" -> List.of(
                col("billNo", "单据编号"), col("sourceOrderNo", "委外入库单"), col("supplierName", "供应商名称"),
                col("productCode", "母件物料编码"), col("productName", "母件物料名称"), col("spec", "规格型号"),
                col("warehouse", "退货仓库"), col("unit", "单位"), col("qty", "退货数量"), col("status", "状态")
            );
            case "outsourcing-scrap-list" -> List.of(
                col("billNo", "单据编号"), col("sourceOrderNo", "委外入库单"), col("supplierName", "供应商名称"),
                col("productCode", "母件物料编码"), col("productName", "母件物料名称"), col("spec", "规格型号"),
                col("warehouse", "报废仓库"), col("unit", "单位"), col("qty", "报废数量"), col("status", "状态")
            );
            default -> List.of();
        };
    }

    private static String fallbackChineseTitle(String field) {
        return switch (field) {
            case "billNo" -> "单据编号";
            case "billDate" -> "单据日期";
            case "code" -> "编码";
            case "name" -> "名称";
            case "spec" -> "规格型号";
            case "unit" -> "单位";
            case "qty" -> "数量";
            case "amount" -> "金额";
            case "priceTaxTotal" -> "含税金额";
            case "status" -> "状态";
            case "auditStatus" -> "审核状态";
            case "warehouse" -> "仓库";
            case "remark" -> "备注";
            case "updatedAt" -> "更新时间";
            default -> field;
        };
    }
}
