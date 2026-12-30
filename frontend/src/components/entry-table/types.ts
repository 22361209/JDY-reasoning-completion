export interface EntryLine {
  lineNo?: number;
  productId?: string;
  customerMaterialCode?: string;
  supplierMaterialCode?: string;
  customerPoNo?: string;
  customerOrderNo?: string;
  productCode: string;
  productName?: string;
  spec?: string;
  unit?: string;
  netWeight?: number | string;
  grossWeight?: number | string;
  warehouseCode: string;
  targetWarehouseCode?: string;
  sourceOrderNo?: string;
  sourceLineNo?: number;
  sourceDeliveryNoticeNo?: string;
  sourceDeliveryLineNo?: number;
  qty: number | string;
  scrapQty?: string;
  heatLotNo?: string;
  scrapReason?: string;
  executedQty?: number | string;
  remainingQty?: number | string;
  lineCloseStatus?: string;
  lineFrozenStatus?: string;
  partnerMappingId?: string | null;
  partnerMaterialCode?: string;
  partnerMaterialName?: string;
  mappingVersion?: number;
  priceVersion?: number | null;
  priceSource?: string;
  taxIncluded?: boolean;
  priceHint?: string;
  mappingRequired?: boolean;
  openSourcePrice?: boolean;
  unitPrice: number | string | null;
  amount?: number | string;
  taxInclusiveUnitPrice?: number | string;
  taxRate?: number | string;
  taxAmount?: number | string;
  priceTaxTotal?: number | string;
  lineRemark?: string;
  planDeliveryDate?: string;
  downstreamDocs?: any[];
  stockOnHand?: number | string;
  stockReserved?: number | string;
  stockAvailable?: number | string;
  stockProduct?: string;
  stockWarehouse?: string;
  stockInTransit?: number | string;
}

export interface MasterOption {
  id?: string;
  code: string;
  name: string;
  spec?: string;
  unit?: string;
  category?: string;
  netWeight?: string;
  grossWeight?: string;
  [key: string]: string | undefined;
}

export type EntryColumnKey =
  | "partnerMaterialCode" | "partnerMaterialName" | "priceSource"
  | "rowNo"
  | "partyCode"
  | "customerMaterialCode"
  | "supplierMaterialCode"
  | "customerPoNo"
  | "customerOrderNo"
  | "productCode"
  | "productName"
  | "spec"
  | "unit"
  | "netWeight"
  | "grossWeight"
  | "warehouse"
  | "targetWarehouse"
  | "sourceDeliveryNoticeNo"
  | "sourceOrderNo"
  | "sourceLineNo"
  | "qty"
  | "scrapQty"
  | "heatLotNo"
  | "scrapReason"
  | "executedQty"
  | "remainingQty"
  | "stockOnHand"
  | "stockReserved"
  | "stockAvailable"
  | "stockInTransit"
  | "unitPrice"
  | "taxInclusiveUnitPrice"
  | "taxRate"
  | "amount"
  | "taxAmount"
  | "priceTaxTotal"
  | "planDeliveryDate"
  | "remark";

export interface EntryColumn {
  headerMinWidth?: number;
  key: EntryColumnKey;
  title: string;
  width: number;
  visible: boolean;
  fixed?: "" | "left" | "right";
  locked?: boolean;
  reorderable?: boolean;
  configurable?: boolean;
  visibilityLocked?: boolean;
  numeric?: boolean;
  valueType?: import("../table/columnValue").ColumnValueType;
  bulkFillable?: boolean;
}

export interface EntryColumnOptions {
  tradeForm?: { tradeType?: string };
  partyCodeLabel?: string;
  showPartyCodeColumn?: boolean;
  showCustomerMaterialCodeColumn?: boolean;
  showSupplierMaterialCodeColumn?: boolean;
  showCustomerOrderNoColumn?: boolean;
  showSourceLineColumn: boolean;
  showDeliveryNoticeSource?: boolean;
  showExecutionColumns: boolean;
  showTargetWarehouseColumn?: boolean;
  showPlanDeliveryDateColumn?: boolean;
  showStockColumns?: boolean;
  stockColumnMode?: "all" | "availableOnly";
  enableSalesPriceBulk?: boolean;
  executionQtyLabel?: string;
  remainingQtyLabel?: string;
  testPrefix?: string;
  qtyLabel?: string;
  stockAvailableLabel?: string;
  showExecutedQtyColumn?: boolean;
  requiredVisibleColumnKeys?: EntryColumnKey[];
  showPriceAmountColumns?: boolean;
  showTaxColumns?: boolean;
  isDraft?: boolean;
}
