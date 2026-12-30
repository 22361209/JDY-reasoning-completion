import { PERMISSIONS } from "../shared/standards/permissions/permissionCatalog.generated.ts"
import { stockAlertListEntry } from "./inventory/stock-alert/definition";

export const moduleCatalog = [
  {
    name: "销售管理",
    short: "销",
    groups: [
      { title: "销售业务", entries: [
        { id: "sales-catalog", label: "产品目录", module: "销售管理", mode: "shell", queryable: false, permissions: [PERMISSIONS.SALES_CATALOG_READ, PERMISSIONS.MASTER_FITMENT_READ, PERMISSIONS.MASTER_FITMENT_MANAGE] },
        { id: "sales-inquiries", label: "询价处理", module: "销售管理", mode: "shell", queryable: false, permission: PERMISSIONS.SALES_INQUIRY_USE },
        { id: "sales-prospects", label: "潜在客户", module: "销售管理", mode: "shell", queryable: false, permission: PERMISSIONS.SALES_PROSPECT_MANAGE },
        { id: "sales-quote-form", label: "销售报价单", module: "销售管理", mode: "form", queryable: true, dirty: true, permission: PERMISSIONS.SALES_ORDER_READ },
        { id: "sales-shipment-photos", label: "出货货照", module: "销售管理", mode: "shell", permissions: [PERMISSIONS.SALES_SHIPMENT_PHOTO_VIEW, PERMISSIONS.SALES_SHIPMENT_PHOTO_CAPTURE] },
        { id: "sales-export-docs", label: "外贸单证 CI+PL", module: "销售管理", mode: "shell", permission: PERMISSIONS.SALES_EXPORT_DOC_VIEW },
        { id: "sales-kits", label: "控制臂套装（试运作）", module: "销售管理", mode: "shell", permission: PERMISSIONS.SALES_KIT_VIEW },
        { id: "sales-order-form", label: "销售订单", module: "销售管理", mode: "form", queryable: true, dirty: true, permission: PERMISSIONS.SALES_ORDER_READ },
        { id: "delivery-notice-form", label: "发货通知单", module: "销售管理", mode: "form", queryable: true, dirty: true, permission: PERMISSIONS.SALES_OUT_READ },
        { id: "sales-out-form", label: "销售出库单", module: "销售管理", mode: "form", queryable: true, dirty: true, permission: PERMISSIONS.SALES_OUT_READ },
        { id: "sales-return-form", label: "销售退货单", module: "销售管理", mode: "form", queryable: true, dirty: true, permission: PERMISSIONS.SALES_OUT_READ }
      ] },
      { title: "报表查询", entries: [
        { id: "sales-detail", label: "销售明细", module: "销售管理", mode: "report", queryable: true, permission: PERMISSIONS.SALES_ORDER_READ },
        { id: "sales-summary", label: "销售汇总", module: "销售管理", mode: "report", queryable: true, permission: PERMISSIONS.SALES_ORDER_READ },
        { id: "sales-order-tracking", label: "销售订单跟踪", module: "销售管理", mode: "report", queryable: true, permission: PERMISSIONS.SALES_ORDER_READ }
      ] }
    ]
  },
  {
    name: "采购管理",
    short: "采",
    groups: [
      { title: "采购业务", entries: [
        { id: "purchase-requisition-list", label: "采购申请单", module: "采购管理", mode: "list", queryable: true, permission: PERMISSIONS.PURCHASE_ORDER_READ },
        { id: "purchase-order-form", label: "采购订单", module: "采购管理", mode: "form", queryable: true, dirty: true, permission: PERMISSIONS.PURCHASE_ORDER_READ },
        { id: "purchase-order-tracking", label: "采购订单执行跟踪", module: "采购管理", mode: "list", queryable: true, permission: PERMISSIONS.PURCHASE_ORDER_READ },
        { id: "purchase-in-form", label: "采购入库单", module: "采购管理", mode: "form", queryable: true, dirty: true, permission: PERMISSIONS.PURCHASE_IN_READ },
        { id: "purchase-return-form", label: "采购退货单", module: "采购管理", mode: "form", queryable: true, dirty: true, permission: PERMISSIONS.PURCHASE_RETURN_READ }
      ] },
      { title: "报表查询", entries: [
        { id: "purchase-summary-report", label: "采购汇总表", module: "采购管理", mode: "report", queryable: true, permission: PERMISSIONS.PURCHASE_ORDER_READ }
      ] }
    ]
  },
  {
    name: "库存管理",
    short: "库",
    groups: [
      { title: "库存业务", entries: [
        { id: "inventory-query-list", label: "库存查询", module: "库存管理", mode: "report", queryable: true, permission: PERMISSIONS.INVENTORY_STOCK_VIEW },
        { id: "opening-stock-settings", label: "库存期初数", module: "库存管理", mode: "shell", permission: PERMISSIONS.INVENTORY_OPENING_STOCK_MANAGE },
        stockAlertListEntry,
        { id: "transfer-out", label: "调拨出库单", module: "库存管理", mode: "shell", permission: PERMISSIONS.INVENTORY_STOCK_TRANSFER_READ },
        { id: "transfer-out-list", label: "调拨出库单列表", module: "库存管理", mode: "shell", permission: PERMISSIONS.INVENTORY_STOCK_TRANSFER_READ },
        { id: "transfer-in", label: "调拨入库单", module: "库存管理", mode: "shell", permission: PERMISSIONS.INVENTORY_TRANSFER_RECEIVE },
        { id: "transfer-in-list", label: "调拨入库单列表", module: "库存管理", mode: "shell", permission: PERMISSIONS.INVENTORY_TRANSFER_RECEIVE },
        { id: "stock-transfer-form", label: "历史调拨单查询", module: "库存管理", mode: "list", permission: PERMISSIONS.INVENTORY_STOCK_TRANSFER_READ },
        { id: "stock-count-form", label: "盘点单", module: "库存管理", mode: "form", queryable: true, dirty: true, permission: PERMISSIONS.INVENTORY_STOCK_COUNT_READ },
        { id: "stock-count-gain-form", label: "盘盈单", module: "库存管理", mode: "form", queryable: true, dirty: true, permission: PERMISSIONS.INVENTORY_STOCK_COUNT_GAIN_READ },
        { id: "stock-count-loss-form", label: "盘亏单", module: "库存管理", mode: "form", queryable: true, dirty: true, permission: PERMISSIONS.INVENTORY_STOCK_COUNT_LOSS_READ },
        { id: "other-in-form", label: "其他入库单", module: "库存管理", mode: "form", queryable: true, dirty: true, permission: PERMISSIONS.INVENTORY_OTHER_STOCK_IN_READ },
        { id: "other-out-form", label: "其他出库单", module: "库存管理", mode: "form", queryable: true, dirty: true, permission: PERMISSIONS.INVENTORY_OTHER_STOCK_OUT_READ },
        { id: "in-transit-receive", label: "跨厂扫码签收", module: "库存管理", mode: "shell", permission: PERMISSIONS.INVENTORY_TRANSFER_RECEIVE },
        { id: "in-transit", label: "跨厂在途调拨与差异", module: "库存管理", mode: "shell", permissions: [PERMISSIONS.INVENTORY_STOCK_TRANSFER_AUDIT, PERMISSIONS.INVENTORY_TRANSFER_VARIANCE_MANAGE] }
      ] },
      { title: "报表查询", entries: [
        { id: "inventory-movement-detail", label: "商品收发明细", module: "库存管理", mode: "report", queryable: true, permission: PERMISSIONS.INVENTORY_STOCK_VIEW }
      ] }
    ]
  },
  {
    name: "资金管理",
    short: "款",
    groups: [
      { title: "资金单据", entries: [
        { id: "cash-transfer-form", label: "资金转账单", module: "资金管理", mode: "form", dirty: true, permission: PERMISSIONS.FINANCE_CASH_TRANSFER_AUDIT }
      ] },
    ]
  },
  {
    name: "生产管理",
    short: "产",
    groups: [
      { title: "生产执行", entries: [
        { id: "production-plan-list", label: "生产计划", module: "生产管理", mode: "list", queryable: true, permission: PERMISSIONS.PRODUCTION_TASK_READ },
        { id: "production-task-form", label: "生产任务单", module: "生产管理", mode: "form", queryable: true, permission: PERMISSIONS.PRODUCTION_TASK_READ },
        { id: "material-issue-form", label: "生产领料单", module: "生产管理", mode: "form", queryable: true, permission: PERMISSIONS.PRODUCTION_DOCUMENT_READ },
        { id: "material-return-form", label: "生产退料单", module: "生产管理", mode: "form", queryable: true, permission: PERMISSIONS.PRODUCTION_DOCUMENT_READ },
        { id: "material-scrap-form", label: "材料报废单", module: "生产管理", mode: "form", queryable: true, dirty: true, permission: PERMISSIONS.PRODUCTION_DOCUMENT_READ },
        { id: "product-in-form", label: "产品入库单", module: "生产管理", mode: "form", queryable: true, permission: PERMISSIONS.PRODUCTION_DOCUMENT_READ }
      ] },
      { title: "BOM 与报表", entries: [
        { id: "bom-query", label: "BOM 正向/反查", module: "生产管理", mode: "shell", queryable: false, permissions: [PERMISSIONS.MASTER_DATA_MANAGE, PERMISSIONS.PRODUCTION_TASK_READ, PERMISSIONS.PRODUCTION_TASK_CREATE, PERMISSIONS.INVENTORY_STOCK_VIEW] },
        { id: "production-routing", label: "工艺路线", module: "生产管理", mode: "shell", permission: PERMISSIONS.PRODUCTION_ROUTING_READ },
        { id: "bom-list", label: "BOM维护", module: "生产管理", mode: "list", queryable: true, permission: PERMISSIONS.MASTER_DATA_MANAGE },
        { id: "kit-analysis-list", label: "齐套分析", module: "生产管理", mode: "list", queryable: true, permission: PERMISSIONS.PRODUCTION_TASK_READ },
        { id: "task-track-report", label: "生产任务跟踪表", module: "生产管理", mode: "report", queryable: true, permission: PERMISSIONS.PRODUCTION_TASK_READ },
        { id: "material-scrap-summary", label: "材料报废统计", module: "生产管理", mode: "report", queryable: true, permission: PERMISSIONS.PRODUCTION_DOCUMENT_READ },
        { id: "welding-sop", label: "焊接图解 SOP", module: "生产管理", mode: "shell", permissions: [PERMISSIONS.PRODUCTION_WELDING_SOP_VIEW, PERMISSIONS.PRODUCTION_WELDING_SOP_MANAGE] },
        { id: "relay-kanban", label: "齐套接力看板", module: "生产管理", mode: "shell", permission: PERMISSIONS.PRODUCTION_RELAY_KANBAN_READ }
      ] }
    ]
  },
  {
    name: "质量管理",
    short: "质",
    groups: [
      { title: "图纸与检验", entries: [
        { id: "quality-drawing", label: "图纸与气泡规程", module: "质量管理", mode: "shell", permissions: [PERMISSIONS.QUALITY_DRAWING_VIEW, PERMISSIONS.QUALITY_DRAWING_MANAGE, PERMISSIONS.QUALITY_SPEC_MANAGE] },
        { id: "quality-daily", label: "检验报告", queryable: true, module: "质量管理", mode: "shell", permissions: [PERMISSIONS.QUALITY_INSPECTION_VIEW, PERMISSIONS.QUALITY_INSPECTION_RECORD] }
      ] }
    ]
  },
  {
    name: "委外管理",
    short: "委",
    groups: [
      { title: "委外业务", entries: [
        { id: "outsourcing-work-order-list", label: "委外加工单", module: "委外管理", mode: "list", queryable: true, permission: PERMISSIONS.PRODUCTION_DOCUMENT_READ },
        { id: "outsourcing-vendor-pool", label: "委外商在制物料台账", module: "委外管理", mode: "shell", queryable: false, permission: PERMISSIONS.PRODUCTION_DOCUMENT_READ },
        { id: "outsourcing-material-return-list", label: "委外毛坯退料单", module: "委外管理", mode: "shell", queryable: false, permission: PERMISSIONS.PRODUCTION_DOCUMENT_READ },
        { id: "outsourcing-issue-list", label: "委外发料单", module: "委外管理", mode: "list", queryable: true, permission: PERMISSIONS.PRODUCTION_DOCUMENT_READ },
        { id: "outsourcing-receipt-list", label: "委外产品入库单", module: "委外管理", mode: "list", queryable: true, permission: PERMISSIONS.PRODUCTION_DOCUMENT_READ },
        { id: "outsourcing-return-list", label: "委外产品退货单", module: "委外管理", mode: "list", queryable: true, permission: PERMISSIONS.PRODUCTION_DOCUMENT_READ },
        { id: "outsourcing-scrap-list", label: "委外产品报废单", module: "委外管理", mode: "list", queryable: true, permission: PERMISSIONS.PRODUCTION_DOCUMENT_READ }
      ] }
    ]
  },
  {
    name: "基础资料",
    short: "资",
    groups: [
      { title: "资料维护", entries: [
        { id: "product-master-list", label: "物料资料", module: "基础资料", mode: "list", queryable: true, permission: PERMISSIONS.MASTER_PRODUCT_READ },
        { id: "product-name-list", label: "物料名称", module: "基础资料", mode: "list", queryable: true, permission: PERMISSIONS.MASTER_DATA_MANAGE },
        { id: "product-category-list", label: "物料分类", module: "基础资料", mode: "list", queryable: true, permission: PERMISSIONS.MASTER_DATA_MANAGE },
        { id: "customer-material-price", label: "客户物料与价格", module: "基础资料", mode: "shell", queryable: false, permissions: [PERMISSIONS.MASTER_CUSTOMER_MATERIAL_PRICE_READ, PERMISSIONS.MASTER_CUSTOMER_MATERIAL_PRICE_MANAGE] },
        { id: "supplier-material-price", label: "供应商物料与价格", module: "基础资料", mode: "shell", queryable: false, permissions: [PERMISSIONS.MASTER_SUPPLIER_MATERIAL_PRICE_READ, PERMISSIONS.MASTER_SUPPLIER_MATERIAL_PRICE_MANAGE] },
        { id: "steel-costing", label: "钢材行情与批量核价", module: "基础资料", mode: "shell", queryable: false, permissions: [PERMISSIONS.MASTER_SUPPLIER_MATERIAL_PRICE_READ, PERMISSIONS.MASTER_SUPPLIER_MATERIAL_PRICE_MANAGE] },
        { id: "unit-master-list", label: "计量单位", module: "基础资料", mode: "list", queryable: true, permission: PERMISSIONS.MASTER_DATA_MANAGE },
        { id: "customer-master-list", label: "客户", module: "基础资料", mode: "list", queryable: true, permission: PERMISSIONS.MASTER_DATA_MANAGE },
        { id: "supplier-master-list", label: "供应商", module: "基础资料", mode: "list", queryable: true, permission: PERMISSIONS.MASTER_DATA_MANAGE },
        { id: "warehouse-master-list", label: "仓库", module: "基础资料", mode: "list", queryable: true, permission: PERMISSIONS.MASTER_DATA_MANAGE },
        { id: "production-department-list", label: "生产部门", module: "基础资料", mode: "list", queryable: true, permission: PERMISSIONS.MASTER_DATA_MANAGE },
        { id: "employee-master-list", label: "员工", module: "基础资料", mode: "list", queryable: true, permissions: [PERMISSIONS.MASTER_DATA_MANAGE, PERMISSIONS.SYSTEM_ROLE_PERMISSION_MANAGE] },
        { id: "financial-account-master-list", label: "账户资料", module: "基础资料", mode: "list", queryable: true, permission: PERMISSIONS.MASTER_DATA_MANAGE }
      ] }
    ]
  },
  {
    name: "系统设置",
    short: "设",
    groups: [
      { title: "系统基础", entries: [
        { id: "account-set-settings", label: "账套管理", module: "系统设置", mode: "shell", permission: PERMISSIONS.SYSTEM_ACCOUNT_SET_MANAGE },
        { id: "numbering-rule-settings", label: "单据编号规则", module: "系统设置", mode: "shell", permission: PERMISSIONS.SYSTEM_NUMBERING_RULE_MANAGE },
        { id: "security-settings", label: "安全设置", module: "系统设置", mode: "shell", permission: PERMISSIONS.SYSTEM_SECURITY_MANAGE },
        { id: "notification-provider-settings", label: "通知渠道设置", module: "系统设置", mode: "shell", permission: PERMISSIONS.SYSTEM_NOTIFICATION_PROVIDER_MANAGE },
        { id: "user-role-list", label: "用户与权限组", module: "系统设置", mode: "shell", permission: PERMISSIONS.SYSTEM_ROLE_PERMISSION_MANAGE },
        { id: "role-permission-settings", label: "权限矩阵", module: "系统设置", mode: "shell", permission: PERMISSIONS.SYSTEM_ROLE_PERMISSION_MANAGE },
        { id: "operation-log-list", label: "操作日志", module: "系统设置", mode: "list", queryable: true, permission: PERMISSIONS.SYSTEM_AUDIT_LOG_VIEW },
        { id: "export-template-settings", label: "导出模板", module: "系统设置", mode: "shell", permission: PERMISSIONS.SYSTEM_PRINT_TEMPLATE_MANAGE },
        { id: "print-template-settings", label: "打印模板", module: "系统设置", mode: "shell", permission: PERMISSIONS.SYSTEM_PRINT_TEMPLATE_MANAGE },
        { id: "business-params", label: "业务参数", module: "系统设置", mode: "shell", permission: PERMISSIONS.SYSTEM_BUSINESS_PARAMS_READ }
      ] }
    ]
  }
];

export const excludedModuleNames: string[] = [];

export const excludedModules = excludedModuleNames.map((name) => ({
  name,
  short: name.slice(0, 1),
  excluded: true,
  groups: []
}));
