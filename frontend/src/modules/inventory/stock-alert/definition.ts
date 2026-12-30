import { PERMISSIONS } from "../../../shared/standards/permissions/permissionCatalog.generated.ts"
export const stockAlertListEntry = {
  id: "stock-alert-list",
  label: "库存预警查询表",
  module: "库存管理",
  mode: "report",
  queryable: true,
  permission: PERMISSIONS.INVENTORY_STOCK_VIEW
} as const;

export interface StockAlertProductContext {
  productCode: string;
  productName: string;
}
