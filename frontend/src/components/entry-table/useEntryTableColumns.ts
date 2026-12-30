import { partnerLabels } from "../../app/displayMode";
import { ref, watch } from "vue";
import type TableCore from "../table/TableCore.vue";
import type { EntryColumn, EntryColumnKey, EntryColumnOptions } from "./types";

export const numericColumns = new Set<EntryColumnKey>([
  "rowNo",
  "netWeight",
  "grossWeight",
  "qty",
  "scrapQty",
  "executedQty",
  "remainingQty",
  "stockOnHand",
  "stockReserved",
  "stockAvailable",
  "stockInTransit",
  "unitPrice",
  "taxInclusiveUnitPrice",
  "taxRate",
  "amount",
  "taxAmount",
  "priceTaxTotal"
]);

export const bulkPriceSourceOptions = [
  { key: "defaultPrice", label: "默认价格" },
  { key: "quotePrice", label: "最新有效报价" },
  { key: "recentPrice", label: "最近成交价" },
  { key: "historyMaxPrice", label: "历史最高价" },
  { key: "historyMinPrice", label: "历史最低价" },
  { key: "historyAvgPrice", label: "平均价" },
  { key: "costPrice", label: "成本价" }
] as const;

export function buildDefaultEntryColumns(options: EntryColumnOptions, display?: string): EntryColumn[] {
  const transfer = options.showTargetWarehouseColumn;
  const purchase = ["purchase", "purchase-in"].includes(options.testPrefix ?? "");
  const quantityHeaderWidth = ["material-issue", "stock-count", "material-return", "sales-out"].includes(options.testPrefix ?? "") ? 120 : undefined;
  const inventory = /^(other-stock-|stock-count)/.test(options.testPrefix ?? "");
  const columns: EntryColumn[] = [
    { key: "rowNo", title: "序号", width: 48, visible: true, fixed: "left", locked: true, configurable: false, numeric: true },
    { key: "productCode", title: "物料编码", width: inventory ? 110 : transfer ? 100 : purchase ? 120 : 128, headerMinWidth: 108, visible: true },
    { key: "productName", title: "物料名称", width: inventory ? 112 : transfer ? 96 : purchase ? 132 : 150, visible: true },
    { key: "spec", title: "规格型号", width: inventory ? 96 : transfer ? 88 : purchase ? 106 : 128, visible: true },
    { key: "unit", title: "单位", width: purchase ? 64 : 68, visible: true },
    { key: "warehouse", title: "仓库", width: inventory ? 96 : transfer ? 144 : 108, headerMinWidth: transfer ? 144 : undefined, visible: true, bulkFillable: true },
    { key: "targetWarehouse", title: "目标仓库", width: 144, headerMinWidth: 144, visible: Boolean(options.showTargetWarehouseColumn) },
    { key: "qty", title: options.testPrefix === "product-in" ? "良品数" : options.qtyLabel || "数量", width: quantityHeaderWidth ?? 94, headerMinWidth: quantityHeaderWidth, visible: true, numeric: true, bulkFillable: true, valueType: "quantity" },
    ...(options.testPrefix === "material-issue" ? [{ key:"heatLotNo", title:"炉批号", width:198, visible:true }] as EntryColumn[] : []),
    ...(options.testPrefix === "product-in" ? [
      { key: "scrapQty", title: "报废数", width: 94, visible: true, numeric: true, valueType: "quantity" },
      { key: "scrapReason", title: "报废原因", width: 170, visible: true }
    ] as EntryColumn[] : []),
    { key: "unitPrice", title: "单价", width: transfer ? 110 : inventory ? 142 : purchase ? 110 : 190, visible: options.showPriceAmountColumns !== false, numeric: true, bulkFillable: true, valueType: "unitPrice" },
    { key: "taxRate", bulkFillable: true, title: "税率%", width: 82, visible: Boolean(options.showTaxColumns && options.showPriceAmountColumns !== false), numeric: true, valueType: "percent" },
    { key: "amount", title: "金额", width: 106, visible: options.showPriceAmountColumns !== false, numeric: true, valueType: "amount" },
    { key: "planDeliveryDate", title: "预计交期", width: 130, visible: Boolean(options.showPlanDeliveryDateColumn), bulkFillable: true },
    { key: "sourceOrderNo", title: "源单号", width: 142, visible: options.showSourceLineColumn },
    { key: "sourceLineNo", title: "源单行号", width: 86, visible: options.showSourceLineColumn },
    { key: "sourceDeliveryNoticeNo", title: "来源发货通知", width: 180, visible: Boolean(options.showDeliveryNoticeSource) },
    { key: "taxInclusiveUnitPrice", title: "含税单价", width: 190, visible: Boolean(options.showTaxColumns && options.showPriceAmountColumns !== false), numeric: true, valueType: "unitPrice" },
    { key: "taxAmount", title: "税额", width: 104, visible: Boolean(options.showTaxColumns && options.showPriceAmountColumns !== false), numeric: true, valueType: "amount" },
    { key: "priceTaxTotal", title: "含税金额", width: 124, visible: Boolean(options.showTaxColumns && options.showPriceAmountColumns !== false), numeric: true, valueType: "amount" },
    { key: "remark", title: "行备注", width: 210, visible: true },
    { key: "partyCode", title: options.partyCodeLabel || "客户编码", width: 118, visible: options.showPartyCodeColumn !== false },
    { key: "customerMaterialCode", title: "客户料号", width: 150, visible: Boolean(options.showCustomerMaterialCodeColumn) },
    { key: "supplierMaterialCode", title: "供应商料号", width: 150, visible: Boolean(options.showSupplierMaterialCodeColumn) },
    { key: "customerOrderNo", title: options.testPrefix === "sales-quote" ? "客户订单号" : "原分录订单号", width: 150, visible: Boolean(options.showCustomerOrderNoColumn) },
    { key: "executedQty", title: options.executionQtyLabel || "已执行", width: 104, visible: options.showExecutionColumns && options.showExecutedQtyColumn !== false, numeric: true, valueType: "quantity" },
    { key: "remainingQty", title: options.remainingQtyLabel || "剩余", width: 104, visible: options.showExecutionColumns, numeric: true, valueType: "quantity" },
    { key: "stockOnHand", title: "即时库存", width: 104, visible: Boolean(options.showStockColumns), numeric: true },
    { key: "stockReserved", title: "锁定库存", width: 104, visible: Boolean(options.showStockColumns), numeric: true },
    { key: "stockAvailable", title: options.stockAvailableLabel || "可用库存", width: 104, visible: Boolean(options.showStockColumns), numeric: true },
    { key: "stockInTransit", title: "在途库存", width: 104, visible: Boolean(options.showStockColumns), numeric: true },
    { key: "netWeight", title: "净重", width: 88, visible: true, numeric: true },
    { key: "grossWeight", title: "毛重", width: 88, visible: true, numeric: true }
  ];
  if (display) {
    const position = purchase ? columns.findIndex(column => column.key === "unitPrice") + 1 : 3;
    columns.splice(position, 0, { key: "priceSource", title: "价格来源", width: purchase ? 132 : 250, visible: true });
    const labels = partnerLabels(options.tradeForm?.tradeType ?? options.testPrefix);
    columns[1].visible=columns[2].visible=display!=="PARTNER";
    columns.splice(3,0,
      {key:"partnerMaterialCode",title:labels.code,width:176,visible:display!=="OWN" || ["sales","sales-quote","purchase","purchase-in"].includes(options.testPrefix ?? "")},
      {key:"partnerMaterialName",title:labels.name,width:174,visible:display!=="OWN"});
  }
  if (["sales", "sales-out", "delivery-notice", "sales-return"].includes(options.testPrefix ?? "")) {
    columns.splice(3, 0, { key: "customerPoNo", title: "客户订单号", width: 158, visible: true, bulkFillable: options.testPrefix === "sales" });
  }
  const requiredVisibleKeys = new Set(options.requiredVisibleColumnKeys ?? []);
  return columns.map((column) => requiredVisibleKeys.has(column.key)
    ? { ...column, visible: true, visibilityLocked: true }
    : column);
}

export function isColumnAvailable(column: EntryColumn, options: EntryColumnOptions) {
  if (column.key === "partyCode") {
    return Boolean(options.showPartyCodeColumn !== false && options.partyCodeLabel);
  }
  if (column.key === "targetWarehouse") {
    return Boolean(options.showTargetWarehouseColumn);
  }
  if (column.key === "rowNo") {
    return true;
  }
  if (column.key === "customerMaterialCode") {
    return Boolean(options.showCustomerMaterialCodeColumn);
  }
  if (column.key === "supplierMaterialCode") {
    return Boolean(options.showSupplierMaterialCodeColumn);
  }
  if (column.key === "customerOrderNo") {
    return Boolean(options.showCustomerOrderNoColumn);
  }
  if (column.key === "planDeliveryDate") {
    return Boolean(options.showPlanDeliveryDateColumn);
  }
  if (column.key === "unitPrice" || column.key === "amount") {
    return options.showPriceAmountColumns !== false;
  }
  if (column.key === "taxInclusiveUnitPrice" || column.key === "taxRate" || column.key === "taxAmount" || column.key === "priceTaxTotal") {
    return Boolean(options.showTaxColumns && options.showPriceAmountColumns !== false);
  }
  if (column.key === "sourceDeliveryNoticeNo") return Boolean(options.showDeliveryNoticeSource);
  if (column.key === "sourceLineNo" || column.key === "sourceOrderNo") {
    return options.showSourceLineColumn;
  }
  if (column.key === "executedQty") {
    return options.showExecutionColumns && options.showExecutedQtyColumn !== false;
  }
  if (column.key === "remainingQty") {
    return options.showExecutionColumns;
  }
  if (["stockOnHand", "stockReserved", "stockAvailable", "stockInTransit"].includes(column.key)) {
    if (options.stockColumnMode === "availableOnly") {
      return column.key === "stockAvailable" && Boolean(options.showStockColumns);
    }
    return Boolean(options.showStockColumns);
  }
  return true;
}

export function isFrozenEntryColumn(key: EntryColumnKey) {
  return key === "rowNo";
}

export function entryColumnClass(column: EntryColumn) {
  return {
    "entry-number-cell": numericColumns.has(column.key),
    "readonly-qty": ["sourceLineNo", "executedQty", "remainingQty", "stockOnHand", "stockReserved", "stockAvailable", "stockInTransit"].includes(column.key),
    "amount-cell": column.key === "amount" || column.key === "taxAmount" || column.key === "priceTaxTotal",
    "tax-cell": column.key === "taxRate" || column.key === "taxAmount" || column.key === "priceTaxTotal",
    "remark-cell": column.key === "remark",
    "entry-row-no-cell": column.key === "rowNo",
    "entry-frozen-cell": isFrozenEntryColumn(column.key)
  };
}

/** Special forms replace all lines in place when loading a different document. */
export function useEntryGrid(lines: () => object[]) {
  const grid = ref<InstanceType<typeof TableCore> | null>(null);
  watch(() => lines().slice(), (current, previous) => {
    if (!grid.value?.activeCount) return;
    const original = new Set(previous);
    if (!current.some(line => original.has(line))) grid.value.clearFilters();
  });
  return grid;
}
