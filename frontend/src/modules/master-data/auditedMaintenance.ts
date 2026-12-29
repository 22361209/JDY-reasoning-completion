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
  "brand", "surfaceTreatment", "defaultWorkshop", "catalogVisible",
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
  return !isMasterDataAudited(auditStatus) || ["product","productCategory","productName"].includes(type);
}

export function isMasterDataFieldEditable(type: string, auditStatus: unknown, fieldName: string) {
  return !isMasterDataAudited(auditStatus)
    || (type === "productCategory" && ["name","defaultIsPurchase","defaultIsSale","defaultIsInventory",
      "defaultIsProduce","defaultIsSubcontract","defaultUnitCode","defaultWarehouseCode"].includes(fieldName))
    || (type === "productName" && ["isUniversal","categoryIds"].includes(fieldName))
    || (type === "product" && auditedProductMaintenanceFields.has(fieldName));
}

export function canToggleMasterDataStatus(state: { persisted: boolean; canMaintain: boolean; dirty: boolean }) {
  return state.persisted && state.canMaintain && !state.dirty;
}

export function isMasterDataDraft(value: unknown) {
  return value === "DRAFT" || value === "草稿" || value === "未审核";
}

export function masterVersion(value: unknown): number | null {
  if (typeof value !== "number" && !(typeof value === "string" && /^(0|[1-9]\d*)$/.test(value))) return null;
  const version = Number(value);
  return Number.isSafeInteger(version) && version >= 0 ? version : null;
}

export function isSavedMasterDraft(row: { id?: unknown; code?: unknown; version?: unknown; auditStatus?: unknown }) {
  return typeof row.id === "string" && !!row.id.trim() && typeof row.code === "string" && !!row.code.trim()
    && masterVersion(row.version) !== null && isMasterDataDraft(row.auditStatus);
}

export interface MasterAuditState {
  id: string;
  code: string;
  version: number | null;
  auditStatus: string;
  canMaintain: boolean;
  dirty: boolean;
  busy: boolean;
  attachmentBlocked: boolean;
  switching: boolean;
  sessionKey: string;
  accountId: string;
  recordSession: string;
  recordAccount: string;
}

// Field editability is independent of the right to audit a persisted draft.
export function canAuditMasterDraft(state: MasterAuditState) {
  return isSavedMasterDraft(state) && state.canMaintain && !state.dirty && !state.busy
    && !state.attachmentBlocked && !state.switching && !!state.sessionKey && !!state.accountId
    && state.sessionKey === state.recordSession && state.accountId === state.recordAccount;
}
