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
  return [
    defineAction("save", { visible: state.showSave !== false, enabled: !state.locked && state.canSave, testId: "save-sales-order" }),
    defineAction("create", { label: isReadOnlyDocument(state.statusLabel) ? "新增" : "保存并新增", visible: state.showCreate !== false, enabled: !state.locked && state.canCreate !== false, testId: "new-document" }),
    defineAction("sourceSelect", { visible: state.showSourceSelect, enabled: !state.locked && state.canSourceSelect, label: state.sourceSelectLabel, testId: state.sourceSelectTestId }),
    defineAction("audit", { visible: state.showAudit !== false, enabled: !state.locked && state.canAudit, testId: "audit-sales-order" }),
    defineAction("reverse", { visible: state.showReverse !== false, enabled: !state.locked && state.canReverse }),
    defineAction("freeze", { visible: state.showFreeze !== false, enabled: !state.locked && state.canFreeze }),
    defineAction("unfreeze", { visible: state.showUnfreeze !== false, enabled: !state.locked && state.canUnfreeze }),
    defineAction("close", { visible: state.showClose !== false, enabled: !state.locked && state.canClose }),
    defineAction("unclose", { visible: state.showUnclose !== false, enabled: !state.locked && state.canUnclose }),
    defineAction("void", { visible: state.showVoid !== false, enabled: !state.locked && state.canVoid }),
    defineAction("redReverse", { visible: state.showRedReverse !== false && state.canRedReverse === true, enabled: !state.locked && state.canRedReverse === true }),
    defineAction("delete", { visible: state.showDelete !== false, enabled: !state.locked && state.canDelete, testId: "delete-sales-order" }),
    defineAction("pushDown", { visible: state.showPushDown, enabled: !state.locked && state.canPushDown, label: state.pushDownLabel, testId: state.pushDownTestId }),
    defineAction("extra", { visible: state.showExtraAction, enabled: !state.locked && state.canExtraAction, label: state.extraActionLabel, testId: state.extraActionTestId }),
    defineAction("print", { visible: !state.tradeForm && state.showPrint !== false, enabled: state.canOutput, testId: "print-sales-order" }),
    defineAction("export", { visible: !state.tradeForm && state.showExport !== false, enabled: state.canOutput, testId: "export-sales-order" })
  ];
}
