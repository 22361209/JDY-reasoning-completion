export type ActionVariant = "secondary" | "default" | "primary" | "danger" | "create" | "source";

export function actionVariant(key: string, documentMode = false): ActionVariant {
  if (key === "showList") return "secondary";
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
  key: ActionKey;
  title?: string;
  visible?: boolean;
  enabled?: boolean;
  run?: () => unknown;
  pressed?: boolean;
  menuOnly?: boolean;
  readonly [registered]: true;
}

const registered = Symbol("registered action");
const registeredActions = {
  saveNew: { key: "saveNew", label: "保存并新增", order: 10 },
  unaudit: { key: "unaudit", label: "反审核", order: 40 },
  query: { key: "query", label: "查询", order: 130 },
  confirm: { key: "confirm", label: "确认", order: 20 },
  submit: { key: "submit", label: "提交", order: 20 },
  batchAttributes: { key: "batchAttributes", label: "批量修改属性", order: 16 },
  stockAlertSettings: { key: "stockAlertSettings", label: "安全库存设置", order: 20 },
  copy: { key: "copy", label: "复制", order: 16 },
  bomStatusFilter: { key: "bomStatusFilter", label: "只看启用", order: 172 },
  batchAudit: { key: "batchAudit", label: "审核", order: 30 },
  batchReverse: { key: "batchReverse", label: "反审核", order: 40 },
  pushSalesOut: { key: "pushSalesOut", label: "发货通知", order: 120 },
  pushPurchaseIn: { key: "pushPurchaseIn", label: "采购入库", order: 120 },
  batchClose: { key: "batchClose", label: "关闭", order: 70 },
  batchUnclose: { key: "batchUnclose", label: "反关闭", order: 80 },
  batchFreeze: { key: "batchFreeze", label: "冻结", order: 50 },
  batchUnfreeze: { key: "batchUnfreeze", label: "解冻", order: 60 },
  batchVoid: { key: "batchVoid", label: "作废", order: 90 },
  batchDelete: { key: "batchDelete", label: "删除", order: 110 },
  cost: { key: "cost", label: "算重与核价", order: 175 },
  stockAlert: { key: "stockAlert", label: "安全库存", order: 176 },
  closeEditor: { key: "closeEditor", label: "关闭", order: 900 },
  refreshStock: { key: "refreshStock", label: "刷新可用量", order: 131 },
  renewLease: { key: "renewLease", label: "续租保稿", order: 132 },
  publish: { key: "publish", label: "发布", order: 30 },
  publishConfirm: { key: "publishConfirm", label: "确认发布", order: 30 },
  cloneDraft: { key: "cloneDraft", label: "克隆为新版草稿", order: 10 },
  fullscreen: { key: "fullscreen", label: "全屏", order: 140 },
  quickSupplier: { key: "quickSupplier", label: "快速新建供应商", order: 15 },
  quickProduct: { key: "quickProduct", label: "快速新建物料", order: 15 },
  copyKit: { key: "copyKit", label: "复制建套", order: 10 },
  lastSplit: { key: "lastSplit", label: "上次拆供", order: 130 },
  splitSupply: { key: "splitSupply", label: "确认拆供", order: 30 },
  auditShipment: { key: "auditShipment", label: "审核出库", order: 30 },
  lockDocument: { key: "lockDocument", label: "锁定单证", order: 30 },
  trialPallet: { key: "trialPallet", label: "动态拼托试算", order: 125 },
  packedEntry: { key: "packedEntry", label: "已打包实货速录", order: 126 },
  reloadSource: { key: "reloadSource", label: "重载来源", order: 130 },
  releasePhotos: { key: "releasePhotos", label: "放行", order: 30 },
  photoZip: { key: "photoZip", label: "导出 ZIP 货照包", order: 150 },
  photoPdf: { key: "photoPdf", label: "导出 PDF 确认书", order: 151 },
  chinese: { key: "chinese", label: "中文", order: 133 },
  english: { key: "english", label: "English", order: 134 },
  pickCustomer: { key: "pickCustomer", label: "选择客户", order: 110 },
  prospectPool: { key: "prospectPool", label: "潜在客户池", order: 120 },
  quickProspect: { key: "quickProspect", label: "快速建档", order: 10 },
  inquiryHistory: { key: "inquiryHistory", label: "询价历史", order: 135 },
  pasteText: { key: "pasteText", label: "粘贴文本", order: 20 },
  uploadExcel: { key: "uploadExcel", label: "上传 Excel", order: 21 },
  matchPreview: { key: "matchPreview", label: "匹配预览", order: 10 },
  drawingPackage: { key: "drawingPackage", label: "下载图纸包", order: 150 },
  steelMarket: { key: "steelMarket", label: "钢材行情", order: 120 },
  factoryPrices: { key: "factoryPrices", label: "全厂核价", order: 121 },
  priceAudit: { key: "priceAudit", label: "调价审计", order: 135 },
  previewPrice: { key: "previewPrice", label: "预览全厂调价影响", order: 10 },
  desktop: { key: "desktop", label: "桌面", order: 180 },
  logout: { key: "logout", label: "退出", order: 185 },
  editSpec: { key: "editSpec", label: "编制规程", order: 15 },
  clearSpec: { key: "clearSpec", label: "清除规程草稿", order: 110 },
  publishSpec: { key: "publishSpec", label: "发布规程", order: 30 },
  cloneTemplate: { key: "cloneTemplate", label: "基于当前克隆副本", order: 200 },
  defaultTemplate: { key: "defaultTemplate", label: "设为当前范围默认", order: 201 },
  restoreTemplate: { key: "restoreTemplate", label: "恢复为系统内置默认", order: 202 },
  templateHistory: { key: "templateHistory", label: "修订历史", order: 203 },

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
} satisfies Record<string, RegisteredAction>;

export const registeredActionKeys = Object.keys(registeredActions);
export type ActionKey = keyof typeof registeredActions;

export function getRegisteredAction(key: ActionKey): RegisteredAction {
  if (!Object.hasOwn(registeredActions, key)) {
    throw Error(key + "：新增动作条按钮须先经老板批准后再注册到统一动作条按钮库");
  }
  return registeredActions[key];
}

export function defineAction(key: ActionKey, overrides: Partial<Omit<ActionBarItem, "key" | "variant">> = {}): ActionBarItem {
  const base = getRegisteredAction(key);
  return {
    ...base,
    ...overrides,
    [registered]: true,
    key,
    label: overrides.label ?? base.label,
    order: overrides.order ?? base.order,
    variant: actionVariant(key),
    testId: overrides.testId ?? base.testId
  };
}

const deskPrimary = new Set<ActionKey>([
  "save", "create", "query", "confirm", "cloneDraft", "copyKit", "releasePhotos",
  "lockDocument", "splitSupply", "auditShipment", "matchPreview", "previewPrice", "editSpec", "publishSpec"
]);

export function normalizeActions(actions: ActionBarItem[], documentMode = false, masterRecord = false, desk = false): ActionBarItem[] {
  for (const action of actions) getRegisteredAction(action.key);
  const visible = actions.filter(action => action.visible !== false);
  const viewMode = documentMode && masterRecord && !visible.some(action => action.key === "save");
  const viewPrimary = visible.some(action => action.key === "audit" && action.enabled === true) ? "audit" : "edit";
  // Choose one primary by registry order, regardless of how the caller assembled the list.
  const primary = desk && visible.filter(a => deskPrimary.has(a.key)).sort((a,b)=>a.order-b.order)[0];
  return visible
    .map((action) => ({
      ...action,
      order: documentMode
        ? registeredActions[action.key].order
        : action.order,
      enabled: action.enabled !== false,
      variant: desk ? (action === primary ? "primary" : actionVariant(action.key, true))
        : viewMode && action.key === viewPrimary ? "primary" : actionVariant(action.key, documentMode)
    }))
    .sort((left, right) => left.order - right.order);
}
