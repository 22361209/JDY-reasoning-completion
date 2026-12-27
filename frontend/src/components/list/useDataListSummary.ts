import { overReceiptLabel } from "../../shared/ui-constitution/numberFormat";
import { sumExact, tradeAmounts } from "../../app/tradeMath";
import { computed, type Ref } from "vue";
import type { ListColumn } from "./useDataListDefinition";

const listSummaryFields = new Map<string, number>([
  ["qty", 6],
  ["shippedQty", 6],
  ["receivedQty", 6],
  ["orderQty", 6],
  ["inQty", 6],
  ["returnQty", 6],
  ["remainingQty", 6],
  ["amount", 2],
  ["taxAmount", 2],
  ["totalAmount", 2],
  ["priceTaxTotal", 2],
  ["orderAmount", 2],
  ["inAmount", 2],
  ["returnAmount", 2],
  ["netPurchaseAmount", 2]
]);

export function useDataListSummary(
  visibleColumns: Ref<ListColumn[]>,
  displayedRows: Ref<Record<string, unknown>[]>,
  isSalesOrderList: Ref<boolean>
) {
  const hasListSummary = computed(() => visibleColumns.value.some((column) => listSummaryFields.has(column.field)));

  const hasMoney = computed(() => visibleColumns.value.some(c => listSummaryFields.get(c.field) === 2));
  const listSummaryTotals = computed(() => currencyTotals(displayedRows.value,visibleColumns.value.some(c=>c.field==="currency")));

  const listSummaryRowTestId = computed(() => isSalesOrderList.value ? "sales-order-list-summary-row" : "list-summary-row");

  const summaryLabelField = computed(() => (
    visibleColumns.value.find((column) => !listSummaryFields.has(column.field))?.field
  ));

  function listSummaryFooterValue(columnKey: string,group:ReturnType<typeof currencyTotals>[number]) {
    if (columnKey === "__selection") {
      return summaryLabelField.value ? "" : "合计";
    }
    if (columnKey === summaryLabelField.value) {
      return hasMoney.value && group.currency ? "本页合计 "+group.currency : "本页合计";
    }
    if (columnKey==="currency") return group.currency;
    if (listSummaryFields.has(columnKey)) {
      return group.totals[columnKey] ?? "";
    }
    return "";
  }

  function listSummaryCellTestId(columnKey: string) {
    return columnKey === "__selection" ? undefined : `list-summary-${columnKey}`;
  }

  return {
    hasListSummary,
    listSummaryTotals,
    listSummaryRowTestId,
    listSummaryFooterValue,
    listSummaryCellTestId,
    cellValue
  };
}

export function cellValue(row: Record<string, unknown>, column: ListColumn) {
  if (column.field === "overReceivedQty") return overReceiptLabel(row.overReceivedQty);
  if (column.field === "billNo" && (row.billNo == null || row.billNo === "")) {
    return row.bill_no ?? "";
  }
  if (column.field === "taxInclusiveUnitPrice") {
    const existing = row.taxInclusiveUnitPrice;
    if (existing != null && existing !== "") {
      return existing;
    }
    if (row.unitPrice==null || row.unitPrice==="") return "—";
    return tradeAmounts(1,String(row.unitPrice),String(row.taxRate??0),row.taxIncluded===true).taxInclusiveUnitPrice;
  }
  if (column.field==="currency") return row.currency ?? row.currencyCode ?? "未标明";
  const value = row[column.field];
  if (typeof value === "string" && /At$/.test(column.field)) {
    // Display the wall time supplied by the account without browser timezone conversion.
    return value.replace(/^(\d{4}-\d\d-\d\d)T(\d\d:\d\d:\d\d)(?:\.\d+)?(?:Z|[+-]\d\d(?::?\d\d)?)?(?:\[[A-Za-z_]+\/[A-Za-z_]+\])?$/, "$1 $2");
  }
  return value ?? "";
}

export function currencyTotals(rows:Record<string,unknown>[],trade=false) {
  const groups=new Map<string,Record<string,unknown>[]>();
  for (const row of rows) {
    const currency=String(row.currency || row.currencyCode || (trade?"未标明":""));
    if (!groups.has(currency)) groups.set(currency,[]);
    groups.get(currency)!.push(row);
  }
  return Array.from(groups,([currency,items])=>({
    currency,
    totals:Object.fromEntries(Array.from(listSummaryFields,([key,places])=>[key,sumExact(items.map(row=>String(row[key]??0)),places)]))
  }));
}

export function reportTotalValue(group: Record<string, string | number>, key: string, first?: string) {
  const value = group[key] ?? "";
  if (key !== first) return value;
  const label = "currency" in group ? "金额合计 " + group.currency : "数量合计 " + (group.unit || "未设单位");
  return value !== "" && key !== "currency" && key !== "unit" ? label + " · " + value : label;
}
