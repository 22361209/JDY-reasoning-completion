import { stockAlertListEntry } from "./inventory/stock-alert/definition";

export const moduleCatalog = [
  {
    name: "销售管理",
    short: "销",
    groups: [
      { title: "销售业务", entries: [
        { id: "sales-catalog", label: "产品目录", module: "销售管理", mode: "shell", queryable: false, permissions: ["sales.catalog.read", "master.fitment.read", "master.fitment.manage"] },
        { id: "sales-inquiries", label: "询价处理", module: "销售管理", mode: "shell", queryable: false, permission: "sales.inquiry.use" },
        { id: "sales-prospects", label: "潜在客户", module: "销售管理", mode: "shell", queryable: false, permission: "sales.prospect.manage" },
        { id: "sales-quote-form", label: "销售报价单", module: "销售管理", mode: "form", queryable: true, dirty: true, permission: "sales.order.read" },
        { id: "sales-shipment-photos", label: "出货货照", module: "销售管理", mode: "shell", permission: "sales.shipment_photo.view" },
        { id: "sales-export-docs", label: "外贸单证 CI+PL", module: "销售管理", mode: "shell", permission: "sales.export_doc.view" },
        { id: "sales-kits", label: "控制臂套装（试运作）", module: "销售管理", mode: "shell", permission: "sales.kit.view" },
        { id: "sales-order-form", label: "销售订单", module: "销售管理", mode: "form", queryable: true, dirty: true, permission: "sales.order.read" },
        { id: "delivery-notice-form", label: "发货通知单", module: "销售管理", mode: "form", queryable: true, dirty: true, permission: "sales.out.read" },
        { id: "sales-out-form", label: "销售出库单", module: "销售管理", mode: "form", queryable: true, dirty: true, permission: "sales.out.read" },
        { id: "sales-return-form", label: "销售退货单", module: "销售管理", mode: "form", queryable: true, dirty: true, permission: "sales.out.read" }
      ] },
      { title: "报表查询", entries: [
        { id: "sales-detail", label: "销售明细", module: "销售管理", mode: "report", queryable: true, permission: "sales.order.read" },
        { id: "sales-summary", label: "销售汇总", module: "销售管理", mode: "report", queryable: true, permission: "sales.order.read" },
        { id: "sales-order-tracking", label: "销售订单跟踪", module: "销售管理", mode: "report", queryable: true, permission: "sales.order.read" }
      ] }
    ]
  },
  {
    name: "采购管理",
    short: "采",
    groups: [
      { title: "采购业务", entries: [
        { id: "purchase-requisition-list", label: "采购申请单", module: "采购管理", mode: "list", queryable: true, permission: "purchase.order.read" },
        { id: "purchase-order-form", label: "采购订单", module: "采购管理", mode: "form", queryable: true, dirty: true, permission: "purchase.order.read" },
        { id: "purchase-order-tracking", label: "采购订单执行跟踪", module: "采购管理", mode: "list", queryable: true, permission: "purchase.order.read" },
        { id: "purchase-in-form", label: "采购入库单", module: "采购管理", mode: "form", queryable: true, dirty: true, permission: "purchase.in.read" },
        { id: "purchase-return-form", label: "采购退货单", module: "采购管理", mode: "form", queryable: true, dirty: true, permission: "purchase.return.read" }
      ] },
      { title: "报表查询", entries: [
        { id: "purchase-summary-report", label: "采购汇总表", module: "采购管理", mode: "report", queryable: true, permission: "purchase.order.read" }
      ] }
    ]
  },
  {
    name: "库存管理",
    short: "库",
    groups: [
      { title: "库存业务", entries: [
        { id: "inventory-query-list", label: "库存查询", module: "库存管理", mode: "report", queryable: true, permission: "inventory.stock.view" },
        { id: "opening-stock-settings", label: "库存期初数", module: "库存管理", mode: "shell", permission: "inventory.opening_stock.manage" },
        stockAlertListEntry,
        { id: "transfer-out", label: "调拨出库单", module: "库存管理", mode: "shell", permission: "inventory.stock_transfer.read" },
        { id: "transfer-out-list", label: "调拨出库单列表", module: "库存管理", mode: "shell", permission: "inventory.stock_transfer.read" },
        { id: "transfer-in", label: "调拨入库单", module: "库存管理", mode: "shell", permission: "inventory.transfer.receive" },
        { id: "transfer-in-list", label: "调拨入库单列表", module: "库存管理", mode: "shell", permission: "inventory.transfer.receive" },
        { id: "stock-transfer-form", label: "历史调拨单查询", module: "库存管理", mode: "list", permission: "inventory.stock_transfer.read" },
        { id: "stock-count-form", label: "盘点单", module: "库存管理", mode: "form", queryable: true, dirty: true, permission: "inventory.stock_count.read" },
        { id: "stock-count-gain-form", label: "盘盈单", module: "库存管理", mode: "form", queryable: true, dirty: true, permission: "inventory.stock_count_gain.read" },
        { id: "stock-count-loss-form", label: "盘亏单", module: "库存管理", mode: "form", queryable: true, dirty: true, permission: "inventory.stock_count_loss.read" },
        { id: "other-in-form", label: "其他入库单", module: "库存管理", mode: "form", queryable: true, dirty: true, permission: "inventory.other_stock_in.read" },
        { id: "other-out-form", label: "其他出库单", module: "库存管理", mode: "form", queryable: true, dirty: true, permission: "inventory.other_stock_out.read" },
        { id: "in-transit-receive", label: "跨厂扫码签收", module: "库存管理", mode: "shell", permission: "inventory.transfer.receive" },
        { id: "in-transit", label: "跨厂在途调拨与差异", module: "库存管理", mode: "shell", permissions: ["inventory.stock_transfer.audit", "inventory.transfer.variance.manage"] }
      ] },
      { title: "报表查询", entries: [
        { id: "inventory-movement-detail", label: "商品收发明细", module: "库存管理", mode: "report", queryable: true, permission: "inventory.stock.view" }
      ] }
    ]
  },
  {
    name: "资金管理",
    short: "款",
    groups: [
      { title: "资金单据", entries: [
        { id: "cash-transfer-form", label: "资金转账单", module: "资金管理", mode: "form", dirty: true, permission: "finance.cash_transfer.audit" }
      ] },
    ]
  },
  {
    name: "生产管理",
    short: "产",
    groups: [
      { title: "生产执行", entries: [
        { id: "production-plan-list", label: "生产计划", module: "生产管理", mode: "list", queryable: true, permission: "production.task.read" },
        { id: "production-task-form", label: "生产任务单", module: "生产管理", mode: "form", queryable: true, permission: "production.task.read" },
        { id: "material-issue-form", label: "生产领料单", module: "生产管理", mode: "form", queryable: true, permission: "production.document.read" },
        { id: "material-return-form", label: "生产退料单", module: "生产管理", mode: "form", queryable: true, permission: "production.document.read" },
        { id: "material-scrap-form", label: "材料报废单", module: "生产管理", mode: "form", queryable: true, dirty: true, permission: "production.document.read" },
        { id: "product-in-form", label: "产品入库单", module: "生产管理", mode: "form", queryable: true, permission: "production.document.read" }
      ] },
      { title: "BOM 与报表", entries: [
        { id: "bom-query", label: "BOM 正向/反查", module: "生产管理", mode: "shell", queryable: false, permissions: ["master.data.manage", "production.task.read", "production.task.create", "inventory.stock.view"] },
        { id: "production-routing", label: "工艺路线", module: "生产管理", mode: "shell", permission: "production.routing.read" },
        { id: "bom-list", label: "BOM维护", module: "生产管理", mode: "list", queryable: true, permission: "master.data.manage" },
        { id: "kit-analysis-list", label: "齐套分析", module: "生产管理", mode: "list", queryable: true, permission: "production.task.read" },
        { id: "task-track-report", label: "生产任务跟踪表", module: "生产管理", mode: "report", queryable: true, permission: "production.task.read" },
        { id: "material-scrap-summary", label: "材料报废统计", module: "生产管理", mode: "report", queryable: true, permission: "production.document.read" },
        { id: "welding-sop", label: "焊接图解 SOP", module: "生产管理", mode: "shell", permissions: ["production.welding_sop.view", "production.welding_sop.manage"] },
        { id: "relay-kanban", label: "齐套接力看板", module: "生产管理", mode: "shell", permission: "production.relayKanban.read" }
      ] }
    ]
  },
  {
    name: "质量管理",
    short: "质",
    groups: [
      { title: "图纸与检验", entries: [
        { id: "quality-drawing", label: "图纸与气泡规程", module: "质量管理", mode: "shell", permissions: ["quality.drawing.view", "quality.drawing.manage", "quality.spec.manage"] },
        { id: "quality-daily", label: "检验报告", queryable: true, module: "质量管理", mode: "shell", permissions: ["quality.inspection.view", "quality.inspection.record"] }
      ] }
    ]
  },
  {
    name: "委外管理",
    short: "委",
    groups: [
      { title: "委外业务", entries: [
        { id: "outsourcing-work-order-list", label: "委外加工单", module: "委外管理", mode: "list", queryable: true, permission: "production.document.read" },
        { id: "outsourcing-vendor-pool", label: "委外商在制物料台账", module: "委外管理", mode: "shell", queryable: false, permission: "production.document.read" },
        { id: "outsourcing-material-return-list", label: "委外毛坯退料单", module: "委外管理", mode: "shell", queryable: false, permission: "production.document.read" },
        { id: "outsourcing-issue-list", label: "委外发料单", module: "委外管理", mode: "list", queryable: true, permission: "production.document.read" },
        { id: "outsourcing-receipt-list", label: "委外产品入库单", module: "委外管理", mode: "list", queryable: true, permission: "production.document.read" },
        { id: "outsourcing-return-list", label: "委外产品退货单", module: "委外管理", mode: "list", queryable: true, permission: "production.document.read" },
        { id: "outsourcing-scrap-list", label: "委外产品报废单", module: "委外管理", mode: "list", queryable: true, permission: "production.document.read" }
      ] }
    ]
  },
  {
    name: "基础资料",
    short: "资",
    groups: [
      { title: "资料维护", entries: [
        { id: "product-master-list", label: "物料资料", module: "基础资料", mode: "list", queryable: true, permission: "master.product.read" },
        { id: "product-name-list", label: "物料名称", module: "基础资料", mode: "list", queryable: true, permission: "master.data.manage" },
        { id: "product-category-list", label: "物料分类", module: "基础资料", mode: "list", queryable: true, permission: "master.data.manage" },
        { id: "customer-material-price", label: "客户物料与价格", module: "基础资料", mode: "shell", queryable: false, permissions: ["master.customerMaterialPrice.read", "master.customerMaterialPrice.manage"] },
        { id: "supplier-material-price", label: "供应商物料与价格", module: "基础资料", mode: "shell", queryable: false, permissions: ["master.supplierMaterialPrice.read", "master.supplierMaterialPrice.manage"] },
        { id: "steel-costing", label: "钢材行情与批量核价", module: "基础资料", mode: "shell", queryable: false, permissions: ["master.supplierMaterialPrice.read", "master.supplierMaterialPrice.manage"] },
        { id: "unit-master-list", label: "计量单位", module: "基础资料", mode: "list", queryable: true, permission: "master.data.manage" },
        { id: "customer-master-list", label: "客户", module: "基础资料", mode: "list", queryable: true, permission: "master.data.manage" },
        { id: "supplier-master-list", label: "供应商", module: "基础资料", mode: "list", queryable: true, permission: "master.data.manage" },
        { id: "warehouse-master-list", label: "仓库", module: "基础资料", mode: "list", queryable: true, permission: "master.data.manage" },
        { id: "production-department-list", label: "生产部门", module: "基础资料", mode: "list", queryable: true, permission: "master.data.manage" },
        { id: "employee-master-list", label: "员工", module: "基础资料", mode: "list", queryable: true, permissions: ["master.data.manage", "system.role_permission.manage"] },
        { id: "financial-account-master-list", label: "账户资料", module: "基础资料", mode: "list", queryable: true, permission: "master.data.manage" }
      ] }
    ]
  },
  {
    name: "系统设置",
    short: "设",
    groups: [
      { title: "系统基础", entries: [
        { id: "account-set-settings", label: "账套管理", module: "系统设置", mode: "shell", permission: "system.account_set.manage" },
        { id: "numbering-rule-settings", label: "单据编号规则", module: "系统设置", mode: "shell", permission: "system.numbering_rule.manage" },
        { id: "security-settings", label: "安全设置", module: "系统设置", mode: "shell", permission: "system.security.manage" },
        { id: "notification-provider-settings", label: "通知渠道设置", module: "系统设置", mode: "shell", permission: "system.notification_provider.manage" },
        { id: "user-role-list", label: "用户与权限组", module: "系统设置", mode: "shell", permission: "system.role_permission.manage" },
        { id: "role-permission-settings", label: "权限矩阵", module: "系统设置", mode: "shell", permission: "system.role_permission.manage" },
        { id: "operation-log-list", label: "操作日志", module: "系统设置", mode: "list", queryable: true, permission: "system.audit_log.view" },
        { id: "export-template-settings", label: "导出模板", module: "系统设置", mode: "shell", permission: "system.print_template.manage" },
        { id: "print-template-settings", label: "打印模板", module: "系统设置", mode: "shell", permission: "system.print_template.manage" },
        { id: "business-params", label: "业务参数", module: "系统设置", mode: "shell", permission: "system.businessParams.read" }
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
