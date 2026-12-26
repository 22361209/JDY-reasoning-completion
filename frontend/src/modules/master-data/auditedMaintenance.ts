export const AUDITED_PRODUCT_MAINTENANCE_FIELDS = [
  "purchaseOverReceiptPctOverride", "productionOverCompletionPctOverride",
  "defaultSalePrice",
  "costPrice",
  "minSalePrice",
  "purchasePrice",
  "maxPurchasePrice",
  "subcontractPrice",
  "wholesalePrice",
  "retailPrice",
  "defaultWarehouseCode",
  "defaultSupplierCode",
  "minStockQty",
  "safetyStockQty",
  "maxStockQty",
  "drawingFileName",
  "drawingFileData",
  "imageFileNames",
  "imageFileData"
] as const;

const auditedProductMaintenanceFields: ReadonlySet<string> = new Set(AUDITED_PRODUCT_MAINTENANCE_FIELDS);

export function isMasterDataAudited(auditStatus: unknown) {
  const status = String(auditStatus ?? "").trim();
  return status === "AUDITED" || status === "已审核";
}

export function canEditMasterDataRecord(type: string, auditStatus: unknown) {
  return !isMasterDataAudited(auditStatus) || type === "product";
}

export function isMasterDataFieldEditable(type: string, auditStatus: unknown, fieldName: string) {
  return !isMasterDataAudited(auditStatus)
    || (type === "product" && auditedProductMaintenanceFields.has(fieldName));
}

export function canToggleMasterDataStatus(state: { persisted: boolean; canMaintain: boolean; dirty: boolean }) {
  return state.persisted && state.canMaintain && !state.dirty;
}
