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

export function productionReferenceColumns(workshop = false) {
  return [
    { key: "currentProductName", title: "物料现名参考", width: 160, visible: true },
    { key: workshop ? "sourceWarehouseName" : "warehouseName", title: "仓库名称", width: 150, visible: true },
    { key: "currentWarehouseName", title: "仓库现名参考", width: 160, visible: true },
    { key: workshop ? "currentWorkshopName" : "currentDepartmentName",
      title: workshop ? "车间现名参考" : "部门现名参考", width: 140, visible: true }
  ];
}
