import test from "node:test"
import { reportActions } from "../../modules/quality/reportModel.ts"
import assert from "node:assert/strict"
import { readdirSync, readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { dirname, join, resolve } from "node:path"
import { createRequire } from "node:module"
import { defineAction, normalizeActions, registeredActionKeys } from "./actionRegistry.ts"

const require = createRequire(import.meta.url)
const { parse } = require("@vue/compiler-dom")
const { parseExpression, parse: parseScript } = require("@babel/parser")
const postcss = require("postcss")
const root = fileURLToPath(new URL("../../", import.meta.url))
const read = file => readFileSync(join(root, file), "utf8")
const approval = "新增动作条按钮须先经老板批准后再注册到统一动作条按钮库"
// 事项 551 迁入已有业务按钮。修改此清单前须取得老板批准。
const approved = new Set((
  "audit auditShipment batchAttributes batchAudit batchClose batchDelete batchFreeze batchReverse " +
  "batchUnclose batchUnfreeze batchVoid bomStatusFilter cancel chinese clearSpec cloneDraft " +
  "cloneTemplate close closeEditor complete confirm copy copyKit cost " +
  "create defaultTemplate delete desktop disable drawingPackage edit editSpec " +
  "enable english export extra factoryPrices freeze fullscreen importData " +
  "inquiryHistory lastSplit lockDocument logout matchPreview packedEntry pasteText photoPdf " +
  "photoZip pickCustomer previewPrice priceAudit print prospectPool publish publishConfirm " +
  "publishSpec pushDown pushPurchaseIn pushSalesOut query quickProduct quickProspect quickSupplier " +
  "redReverse refresh refreshStock releasePhotos reloadSource renewLease restoreTemplate reverse " +
  "save saveNew showList sourceSelect splitSupply steelMarket stockAlert stockAlertSettings " +
  "submit templateHistory trialPallet unaudit unclose unfreeze uploadExcel void"
).split(" "))

// Only these existing tools may use the named local class. No directory exemptions.
const tools = {
  "components/SourceSelectorDialog.vue": "source-selector-toolbar", // source lookup
  "components/table/TableCoreHeaderCell.vue": "column-header-actions", // column filter
  "components/DataListPage.vue": "list-toolbar", // batch controls and audit filters
  "components/ActionBar.vue": "action-bar doc-toolbar", // shared implementation
  "modules/master-data/product/ProductPdfPreview.vue": "product-pdf-toolbar", // PDF zoom
  "modules/changelog/ReleaseNotesPage.vue": "release-toolbar", // version filters
  "modules/print/PrintTemplateDesigner.vue": "erp-settings-toolbar", // canvas tools
  "modules/print/DocumentPrintPreviewDialog.vue": "erp-settings-toolbar", // paper preview
  "modules/print/PrintTemplateList.vue": "erp-settings-toolbar", // template filters and naming
  "modules/quality/InspectionReport.vue": "erp-settings-toolbar", // A4 preview
  "modules/system/account-set/AccountSetSettingsPage.vue": "erp-settings-toolbar", // account forms
  "modules/system/permission/PermissionMatrixPage.vue": "role-toolbar erp-settings-toolbar", // role filters
  "modules/system/api-tokens/ApiTokensPage.vue": "erp-settings-toolbar", // API settings
  "modules/system/numbering/NumberingRuleSettingsPage.vue": "erp-settings-toolbar", // numbering fields
  "modules/purchase/LegacyPurchaseCleanup.vue": "erp-settings-toolbar", // historical filters
  "modules/sales/export-doc-core/ExportDocWorkbench.vue": "toolbar", // pallet fields and CI/PL preview
  "modules/sales/export-doc-core/workbench.css": "toolbar",
  "modules/inventory/opening-stock/OpeningStockPage.vue": "action-bar", // command alignment
  "features/shipment-photo/photos.css": "column-header-actions", // table filters
  "modules/sales/kit-core/kit.css": "column-header-actions",
  "modules/sales/export-doc-core/exportDocs.css": "column-header-actions",
  "styles/base.css": "column-header-actions action-bar list-toolbar master-record-toolbar product-pdf-toolbar source-selector-toolbar",
  "styles/workspace.css": "erp-settings-toolbar action-bar doc-toolbar list-toolbar source-selector-toolbar column-header-actions",
  "styles/shell.css": "action-bar doc-toolbar",
  "components/settings.css": "erp-settings-toolbar action-bar",
  "modules/print/printControls.css": "erp-settings-toolbar"
}
const localClass = /^(?:[\w-]+-)?(?:toolbar|action-?bar|header-actions)$/i
const registeredClass = (file, name) => tools[file]?.split(" ").includes(name)
// Existing non-page controls and settings outside item 551 are pinned by handler and
// multiplicity. Adding a button in the very same file still fails.
const legacy = {
  "features/shipment-photo/ShipmentCreate.vue": ["submit"], // 货照新建弹窗查找
  "modules/production/routing/RoutingDesk.vue": ["submit","submit"], // 绑定弹窗按码查找与查询
  "modules/sales/catalog-core/CatalogPage.vue": ["run(()=>load(page-1))","run(()=>load(1))","run(()=>load(n))","run(()=>load(pageCount))","run(()=>load(page+1))","submit"], // 页尾分页
  "modules/sales/catalog-core/InquiryWorkbenchPage.vue": ["submit"], // 评估弹窗查找
  "modules/sales/catalog-core/ProspectPoolDrawer.vue": ["open()","submit","run(()=>load(page-1))","run(()=>load(page+1))"], // 客户选择抽屉
  "app/App.vue": ["selectWorkTab('home')", "scrollTabs(-1)", "selectWorkTab(tab.id)", "requestTabClose(tab.id)", "scrollTabs(1)"], // 全局标签导航
  "components/ActionBar.vue": ["invoke(action)", "co.begin(co.doc.value)", "expanded = !expanded", "co.begin(co.doc.value)", "runMore(action)"], // 唯一动作组件的渲染、协同和折叠
  "components/DataListPage.vue": ["reviewNo=reviewNo?'':(selectedBillRows[0] ? reviewNumber(selectedBillRows[0]) : reviewNumbers[0])", "emit('queryBom', selectedBomRows[0])", "filterAudit('全部')", "filterAudit('待审核')", "filterAudit('已审核')", "clearListFilters"], // 一波列表速览、BOM 与快筛
  "components/ProductPresetSidebar.vue": ["emit('create','category')", "emit('manage','product-category-list')", "emit('toggle')", "emit('create','name')", "emit('manage','product-name-list')"], // 侧栏预设维护
  "components/SourceSelectorDialog.vue": ["applyKeyword", "resetFilters"], // 来源查找弹窗
  "components/StandardDocPage.vue": ["toggleFull"], // 明细全屏
  "components/StandardDocument.vue": ["stocks.refresh()"], // 库存联动插槽
  "components/table/ColumnFilterPopover.vue": ["emit('close')"], // 列筛选浮层
  "components/table/TableCoreHeaderCell.vue": ["emit('bulkFill', $event)", "emit('filter', $event)"], // 表格列头
  "features/shipment-photo/ShipmentPhotoMobileCapture.vue": ["refresh"], // 移动拍照
  "modules/changelog/ReleaseNotesPage.vue": ["tag = key"], // 版本筛选
  "modules/collaboration/Bell.vue": ["toggle"], // 消息浮层
  "modules/entry/EntryTools.vue": ["close", "apply"], // 粘贴预览
  "modules/master-data/MasterDataFormDialog.vue": ["emit('close')", "requestSave"], // 资料弹窗
  "modules/mobile/MobileCatalogView.vue": ["keyword=''", "submit", "picturesOnly=false", "picturesOnly=true"], // 移动目录筛选
  "modules/mobile/MobileShell.vue": ["$emit('menu')"], // 移动导航
  "modules/print/DocumentPrintPreviewDialog.vue": ["manage(true)", "manage(false)", "clean=true", "selected=layout.page.copyLabels.map((_,i)=>i)", "close", "pdf", "print"], // 纸张预览、联次选择
  "modules/print/PrintTemplateDesigner.vue": ["emit('copy')", "collapsed=!collapsed", "load(bill)", "bill=''; load('')", "large=true", "compare(r.revisionNo)"], // 打印画布微调与历史比对
  "modules/print/PrintTemplateList.vue": ["builtin && startName(builtin,true)", "resetFilters", "target=undefined", "submit"], // 模板列表筛选与命名
  "modules/purchase/LegacyPurchaseCleanup.vue": ["LegacyPurchaseCleanup-help", "load(page)"], // 旧采购清理工具
  "modules/quality/MobileInspectionSheet.vue": ["expanded = !expanded", "store.repair()"], // 移动检验修复与更多
  "modules/workspace/ReviewDrawer.vue": ["turn(-1)", "turn(1)"], // 速览翻页
  "shared/ui-constitution/PickerDialog.vue": ["full = !full"], // 选择窗口全屏
  "modules/inventory/plant-transfer-core/MobileTransferReceiveView.vue": ["leave", "reload"], // 移动签收
  "modules/master-data/fitment/FitmentEditor.vue": ["add(kind,-1)"], // 适配行新增
  "modules/master-data/import/MasterDataImportPage.vue": ["importState.downloadTemplate", "importState.resetWorkspace()"], // 导入向导模板与重置
  "modules/master-data/partner-price/PartnerPricePage.vue": ["create", "load(1)", "enabled=query=search='';findOwners();choose('')", "emit('import')", "adjusting=true", "audit()"], // 往来单位价格筛选与维护
  "modules/master-data/product/ProductPdfPreview.vue": ["changePage(-1)", "changePage(1)"], // PDF 翻页
  "modules/production/welding-sop-core/WeldingSopViewer.vue": ["expanded=true"], // 手机全屏入口
  "modules/sales/export-doc-core/ExportDocWorkbench.vue": ["fill(k); emit('change')", "preview='CI'", "preview='PL'"], // 装箱批填及 CI/PL 预览
  "modules/sales/kit-core/KitPackingCard.vue": ["confirm"], // 逐箱确认
  "modules/system/account-set/AccountSetSettingsPage.vue": ["openCreate", "reload", "repair", "backup", "restore", "locationAction(true)", "locationAction(false)", "activate", "reset", "dialog=false", "submit", "dialog=false", "switchTo(created.code)", "dialog=false", "submit"], // 账套配置表单与弹窗
  "modules/system/api-tokens/ApiTokensPage.vue": ["load", "show('新建 API 密钥')", "show('接入文档与 MCP 配置')"], // API 设置
  "modules/system/business-params/BusinessParamsView.vue": ["BusinessParamsView-help", "reset", "submit"], // 业务参数表单
  "modules/system/notification/NotificationProviderSettingsPage.vue": ["NotificationProviderSettingsPage-help"], // 通知设置说明
  "modules/system/numbering/NumberingRuleSettingsPage.vue": ["numbering-help"], // 编号说明
  "modules/system/permission/PermissionMatrixPage.vue": ["showMembers(1)", "open('删除用户组')", "saveSelectedRole"], // 角色成员工具
  "modules/system/security/SecuritySettingsPage.vue": ["SecuritySettingsPage-help"], // 安全设置说明
}
function checkVue(file, source, fail) {
  const template = parse(source, { parseMode:"sfc" }).children.find(n=>n.tag==="template")
  const raw = []
  const alias = source.match(/import\s+(\w+)\s+from\s+["'][^"']*\/ActionBar\.vue["']/)?.[1]
  function walk(node, area=false, content=false) {
    if (!node.tag) return
    const attribute = name => node.props.find(p=>(p.arg?.content ?? p.name)===name)
    const cls = attribute("class")
    const names = (cls?.value?.content ?? cls?.exp?.content ?? "").match(/[\w-]+/g) ?? []
    for (const name of names) if (localClass.test(name) && !registeredClass(file,name)) fail("未授权动作条样式 " + name)
    const bar = /^(action-bar|ActionBar)$/.test(node.tag) || node.tag===alias
    if (node.tag==="ExportDocWorkbench" && attribute("commands")) checkItems(file,source,attribute("commands").exp.content,fail)
    if (bar) {
      const binding=source.match(/import\s+\w+\s+from\s+["']([^"']*\/ActionBar\.vue)["']/)?.[1]
      if (!binding || resolve(root,dirname(file),binding)!==join(root,"components/ActionBar.vue")) fail("必须引用 components/ActionBar.vue")
      const expr = attribute("actions")?.exp?.content ?? ""
      checkItems(file,source,expr,fail)
    }
    // Exclude modal contents, row tools and secondary sections. Detect a sibling bypass
    // even in an unnamed header, and recognise a new toolbar in any component.
    // A card caption is content. An explicit toolbar inside it still counts.
    if (/Dialog$|^dialog$|^article$/.test(node.tag) || names.some(n=>/(^|-)card($|-)/.test(n))) {
      area=false
      content=true
    }
    const formBar = node.tag==="form" && names.some(n=>/(^|-)bar$/.test(n))
    const parent = area || bar || node.tag==="DocumentCommandHeader" || (node.tag==="header" && !content) || formBar ||
      attribute("role")?.value?.content==="toolbar" ||
      names.some(n=>localClass.test(n) || /^(?:qw-top|qw-actions|ir-bar|cost-switch|page-actions|document-command-actions|top-actions|page-header|page-toolbar|top-bar|doc-actions|action-strip|header-buttons)$/.test(n)) ||
      node.children.some(c=>c.tag==="ActionBar")
    if (area && /^(?:button|AppButton|app-button)$/i.test(node.tag)) raw.push(attribute("click")?.exp?.content || attribute("popovertarget")?.value?.content || attribute("type")?.value?.content || "submit")
    for (const child of node.children) walk(child,parent,content)
  }
  for (const child of template?.children ?? []) walk(child)
  const allowed = [...(legacy[file] ?? [])]
  for (const handler of raw) {
    const index = allowed.indexOf(handler)
    if (index < 0) fail("顶部手写按钮 " + handler)
    else allowed.splice(index,1)
  }
}

const ts = { plugins:["typescript"], sourceType:"module" }
// Resolve only the expression feeding :actions. Each binding carries its own
// lexical environment, so renaming a variable or a map parameter changes nothing.
function resolveAlias(node, scope) {
  const seen=new Set()
  while (node?.type==="Identifier" && !seen.has(node)) {
    seen.add(node)
    node=scope.get(node.name)
  }
  return node
}

// Record writes against the original binding, including writes through aliases.
// Unknown mutations and escapes are rejected only for collections reaching a bar.
function collectWrites(statements, scope, inherited) {
  const writes=new Map(inherited)
  // A closure mutating an outer array cannot borrow the declaration's scope
  // for its parameters. Require that it return a separately checked array.
  let nested=0
  function record(receiver, items) {
    while (receiver?.type==="MemberExpression") receiver=receiver.object
    if (receiver?.type!=="Identifier") return
    const target=resolveAlias(receiver,scope)
    if (!target) return
    writes.set(target,[...(writes.get(target) ?? []),...(nested ? [null] : items)])
  }
  function walk(node) {
    if (!node?.type) return
    const closure=/Function|Method/.test(node.type)
    if (closure) nested++
    if (node.type==="AssignmentExpression") record(node.left,[node])
    if (node.type==="CallExpression" || node.type==="OptionalCallExpression") {
      const {callee,arguments:args}=node
      if (callee.object) {
        const method=callee.computed ? callee.property.value : callee.property.name
        if (method==="push" || method==="unshift") record(callee.object,args)
        else if (method==="splice") {
          const dynamicOffset=args.slice(0,2).some(a=>a.type==="SpreadElement")
          record(callee.object,dynamicOffset ? [null] : args.slice(2))
        } else if (!["map","flatMap","filter","find","concat","some","every","includes","slice","at","length"].includes(method))
          record(callee.object,[null])
      }
      for (const arg of args) if (arg.type==="Identifier") record(arg,[null])
    }
    for (const child of Object.values(node)) {
      if (Array.isArray(child)) child.forEach(walk)
      else if (child?.type) walk(child)
    }
    if (closure) nested--
  }
  statements.forEach(walk)
  return writes
}

function bindings(statements, outer=new Map(), dir='') {
  const scope=new Map(outer)
  for (const statement of statements) {
    const decl=statement.declaration ?? statement
    for (const item of decl.declarations ?? []) scope.set(item.id.name,item.init)
    if (decl.type==="FunctionDeclaration") scope.set(decl.id.name,decl)
    if (decl.type==="ImportDeclaration") {
      for (const item of decl.specifiers) scope.set(item.local.name,{
        type:"Import", path:resolve(dir,decl.source.value), name:item.imported?.name
      })
    }
  }
  scope.writes=collectWrites(statements,scope,outer.writes)
  return scope
}

function checkItems(file, source, expr, fail) {
  if (!expr) return fail("缺少动作来源")
  const script=source.match(/<script\b[^>]*>([\s\S]*?)<\/script>/)?.[1] ?? ""
  const top=bindings(parseScript(script,ts).program.body,new Map(),dirname(join(root,file)))
  const registry=join(root,"components/actions/actionRegistry")
  const pathOf=imp=>imp.path.replace(/\.ts$/,"")
  const problem=()=>fail("无法追溯动作来源，请引用 defineAction")
  const active=new Set()
  function trace(node, scope, kind="list") {
    if (!node || active.has(node)) return problem()
    active.add(node)
    try {
      const writes=scope.writes?.get(node) ?? []
      if (writes.some(w=>w?.type==="AssignmentExpression")) return problem()
      if (kind==="list" || kind==="ids") {
        for (const item of writes) {
          if (item?.type==="SpreadElement") trace(item.argument,scope,kind)
          else trace(item,scope,kind==="ids"?"id":"action")
        }
      }
      inspect(node,scope,kind)
    } finally { active.delete(node) }
  }
  function returns(fn, scope, kind, args=[]) {
    if (!fn?.params) return problem()
    const inner=new Map(scope)
    inner.writes=scope.writes
    fn.params.forEach((p,i)=>inner.set(p.name,args[i]))
    if (fn.body.type!=="BlockStatement") return trace(fn.body,inner,kind)
    let count=0
    function visit(stmt, env) {
      if (!stmt) return
      if (stmt.type==="ReturnStatement") { count++; trace(stmt.argument,env,kind) }
      else if (stmt.type==="BlockStatement") {
        const local=bindings(stmt.body,env)
        for (const child of stmt.body) visit(child,local)
      } else if (stmt.type==="IfStatement") {
        visit(stmt.consequent,env)
        visit(stmt.alternate,env)
      } else if (/^(Switch|Try|For|While)/.test(stmt.type)) problem()
    }
    visit(fn.body,inner)
    if (!count) problem()
  }
  function inspect(node, scope, kind) {
    const check=(n,k=kind)=>trace(n,scope,k)
    if (node.type==="Binding") return node.check(kind)
    if (node.type==="Identifier") return check(scope.get(node.name))
    if (node.type==="ConditionalExpression") { check(node.consequent); return check(node.alternate) }
    if (["TSAsExpression","TSSatisfiesExpression","TSNonNullExpression"].includes(node.type)) return check(node.expression)
    if (node.type==="MemberExpression" && node.property.name==="value") return check(node.object)
    if (node.type==="LogicalExpression" && node.operator==="??") {
      // Parent :commands is checked at every ExportDocWorkbench call site.
      if (!(file==="modules/sales/export-doc-core/ExportDocWorkbench.vue" && node.left.name==="commands")) check(node.left)
      return check(node.right)
    }
    if (node.type==="ArrayExpression" && ["list","ids"].includes(kind)) {
      for (const item of node.elements) {
        if (item?.type==="SpreadElement") check(item.argument)
        else check(item,kind==="ids"?"id":"action")
      }
      return
    }
    if (kind==="id" && node.type==="StringLiteral") {
      if (!approved.has(node.value)) fail("未知按钮 "+node.value)
      return
    }
    if (node.type==="ObjectExpression" && ["action","options"].includes(kind)) {
      // A clone may change enabled/label, never its registered identity.
      const props=[...node.properties]
      if (kind==="action") {
        if (props[0]?.type!=="SpreadElement") return problem()
        check(props.shift().argument,"action")
      }
      if (props.some(p=>p.computed || !p.key || (p.key.name ?? p.key.value)==="key")) fail("禁止覆盖注册 ID")
      return
    }
    if (node.type!=="CallExpression") return problem()
    const {callee,arguments:args}=node
    const fn=resolveAlias(callee,scope)
    if (scope.writes?.get(fn)?.some(w=>w?.type==="AssignmentExpression")) return problem()
    if (fn?.type==="Import" && fn.name==="defineAction" && pathOf(fn)===registry) {
      if (kind!=="action") return problem()
      check(args[0],"id")
      if (args[1]) check(args[1],"options")
      return
    }
    if (callee.name==="computed") return returns(args[0],scope,kind)
    const method=callee.property?.name
    if (method==="concat") {
      check(callee.object)
      for (const arg of args) {
        const value=resolveAlias(arg,scope)
        if (arg.type==="SpreadElement") check(arg.argument)
        else if (value?.type==="ArrayExpression" || value?.callee?.property?.name==="concat") check(arg)
        else check(arg,kind==="ids"?"id":"action")
      }
      return
    }
    if (method==="filter" || method==="find") return check(callee.object,"list")
    if (method==="map" || method==="flatMap") {
      let used=false
      const param={type:"Binding",check:k=>{
        used=true
        check(callee.object,k==="id"?"ids":"list")
      }}
      returns(args[0],scope,method==="map"?"action":"list",[param])
      if (!used) check(callee.object,"list")
      return
    }
    const params=args.map(arg=>({type:"Binding",check:k=>check(arg,k)}))
    if (fn?.type==="Import") {
      const path=pathOf(fn)+".ts"
      if (!path.startsWith(root)) return problem()
      const external=bindings(parseScript(readFileSync(path,"utf8"),ts).program.body,new Map(),dirname(path))
      return returns(external.get(fn.name),external,kind,params)
    }
    return returns(fn,scope,kind,params)
  }
  trace(parseExpression(expr,ts),top)
}
// Only these exact selectors can set a non-standard height. A new descendant
// or a changed value still fails, even in the same stylesheet.
const auxiliaryHeights = {
  "styles/base.css": { ".column-bulk-popover .primary-action":"28px" }, // column fill popup
  "styles/workspace.css": { ":is(.sp-hand,.hand,.welding-desk.mobile) .desk-commands button":"44px" }, // mobile
  "features/shipment-photo/photos.css": { ".sp-hand .sp-bar .uc-btn":"44px" }, // photo capture
  "modules/mobile/mobile.css": { ".mw .mw-bar button,.mw #mw-actions button":"48px" }, // mobile bottom bar
  "modules/shell/QuickHelp.vue": { ".erp-shell .global-bar .quick-help > button":"28px" }, // shell help
  "modules/master-data/costing/cost.css": { // inline cost rows, not the AppButton commands
    ".cost :is(.cost-bar,.cost-row) > button:not(.app-button,.uc-btn,.modal-close),button.cost-ref":"28px",
    ".cost .cost-switch button.uc-btn,.cost .cost-bar button.uc-btn,.cost .cost-row button.uc-btn":"28px"
  }
}
const actionSelectors=new Set(registeredActionKeys.map(key=>key.toLowerCase()))
function checkCss(file, css, fail) {
  const relevant = /toolbar|action-?bar|header-actions|desk-commands|primary-action|command-(trigger|panel)|uc-btn|app-button|qw-actions|data-action|\bbar\b|page-header|top-actions|page-actions/i
  if (!relevant.test(css)) return
  postcss.parse(css).walkRules(rule=>{
    const selector=rule.selector
    for (const [,name] of selector.matchAll(/\.([\w-]+)/g)) {
      if (localClass.test(name) && !registeredClass(file,name)) fail("未授权动作条样式 " + name)
    }
    let path=selector.toLowerCase()
    for (let parent=rule.parent;parent;parent=parent.parent) {
      if (parent.selector) path=parent.selector.toLowerCase()+" "+path
    }
    if (!relevant.test(path)) return
    const registered=[...path.matchAll(/\[\s*data-action\s*=\s*["']?([\w-]+)/g)].some(([,id])=>actionSelectors.has(id))
    const command = registered || /\.(?:primary-action|app-button--primary)\b/.test(path) ||
      /\.(?:(?:[\w-]+-)?bar|desk-commands|doc-toolbar|list-toolbar|page-header(?:-actions)?|top-actions|page-actions|qw-actions|command-(?:trigger|panel))\b/.test(path)
    const desktop = command && /button|btn|primary-action|command-trigger|data-action|ghost/.test(path)
    const disabled = /:disabled|\[disabled\]/.test(path.replaceAll(":not(:disabled)",""))
    const ghost = /ghost|command-panel|batch-actions.*:not\(\.app-button--primary/.test(path)
    for (const d of rule.nodes) {
      if (d.type!=="decl") continue
      const prop=d.prop.toLowerCase(), value=d.value.toLowerCase()
      const reject = () => fail(path+" { "+d.toString()+" }")
      const auxiliary = auxiliaryHeights[file]?.[selector]===value
      if (desktop && !auxiliary && /^(min-)?height$/.test(prop) && !/^(32px|var\(--erp-control-height-regular\))$/.test(value)) reject()
      if (disabled && prop.startsWith("border") && (/dashed/.test(value) || ghost && !/^(0|none|transparent)$/.test(value))) reject()
      if (disabled && /^(border|border-color)$/.test(prop) && /blue|primary|#[\da-f]+|rgb|hsl/.test(value)) reject()
      if (ghost && disabled && prop==="color" && value!=="#64748b") reject()
      if (/^background/.test(prop)) {
        if (ghost && disabled && !/^(transparent|none)$/.test(value)) reject()
        if (disabled && /primary|blue|success/.test(value)) reject()
        if (desktop && !/:hover|:active/.test(selector) && /^(?:#(?!fff\b|ffffff\b)|rgb|hsl|blue|green)/.test(value)) reject()
        if ((registered || /primary|create/.test(path) || command && disabled) &&
            /^(#(?!fff\b|ffffff\b)|rgb|hsl|blue|green|var\(--(?:erp-color-|uc-)success)/.test(value)) reject()
      }
    }
  })
}
function scan(file, source) {
  const errors=[]
  const fail=msg=>errors.push(file+" "+msg+"。"+approval)
  if (file.endsWith(".vue")) {
    checkVue(file,source,fail)
    for (const [,css] of source.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/g)) checkCss(file,css,fail)
  }
  if (file.endsWith(".css")) checkCss(file,source,fail)
  // Also flag unreferenced literal IDs left behind in a script or helper.
  if (source.includes("defineAction") && !file.endsWith(".css")) {
    const script=file.endsWith(".vue") ? source.match(/<script\b[^>]*>([\s\S]*?)<\/script>/)?.[1] ?? "" : source
    for (const match of script.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g,"").matchAll(/\bdefineAction\s*\(\s*["'](\w+)["']\s*[,)]/g))
      if (!approved.has(match[1])) fail("未知按钮 "+match[1])
  }

  return errors
}

test("全站 Vue 顶栏、动作来源和桌面按钮样式遵守统一规范",()=>{
  const errors=[]
  for (const file of readdirSync(root,{recursive:true})) {
    if (/\.(vue|css|ts)$/.test(file)) errors.push(...scan(file,read(file)))
  }
  assert.equal(errors.join("\n"),"")
})

test("注册集锁定，未知 ID 不能生成按钮",()=>{
  const ids=[...read("components/actions/actionRegistry.ts").matchAll(/^\s*(\w+): \{ key: "(\w+)"/gm)]
  assert.deepEqual(new Set(registeredActionKeys),approved,approval)
  assert.equal(ids.length,approved.size,approval)
  for (const [,id,key] of ids) assert.equal(defineAction(id).key,key,approval)
  assert.throws(()=>defineAction("wild"),new RegExp(approval))
  const items=normalizeActions(["print","delete","publish","save"].map(k=>defineAction(k)),false,false,true)
  assert.deepEqual(items.map(a=>a.key),["save","publish","delete","print"])
  assert.equal(items[0].variant,"primary")
  const blank = (record,busy) => reportActions(undefined,{record,view:true},busy,false,false)
  assert.equal(blank(true,false).find(a=>a.key==="save").enabled,true)
  assert.equal(blank(true,false).find(a=>a.key==="audit").enabled,false)
  assert.equal(blank(false,false).find(a=>a.key==="save").enabled,false)
  assert.equal(blank(true,true).find(a=>a.key==="save").enabled,false)
  const opening = normalizeActions(["create","refresh","save"].map(k=>defineAction(k)),true,false,true)
  assert.deepEqual(opening.filter(a=>a.variant==="primary").map(a=>a.key),["save"])
  assert.throws(()=>normalizeActions([{key:"unknown"}]),new RegExp(approval))
})

test("错误示例应报错，表格行按钮、普通输入和注册动作应放行",()=>{
  const bad = [
    '<form class="bar"><button>查询</button></form>',
    '<form class="kit-bar tools"><span><button>查询</button></span></form>',
    '<form class="abc-bar"><button>保存</button></form>',
    '<section class="card"><header><form class="kit-bar"><button>保存</button></form></header></section>',
    '<header><div><button>保存</button></div></header>',
    '<div class="page-header-actions"><AppButton>导出</AppButton></div>',
    '<div class="doc-toolbar"><button>发布</button></div>',
    '<div class="new-toolbar"/>', '<div class="custom-actionbar"/>',
    '<ActionBar :actions="[{key:\'save\'}]" />',
    '<ActionBar :actions="[defineAction(\'wild\')]" />',
    '<ActionBar :actions="[defineAction(\'save\',{key:\'wild\'})]" />'
  ]
  const page = html => '<script setup>import ActionBar from "../../components/ActionBar.vue"; import { defineAction } from "../../components/actions/actionRegistry"</script><template>'+html+'</template>'
  for (const html of bad) assert.ok(scan("modules/mock/New.vue",page(html)).some(e=>e.includes(approval)),html)
  assert.deepEqual(scan("modules/mock/New.vue",page('<header><input/><ActionBar :actions="[defineAction(\'save\')]" /></header><td><button>查看</button></td>')),[])
  for (const html of [
    '<article><header><button>展开</button></header></article>',
    '<section class="stock-card"><header><button>收起</button></header></section>',
    '<header class="card-header"><button>展开</button></header>',
    '<form class="kit-bar"><input/><ActionBar :actions="[defineAction(\'query\')]" /></form>'
  ]) assert.deepEqual(scan("modules/mock/New.vue",page(html)),[])
  for (const css of [
    ...["green","#16a34a","var(--uc-success)"].map(color=>'.sales-pane button[data-action="matchPreview"] { background:'+color+' !important }'),
    ...["height","min-height"].map(prop=>'.sales-pane button[data-action = "matchPreview"] { '+prop+':28px !important }'),
    ".desk-commands button:disabled { border: 1px dashed blue }",
    ".kit-surface .kit-bar button { height:28px }",
    ".route form.bar button { background:blue }",
    ".sales-pane .uc-bar button { background-color:"+"green }",
    ".page .desk-commands { button:disabled { border-style:dashed } }",
    ".page .action-bar .command-panel button:disabled { background:var(--uc-disabled-bg) }",
    ".page .primary-action { height:28px }",
    ".action-bar button { background-color:#123add }", ".wild-toolbar { display:flex }", ".doc-toolbar button { height:28px }",
    ...["#075bae","green"].map(color=>".action-bar .primary-action { background:"+color+" }"),
    ".doc-toolbar button:disabled { background:var(--uc-primary) }",
    ".action-bar button:disabled { border:1px dashed blue }",
    ".action-bar .ghost:disabled { background:var(--uc-disabled-bg) }"
  ]) assert.ok(scan("styles/workspace.css",css).length,css)
})

test("动作来源可追溯到注册表，变量换名、辅助函数和 map 不得偷换 ID",()=>{
  const check = declarations=>scan("modules/mock/New.vue",
    '<script setup lang="ts">import ActionBar from "../../components/ActionBar.vue"; '+
    'import {defineAction as make} from "../../components/actions/actionRegistry"; '+declarations+
    '</script><template><ActionBar :actions="renamed"/></template>')
  for (const good of [
    'const alias=make;function build(id){const a=[alias("save")];a.push(alias(id));return a}const renamed=build("print")',
    'const a=[];a.unshift(make("save"));a.splice(1,0,...[make("query")]);const renamed=a.concat([make("print")])',
    'const base=[make("save")]; const renamed=computed(()=>base.map(row=>({...row,enabled:false})))',
    'function build(id){const entry=make(id);return [entry]} const renamed=build("save")',
    'const ids=["save","print"]; const renamed=computed(()=>ids.map(other=>make(other)))'
  ]) assert.deepEqual(check(good),[],good)
  for (const bad of [
    'function build(id){const a=[make("save")]; a.push(make(id)); return a} const renamed=build("rogue")',
    'const alias=make;const renamed=[alias("save")]; const other=renamed;other.unshift(alias("rogue"))',
    'const renamed=[make("save")];if(ok) renamed.splice(0,1,make("rogue"))',
    'const items=[make("save")]; const renamed=items.concat([make("rogue")])',
    'const items=[];items.push(...unknown);const renamed=[...items]',
    'const renamed=[];renamed[0]=make(dynamicId)',
    'function build(id){id="rogue";return [make(id)]}const renamed=build("save")',
    'const first=make("save");first.key="rogue";const renamed=[first]',
    'const renamed=[];unknownHelper(renamed)',
    'const renamed=[];function append(id){renamed.push(make(id))}append("rogue")',
    // Regression: stripping the map call validated only the source array.
    'const renamed=computed(()=>[make("save")].map(other=>({...other,key:"rogue"})))',
    'const base=[make("save")]; const renamed=computed(()=>base.map(row=>({...row,key:"rogue"})))',
    'const base=[make("save")]; const renamed=base.map(anyName=>({key:"rogue"}))',
    'const ids=["save","rogue"]; const renamed=ids.map(renamedKey=>make(renamedKey))',
    'function build(id){return [make(id)]} const renamed=build("rogue")',
    'const renamed=computed(()=>{if(busy) return [{key:"rogue"}];return [make("query")]})',
    'const list=[make("save")];const renamed=[...list,{key:"rogue"}]'
  ]) assert.ok(check(bad).some(e=>e.includes(approval)),bad)
})
