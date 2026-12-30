// Wire codes are unchanged in requests and saved presets. Only the presentation uses these names.
export const auditLabels = {
  module: {
    SALES:"销售", PURCHASE:"采购", INVENTORY:"库存", PRODUCTION:"生产", FINANCE:"财务",
    MASTER:"基础资料", MASTER_DATA:"基础资料维护", SYSTEM:"系统", OUTSOURCING:"委外",
    REPORT:"报表", COLLAB:"协同", QUALITY:"质量", SECURITY:"安全"
  },
  actorType: { USER:"用户", SYSTEM:"系统任务", ANONYMOUS:"未认证请求", HISTORICAL_UNKNOWN:"历史未知" },
  action: {
    CREATE_ROUTING:"新建工艺路线", UPDATE_ROUTING:"修改工艺路线", DELETE_ROUTING:"删除工艺路线",
    ENABLE_ROUTING:"启用工艺路线", DISABLE_ROUTING:"停用工艺路线",
    BIND_ROUTING:"绑定工艺路线", UNBIND_ROUTING:"解绑工艺路线",
    UPLOAD_ATTACHMENT:"上传订单附件", DELETE_ATTACHMENT:"删除订单附件",
    OVERRIDE_DOCUMENT_LOCK:"强制解锁单据",
    PRINT:"打印", DELETE_DRAFT:"删除草稿", REVERSE_AUDIT:"反审核", AUDIT:"审核", REVERSE:"反审核", RED_REVERSE:"红冲", ISSUE:"领料", REVERSE_ISSUE:"领料反审核",
    RED_REVERSE_ISSUE:"领料红冲", COMPLETE:"完工", REVERSE_COMPLETE:"完工反审核",
    RED_REVERSE_COMPLETE:"完工红冲", CREATE_TASK:"创建任务", SAVE_BOM:"保存物料清单", RECEIVE:"收款", PAY:"付款",
    API_CREATE_DRAFT:"接口建草稿", REVOKE:"吊销密钥", SAVE:"保存", CREATE:"创建", UPDATE:"修改", DELETE:"删除", CLOSE:"关闭", REOPEN:"重新打开",
    UNCLOSE:"反关闭", LINE_CLOSE:"行关闭", LINE_UNCLOSE:"行反关闭", LINE_FREEZE:"行冻结", LINE_UNFREEZE:"行解冻",
    VOID:"作废", FREEZE:"冻结", UNFREEZE:"解冻", CREATE_DRAFT:"新建草稿", UPDATE_DRAFT:"修改草稿",
    SAVE_DRAFT:"保存草稿", CREATE_RED_DRAFT:"新建红字草稿", AUDIT_BOM:"审核物料清单", DELETE_BOM:"删除物料清单",
    REVERSE_BOM:"物料清单反审核", ENABLE_BOM:"启用物料清单", DISABLE_BOM:"禁用物料清单",
    AUDIT_COMPLETE:"完工审核", AUDIT_ISSUE:"领料审核", AUDIT_RED_COMPLETE:"红字完工审核",
    AUDIT_RED_ISSUE:"红字领料审核", AUDIT_TASK:"任务审核", REVERSE_TASK:"任务反审核",
    CREATE_PLAN:"创建计划", AUDIT_PLAN:"计划审核", REVERSE_PLAN:"计划反审核",
    SAVE_ISSUE_DRAFT:"保存领料草稿", SAVE_COMPLETE_DRAFT:"保存完工草稿", CREATE_RED_COMPLETE_DRAFT:"新建红字完工草稿",
    CREATE_RED_ISSUE_DRAFT:"新建红字领料草稿",
    SAVE_MATERIAL_RETURN_DRAFT:"保存退料草稿", AUDIT_MATERIAL_RETURN:"退料审核",
    REVERSE_MATERIAL_RETURN:"退料反审核", DELETE_MATERIAL_RETURN_DRAFT:"删除退料草稿",
    SAVE_MATERIAL_SCRAP_DRAFT:"保存报废草稿", DELETE_MATERIAL_SCRAP_DRAFT:"删除报废草稿",
    AUDIT_MATERIAL_SCRAP:"报废审核", REVERSE_MATERIAL_SCRAP:"报废反审核",
    MATERIAL_SCRAP_STOCK_IN:"报废入库", REVERSE_MATERIAL_SCRAP_STOCK_IN:"撤销报废入库",
    CMD_SAVE:"生产保存", CMD_AUDIT:"生产审核", CMD_REVERSE:"生产反审核", CMD_DELETE:"生产删除",
    CMD_RED_REVERSE:"生产红冲", CMD_ISSUE:"生产发料", CMD_COMPLETE:"生产完工", CMD_TASKS:"生成生产任务",
    CMD_PUSH_DOWN:"生产下推", CMD_GENERATE_TASKS:"试算生成任务", CMD_GENERATE_REQUISITION:"试算生成请购",
    CMD_REPLENISH:"终废补产", CMD_PUSH_PRODUCT_IN:"下推产品入库",
    CMD_PUSH_MATERIAL_SCRAP:"下推材料报废", CMD_STOCK_IN:"执行报废入库", CMD_REVERSE_STOCK_IN:"撤销报废入库",
    CMD_CLOSE:"生产关闭", CMD_UNCLOSE:"生产反关闭", CMD_FREEZE:"生产冻结", CMD_UNFREEZE:"生产解冻",
    CMD_VOID:"生产作废", CMD_LINE_CLOSE:"生产行关闭", CMD_LINE_UNCLOSE:"生产行反关闭",
    CMD_LINE_FREEZE:"生产行冻结", CMD_LINE_UNFREEZE:"生产行解冻",
    CMD_BATCH_AUDIT:"批量审核", CMD_BATCH_REVERSE:"批量反审核", CMD_BATCH_CLOSE:"批量关闭",
    CMD_BATCH_UNCLOSE:"批量反关闭", CMD_BATCH_FREEZE:"批量冻结", CMD_BATCH_UNFREEZE:"批量解冻",
    CMD_BATCH_VOID:"批量作废", CMD_BATCH_DELETE:"批量删除", RECEIPT_PART:"回执分片",
    SAVE_WORK_ORDER_DRAFT:"保存委外加工草稿", PUSH_ISSUE:"下推发料",
    PUSH_RECEIPT:"下推入库", PUSH_RETURN:"下推退货", PUSH_SCRAP:"下推报废",
    AUDIT_WORK_ORDER:"委外加工审核", REVERSE_WORK_ORDER:"委外加工反审核",
    AUDIT_RECEIPT:"委外入库审核", REVERSE_RECEIPT:"委外入库反审核",
    AUDIT_RETURN:"委外退货审核", REVERSE_RETURN:"委外退货反审核",
    AUDIT_SCRAP:"委外报废审核", REVERSE_SCRAP:"委外报废反审核", VOID_DRAFT:"作废草稿",
    MANUAL:"手工采购申请", ORDERS:"请购转采购订单",
    REVIEW_REPLENISHMENT:"核对补货",
    UPDATE_RECEIVED:"重算已收数量", RECALCULATE_PLANNED:"重算计划数量", RELEASE_ORDERED:"释放订单占用",
    UPDATE_ORDERED:"更新已订数量", RETIRE_PLAN:"退役计划", VOID_LEGACY_ORDER:"作废历史订单", RECOUNT:"复盘",
    GENERATE:"生成", REPLAY:"重放", RELEASE_RED:"释放红字占用", SOURCE_LIMIT:"来源限额", URGENT_DIRECT_SHIP:"紧急直发",
    CREATE_MASTER_DATA:"新建基础资料", PATCH_MASTER_DATA:"修改基础资料",
    ENABLE_MASTER_DATA:"启用基础资料", DISABLE_MASTER_DATA:"禁用基础资料",
    AUDIT_MASTER_DATA:"审核基础资料", REVERSE_MASTER_DATA:"反审核基础资料",
    CREATE_MODEL:"新建适配车型", UPDATE_MODEL:"修改适配车型", MERGE_MODEL:"合并适配车型",
    WATCH:"添加关注", UNWATCH:"取消关注", TASK_CREATE:"发起协同任务",
    TASK_READ:"阅读协同任务", TASK_COMPLETE:"完成协同任务", TASK_CANCEL:"取消协同任务",
    CATALOG_TEMPLATE:"维护导出模板", CATALOG_PROFILE:"维护目录档案", CATALOG_PRICE:"维护目录价格", CATALOG_PACKAGING:"维护包装规格",
    INQUIRY_FEEDBACK:"询价反馈", INQUIRY_EXPORT:"导出询价回执",
    PROSPECT_CREATE:"新建潜客", PROSPECT_EDIT:"编辑潜客", PROSPECT_STATUS:"变更潜客状态",
    PROSPECT_PROMOTE:"潜客转正式客户", CUSTOMER_CREATE:"新建客户",
    WRITE_DENIED:"写入被拒", WRITE_FAILED:"写入失败",
    SWITCH_ACCOUNT_SET:"切换账套", LOGIN:"登录系统", LOGIN_LOCKED:"登录锁定", LOGIN_REPLACED:"异地挤下线",
    RESEND_NOTIFICATION:"重发通知", SYNC_NOTIFICATION_RECEIPT:"同步通知回执",
    RENAME_LOGIN:"修改登录账号", DISCONNECT_USER:"强制下线", CREATE_USER:"新建用户", UPDATE_USER:"修改用户",
    SAVE_USER_ACCOUNT_SETS:"保存用户账套授权", RESET_PASSWORD:"重置密码",
    HANDLE_PASSWORD_RESET_REQUEST:"处理密码重置申请", UNLOCK_USER:"解锁用户",
    SEND_PASSWORD_RESET_NOTICE:"发送密码重置通知",
    CREATE_DEPARTMENT:"新建部门", UPDATE_DEPARTMENT:"修改部门", LINK_EMPLOYEE_ACCOUNT:"关联员工账号",
    UPDATE_ACCOUNT_SET_NAME:"修改账套名称", ENABLE_ACCOUNT_SET:"启用账套", DISABLE_ACCOUNT_SET:"停用账套",
    REVIEW_INTERRUPTED_JOB:"复核中断作业", CREATE_ACCOUNT_SET:"新建账套", BACKUP_ACCOUNT_SET:"备份账套",
    RESTORE_ACCOUNT_SET:"恢复账套", ARCHIVE_ACCOUNT_SET:"归档账套", DELETE_ACCOUNT_SET:"删除账套",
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
    qualityInspection:"检验报告",
    prod_routing:"工艺路线",
    DOCUMENT_LOCK:"单据编辑锁", PRINT_TEMPLATE:"打印模板", VEHICLE_MODEL:"车型", http_endpoint:"接口请求",
    urgent_watch:"加急关注", collab_task:"协同任务", sales_catalog_profile:"销售目录", export_template:"导出模板",
    sales_prospect:"潜在客户", sales_inquiry_record:"销售询价记录", md_product_partner_code:"往来单位物料对照",
    md_customer:"客户", md_supplier:"供应商", md_product:"物料", md_warehouse:"仓库", md_unit:"计量单位",
    md_product_category:"物料分类", md_product_name:"物料名称", md_production_department:"生产部门",
    md_employee:"职员", md_financial_account:"资金账户",
    sales_order:"销售订单", sales_order_attachment:"销售订单附件",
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
    inv_safety_stock_setting:"安全库存设置",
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
    collab_event:"协同事件", inv_transfer_bill:"两步调拨单据", inv_transfer_dispatch_line:"调拨发运行", purchase_requisition_line:"采购申请明细",
    sys_api_token:"开放接口密钥", sys_account_set:"账套", sys_business_params:"业务参数", sys_notification_outbox:"通知发件箱",
    sys_role:"权限用户组", sys_setting:"系统设置", sys_user:"用户账户", sys_user_account_set:"账户账套授权",
    sys_department:"部门", sys_print_template:"打印模板"
  }
};
export const moduleActionLabels: Record<string, Record<string, string>> = {
  OUTSOURCING: {
    AUDIT_ISSUE: "委外发料审核",
    REVERSE_ISSUE: "委外发料反审核"
  },
  PRODUCTION: {
    AUDIT_ISSUE: "领料审核",
    REVERSE_ISSUE: "领料反审核"
  }
};
export const planSources = { SALES:"销售需求", SELF:"自建计划" };
export const stockInStatuses = {
  NOT_REQUIRED:"无需入库", PENDING:"待报废入库", STOCKED_IN:"已报废入库", REVERSED:"已撤销入库"
};
export const closeStatusLabels = {
  未关闭: "未关闭", 自动关闭: "已关闭（自动）", 手动关闭: "已关闭（手动）",
  历史已关闭: "已关闭（历史）", 已关闭: "已关闭", 部分关闭: "部分关闭"
};
export const masterStatusLabels = { 启用: "已启用", 禁用: "已停用" };

export function wireFilterValue(labels: Record<string,string>, value: string): string {
  if (labels === masterStatusLabels && value === "停用") return "禁用";
  return Object.keys(labels).find(key => labels[key] === value) ?? value;
}

type TextFilter = {operator:string; value:string};

// Both list endpoints support a single comparison per field, not IN. Translate the
// displayed set before pagination, sharing the same predicate with CSV export.
export function wireStatusFilter(field:string, filter:TextFilter, labels:Record<string,string>, salesOrder:boolean) {
  const {operator,value} = filter;
  const wire = wireFilterValue(labels,value);
  const negative = operator === "不包含";
  const salesClose = salesOrder && field === "closeStatusLabel";
  if ((salesClose || labels === masterStatusLabels) && (operator === "包含" || negative)) {
    const term = labelFor(labels,value,value);
    const options = salesClose ? ["未关闭","自动关闭","手动关闭","历史已关闭"] : Object.keys(labels);
    const matches = options.filter(key=>labels[key].includes(term));
    const compare = negative ? "不等于" : "等于";
    if (salesClose && matches.length === 3 && !matches.includes("未关闭"))
      return {field:"closeStatus", filter:{operator:compare,value:"CLOSED"}};
    if (matches.length === 1) return {field,filter:{operator:compare,value:matches[0]}};
    if (!matches.length || matches.length === options.length)
      return {field,filter:{operator:Boolean(matches.length) !== negative ? "不为空" : "为空",value:""}};
  }
  return {field,filter:{operator,value:wire}};
}

export function labelFor(labels:Record<string,string>, value:unknown, fallback="未知状态待核对") {
  const key = String(value ?? "");
  return Object.prototype.hasOwnProperty.call(labels,key) ? labels[key] : fallback;
}
export function stockInStatusLabel(value:unknown) {
  return labelFor(stockInStatuses,value);
}
export function auditLabel(field:keyof typeof auditLabels, value:unknown, moduleCode?:unknown) {
  if (field === "action" && moduleCode != null) {
    const mod = String(moduleCode);
    const key = String(value ?? "");
    const scoped = moduleActionLabels[mod];
    if (scoped && Object.prototype.hasOwnProperty.call(scoped, key)) return scoped[key];
  }
  const names = {module:"模块", action:"动作", targetType:"对象", actorType:"主体"};
  return labelFor(auditLabels[field],value,"未知"+names[field]+"待核对");
}
export { formatDateTime as displayTime } from "../../shared/ui-constitution/dateFormat.ts";

export function purposeLabel(value:string) {
  if (value === "TEST" || value === "测试" || value === "测试账套") return "测试账套";
  if (value === "PROD" || value === "正式" || value === "正式账套") return "正式账套";
  return "未知用途待核对";
}
