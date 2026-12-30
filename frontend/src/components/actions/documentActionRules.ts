import { useSessionStore } from "../../stores/session";
import { useTabStore } from "../../stores/tabs";
import { documentRights } from "../../app/documentPermissions";
import { permissionReason } from "../../shared/standards/permissions/permissionReason.ts";
import { defineAction, type ActionBarItem } from "./actionRegistry";

export function isReadOnlyDocument(statusLabel="") {
  return /已审核|已完成|已下达|已关闭|已冻结|已结案|红冲|作废|已反审核/.test(statusLabel);
}

export interface DocumentActionRuleState {
  statusLabel?: string;
  locked: boolean;
  canCreate?: boolean;
  canSave: boolean;
  canAudit: boolean;
  canReverse: boolean;
  canRedReverse?: boolean;
  canVoid: boolean;
  canClose?: boolean;
  canUnclose?: boolean;
  canFreeze?: boolean;
  canUnfreeze?: boolean;
  canDelete: boolean;
  canOutput: boolean;
  tradeForm?: object;
  showCreate?: boolean;
  showSave?: boolean;
  showAudit?: boolean;
  showReverse?: boolean;
  showRedReverse?: boolean;
  showVoid?: boolean;
  showClose?: boolean;
  showUnclose?: boolean;
  showFreeze?: boolean;
  showUnfreeze?: boolean;
  showDelete?: boolean;
  showExport?: boolean;
  showPrint?: boolean;
  showPushDown?: boolean;
  canPushDown?: boolean;
  pushDownLabel?: string;
  pushDownTestId?: string;
  showSourceSelect?: boolean;
  canSourceSelect?: boolean;
  sourceSelectLabel?: string;
  sourceSelectTestId?: string;
  showExtraAction?: boolean;
  canExtraAction?: boolean;
  extraActionLabel?: string;
  extraActionTestId?: string;
}

export const documentLifecycleActionKeys = [
  "save",
  "create",
  "sourceSelect",
  "audit",
  "reverse",
  "freeze",
  "unfreeze",
  "close",
  "unclose",
  "void",
  "redReverse",
  "delete",
  "pushDown",
  "extra",
  "print",
  "export"
] as const;

export type DocumentLifecycleActionKey = typeof documentLifecycleActionKeys[number];

export function buildDocumentActions(state: DocumentActionRuleState): ActionBarItem[] {
  const type = useTabStore().activeTab.value?.documentType ?? "";
  const rights = documentRights(type);
  const session = useSessionStore();
  function reason(action: "create" | "audit" | "reverse" | "delete", fallback: string) {
    const code = rights?.[action];
    if (code && !session.hasPermission(code)) return permissionReason(code);
    return state.locked ? "请等待当前操作完成或解除单据锁定" : fallback;
  }
  return [
    defineAction("save", { title: state.locked || state.canSave === false ? reason("create", "请确认单据处于可编辑的草稿状态") : undefined, visible: state.showSave !== false, enabled: !state.locked && state.canSave, testId: "save-sales-order" }),
    defineAction("create", { title: state.locked || state.canCreate === false ? reason("create", "当前单据暂不能新增") : undefined, label: isReadOnlyDocument(state.statusLabel) ? "新增" : "保存并新增", visible: state.showCreate !== false, enabled: !state.locked && state.canCreate !== false, testId: "new-document" }),
    defineAction("sourceSelect", { visible: state.showSourceSelect, enabled: !state.locked && state.canSourceSelect, label: state.sourceSelectLabel, testId: state.sourceSelectTestId }),
    defineAction("audit", { title: state.locked || state.canAudit === false ? reason("audit", "请先保存草稿再审核") : undefined, visible: state.showAudit !== false, enabled: !state.locked && state.canAudit, testId: "audit-sales-order" }),
    defineAction("reverse", { title: state.locked || state.canReverse === false ? reason("reverse", "请确认单据已审核且允许反审核") : undefined, visible: state.showReverse !== false, enabled: !state.locked && state.canReverse }),
    defineAction("freeze", { title: state.locked || state.canFreeze === false ? reason("audit", "当前状态不可冻结") : undefined, visible: state.showFreeze !== false, enabled: !state.locked && state.canFreeze }),
    defineAction("unfreeze", { title: state.locked || state.canUnfreeze === false ? reason("audit", "当前状态不可解冻") : undefined, visible: state.showUnfreeze !== false, enabled: !state.locked && state.canUnfreeze }),
    defineAction("close", { title: state.locked || state.canClose === false ? reason("audit", "当前状态不可关闭") : undefined, visible: state.showClose !== false, enabled: !state.locked && state.canClose }),
    defineAction("unclose", { title: state.locked || state.canUnclose === false ? reason("audit", "当前状态不可反关闭") : undefined, visible: state.showUnclose !== false, enabled: !state.locked && state.canUnclose }),
    defineAction("void", { title: state.locked || state.canVoid === false ? reason("delete", "当前状态不可作废") : undefined, visible: state.showVoid !== false, enabled: !state.locked && state.canVoid }),
    defineAction("redReverse", { visible: state.showRedReverse !== false && state.canRedReverse === true, title: state.locked || !state.canRedReverse ? reason("reverse", "仅支持已审核且未红冲的可红冲单据") : undefined, enabled: !state.locked && state.canRedReverse === true }),
    defineAction("delete", { title: state.locked || state.canDelete === false ? reason("delete", "仅允许删除可删除的草稿") : undefined, visible: state.showDelete !== false, enabled: !state.locked && state.canDelete, testId: "delete-sales-order" }),
    defineAction("pushDown", { visible: state.showPushDown, enabled: !state.locked && state.canPushDown, label: state.pushDownLabel, testId: state.pushDownTestId }),
    defineAction("extra", { visible: state.showExtraAction, enabled: !state.locked && state.canExtraAction, label: state.extraActionLabel, testId: state.extraActionTestId }),
    defineAction("print", { visible: !state.tradeForm && state.showPrint !== false, enabled: state.canOutput, testId: "print-sales-order" }),
    defineAction("export", { visible: !state.tradeForm && state.showExport !== false, enabled: state.canOutput, testId: "export-sales-order" })
  ];
}
