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
  function walk(node, area=false) {
    if (!node.tag) return
    const attribute = name => node.props.find(p=>(p.arg?.content ?? p.name)===name)
    const cls = attribute("class")
    const names = (cls?.value?.content ?? cls?.exp?.content ?? "").match(/[\w-]+/g) ?? []
    for (const name of names) if (localClass.test(name) && !registeredClass(file,name)) fail("未授权动作条样式 " + name)
    const bar = /^(action-bar|ActionBar)$/.test(node.tag)
    if (node.tag==="ExportDocWorkbench" && attribute("commands")) checkItems(file,source,attribute("commands").exp.content,fail)
    if (bar) {
      const binding=source.match(/import\s+ActionBar\s+from\s+["']([^"']+)["']/)?.[1]
      if (!binding || resolve(root,dirname(file),binding)!==join(root,"components/ActionBar.vue")) fail("必须引用 components/ActionBar.vue")
      const expr = attribute("actions")?.exp?.content ?? ""
      checkItems(file,source,expr,fail)
    }
    // Exclude modal contents, row tools and secondary sections. Detect a sibling bypass
    // even in an unnamed header, and recognise a new toolbar in any component.
    if (/Dialog$|^dialog$/.test(node.tag)) area=false
    const parent = area || bar || node.tag==="DocumentCommandHeader" || node.tag==="header" ||
      attribute("role")?.value?.content==="toolbar" ||
      names.some(n=>localClass.test(n) || /^(?:qw-top|qw-actions|ir-bar|cost-switch|page-actions|document-command-actions|top-actions|page-header|page-toolbar|top-bar|doc-actions|action-strip|header-buttons)$/.test(n)) ||
      node.children.some(c=>c.tag==="ActionBar")
    if (area && /^(?:button|AppButton|app-button)$/i.test(node.tag)) raw.push(attribute("click")?.exp?.content || attribute("popovertarget")?.value?.content || attribute("type")?.value?.content || "submit")
    for (const child of node.children) walk(child,parent)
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
function checkArray(file, array, fail) {
  if (array?.type!=="ArrayExpression") return fail("无法追溯动作来源，请引用 defineAction")
  for (const item of array.elements) {
    if (file==="modules/sales/export-doc-core/ExportDocWorkbench.vue" && item?.type==="SpreadElement" &&
        item.argument.left?.name==="commands" && item.argument.right?.elements?.length===0) continue
    if (item?.callee?.name!=="defineAction") fail("动作须由 defineAction 创建")
    else if (item.arguments[1]?.properties?.some(p=>p.key?.name==="key" || p.key?.value==="key")) fail("禁止覆盖注册 ID")
  }
}
function checkItems(file, source, expr, fail) {
  // The two external builders return registered arrays with per-record enabled overrides.
  if (file==="components/StandardDocument.vue" && expr==="documentActions" && source.includes("computed(() => buildDocumentActions(props)")) return
  if (file==="modules/quality/InspectionReport.vue" && expr==="actions" && source.includes("computed(()=>reportActions(doc.value,")) return
  const path=source.match(/import\s*{[^}]*\bdefineAction\b[^}]*}\s*from\s*["']([^"']+)["']/)?.[1]
  if (!path || resolve(root,dirname(file),path.replace(/\.ts$/,""))!==join(root,"components/actions/actionRegistry")) fail("缺少统一注册表引用")
  if (expr.trim().startsWith("[") && !expr.includes("...createAction")) return checkArray(file,parseExpression(expr,ts),fail)
  const script=source.match(/<script\b[^>]*>([\s\S]*?)<\/script>/)?.[1] ?? ""
  const declarations=parseScript(script,ts).program.body.flatMap(s=>s.declarations ?? [])
  function builder(name) {
    const init=declarations.find(d=>d.id.name===name)?.init
    const value=init?.callee?.name==="computed" ? init.arguments[0].body : init
    return value?.callee?.property?.name==="map" ? value.callee.object : value
  }
  if (file==="components/DataListPage.vue" && [
    "documentBatchBusy ? displayedActions.map(item => ({ ...item, enabled: false })) : displayedActions",
    "[{ ...createAction, enabled: !documentBatchBusy && createAction.enabled }]"
  ].includes(expr)) {
    checkArray(file,builder("listToolbarActions"),fail)
    checkArray(file,builder("listMoreActions"),fail)
  } else checkArray(file,builder(expr),fail)
}
function checkIds(file, source, fail) {
  const factory = {
    "components/actions/documentActionRules.ts":"buildDocumentActions",
    "modules/quality/reportModel.ts":"reportActions"
  }[file]
  if (factory) {
    const fn=parseScript(source,ts).program.body.find(s=>s.declaration?.id?.name===factory)?.declaration
    const value=fn?.body.body.find(s=>s.type==="ReturnStatement")?.argument
    checkArray(file,value?.callee?.property?.name==="map" ? value.callee.object : value,fail)
  }
  if (file==="components/actions/actionRegistry.ts") return
  const uncommented = source.replace(/<!--[\s\S]*?-->|\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm,"")
  for (const match of uncommented.matchAll(/\bdefineAction\s*\(\s*([^,\n)]+)/g)) {
    const key=match[1].trim()
    if (file==="modules/master-data/MasterDataRecordPage.vue" && key==='statusText.value === "禁用" ? "enable" : "disable"') continue
    if (!/^['"]\w+['"]$/.test(key) || !approved.has(key.slice(1,-1))) fail("未知按钮 " + key)
  }
}

function checkCss(file, css, fail) {
  if (!/toolbar|action-?bar|header-actions|desk-commands|primary-action|command-trigger|uc-btn|app-button|ir-bar|qw-actions|uc-bar|data-action/i.test(css)) return
  postcss.parse(css).walkRules(rule=>{
    const selector=rule.selector
    for (const [,name] of selector.matchAll(/\.([\w-]+)/g)) {
      if (localClass.test(name) && !registeredClass(file,name)) fail("未授权动作条样式 " + name)
    }
    const path = [rule.parent.selector,selector].join(" ").toLowerCase()
    if (!/toolbar|action-?bar|header-actions|desk-commands|primary-action|command-trigger|uc-btn|app-button|ir-bar|qw-actions|uc-bar|data-action/i.test(path)) return
    const command = /\.(?:action-bar|desk-commands|doc-toolbar|list-toolbar|page-header-actions|ir-bar|qw-actions|uc-bar|command-trigger)\b/.test(path)
    const desktop = command && /button|btn|primary-action|command-trigger|data-action|ghost/.test(path)
    const disabled = /:disabled|\[disabled\]/.test(path.replaceAll(":not(:disabled)",""))
    const ghost = /ghost|batch-actions.*:not\(\.app-button--primary/.test(path)
    for (const d of rule.nodes) {
      if (d.type!=="decl") continue
      const prop=d.prop.toLowerCase(), value=d.value.toLowerCase()
      const reject = () => fail(path+" { "+d.toString()+" }")
      const touch = file==="styles/workspace.css" && selector===":is(.sp-hand,.hand,.welding-desk.mobile) .desk-commands button" // 44px mobile hit targets
      if (desktop && !touch && /^(min-)?height$/.test(prop) && !/^(32px|var\(--erp-control-height-regular\))$/.test(value)) reject()
      if (disabled && prop.startsWith("border") && (/dashed/.test(value) || ghost && !/^(0|none|transparent)$/.test(value))) reject()
      if (ghost && disabled && prop==="color" && value!=="#64748b") reject()
      if (/^background/.test(prop)) {
        if (ghost && disabled && !/^(transparent|none)$/.test(value)) reject()
        if (disabled && /primary|blue|success/.test(value)) reject()
        if (desktop && !/:hover|:active/.test(selector) && /^(?:#(?!fff\b|ffffff\b)|rgb|hsl|blue|green)/.test(value)) reject()
        if ((/primary|create|data-action=.save/.test(path) || command && disabled) &&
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
  if (!file.endsWith(".css")) checkIds(file,source,fail)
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
  for (const css of [
    ".action-bar button { background-color:#123add }", ".wild-toolbar { display:flex }", ".doc-toolbar button { height:28px }",
    ...["#075bae","green"].map(color=>".action-bar .primary-action { background:"+color+" }"),
    ".doc-toolbar button:disabled { background:var(--uc-primary) }",
    ".action-bar button:disabled { border:1px dashed blue }",
    ".action-bar .ghost:disabled { background:var(--uc-disabled-bg) }"
  ]) assert.ok(scan("styles/workspace.css",css).length,css)
})
