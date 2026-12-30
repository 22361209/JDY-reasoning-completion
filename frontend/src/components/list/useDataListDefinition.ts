import { stockInStatusLabel, planSources, labelFor, auditLabel } from "./displayLabels";
const tradeLists=new Set(["sales-order-form-list","sales-quote-form-list","sales-out-list","sales-out-form-list","delivery-notice-form-list","sales-return-form-list",
  "purchase-requisition-list","purchase-order-form-list","purchase-in-list","purchase-in-form-list","purchase-return-form-list"]);
const currencyColumn=():ListColumn=>({field:"currency",title:"币种",width:92,visible:true});

import { computed } from "vue";
import type { ColumnWidth } from "../table/columnWidths";
import { getBillDefinitionByListKey } from "../../modules/metadata/registry";
import { masterDataDefinitions } from "../../modules/master-data/registry";

export interface ListColumn extends ColumnWidth {
  display?: (value:unknown, row?:Record<string,unknown>) => string;
  field: string;
  title: string;
  minWidth?: number;
  fixed?: "" | "left" | "right";
  locked?: boolean;
  reorderable?: boolean;
  align?: "left" | "center" | "right";
  visible: boolean;
}

const combinedStatusLists = new Set(["purchase-order-form-list", "purchase-requisition-list",
  "sales-order-form-list", "sales-return-form-list", "delivery-notice-form-list"]);

// Prevent saved 100px preferences from clipping the independent close/freeze flags.
export function listColumnDefaults(listKey: string, column: ListColumn) {
  const minimum = column.field === "status" && combinedStatusLists.has(listKey) ? 252 :
    column.field === "closeStatusLabel" ? 132 : 0;
  const width = Math.max(column.width ?? column.minWidth ?? 120, minimum);
  return minimum ? { ...column, width, minWidth: Math.max(column.minWidth ?? 0, minimum), defaultWidth: width }
    : { ...column, defaultWidth: width };
}

export interface ListDefinition {
  title: string;
  subtitle: string;
  keywordPlaceholder: string;
  statuses: string[];
  columns: ListColumn[];
  searchFields: string[];
  dateField: string;
  supportsQuickDateFilter: boolean;
  defaultDateRange?: "" | "currentMonth" | "previousMonth" | "currentQuarter" | "currentYear" | "previousYear";
  lifecycleColumns: string[];
}

type RawListDefinition = Omit<ListDefinition, "searchFields" | "dateField" | "supportsQuickDateFilter" | "lifecycleColumns"> & Partial<Pick<ListDefinition, "searchFields" | "dateField" | "supportsQuickDateFilter" | "lifecycleColumns">>;

export type OpenableDocumentType = "salesQuote" | "salesOrder" | "deliveryNotice" | "salesOut" | "salesReturn" | "purchaseOrder" | "purchaseIn" | "purchaseReturn" | "materialIssue" | "materialReturn" | "materialScrap" | "productIn" | "otherStockIn" | "otherStockOut" | "stockTransfer" | "stockCount" | "stockCountGain" | "stockCountLoss";

const voidableDocumentListKeys = new Set([
  "sales-quote-form-list",
  "sales-order-form-list",
  "delivery-notice-form-list",
  "sales-out-list",
  "sales-out-form-list",
  "sales-return-form-list",
  "purchase-order-form-list",
  "purchase-in-list",
  "purchase-in-form-list",
  "purchase-return-form-list",
  "production-task-form-list",
  "material-issue-form-list",
  "material-return-form-list",
  "material-scrap-form-list",
  "product-in-form-list",
  "other-in-form-list",
  "other-out-form-list",
  "stock-transfer-form-list",
  "stock-count-form-list",
  "stock-count-gain-form-list",
  "stock-count-loss-form-list"
]);

const masterListDefinitions = Object.fromEntries(
  Object.entries(masterDataDefinitions).map(([listKey, masterDefinition]) => [
    listKey,
    {
      title: masterDefinition.title,
      subtitle: "",
      keywordPlaceholder: masterDefinition.keywordPlaceholder,
      statuses: masterDefinition.statuses,
      columns: masterDefinition.listColumns.map((column) => ({ ...column })),
      searchFields: searchFieldsFromPlaceholder(masterDefinition.keywordPlaceholder, masterDefinition.listColumns.map((column) => column.field)),
      dateField: "updatedAt",
      supportsQuickDateFilter: false,
      lifecycleColumns: ["status", "auditStatus"]
    }
  ])
) as Record<string, ListDefinition>;
const rawDefinitions: Record<string, RawListDefinition> = {
  ...masterListDefinitions,
  "sales-order-form-list": {
    title: "销售订单列表",
    subtitle: "",
    keywordPlaceholder: "单据编号、客户、商品",
    statuses: ["草稿", "已审核", "已反审核", "已作废"],
    columns: [
      { field: "billNo", title: "单据编号", width: 150, fixed: "left", visible: true },
      { field: "customerCode", title: "客户编码", width: 120, visible: true },
      { field: "customer", title: "客户名称", width: 200, visible: true },
      { field: "billDate", title: "单据日期", width: 130, visible: true },
      { field: "status", title: "状态", width: 100, visible: true },
      { field: "outStatus", title: "出库状态", width: 110, visible: true },
      { field: "qty", title: "数量", width: 110, align: "right", visible: true },
      { field: "shippedQty", title: "已出库数量", width: 120, align: "right", visible: true },
      { field: "remainingQty", title: "未出库数量", width: 120, align: "right", visible: true },
      { field: "amount", title: "金额", width: 120, align: "right", visible: true },
      { field: "priceTaxTotal", title: "含税金额", width: 120, align: "right", visible: true },
      { field: "remark", title: "整单备注", width: 180, visible: true },
      { field: "owner", title: "经办人", width: 120, visible: true }
    ]
  },
  "sales-quote-form-list": {
    title: "销售报价单列表",
    subtitle: "",
    keywordPlaceholder: "单据编号、客户、商品",
    statuses: ["草稿", "已审核", "已反审核", "已作废"],
    columns: [
      { field: "billNo", title: "单据编号", width: 150, fixed: "left", visible: true },
      { field: "customerCode", title: "客户编码", width: 120, visible: true },
      { field: "customer", title: "客户名称", width: 200, visible: true },
      { field: "billDate", title: "单据日期", width: 130, visible: true },
      { field: "status", title: "状态", width: 100, visible: true },
      { field: "validUntil", title: "报价有效期", width: 130, visible: true },
      { field: "validStatus", title: "有效状态", width: 110, visible: true },
      { field: "amount", title: "报价金额", width: 120, align: "right", visible: true },
      { field: "priceTaxTotal", title: "含税金额", width: 120, align: "right", visible: true },
      { field: "remark", title: "整单备注", width: 180, visible: true },
      { field: "owner", title: "经办人", width: 120, visible: true }
    ]
  },
  "purchase-order-form-list": {
    title: "采购订单列表",
    subtitle: "",
    keywordPlaceholder: "单据编号、供应商、商品",
    statuses: ["草稿", "已审核", "已反审核", "已作废"],
    columns: [
      { field: "billNo", title: "单据编号", width: 150, fixed: "left", visible: true },
      { field: "supplierCode", title: "供应商编码", width: 130, visible: true },
      { field: "supplier", title: "供应商名称", width: 220, visible: true },
      { field: "billDate", title: "单据日期", width: 130, visible: true },
      { field: "status", title: "状态", width: 100, visible: true },
      { field: "inStatus", title: "入库状态", width: 110, visible: true },
      { field: "qty", title: "数量", width: 110, align: "right", visible: true },
      { field: "receivedQty", title: "订单净已入库", width: 120, align: "right", visible: true },
      { field: "remainingQty", title: "待收", width: 120, align: "right", visible: true },
      { field: "overReceivedQty", title: "超收", width: 120, align: "right", visible: true },
      { field: "receivableWithTolerance", title: "含容差可收", width: 130, align: "right", visible: true },
      { field: "grossReceivedQty", title: "累计入库数量", width: 130, align: "right", visible: false },
      { field: "returnedQty", title: "已退货数量", width: 120, align: "right", visible: false },
      { field: "netReceivedQty", title: "实际净入库", width: 130, align: "right", visible: false },
      { field: "pendingReviewQty", title: "历史待复核退货", width: 150, align: "right", visible: true },
      { field: "amount", title: "金额", width: 120, align: "right", visible: true },
      { field: "priceTaxTotal", title: "含税金额", width: 120, align: "right", visible: true },
      { field: "owner", title: "经办人", width: 120, visible: true }
    ]
  },
  "purchase-requisition-list": {
    title: "采购申请单列表",
    subtitle: "",
    keywordPlaceholder: "申请单号、生产计划、供应商",
    statuses: ["草稿", "已审核"],
    columns: [
      { field: "billNo", title: "申请单号", width: 150, fixed: "left", visible: true },
      { field: "sourcePlanNo", title: "来源计划", width: 160, visible: true },
      { field: "billDate", title: "单据日期", width: 130, visible: true },
      { field: "lineCount", title: "分录数", width: 90, align: "right", visible: true },
      { field: "supplierCount", title: "供应商数", width: 100, align: "right", visible: true },
      { field: "missingSupplierCount", title: "缺供应商行", width: 110, align: "right", visible: true },
      { field: "totalQty", title: "申请数量", width: 110, align: "right", visible: true },
      { field: "plannedQty", title: "历史占用数量", width: 120, align: "right", visible: true },
      { field: "remainingQty", title: "待转订数量", width: 120, align: "right", visible: true },
      { field: "status", title: "状态", width: 100, visible: true }
    ]
  },
  "purchase-return-form-list": {
    title: "采购退货单",
    subtitle: "",
    keywordPlaceholder: "单据编号、供应商、仓库",
    statuses: ["草稿", "已审核", "已反审核", "已作废"],
    columns: [
      { field: "billNo", title: "单据编号", width: 150, fixed: "left", visible: true },
      { field: "supplierCode", title: "供应商编码", width: 130, visible: true },
      { field: "supplier", title: "供应商名称", width: 220, visible: true },
      { field: "billDate", title: "单据日期", width: 130, visible: true },
      { field: "status", title: "状态", width: 100, visible: true },
      { field: "qty", title: "退货数量", width: 110, align: "right", visible: true },
      { field: "amount", title: "金额", width: 120, align: "right", visible: true },
      { field: "priceTaxTotal", title: "含税金额", width: 120, align: "right", visible: true },
      { field: "sourceBillNo", title: "源采购入库单", width: 170, visible: true },
      { field: "warehouse", title: "仓库", width: 140, visible: true },
      { field: "remark", title: "整单备注", width: 180, visible: true },
      { field: "owner", title: "经办人", width: 120, visible: true }
    ]
  },
  "purchase-in-list": {
    title: "采购入库单",
    subtitle: "",
    keywordPlaceholder: "单据编号、供应商、仓库",
    statuses: ["草稿", "已审核", "已反审核", "已作废"],
    columns: [
      { field: "billNo", title: "单据编号", width: 150, fixed: "left", visible: true },
      { field: "supplierCode", title: "供应商编码", width: 130, visible: true },
      { field: "supplier", title: "供应商名称", width: 220, visible: true },
      { field: "billDate", title: "单据日期", width: 130, visible: true },
      { field: "status", title: "状态", width: 100, visible: true },
      { field: "qty", title: "入库数量", width: 110, align: "right", visible: true },
      { field: "amount", title: "金额", width: 120, align: "right", visible: true },
      { field: "priceTaxTotal", title: "含税金额", width: 120, align: "right", visible: true },
      { field: "warehouse", title: "仓库", width: 140, visible: true }
    ]
  },
  "purchase-in-form-list": {
    title: "采购入库单",
    subtitle: "",
    keywordPlaceholder: "单据编号、供应商、仓库",
    statuses: ["草稿", "已审核", "已反审核", "已作废"],
    columns: [
      { field: "billNo", title: "单据编号", width: 150, fixed: "left", visible: true },
      { field: "supplierCode", title: "供应商编码", width: 130, visible: true },
      { field: "supplier", title: "供应商名称", width: 220, visible: true },
      { field: "billDate", title: "单据日期", width: 130, visible: true },
      { field: "status", title: "状态", width: 100, visible: true },
      { field: "qty", title: "入库数量", width: 110, align: "right", visible: true },
      { field: "amount", title: "金额", width: 120, align: "right", visible: true },
      { field: "priceTaxTotal", title: "含税金额", width: 120, align: "right", visible: true },
      { field: "warehouse", title: "仓库", width: 140, visible: true }
    ]
  },
  "purchase-order-tracking": {
    title: "采购订单执行跟踪", subtitle: "", keywordPlaceholder: "订单号、请购号、物料",
    statuses: ["全部"],
    columns: [
      { field: "billNo", title: "订单号", width: 132, visible: true },
      { field: "lineNo", title: "行号", width: 132, visible: true },
      { field: "status", title: "执行态", width: 132, visible: true },
      { field: "remainingQty", title: "待收", width: 102, visible: true, align: "right" },
      { field: "overReceivedQty", title: "超收", width: 100, visible: true, align: "right" },
      { field: "receivableWithTolerance", title: "含容差可收", width: 132, visible: true },
      { field: "overdue", title: "逾期", width: 132, visible: true },
      { field: "warning", title: "异常提示", width: 132, visible: true },
      { field: "billDate", title: "下单日期", width: 132, visible: true },
      { field: "planDeliveryDate", title: "预计交期", width: 132, visible: true },
      { field: "supplierCode", title: "供应商编码", width: 132, visible: true },
      { field: "supplier", title: "供应商名称", width: 132, visible: true },
      { field: "productCode", title: "物料编码", width: 132, visible: true },
      { field: "productName", title: "物料名称", width: 132, visible: true },
      { field: "spec", title: "规格", width: 132, visible: true },
      { field: "partnerMaterialCode", title: "供应商料号", width: 132, visible: true },
      { field: "partnerMaterialName", title: "供应商品名", width: 132, visible: true },
      { field: "unit", title: "单位", width: 132, visible: true },
      { field: "orderQty", title: "订购量", width: 132, visible: true, align: "right" },
      { field: "grossReceivedQty", title: "已收含红冲", width: 132, visible: true, align: "right" },
      { field: "returnedQty", title: "退货量", width: 132, visible: true, align: "right" },
      { field: "creditedQty", title: "补货信用", width: 132, visible: true, align: "right" },
      { field: "pendingReviewQty", title: "待补货复核", width: 132, visible: true, align: "right" },
      { field: "netReceivedQty", title: "净已收", width: 132, visible: true, align: "right" },
      { field: "effectiveQty", title: "有效已占", width: 132, visible: true, align: "right" },
      { field: "differenceQty", title: "理论差额", width: 132, visible: true, align: "right" },
      { field: "warehouseCode", title: "仓库编码", width: 132, visible: true },
      { field: "warehouse", title: "仓库名称", width: 132, visible: true },
      { field: "sourceBillNo", title: "请购号", width: 132, visible: true },
      { field: "sourceLineNo", title: "请购行号", width: 132, visible: true },
      { field: "sourcePlanNo", title: "历史计划号", width: 132, visible: true },
      { field: "closeStatus", title: "订单关闭", width: 132, visible: true },
      { field: "lineCloseStatus", title: "行关闭", width: 132, visible: true },
      { field: "frozenStatus", title: "订单冻结", width: 132, visible: true },
      { field: "lineFrozenStatus", title: "行冻结", width: 132, visible: true },
      { field: "allClosed", title: "全行关闭", width: 132, visible: true },
      { field: "currency", title: "币种", width: 132, visible: true },
      { field: "exchangeRate", title: "汇率", width: 132, visible: true, align: "right" },
      { field: "originalUnitPrice", title: "原始录入价", width: 132, visible: true, align: "right" },
      { field: "taxIncluded", title: "含税录入", width: 132, visible: true },
      { field: "unitPrice", title: "单价", width: 132, visible: true, align: "right" },
      { field: "taxInclusiveUnitPrice", title: "含税单价", width: 132, visible: true, align: "right" },
      { field: "taxRate", title: "税率", width: 132, visible: true, align: "right" },
      { field: "amount", title: "金额", width: 132, visible: true, align: "right" },
      { field: "taxAmount", title: "税额", width: 132, visible: true, align: "right" },
      { field: "priceTaxTotal", title: "含税金额", width: 132, visible: true, align: "right" },
      { field: "baseNetAmount", title: "本位币净额", width: 132, visible: true, align: "right" },
      { field: "baseAmount", title: "本位币含税参考", width: 132, visible: true, align: "right" },
      { field: "matched", title: "行数", width: 132, visible: true },
      { field: "orders", title: "单数", width: 132, visible: true },
      { field: "missingFxCount", title: "缺率行数", width: 132, visible: true },
      { field: "missingFxOrders", title: "缺率单数", width: 132, visible: true }
    ]
  },
  "purchase-summary-report": {
    title: "采购汇总表",
    subtitle: "",
    keywordPlaceholder: "供应商、物料编码、物料名称",
    statuses: ["全部"],
    columns: [
      { field: "supplierCode", title: "供应商编码", width: 130, fixed: "left", visible: true },
      { field: "supplier", title: "供应商名称", width: 156, visible: true },
      { field: "productCode", title: "物料编码", width: 124, visible: true },
      { field: "productName", title: "物料名称", width: 152, visible: true },
      { field: "spec", title: "规格型号", width: 150, visible: true },
      { field: "currency", title: "币种", width: 92, visible: true },
      { field: "exchangeRates", title: "汇率", width: 168, visible: true },
      { field: "partnerMaterialCode", title: "供应商料号", width: 168, visible: true },
      { field: "partnerMaterialName", title: "供应商品名", width: 168, visible: true },
      { field: "knownBaseOrderAmount", title: "已知本位币订单含税金额", width: 210, visible: true, align: "right" },
      { field: "knownBaseNetPurchaseAmount", title: "已知本位币净采购含税金额", width: 210, visible: true, align: "right" },
      { field: "missingFxCount", title: "缺汇率行数", width: 168, visible: true },
      { field: "unit", title: "单位", width: 110, minWidth: 104, visible: true },
      { field: "netWeight", title: "净重", width: 90, align: "right", visible: false },
      { field: "grossWeight", title: "毛重", width: 90, align: "right", visible: false },
      { field: "orderQty", title: "订单数量", width: 110, align: "right", visible: true },
      { field: "inQty", title: "入库数量", width: 110, align: "right", visible: true },
      { field: "returnQty", title: "退货数量", width: 110, align: "right", visible: true },
      { field: "remainingQty", title: "待收", width: 120, align: "right", visible: true },
      { field: "overReceivedQty", title: "超收", width: 120, align: "right", visible: true },
      { field: "receivableWithTolerance", title: "含容差可收", width: 130, align: "right", visible: true },
      { field: "pendingReviewQty", title: "历史待复核退货", width: 150, align: "right", visible: true },
      { field: "orderAmount", title: "订单金额", width: 120, align: "right", visible: true },
      { field: "inAmount", title: "入库金额", width: 120, align: "right", visible: true },
      { field: "returnAmount", title: "退货金额", width: 120, align: "right", visible: true },
      { field: "netPurchaseAmount", title: "净采购含税金额", width: 150, align: "right", visible: true }
    ]
  },
  "delivery-notice-form-list": {
    title: "发货通知单",
    subtitle: "",
    keywordPlaceholder: "单据编号、客户、仓库",
    statuses: ["草稿", "已审核", "已反审核", "已作废"],
    columns: [
      { field: "billNo", title: "单据编号", width: 150, fixed: "left", visible: true },
      { field: "packingStatus", title: "打包进度", width: 160, visible: true },
      { field: "totalCartons", title: "总箱数", width: 84, visible: true },
      { field: "pickingQty", title: "待拣打包中", width: 106, visible: true, align: "right" },
      { field: "packedQty", title: "已打包待发", width: 106, visible: true, align: "right" },
      { field: "releasedQty", title: "已释放", width: 88, visible: true, align: "right" },
      { field: "cartonCount", title: "行箱数合计", width: 106, visible: true },
      { field: "shippingMark", title: "唛头", width: 150, visible: true },
      { field: "customerCode", title: "客户编码", width: 120, visible: true },
      { field: "customer", title: "客户名称", width: 200, visible: true },
      { field: "billDate", title: "单据日期", width: 130, visible: true },
      { field: "status", title: "状态", width: 100, visible: true },
      { field: "amount", title: "金额", width: 120, align: "right", visible: true },
      { field: "priceTaxTotal", title: "含税金额", width: 120, align: "right", visible: true },
      { field: "remark", title: "整单备注", width: 180, visible: true },
      { field: "sourceBillNo", title: "源销售订单", width: 160, visible: true },
      { field: "warehouse", title: "仓库", width: 140, visible: true }
    ]
  },
  "sales-out-list": {
    title: "销售出库单",
    subtitle: "",
    keywordPlaceholder: "单据编号、客户、仓库",
    statuses: ["草稿", "已审核", "已反审核", "已红冲", "已作废"],
    columns: [
      { field: "billNo", title: "单据编号", width: 150, fixed: "left", visible: true },
      { field: "customerCode", title: "客户编码", width: 120, visible: true },
      { field: "customer", title: "客户名称", width: 200, visible: true },
      { field: "billDate", title: "单据日期", width: 130, visible: true },
      { field: "status", title: "状态", width: 100, visible: true },
      { field: "amount", title: "金额", width: 120, align: "right", visible: true },
      { field: "priceTaxTotal", title: "含税金额", width: 120, align: "right", visible: true },
      { field: "remark", title: "整单备注", width: 180, visible: true },
      { field: "warehouse", title: "仓库", width: 140, visible: true }
    ]
  },
  "sales-out-form-list": {
    title: "销售出库单",
    subtitle: "",
    keywordPlaceholder: "单据编号、客户、仓库",
    statuses: ["草稿", "已审核", "已反审核", "已红冲"],
    columns: [
      { field: "billNo", title: "单据编号", width: 150, fixed: "left", visible: true },
      { field: "customerCode", title: "客户编码", width: 120, visible: true },
      { field: "customer", title: "客户名称", width: 200, visible: true },
      { field: "billDate", title: "单据日期", width: 130, visible: true },
      { field: "status", title: "状态", width: 100, visible: true },
      { field: "amount", title: "金额", width: 120, align: "right", visible: true },
      { field: "priceTaxTotal", title: "含税金额", width: 120, align: "right", visible: true },
      { field: "remark", title: "整单备注", width: 180, visible: true },
      { field: "warehouse", title: "仓库", width: 140, visible: true }
    ]
  },
  "sales-return-form-list": {
    title: "销售退货单",
    subtitle: "",
    keywordPlaceholder: "单据编号、客户、销售出库单、物料",
    statuses: ["草稿", "已审核", "已反审核", "已作废"],
    columns: [
      { field: "billNo", title: "单据编号", width: 150, fixed: "left", visible: true },
      { field: "customerCode", title: "客户编码", width: 120, visible: true },
      { field: "customer", title: "客户名称", width: 200, visible: true },
      { field: "billDate", title: "单据日期", width: 130, visible: true },
      { field: "status", title: "状态", width: 100, visible: true },
      { field: "currency", title: "币种", width: 80, visible: true },
      { field: "qty", title: "退货数量", width: 110, align: "right", visible: true },
      { field: "amount", title: "金额", width: 120, align: "right", visible: true },
      { field: "priceTaxTotal", title: "含税金额", width: 120, align: "right", visible: true },
      { field: "sourceBillNo", title: "源销售出库单", width: 170, visible: true },
      { field: "remark", title: "整单备注", width: 180, visible: true },
      { field: "owner", title: "经办人", width: 120, visible: true }
    ]
  },
  "inventory-query-list": {
    title: "库存查询",
    subtitle: "",
    keywordPlaceholder: "物料编码、物料名称、仓库",
    statuses: ["正常", "低库存"],
    columns: [
      { field: "code", title: "物料编码", width: 120, fixed: "left", visible: true },
      { field: "name", title: "物料名称", width: 132, visible: true },
      { field: "spec", title: "规格型号", width: 120, visible: true },
      { field: "unit", title: "单位", width: 90, visible: true },
      { field: "netWeight", title: "净重", width: 90, align: "right", visible: false },
      { field: "grossWeight", title: "毛重", width: 90, align: "right", visible: false },
      { field: "warehouse", title: "仓库", width: 110, visible: true },
      { field: "onHand", title: "现存量", width: 96, align: "right", visible: true },
      { field: "available", title: "可用量", width: 96, align: "right", visible: true },
      { field: "status", title: "状态", width: 94, visible: true }
    ]
  },
  "stock-alert-list": {
    title: "库存预警查询表",
    subtitle: "",
    keywordPlaceholder: "物料编码、物料名称、仓库",
    statuses: ["低于安全库存", "高于库存上限"],
    columns: [
      { field: "productCode", title: "物料编码", width: 126, fixed: "left", visible: true },
      { field: "productName", title: "物料名称", width: 150, visible: true },
      { field: "spec", title: "规格型号", width: 124, visible: true },
      { field: "productCategory", title: "物料分类", width: 116, visible: true },
      { field: "warehouseName", title: "仓库名称", width: 126, visible: true },
      { field: "unit", title: "基本单位", width: 108, visible: true },
      { field: "netWeight", title: "净重", width: 90, align: "right", visible: false },
      { field: "grossWeight", title: "毛重", width: 90, align: "right", visible: false },
      { field: "available", title: "可用量", width: 108, align: "right", visible: true },
      { field: "safetyQty", title: "最低安全量", width: 120, align: "right", visible: true },
      { field: "maxQty", title: "库存上限", width: 110, align: "right", visible: true },
      { field: "diffQty", title: "预警差量", width: 110, align: "right", visible: true },
      { field: "status", title: "安全库存状况", width: 140, visible: true }
    ]
  },
  "production-plan-list": {
    title: "生产计划",
    subtitle: "",
    keywordPlaceholder: "计划单号、BOM、物料、生产部门",
    statuses: ["草稿", "已审核"],
    columns: [
      { field: "billNo", title: "计划单号", width: 160, fixed: "left", visible: true },
      { field: "lineCount", title: "型号数", width: 86, align: "right", visible: true },
      { field: "bomCode", title: "BOM", width: 120, visible: true },
      { field: "bomVersionNo", title: "BOM版本", width: 90, visible: true },
      { field: "productCode", title: "物料编码", width: 140, visible: true },
      { field: "productName", title: "物料名称", width: 180, visible: true },
      { field: "unit", title: "单位", width: 80, visible: true },
      { field: "netWeight", title: "净重", width: 90, align: "right", visible: false },
      { field: "grossWeight", title: "毛重", width: 90, align: "right", visible: false },
      { field: "warehouse", title: "完工仓库", width: 130, visible: true },
      { field: "departmentCode", title: "生产部门", width: 120, visible: true },
      { field: "qty", title: "计划总数", width: 110, align: "right", visible: true },
      { field: "planDeliveryDate", title: "交期", width: 120, visible: true },
      { field: "inProgressQty", title: "在制未完工", width: 120, align: "right", visible: true },
      { field: "assignedQty", title: "已分解数", width: 110, align: "right", visible: true },
      { field: "remainingQty", title: "未分解数", width: 110, align: "right", visible: true },
      { field: "sourceType", title: "计划来源", width: 110, visible: true, display: value => labelFor(planSources,value,"未知来源待核对") },
      { field: "status", title: "状态", width: 100, visible: true }
    ]
  },
  "kit-analysis-list": {
    title: "齐套分析",
    subtitle: "",
    keywordPlaceholder: "计划单号、BOM、成品、子件",
    statuses: ["齐套", "缺料"],
    columns: [
      { field: "planNo", title: "计划单号", width: 160, fixed: "left", visible: true },
      { field: "bomCode", title: "BOM", width: 120, visible: true },
      { field: "productCode", title: "成品编码", width: 140, visible: true },
      { field: "productName", title: "成品名称", width: 180, visible: true },
      { field: "materialCode", title: "子件编码", width: 140, visible: true },
      { field: "materialName", title: "子件名称", width: 180, visible: true },
      { field: "spec", title: "子件规格型号", width: 150, visible: true },
      { field: "unit", title: "单位", width: 80, visible: true },
      { field: "issueWarehouse", title: "发料仓库", width: 140, visible: true },
      { field: "requiredQty", title: "需求数量", width: 110, align: "right", visible: true },
      { field: "availableQty", title: "可用库存", width: 110, align: "right", visible: true },
      { field: "shortageQty", title: "缺料数量", width: 110, align: "right", visible: true },
      { field: "status", title: "齐套状态", width: 100, visible: true }
    ]
  },
  "production-task-form-list": {
    title: "生产任务单",
    subtitle: "",
    keywordPlaceholder: "任务单号、生产计划、BOM、物料",
    statuses: ["草稿", "未领料", "部分领料", "完全领料", "已完工", "已关闭", "已冻结", "已作废"],
    columns: [
      { field: "billNo", title: "任务单号", width: 160, fixed: "left", visible: true },
      { field: "planNo", title: "来源计划", width: 160, visible: true },
      { field: "sourceKindLabel", title: "任务来源", width: 110, visible: true },
      { field: "sourceLevel", title: "BOM层级", width: 90, align: "right", visible: true },
      { field: "parentTaskNo", title: "上级任务", width: 160, visible: true },
      { field: "bomCode", title: "BOM", width: 120, visible: true },
      { field: "productCode", title: "物料编码", width: 130, visible: true },
      { field: "productName", title: "物料名称", width: 180, visible: true },
      { field: "spec", title: "规格型号", width: 150, visible: true },
      { field: "unit", title: "单位", width: 80, visible: true },
      { field: "netWeight", title: "净重", width: 90, align: "right", visible: false },
      { field: "grossWeight", title: "毛重", width: 90, align: "right", visible: false },
      { field: "warehouse", title: "完工仓库", width: 130, visible: true },
      { field: "qty", title: "计划数", width: 100, align: "right", visible: true },
      { field: "issuedQty", title: "已领套数", width: 110, align: "right", visible: true },
      { field: "completedQty", title: "完工数", width: 100, align: "right", visible: true },
      { field: "status", title: "状态", width: 100, visible: true }
    ]
  },
  "material-issue-form-list": {
    title: "生产领料单",
    subtitle: "",
    keywordPlaceholder: "领料单号、生产任务单、仓库",
    statuses: ["草稿", "已审核", "已反审核", "已红冲"],
    columns: [
      { field: "billNo", title: "单据编号", width: 160, fixed: "left", visible: true },
      { field: "sourceOrderNo", title: "生产任务单", width: 170, visible: true },
      { field: "billDate", title: "日期", width: 120, visible: true },
      { field: "status", title: "状态", width: 100, visible: true },
      { field: "amount", title: "金额", width: 120, align: "right", visible: true },
      { field: "warehouse", title: "仓库", width: 140, visible: true }
    ]
  },
  "material-return-form-list": {
    title: "生产退料单",
    subtitle: "",
    keywordPlaceholder: "退料单号、领料单号、任务、物料、仓库",
    statuses: ["草稿", "已审核", "已作废"],
    columns: [
      { field: "billNo", title: "退料单号", width: 170, fixed: "left", visible: true },
      { field: "billDate", title: "日期", width: 120, visible: true },
      { field: "sourceOrderNo", title: "来源领料单", width: 170, visible: true },
      { field: "taskNo", title: "生产任务单", width: 170, visible: true },
      { field: "productCode", title: "物料编码", width: 140, visible: true },
      { field: "productName", title: "物料名称", width: 180, visible: true },
      { field: "spec", title: "规格型号", width: 150, visible: true },
      { field: "warehouse", title: "原领料仓库", width: 150, visible: true },
      { field: "qty", title: "退料数量", width: 110, align: "right", visible: true },
      { field: "status", title: "状态", width: 100, visible: true }
    ]
  },
  "material-scrap-form-list": {
    title: "材料报废单",
    subtitle: "",
    keywordPlaceholder: "报废单号、来源领料单、生产车间、物料、报废原因",
    statuses: ["草稿", "已审核", "已作废"],
    columns: [
      { field: "billNo", title: "报废单号", width: 146, fixed: "left", visible: true },
      { field: "billDate", title: "单据日期", width: 116, visible: true },
      { field: "sourceIssueNo", title: "来源生产领料单", width: 176, visible: true },
      { field: "workshopCode", title: "车间编码", width: 120, visible: true },
      { field: "workshopName", title: "生产车间", width: 128, visible: true },
      { field: "productCode", title: "物料编码", width: 144, visible: true },
      { field: "productName", title: "物料名称", width: 158, visible: true },
      { field: "spec", title: "规格型号", width: 128, visible: true },
      { field: "scrapQty", title: "报废数量", width: 116, align: "right", visible: true },
      { field: "reissueQty", title: "报废重发数量", width: 132, align: "right", visible: true },
      { field: "stockInStatus", title: "报废入库状态", width: 132, visible: true, display: stockInStatusLabel },
      { field: "status", title: "状态", width: 100, visible: true }
    ]
  },
  "product-in-form-list": {
    title: "产品入库单",
    subtitle: "",
    keywordPlaceholder: "入库单号、生产任务单、仓库",
    statuses: ["草稿", "已审核", "已反审核", "已红冲", "已作废"],
    columns: [
      { field: "billNo", title: "单据编号", width: 160, fixed: "left", visible: true },
      { field: "sourceOrderNo", title: "生产任务单", width: 170, visible: true },
      { field: "billDate", title: "日期", width: 120, visible: true },
      { field: "status", title: "状态", width: 100, visible: true },
      { field: "amount", title: "金额", width: 120, align: "right", visible: true },
      { field: "warehouse", title: "仓库", width: 140, visible: true }
    ]
  },
  "outsourcing-work-order-list": {
    title: "委外加工单",
    subtitle: "",
    keywordPlaceholder: "委外加工单号、供应商、母件物料",
    statuses: ["草稿", "已审核", "已结案", "已作废"],
    columns: [
      { field: "billNo", title: "单据编号", width: 170, fixed: "left", visible: true },
      { field: "sourceBillNo", title: "源产品入库单", width: 170, visible: true },
      { field: "supplierCode", title: "供应商编码", width: 130, visible: true },
      { field: "supplierName", title: "供应商名称", width: 180, visible: true },
      { field: "productCode", title: "母件物料编码", width: 150, visible: true },
      { field: "productName", title: "母件物料名称", width: 190, visible: true },
      { field: "spec", title: "规格型号", width: 150, visible: true },
      { field: "bomCode", title: "BOM", width: 120, visible: true },
      { field: "bomVersion", title: "BOM版本", width: 110, visible: true },
      { field: "unit", title: "单位", width: 80, visible: true },
      { field: "qty", title: "委外数量", width: 110, align: "right", visible: true },
      { field: "issuedQty", title: "子件已发 / 计划", width: 200, align: "right", visible: true },
      { field: "receivedQty", title: "已入库数", width: 110, align: "right", visible: true },
      { field: "planDeliveryDate", title: "预计交期", width: 120, visible: true },
      { field: "status", title: "状态", width: 100, visible: true }
    ]
  },
  "outsourcing-issue-list": {
    title: "委外发料单",
    subtitle: "",
    keywordPlaceholder: "委外发料单号、委外加工单、供应商、子件物料",
    statuses: ["草稿", "已审核", "已反审核", "已作废"],
    columns: [
      { field: "billNo", title: "单据编号", width: 170, fixed: "left", visible: true },
      { field: "sourceOrderNo", title: "委外加工单", width: 170, visible: true },
      { field: "supplierName", title: "供应商名称", width: 180, visible: true },
      { field: "productCode", title: "子件物料编码", width: 150, visible: true },
      { field: "productName", title: "子件物料名称", width: 190, visible: true },
      { field: "spec", title: "规格型号", width: 150, visible: true },
      { field: "warehouse", title: "发料仓库", width: 130, visible: true },
      { field: "unit", title: "单位", width: 80, visible: true },
      { field: "qty", title: "发料数量", width: 110, align: "right", visible: true },
      { field: "status", title: "状态", width: 100, visible: true }
    ]
  },
  "outsourcing-receipt-list": {
    title: "委外产品入库单",
    subtitle: "",
    keywordPlaceholder: "委外入库单号、委外加工单、供应商、母件物料",
    statuses: ["草稿", "已审核", "已反审核", "已作废"],
    columns: [
      { field: "billNo", title: "单据编号", width: 170, fixed: "left", visible: true },
      { field: "sourceOrderNo", title: "委外加工单", width: 170, visible: true },
      { field: "supplierName", title: "供应商名称", width: 180, visible: true },
      { field: "productCode", title: "母件物料编码", width: 150, visible: true },
      { field: "productName", title: "母件物料名称", width: 190, visible: true },
      { field: "spec", title: "规格型号", width: 150, visible: true },
      { field: "warehouse", title: "入库仓库", width: 130, visible: true },
      { field: "unit", title: "单位", width: 80, visible: true },
      { field: "qty", title: "入库数量", width: 110, align: "right", visible: true },
      { field: "status", title: "状态", width: 100, visible: true }
    ]
  },
  "outsourcing-return-list": {
    title: "委外产品退货单",
    subtitle: "",
    keywordPlaceholder: "委外退货单号、委外入库单、供应商、母件物料",
    statuses: ["草稿", "已审核", "已反审核", "已作废"],
    columns: [
      { field: "billNo", title: "单据编号", width: 170, fixed: "left", visible: true },
      { field: "sourceOrderNo", title: "委外入库单", width: 170, visible: true },
      { field: "supplierName", title: "供应商名称", width: 180, visible: true },
      { field: "productCode", title: "母件物料编码", width: 150, visible: true },
      { field: "productName", title: "母件物料名称", width: 190, visible: true },
      { field: "spec", title: "规格型号", width: 150, visible: true },
      { field: "warehouse", title: "退货仓库", width: 130, visible: true },
      { field: "unit", title: "单位", width: 80, visible: true },
      { field: "qty", title: "退货数量", width: 110, align: "right", visible: true },
      { field: "status", title: "状态", width: 100, visible: true }
    ]
  },
  "outsourcing-scrap-list": {
    title: "委外产品报废单",
    subtitle: "",
    keywordPlaceholder: "委外报废单号、委外入库单、供应商、母件物料",
    statuses: ["草稿", "已审核", "已反审核", "已作废"],
    columns: [
      { field: "billNo", title: "单据编号", width: 170, fixed: "left", visible: true },
      { field: "sourceOrderNo", title: "委外入库单", width: 170, visible: true },
      { field: "supplierName", title: "供应商名称", width: 180, visible: true },
      { field: "productCode", title: "母件物料编码", width: 150, visible: true },
      { field: "productName", title: "母件物料名称", width: 190, visible: true },
      { field: "spec", title: "规格型号", width: 150, visible: true },
      { field: "warehouse", title: "报废仓库", width: 130, visible: true },
      { field: "unit", title: "单位", width: 80, visible: true },
      { field: "qty", title: "报废数量", width: 110, align: "right", visible: true },
      { field: "status", title: "状态", width: 100, visible: true }
    ]
  },
  "other-in-form-list": {
    title: "其他入库单列表",
    subtitle: "",
    keywordPlaceholder: "单据编号、物料编码、物料名称、仓库",
    statuses: ["草稿", "已审核", "已反审核", "已作废"],
    columns: [
      { field: "billDate", title: "单据日期", width: 120, visible: true },
      { field: "billNo", title: "单据编号", width: 220, visible: true },
      { field: "businessType", title: "业务类型", width: 120, visible: true },
      { field: "status", title: "审核状态", width: 100, visible: true },
      { field: "department", title: "部门", width: 120, visible: true },
      { field: "productCode", title: "物料编码", width: 130, visible: true },
      { field: "productName", title: "物料名称", width: 180, visible: true },
      { field: "spec", title: "规格型号", width: 150, visible: true },
      { field: "warehouse", title: "仓库", width: 140, visible: true },
      { field: "unit", title: "单位", width: 80, visible: true },
      { field: "netWeight", title: "净重", width: 90, align: "right", visible: false },
      { field: "grossWeight", title: "毛重", width: 90, align: "right", visible: false },
      { field: "qty", title: "数量", width: 100, align: "right", visible: true },
      { field: "unitCost", title: "单位成本", width: 110, align: "right", visible: true },
      { field: "inCost", title: "入库成本", width: 120, align: "right", visible: true }
    ]
  },
  "other-out-form-list": {
    title: "其他出库单列表",
    subtitle: "",
    keywordPlaceholder: "单据编号、物料编码、物料名称、仓库",
    statuses: ["草稿", "已审核", "已反审核", "已作废"],
    columns: [
      { field: "billDate", title: "单据日期", width: 120, visible: true },
      { field: "billNo", title: "单据编号", width: 220, visible: true },
      { field: "businessType", title: "业务类型", width: 120, visible: true },
      { field: "status", title: "审核状态", width: 100, visible: true },
      { field: "department", title: "部门", width: 120, visible: true },
      { field: "productCode", title: "物料编码", width: 130, visible: true },
      { field: "productName", title: "物料名称", width: 180, visible: true },
      { field: "spec", title: "规格型号", width: 150, visible: true },
      { field: "warehouse", title: "仓库", width: 140, visible: true },
      { field: "unit", title: "单位", width: 80, visible: true },
      { field: "netWeight", title: "净重", width: 90, align: "right", visible: false },
      { field: "grossWeight", title: "毛重", width: 90, align: "right", visible: false },
      { field: "qty", title: "数量", width: 100, align: "right", visible: true },
      { field: "unitCost", title: "单位成本", width: 110, align: "right", visible: true },
      { field: "outCost", title: "出库成本", width: 120, align: "right", visible: true }
    ]
  },
  "stock-transfer-form-list": {
    title: "调拨单列表",
    subtitle: "",
    keywordPlaceholder: "单据编号、物料编码、物料名称、源仓、目标仓",
    statuses: ["草稿", "已审核", "已反审核", "已作废"],
    columns: [
      { field: "billDate", title: "单据日期", width: 120, visible: true },
      { field: "billNo", title: "单据编号", width: 220, visible: true },
      { field: "businessType", title: "业务类型", width: 120, visible: true },
      { field: "status", title: "审核状态", width: 100, visible: true },
      { field: "department", title: "部门", width: 120, visible: true },
      { field: "productCode", title: "物料编码", width: 130, visible: true },
      { field: "productName", title: "物料名称", width: 180, visible: true },
      { field: "spec", title: "规格型号", width: 150, visible: true },
      { field: "sourceWarehouse", title: "源仓库", width: 140, visible: true },
      { field: "targetWarehouse", title: "目标仓库", width: 140, visible: true },
      { field: "unit", title: "单位", width: 80, visible: true },
      { field: "netWeight", title: "净重", width: 90, align: "right", visible: false },
      { field: "grossWeight", title: "毛重", width: 90, align: "right", visible: false },
      { field: "qty", title: "数量", width: 100, align: "right", visible: true }
    ]
  },
  "stock-count-form-list": {
    title: "盘点单列表",
    subtitle: "",
    keywordPlaceholder: "单据编号、物料编码、物料名称、仓库",
    statuses: ["草稿", "已审核", "已反审核", "已作废"],
    columns: [
      { field: "billDate", title: "单据日期", width: 120, visible: true },
      { field: "billNo", title: "单据编号", width: 198, visible: true },
      { field: "businessType", title: "业务类型", width: 120, visible: true },
      { field: "status", title: "审核状态", width: 100, visible: true },
      { field: "department", title: "部门", width: 120, visible: true },
      { field: "productCode", title: "物料编码", width: 130, visible: true },
      { field: "productName", title: "物料名称", width: 158, visible: true },
      { field: "warehouse", title: "仓库", width: 118, visible: true },
      { field: "unit", title: "单位", width: 80, visible: true },
      { field: "netWeight", title: "净重", width: 90, align: "right", visible: false },
      { field: "grossWeight", title: "毛重", width: 90, align: "right", visible: false },
      { field: "systemQty", title: "系统库存", width: 110, align: "right", visible: true },
      { field: "countedQty", title: "实盘数量", width: 110, align: "right", visible: true },
      { field: "diffQty", title: "差异", width: 100, align: "right", visible: true }
    ]
  },
  "stock-count-gain-form-list": {
    title: "盘盈单列表",
    subtitle: "",
    keywordPlaceholder: "单据编号、源盘点单、物料编码、仓库",
    statuses: ["草稿", "已审核", "已反审核", "已作废"],
    columns: [
      { field: "billDate", title: "单据日期", width: 120, visible: true },
      { field: "billNo", title: "单据编号", width: 220, visible: true },
      { field: "sourceBillNo", title: "源盘点单", width: 180, visible: true },
      { field: "status", title: "审核状态", width: 100, visible: true },
      { field: "productCode", title: "物料编码", width: 130, visible: true },
      { field: "productName", title: "物料名称", width: 180, visible: true },
      { field: "warehouse", title: "仓库", width: 140, visible: true },
      { field: "unit", title: "单位", width: 80, visible: true },
      { field: "netWeight", title: "净重", width: 90, align: "right", visible: false },
      { field: "grossWeight", title: "毛重", width: 90, align: "right", visible: false },
      { field: "qty", title: "盘盈数量", width: 110, align: "right", visible: true },
      { field: "amount", title: "金额", width: 120, align: "right", visible: true }
    ]
  },
  "stock-count-loss-form-list": {
    title: "盘亏单列表",
    subtitle: "",
    keywordPlaceholder: "单据编号、源盘点单、物料编码、仓库",
    statuses: ["草稿", "已审核", "已反审核", "已作废"],
    columns: [
      { field: "billDate", title: "单据日期", width: 120, visible: true },
      { field: "billNo", title: "单据编号", width: 220, visible: true },
      { field: "sourceBillNo", title: "源盘点单", width: 180, visible: true },
      { field: "status", title: "审核状态", width: 100, visible: true },
      { field: "productCode", title: "物料编码", width: 130, visible: true },
      { field: "productName", title: "物料名称", width: 180, visible: true },
      { field: "warehouse", title: "仓库", width: 140, visible: true },
      { field: "unit", title: "单位", width: 80, visible: true },
      { field: "netWeight", title: "净重", width: 90, align: "right", visible: false },
      { field: "grossWeight", title: "毛重", width: 90, align: "right", visible: false },
      { field: "qty", title: "盘亏数量", width: 110, align: "right", visible: true },
      { field: "amount", title: "金额", width: 120, align: "right", visible: true }
    ]
  },
  "bom-list": {
    title: "BOM维护",
    subtitle: "",
    keywordPlaceholder: "BOM编码、母件物料编码、物料名称、BOM分类",
    statuses: ["启用", "禁用"],
    columns: [
      { field: "code", title: "BOM编码", width: 150, fixed: "left", visible: true },
      { field: "bomCategory", title: "BOM分类", width: 120, visible: true },
      { field: "productCode", title: "母件编码", width: 140, visible: true },
      { field: "productName", title: "母件名称", width: 200, visible: true },
      { field: "spec", title: "规格型号", width: 160, visible: true },
      { field: "unit", title: "单位", width: 80, visible: true },
      { field: "netWeight", title: "净重", width: 90, align: "right", visible: false },
      { field: "grossWeight", title: "毛重", width: 90, align: "right", visible: false },
      { field: "qty", title: "母件数量", width: 100, align: "right", visible: true },
      { field: "versionNo", title: "版本号", width: 90, align: "right", visible: true },
      { field: "isCurrent", title: "当前版本", width: 90, visible: true },
      { field: "auditStatus", title: "审核状态", width: 100, visible: true },
      { field: "status", title: "启用状态", width: 100, visible: true },
      { field: "updatedBy", title: "最后修改人", width: 120, visible: true },
      { field: "updatedAt", title: "最后修改时间", width: 188, visible: true },
      { field: "remark", title: "BOM备注", width: 220, visible: false }
    ]
  },
  "user-role-list": {
    title: "用户角色",
    subtitle: "",
    keywordPlaceholder: "角色编码、角色名称、权限码",
    statuses: ["启用", "禁用"],
    columns: [
      { field: "code", title: "角色编码", width: 150, fixed: "left", visible: true },
      { field: "name", title: "角色名称", width: 160, visible: true },
      { field: "permissions", title: "权限码", width: 520, visible: true },
      { field: "status", title: "状态", width: 100, visible: true }
    ]
  },
  "operation-log-list": {
    title: "操作日志",
    subtitle: "",
    keywordPlaceholder: "模块、动作、对象、时间",
    statuses: ["成功", "失败"],
    columns: [
      { field: "id", title: "日志ID", width: 280, visible: false },
      { field: "operatedAt", title: "操作时间", width: 188, visible: true },
      { field: "module", title: "模块", width: 120, visible: true, display: value => auditLabel("module",value) },
      { field: "action", title: "动作", width: 160, visible: true, display: (value, row) => auditLabel("action", value, row?.module) },
      { field: "actorType", title: "主体类型", width: 150, visible: true, display: value => auditLabel("actorType",value) },
      { field: "actorUsername", title: "操作人账号", width: 150, visible: false },
      { field: "actorDisplayName", title: "操作时姓名", width: 150, visible: false },
      { field: "accountSetId", title: "账套ID", width: 280, visible: false },
      { field: "accountSetCode", title: "账套编码", width: 120, visible: true },
      { field: "accountSetName", title: "账套名称", width: 150, visible: true },
      { field: "targetType", title: "对象类型", width: 160, visible: true, display: value => auditLabel("targetType",value) },
      { field: "targetNo", title: "业务单号", width: 210, visible: true },
      { field: "operator", title: "操作人", width: 120, visible: true },
      { field: "targetId", title: "对象ID", width: 250, visible: false },
      { field: "status", title: "状态", width: 90, visible: true },
      { field: "reason", title: "失败原因", width: 180, visible: true }
    ]
  },
  "task-track-report": {
    title: "生产任务跟踪表",
    subtitle: "",
    keywordPlaceholder: "任务单号、生产计划、BOM、物料",
    statuses: ["未领料", "部分领料", "完全领料", "已完工"],
    columns: [
      { field: "billNo", title: "任务单号", width: 160, fixed: "left", visible: true },
      { field: "planNo", title: "来源计划", width: 160, visible: true },
      { field: "sourceKindLabel", title: "任务来源", width: 110, visible: true },
      { field: "sourceLevel", title: "BOM层级", width: 90, align: "right", visible: true },
      { field: "parentTaskNo", title: "上级任务", width: 160, visible: true },
      { field: "bomCode", title: "BOM", width: 120, visible: true },
      { field: "productCode", title: "物料编码", width: 130, visible: true },
      { field: "productName", title: "物料名称", width: 180, visible: true },
      { field: "spec", title: "规格型号", width: 150, visible: true },
      { field: "unit", title: "单位", width: 80, visible: true },
      { field: "warehouse", title: "完工仓库", width: 130, visible: true },
      { field: "qty", title: "计划数", width: 100, align: "right", visible: true },
      { field: "issuedQty", title: "已领套数", width: 110, align: "right", visible: true },
      { field: "goodQty", title: "良品", width: 136, align: "right", visible: true },
      { field: "scrapQty", title: "终废", width: 136, align: "right", visible: true },
      { field: "processedQty", title: "已处理", width: 136, align: "right", visible: true },
      { field: "reportableRemaining", title: "可报剩余", width: 136, align: "right", visible: true },
      { field: "netUnissued", title: "净未领", width: 136, align: "right", visible: true },
      { field: "loss", title: "独立损耗", width: 136, align: "right", visible: true },
      { field: "lossShortage", title: "损耗后缺料（补料评估）", width: 198, align: "right", visible: true },
      { field: "unreconciled", title: "未核销余料", width: 136, align: "right", visible: true },
      { field: "pendingReplenishQty", title: "终废待补", width: 136, align: "right", visible: true },
      { field: "sourceScrapCompletionBillNo", title: "来源终废单号", width: 136, visible: true },
      { field: "completionBillNo", title: "完工单号", width: 136, visible: true },
      { field: "heatLotNo", title: "炉批号", width: 136, visible: true },
      { field: "moldNo", title: "模具号", width: 136, visible: true },
      { field: "status", title: "状态", width: 100, visible: true }
    ]
  }
};

const unavailableDefinition: ListDefinition = {
  title: "列表不可用",
  subtitle: "",
  keywordPlaceholder: "",
  statuses: [],
  columns: [],
  searchFields: [],
  dateField: "",
  supportsQuickDateFilter: false,
  lifecycleColumns: []
};

const definitions: Record<string, ListDefinition> = Object.fromEntries(
  Object.entries(rawDefinitions).map(([listKey, definition]) => [listKey, normalizeListDefinition(listKey, definition)])
);

export type KitAnalysisMode = "PLAN" | "TASK";

const taskKitDefinition = normalizeListDefinition("kit-analysis-list", {
  title: "齐套分析",
  subtitle: "",
  keywordPlaceholder: "任务单号、计划单号、成品、子件、发料仓库",
  statuses: ["齐套", "缺料"],
  columns: [
    { field: "materialCode", title: "子件编码", width: 130, fixed: "left", visible: true },
    { field: "materialName", title: "子件名称", width: 156, visible: true },
    { field: "spec", title: "子件规格型号", width: 138, visible: true },
    { field: "unit", title: "单位", width: 72, visible: true },
    { field: "issueWarehouse", title: "发料仓库", width: 136, visible: true },
    { field: "requiredQty", title: "任务总需", width: 142, align: "right", visible: true },
    { field: "netIssuedQty", title: "净已领", width: 112, align: "right", visible: true },
    { field: "unissuedQty", title: "净未领", width: 110, align: "right", visible: true },
      { field: "loss", title: "独立损耗", width: 136, align: "right", visible: true },
      { field: "lossShortage", title: "损耗后缺料（补料评估）", width: 198, align: "right", visible: true },
      { field: "unreconciled", title: "未核销余料", width: 136, align: "right", visible: true },
      { field: "supportedSets", title: "现货可支撑套数", width: 136, align: "right", visible: true },
      { field: "materialSets", title: "本料可支撑套数", width: 136, align: "right", visible: true },
      { field: "bottleneck", title: "瓶颈料", width: 136, visible: true },
    { field: "availableQty", title: "可用库存", width: 110, align: "right", visible: true },
    { field: "shortageQty", title: "净未领缺口", width: 132, align: "right", visible: true },
    { field: "status", title: "净未领齐套", width: 100, visible: true },
    { field: "sourceCount", title: "需求来源", width: 150, visible: true }
  ]
});

function includeCustomerPo(listKey:string, columns:ListColumn[]) {
  if (!["sales-order-form-list","sales-return-form-list","sales-out-list","sales-out-form-list","delivery-notice-form-list"].includes(listKey)) return;
  const legacy = columns.find(c=>c.field==="customerOrderNo");
  if (legacy) legacy.title="原分录订单号";
  if (!columns.some(c=>c.field==="customerPoNo"))
    columns.splice(1,0,{field:"customerPoNo",title:"客户订单号",width:160,visible:true});
}

function normalizeListDefinition(listKey: string, definition: RawListDefinition): ListDefinition {
  const columns = withLifecycleDisplayColumns(listKey, definition);
  includeCustomerPo(listKey,columns);
  const fields = columns.map((column) => column.field);
  const search = definition.searchFields?.length ? definition.searchFields : searchFieldsFromPlaceholder(definition.keywordPlaceholder, fields);
  const po = fields.includes("customerPoNo");
  return {
    ...definition,
    columns,
    keywordPlaceholder: po ? definition.keywordPlaceholder + "、客户订单号" : definition.keywordPlaceholder,
    searchFields: po ? [...new Set([...search, "customerPoNo"])] : search,
    dateField: definition.dateField ?? defaultDateField(listKey, fields),
    supportsQuickDateFilter: definition.supportsQuickDateFilter ?? defaultSupportsDateFilter(listKey, fields),
    lifecycleColumns: definition.lifecycleColumns ?? defaultLifecycleColumns(fields)
  };
}

function withLifecycleDisplayColumns(listKey: string, definition: RawListDefinition): ListColumn[] {
  const columns = definition.columns.map((column) => (
    listKey === "production-task-form-list" && column.field === "status"
      ? { ...column, title: "领料状态" }
      : { ...column }
  ));
  const hasColumn = (field: string) => columns.some((column) => column.field === field);
  if (/^(production-(plan|task)|task-track|material-(issue|return|scrap)|product-in)/.test(listKey)) {
    const labels: Record<string, string> = {};
    if (listKey.startsWith("material-issue-")) labels.heatLotNo = "炉批号";
    if (listKey.startsWith("product-in-")) labels.moldNo = "模具号";
    if (listKey === "material-return-form-list") labels.warehouseName = "仓库名称";
    labels.ownerName = "经办人";
    labels.auditorName = "审核人";
    if (listKey.startsWith("production-") || listKey.startsWith("task-track")) labels.departmentName = "部门";
    else labels.workshopName = "车间";
    for (const [field,title] of Object.entries(labels)) {
      if (!hasColumn(field)) columns.push({field,title,width:140,visible:true});
    }
  }
  if (tradeLists.has(listKey) && !hasColumn("currency")) columns.splice(1,0,currencyColumn());
  const insertAfterStatus = (column: ListColumn) => {
    if (hasColumn(column.field)) {
      return;
    }
    const statusIndex = columns.findIndex((item) => item.field === "status");
    columns.splice(statusIndex >= 0 ? statusIndex + 1 : columns.length, 0, column);
  };
  if (listKey === "production-task-form-list") {
    [
      { field: "auditStatus", title: "审核状态", width: 100, visible: true },
      { field: "closeStatusLabel", title: "关闭状态", width: 100, visible: true },
      { field: "frozenStatusLabel", title: "冻结状态", width: 100, visible: true },
      { field: "voidStatus", title: "作废状态", width: 100, visible: true }
    ].reverse().forEach(insertAfterStatus);
    return columns;
  }
  if (definition.statuses.includes("已作废") || voidableDocumentListKeys.has(listKey)) {
    insertAfterStatus({ field: "voidStatus", title: "作废状态", width: 100, visible: true });
  }
  return columns;
}

function searchFieldsFromPlaceholder(placeholder: string, fields: string[]) {
  const aliases: Record<string, string[]> = {
    编码: ["code", "billNo", "productCode", "customerCode", "supplierCode", "warehouseCode"],
    名称: ["name", "productName", "customer", "supplier", "partner"],
    单据编号: ["billNo"],
    单号: ["billNo", "sourceBillNo"],
    客户: ["customer", "customerCode", "partner"],
    供应商: ["supplier", "supplierCode", "partner"],
    商品: ["productCode", "productName", "spec"],
    物料: ["productCode", "productName", "spec", "materialCode", "materialName"],
    仓库: ["warehouse", "warehouseCode", "warehouseName"],
    BOM: ["bomNo", "bomCode", "bomName"],
    模块: ["module"],
    动作: ["action"],
    对象: ["targetType", "targetNo"],
    时间: ["operatedAt", "billDate"]
  };
  const selected = new Set<string>();
  Object.entries(aliases).forEach(([token, mappedFields]) => {
    if (placeholder.includes(token)) {
      mappedFields.filter((field) => fields.includes(field)).forEach((field) => selected.add(field));
    }
  });
  if (!selected.size) {
    ["billNo", "code", "name", "customer", "supplier", "partner", "productCode", "productName", "spec"]
      .filter((field) => fields.includes(field))
      .forEach((field) => selected.add(field));
  }
  return Array.from(selected);
}

function defaultDateField(listKey: string, fields: string[]) {
  if (listKey === "operation-log-list" && fields.includes("operatedAt")) {
    return "operatedAt";
  }
  if (fields.includes("billDate")) {
    return "billDate";
  }
  if (fields.includes("operatedAt")) {
    return "operatedAt";
  }
  if (fields.includes("updatedAt")) {
    return "updatedAt";
  }
  return "";
}

function defaultSupportsDateFilter(listKey: string, fields: string[]) {
  if (listKey.endsWith("-master-list") || ["product-category-list", "unit-master-list", "role-list", "user-role-list"].includes(listKey)) {
    return false;
  }
  return Boolean(defaultDateField(listKey, fields));
}

function defaultLifecycleColumns(fields: string[]) {
  return ["status", "auditStatus", "closeStatusLabel", "frozenStatusLabel", "voidStatus"].filter((field) => fields.includes(field));
}

export function hasDataListDefinition(listKey: string): boolean {
  return Boolean(definitions[listKey] || getBillDefinitionByListKey(listKey));
}

export function useDataListDefinition(listKey: () => string, kitAnalysisMode: () => KitAnalysisMode = () => "PLAN", documents = () => false) {
  const billDefinition = computed(() => getBillDefinitionByListKey(listKey()));
  const definition = computed(() => {
    if (listKey() === "kit-analysis-list" && kitAnalysisMode() === "TASK") {
      return taskKitDefinition;
    }
    if (listKey()==="task-track-report" && !documents()) {
      const report=definitions["task-track-report"];
      return {...report,columns:report.columns.filter(c=>!["completionBillNo","sourceScrapCompletionBillNo","heatLotNo","moldNo"].includes(c.field))};
    }
    const metadataDefinition = billDefinition.value;
    if (metadataDefinition) {
      return normalizeListDefinition(listKey(), {
        title: `${metadataDefinition.title}列表`,
        subtitle: metadataDefinition.subtitle,
        keywordPlaceholder: metadataDefinition.keywordPlaceholder,
        statuses: metadataDefinition.statuses,
        columns: metadataDefinition.listViews.header,
        searchFields: searchFieldsFromPlaceholder(metadataDefinition.keywordPlaceholder, metadataDefinition.listViews.header.map((column) => column.field))
      });
    }
    return definitions[listKey()] ?? unavailableDefinition;
  });
  function detailColumnsForList(): ListColumn[] {
    if (!billDefinition.value && !definitions[listKey()]) {
      return [];
    }
    if (listKey() === "purchase-summary-report") {
      return definition.value.columns.map((column) => ({ ...column }));
    }
    if (listKey() === "sales-return-form-list") {
      return [
        { field: "billNo", title: "单据编号", width: 170, fixed: "left", visible: true },
        { field: "customerCode", title: "客户编码", width: 120, visible: true },
        { field: "partner", title: "客户名称", width: 180, visible: true },
        { field: "billDate", title: "单据日期", width: 120, visible: true },
        { field: "status", title: "审核状态", width: 100, visible: true },
        { field: "currency", title: "币种", width: 80, visible: true },
        { field: "lineNo", title: "行号", width: 80, align: "right", visible: true },
        { field:"customerPoNo", title:"客户订单号", width:160, visible:true },
        { field: "sourceBillNo", title: "源销售出库单", width: 170, visible: true },
        { field: "sourceLineNo", title: "源行号", width: 90, align: "right", visible: true },
        { field: "productCode", title: "物料编码", width: 130, visible: true },
        { field: "productName", title: "物料名称", width: 180, visible: true },
        { field: "spec", title: "规格型号", width: 150, visible: true },
        { field: "unit", title: "单位", width: 80, visible: true },
        { field: "netWeight", title: "净重", width: 90, align: "right", visible: true },
        { field: "grossWeight", title: "毛重", width: 90, align: "right", visible: true },
        { field: "warehouse", title: "原出库仓", width: 150, visible: true },
        { field: "qty", title: "退货数量", width: 110, align: "right", visible: true },
        { field: "unitPrice", title: "单价", width: 120, align: "right", visible: true },
        { field: "taxInclusiveUnitPrice", title: "含税单价", width: 190, align: "right", visible: true },
        { field: "amount", title: "金额", width: 120, align: "right", visible: true },
        { field: "priceTaxTotal", title: "含税金额", width: 120, align: "right", visible: true },
        { field: "lineRemark", title: "行备注", width: 180, visible: true }
      ];
    }
    if (listKey() === "material-scrap-form-list") {
      return [
        { field: "billNo", title: "报废单号", width: 168, fixed: "left", visible: true },
        { field: "billDate", title: "单据日期", width: 116, visible: true },
        { field: "sourceIssueNo", title: "来源生产领料单", width: 176, visible: true },
        { field: "workshopCode", title: "车间编码", width: 120, visible: true },
        { field: "workshopName", title: "生产车间", width: 150, visible: true },
        { field: "status", title: "状态", width: 100, visible: true },
        { field: "lineNo", title: "行号", width: 80, align: "right", visible: true },
        { field: "productCode", title: "物料编码", width: 144, visible: true },
        { field: "productName", title: "物料名称", width: 180, visible: true },
        { field: "spec", title: "规格型号", width: 150, visible: true },
        { field: "unit", title: "单位", width: 80, visible: true },
        { field: "sourceWarehouseName", title: "来源仓名称", width: 140, visible: true },
        { field: "targetWarehouseName", title: "目标仓名称", width: 140, visible: true },
        { field: "sourceWarehouseCode", title: "来源领料仓", width: 140, visible: true },
        { field: "issueQty", title: "领料数量", width: 110, align: "right", visible: true },
        { field: "availableScrapQty", title: "可报废数量", width: 116, align: "right", visible: true },
        { field: "scrapQty", title: "报废数量", width: 116, align: "right", visible: true },
        { field: "scrapReason", title: "报废原因", width: 180, visible: true },
        { field: "reissueQty", title: "报废重发数量", width: 132, align: "right", visible: true },
        { field: "isStockIn", title: "是否入库", width: 96, visible: true },
        { field: "targetWarehouseCode", title: "目标报废仓", width: 140, visible: true },
        { field: "stockInStatus", title: "报废入库状态", width: 132, visible: true, display: stockInStatusLabel }
      ];
    }
    const metadataDefinition = billDefinition.value;
    if (metadataDefinition) {
      const columns=metadataDefinition.listViews.detail.map(column=>column.field==="taxInclusiveUnitPrice"?{...column,width:190}:{...column});
      includeCustomerPo(listKey(),columns);
      if (tradeLists.has(listKey()) && !columns.some(c=>c.field==="currency")) columns.splice(1,0,currencyColumn());
      return columns;
    }
    const isPurchase = listKey().includes("purchase");
    const isSales = ["sales-quote-form-list", "sales-order-form-list", "delivery-notice-form-list", "sales-out-list", "sales-out-form-list"].includes(listKey());
    const showsSourceColumns = [
      "sales-order-form-list",
      "delivery-notice-form-list",
      "sales-out-list",
      "sales-out-form-list",
      "purchase-in-list",
      "purchase-in-form-list",
      "purchase-return-form-list"
    ].includes(listKey());
    const partyCodeColumn: ListColumn[] = isPurchase || isSales
      ? [{ field: isPurchase ? "supplierCode" : "customerCode", title: isPurchase ? "供应商编码" : "客户编码", width: 120, visible: true }]
      : [];
    const customerOnlyColumns: ListColumn[] = isSales
      ? [
          { field: "customerMaterialCode", title: "客户料号", width: 150, visible: true },
          ...(listKey() === "sales-quote-form-list" ? [] : [{ field:"customerPoNo", title:"客户订单号", width:160, visible:true }]),
          { field: "customerOrderNo", title: listKey() === "sales-quote-form-list" ? "客户订单号" : "原分录订单号", width: 150, visible: true },
          { field: "planDeliveryDate", title: "预计交期", width: 120, visible: true }
        ]
      : [];
    const supplierOnlyColumns: ListColumn[] = listKey() === "purchase-order-form-list"
      ? [
          { field: "supplierMaterialCode", title: "供应商料号", width: 150, visible: true },
          { field: "planDeliveryDate", title: "预计交期", width: 120, visible: true }
        ]
      : [];
    const sourceColumns: ListColumn[] = showsSourceColumns
      ? [
          { field: "sourceBillNo", title: "源单号", width: 170, visible: true },
          { field: "sourceLineNo", title: "源行号", width: 90, align: "right", visible: true }
        ]
      : [];
    return [
      { field: "billNo", title: "单据编号", width: 170, fixed: "left", visible: true },
      ...(tradeLists.has(listKey())?[currencyColumn()]:[]),
      ...partyCodeColumn,
      ...(listKey().startsWith("material-issue-") ? [{ field:"heatLotNo", title:"炉批号", width:140, visible:true }] : []),
      ...(listKey().startsWith("product-in-") ? [{ field:"moldNo", title:"模具号", width:140, visible:true }] : []),
      ...(/^(material-issue|product-in|material-return|material-scrap)/.test(listKey()) ? [
        { field:"ownerName", title:"经办人", width:100, visible:true },
        { field:"auditorName", title:"审核人", width:100, visible:true }
      ] : []),
      { field: "partner", title: isPurchase ? "供应商名称" : /^(material-issue|material-return|product-in)/.test(listKey()) ? "生产任务单号" : "客户名称", width: 180, visible: true },
      ...customerOnlyColumns.slice(0, 2),
      { field: "billDate", title: "单据日期", width: 120, visible: true },
      ...customerOnlyColumns.slice(2),
      ...supplierOnlyColumns,
      { field: "status", title: "审核状态", width: 100, visible: true },
      { field: "lineNo", title: "行号", width: 80, align: "right", visible: true },
      { field: "productCode", title: "物料编码", width: 130, visible: true },
      { field: "productName", title: "物料名称", width: 180, visible: true },
      { field: "spec", title: "规格型号", width: 150, visible: true },
      { field: "unit", title: "单位", width: 80, visible: true },
      { field: "netWeight", title: "净重", width: 90, align: "right", visible: true },
      { field: "grossWeight", title: "毛重", width: 90, align: "right", visible: true },
      { field: "warehouse", title: "仓库", width: 150, visible: true },
      { field: "qty", title: "数量", width: 110, align: "right", visible: true },
      ...(listKey() === "sales-order-form-list" ? [
        { field: "shippedQty", title: "已出库数量", width: 120, align: "right", visible: true },
        { field: "remainingQty", title: "未出库数量", width: 120, align: "right", visible: true }
      ] satisfies ListColumn[] : []),
      ...(listKey() === "purchase-order-form-list" ? [
        { field: "receivedQty", title: "订单净已入库", width: 120, align: "right", visible: true },
        { field: "remainingQty", title: "待收", width: 120, align: "right", visible: true },
      { field: "overReceivedQty", title: "超收", width: 120, align: "right", visible: true },
      { field: "receivableWithTolerance", title: "含容差可收", width: 130, align: "right", visible: true },
        { field: "grossReceivedQty", title: "累计入库数量", width: 130, align: "right", visible: false },
        { field: "returnedQty", title: "已退货数量", width: 120, align: "right", visible: false },
        { field: "netReceivedQty", title: "实际净入库", width: 130, align: "right", visible: false },
        { field: "pendingReviewQty", title: "历史待复核退货", width: 150, align: "right", visible: true }
      ] satisfies ListColumn[] : []),
      { field: "unitPrice", title: "单价", width: 120, align: "right", visible: true },
      { field: "taxInclusiveUnitPrice", title: "含税单价", width: 190, align: "right", visible: true },
      { field: "amount", title: "金额", width: 120, align: "right", visible: true },
      { field: "priceTaxTotal", title: "含税金额", width: 120, align: "right", visible: true },
      { field: "lineRemark", title: "行备注", width: 180, visible: true },
      ...sourceColumns
    ];
  }

  return {
    billDefinition,
    definition,
    detailColumnsForList
  };
}
