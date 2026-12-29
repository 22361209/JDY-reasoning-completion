export type ActionVariant = "default" | "primary" | "danger" | "create" | "source";

export function actionVariant(key: string, documentMode = false): ActionVariant {
  if (key === "create") return documentMode ? "default" : "create";
  if (key === "sourceSelect") return "source";
  if (documentMode) return key === "save" ? "primary" : "default";
  return ["save", "query", "confirm", "submit"].includes(key) ? "primary" : "default";
}

export interface RegisteredAction {
  key: string;
  label: string;
  order: number;
  variant?: ActionVariant;
  testId?: string;
}

export interface ActionBarItem extends RegisteredAction {
  title?: string;
  visible?: boolean;
  enabled?: boolean;
}

const registeredActions: Record<string, RegisteredAction> = {
  save: { key: "save", label: "保存", order: 5, variant: "primary", testId: "save-document" },
  create: { key: "create", label: "新增", order: 10, variant: "create", testId: "new-document" },
  sourceSelect: { key: "sourceSelect", label: "选源单", order: 12, variant: "source", testId: "select-source-document" },
  edit: { key: "edit", label: "编辑", order: 15, testId: "edit-document" },
  refresh: { key: "refresh", label: "刷新", order: 25, testId: "refresh-document" },
  audit: { key: "audit", label: "审核", order: 30, testId: "audit-document" },
  reverse: { key: "reverse", label: "反审核", order: 40, testId: "reverse-document" },
  freeze: { key: "freeze", label: "冻结", order: 50, testId: "freeze-document" },
  unfreeze: { key: "unfreeze", label: "解冻", order: 60, testId: "unfreeze-document" },
  close: { key: "close", label: "关闭", order: 70, testId: "close-document" },
  unclose: { key: "unclose", label: "反关闭", order: 80, testId: "unclose-document" },
  void: { key: "void", label: "作废", order: 90, variant: "default", testId: "void-document" },
  redReverse: { key: "redReverse", label: "红冲", order: 100, testId: "red-reverse-document" },
  delete: { key: "delete", label: "删除", order: 110, testId: "delete-document" },
  pushDown: { key: "pushDown", label: "下推", order: 120, testId: "push-down-document" },
  extra: { key: "extra", label: "执行", order: 130, testId: "extra-document-action" },
  importData: { key: "importData", label: "导入", order: 145, testId: "import-document" },
  print: { key: "print", label: "打印", order: 150, testId: "print-document" },
  export: { key: "export", label: "引出", order: 160, testId: "export-document" },
  complete: { key: "complete", label: "完成", order: 165, testId: "complete-document" },
  showList: { key: "showList", label: "列表", order: 166, testId: "show-list" },
  enable: { key: "enable", label: "启用", order: 170, testId: "enable-record" },
  disable: { key: "disable", label: "禁用", order: 170, testId: "disable-record" },
  cancel: { key: "cancel", label: "取消", order: 900, testId: "cancel-document" }
};

export function getRegisteredAction(key: string): RegisteredAction {
  return registeredActions[key] ?? {
    key,
    label: key,
    order: 500,
    testId: `${key}-action`
  };
}

export function defineAction(key: string, overrides: Partial<ActionBarItem> = {}): ActionBarItem {
  const base = getRegisteredAction(key);
  const actionKey = overrides.key ?? key;
  return {
    ...base,
    ...overrides,
    key: actionKey,
    label: overrides.label ?? base.label,
    order: overrides.order ?? base.order,
    variant: actionVariant(actionKey),
    testId: overrides.testId ?? base.testId
  };
}

export function normalizeActions(actions: ActionBarItem[], documentMode = false, masterRecord = false): ActionBarItem[] {
  const visible = actions.filter(action => action.visible !== false);
  const viewMode = documentMode && masterRecord && !visible.some(action => action.key === "save");
  const viewPrimary = visible.some(action => action.key === "audit" && action.enabled === true) ? "audit" : "edit";
  return visible
    .map((action) => ({
      ...action,
      // Custom document commands follow the standard save/create/source/edit group.
      order: documentMode
        ? registeredActions[action.key]?.order ?? Math.max(registeredActions.edit.order + 1, action.order)
        : action.order,
      enabled: action.enabled !== false,
      variant: viewMode && action.key === viewPrimary ? "primary" : actionVariant(action.key, documentMode)
    }))
    .sort((left, right) => left.order - right.order);
}
