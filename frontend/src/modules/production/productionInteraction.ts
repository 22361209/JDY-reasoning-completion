import { resetProductionAttempts } from "../../services/productionRetry";

export function showProductionConflict(canRead: boolean, conflict: boolean, billNo?: string) {
  return Boolean(canRead && conflict && billNo);
}

export function resetProductionInteraction(conflict: {value:boolean}, message: {value:string}, clearDirty: () => void) {
  resetProductionAttempts();
  conflict.value = false;
  message.value = "";
  clearDirty();
  for (const dialog of document.querySelectorAll<HTMLDialogElement>("dialog[data-production-reason]")) dialog.close("cancel");
}

export function productionWarehouseColumn(key: "warehouseName" | "sourceWarehouseName" = "warehouseName") {
  return { key, title: "仓库名称", width: 150, visible: true };
}
