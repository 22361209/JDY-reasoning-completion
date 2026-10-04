export const stockAlertListEntry = {
  id: "stock-alert-list",
  label: "库存预警查询表",
  module: "库存管理",
  mode: "report",
  queryable: true,
  permission: "inventory.stock.view"
} as const;

export interface StockAlertProductContext {
  productCode: string;
  productName: string;
}
