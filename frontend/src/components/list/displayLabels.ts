// Wire codes are unchanged in requests and saved presets. Only the presentation uses these names.
export const auditLabels = {
  module: {
    SALES:"销售", PURCHASE:"采购", INVENTORY:"库存", PRODUCTION:"生产", FINANCE:"财务",
    MASTER:"基础资料", MASTER_DATA:"基础资料维护", SYSTEM:"系统", OUTSOURCING:"委外",
    REPORT:"报表", COLLAB:"协同", QUALITY:"质量"
  },
  actorType: { USER:"用户", SYSTEM:"系统任务", ANONYMOUS:"未认证请求", HISTORICAL_UNKNOWN:"历史未知" },
  action: {
    AUDIT:"审核", REVERSE:"反审核", RED_REVERSE:"红冲", ISSUE:"领料", REVERSE_ISSUE:"领料反审核",
    RED_REVERSE_ISSUE:"领料红冲", COMPLETE:"完工", REVERSE_COMPLETE:"完工反审核",
    RED_REVERSE_COMPLETE:"完工红冲", CREATE_TASK:"创建任务", SAVE_BOM:"保存物料清单", RECEIVE:"收款", PAY:"付款",
    SAVE:"保存", CREATE:"创建", UPDATE:"修改", DELETE:"删除", CLOSE:"关闭", REOPEN:"重新打开",
    VOID:"作废", FREEZE:"冻结", UNFREEZE:"解冻", CREATE_DRAFT:"新建草稿", UPDATE_DRAFT:"修改草稿",
    SAVE_DRAFT:"保存草稿", CREATE_RED_DRAFT:"新建红字草稿", AUDIT_BOM:"审核物料清单", DELETE_BOM:"删除物料清单",
    REVERSE_BOM:"物料清单反审核", AUDIT_COMPLETE:"完工审核", AUDIT_ISSUE:"领料审核", AUDIT_RED_COMPLETE:"红字完工审核",
    AUDIT_RED_ISSUE:"红字领料审核", AUDIT_TASK:"任务审核", REVERSE_TASK:"任务反审核", CREATE_PLAN:"创建计划",
    SAVE_ISSUE_DRAFT:"保存领料草稿", SAVE_COMPLETE_DRAFT:"保存完工草稿", CREATE_RED_COMPLETE_DRAFT:"新建红字完工草稿",
    CREATE_RED_ISSUE_DRAFT:"新建红字领料草稿", SAVE_WORK_ORDER_DRAFT:"保存委外加工草稿", PUSH_ISSUE:"下推发料",
    PUSH_RECEIPT:"下推入库", PUSH_RETURN:"下推退货", PUSH_SCRAP:"下推报废", REVIEW_REPLENISHMENT:"核对补货",
    UPDATE_RECEIVED:"重算已收数量", RECALCULATE_PLANNED:"重算计划数量", RELEASE_ORDERED:"释放订单占用",
    UPDATE_ORDERED:"更新已订数量", RETIRE_PLAN:"退役计划", VOID_LEGACY_ORDER:"作废历史订单", RECOUNT:"复盘",
    GENERATE:"生成", REPLAY:"重放", RELEASE_RED:"释放红字占用", SOURCE_LIMIT:"来源限额", URGENT_DIRECT_SHIP:"紧急直发",
    ACTIVATE_INVENTORY:"正式启用库存", INITIALIZE_ACCOUNT_SET:"初始化账套", REPAIR_LOCKED_INITIALIZATION:"补齐初始化状态",
    UPDATE_BACKUP_LOCATION:"修改备份位置", UPDATE_BUSINESS_PARAMS:"修改业务参数", UPDATE_FITMENT:"修改车型适配",
    UPDATE_NOTIFICATION_PROVIDER_SETTING:"修改通知渠道", UPDATE_NUMBERING_RULE:"修改编号规则", UPDATE_SECURITY_SETTING:"修改安全设置",
    AUTO_RETRY_NOTIFICATION:"自动重试通知", CHANGE_OWN_PASSWORD:"修改本人密码", PASSWORD_RESET_REQUEST:"申请重置密码",
    CREATE_ROLE:"新建用户组", UPDATE_GROUP:"修改用户组", DELETE_GROUP:"删除用户组", SAVE_ROLE_PERMISSION:"保存用户组权限",
    DELETE_DEPARTMENT:"删除部门", UNLINK_EMPLOYEE_ACCOUNT:"解除员工关联", REISSUE_TRANSFER_TICKET:"重发调拨凭证", TRANSFER_RECEIVE:"调拨签收",
    CONFIRM_MASTER_DATA_IMPORT:"确认导入基础资料", PREVIEW_MASTER_DATA_IMPORT:"预检基础资料", EXPORT_REPORT:"导出报表",
    PRINT_LEGACY:"旧版打印", PRINT_CLONE:"复制模板", PRINT_DRAFT:"保存模板草稿", PRINT_PUBLISH:"发布模板",
    PRINT_DEFAULT:"设置默认模板", PRINT_RENAME:"重命名模板", PRINT_ARCHIVE:"归档模板"
  },
  targetType: {
    sales_order:"销售订单",
    sales_quote:"销售报价单",
    delivery_notice:"发货通知单",
    sales_out:"销售出库单",
    sales_return:"销售退货单",
    purchase_order:"采购订单",
    purchase_requisition:"采购申请单",
    purchase_plan:"采购计划单",
    purchase_in:"采购入库单",
    cash_transfer:"资金转账单",
    purchase_return:"采购退货单",
    production_material_issue:"生产领料单",
    production_material_return:"生产退料单",
    production_material_scrap:"材料报废单",
    production_completion:"产品入库单",
    other_stock_in:"其他入库单",
    other_stock_out:"其他出库单",
    stock_transfer:"调拨单",
    stock_count:"盘点单",
    stock_count_gain:"盘盈单",
    stock_count_loss:"盘亏单",
    prod_bom:"物料清单（BOM）",
    production_plan:"生产计划",
    production_task:"生产任务单",
    outsourcing_work_order:"委外加工单",
    outsourcing_material_return:"委外毛坯退料",
    outsourcing_pool_scrap:"对账报废核销",
    outsourcing_material_issue:"委外发料单",
    outsourcing_receipt:"委外产品入库单",
    outsourcing_return:"委外产品退货单",
    outsourcing_scrap:"委外产品报废单",
    MASTER_DATA_IMPORT:"基础资料导入", MD_PRODUCT:"物料", NUMBERING_RULE:"编号规则", REPORT_QUERY:"报表查询",
    collab_event:"协同事件", inv_transfer_dispatch_line:"调拨发运行", purchase_requisition_line:"采购申请明细",
    sys_account_set:"账套", sys_business_params:"业务参数", sys_notification_outbox:"通知发件箱",
    sys_role:"权限用户组", sys_setting:"系统设置", sys_user:"用户账户", sys_user_account_set:"账户账套授权",
    sys_department:"部门", sys_print_template:"打印模板"
  }
};
export const planSources = { SALES:"销售需求", SELF:"自建计划" };
export const stockInStatuses = {
  NOT_REQUIRED:"无需入库", PENDING:"待报废入库", STOCKED_IN:"已报废入库", REVERSED:"已撤销入库"
};
export function labelFor(labels:Record<string,string>, value:unknown, fallback="未知状态待核对") {
  const key = String(value ?? "");
  return Object.prototype.hasOwnProperty.call(labels,key) ? labels[key] : fallback;
}
export function stockInStatusLabel(value:unknown) {
  return labelFor(stockInStatuses,value);
}
export function auditLabel(field:keyof typeof auditLabels, value:unknown) {
  const names = {module:"模块", action:"动作", targetType:"对象", actorType:"主体"};
  return labelFor(auditLabels[field],value,"未知"+names[field]+"待核对");
}
// Preserve the wall time provided by the account, including PostgreSQL offset variants.
export function displayTime(value:string | null | undefined) {
  if (!value) return "";
  // The numbering API can supply minute precision only. Pad seconds for consistent table alignment.
  if (/^(\d{4}-\d\d-\d\d)[T ](\d\d:\d\d)$/.test(value)) return value.replace("T"," ") + ":00";
  return value.replace(/^(\d{4}-\d\d-\d\d)[T ](\d\d:\d\d:\d\d)(?:\.\d+)?(?:Z|[+-]\d\d(?::?\d\d)?)?(?:\[[A-Za-z_]+\/[A-Za-z_]+\])?$/, "$1 $2");
}

export function purposeLabel(value:string) {
  if (value === "TEST" || value === "测试" || value === "测试账套") return "测试账套";
  if (value === "PROD" || value === "正式" || value === "正式账套") return "正式账套";
  return "未知用途待核对";
}
