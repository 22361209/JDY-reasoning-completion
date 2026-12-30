import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";

const root = new URL("../../", import.meta.url);
const read = (path) => readFile(new URL(path, root), "utf8");

const [tokens, main, button, input, actionBar, queryBar, dataList, documentForm, baseCss, guide] = await Promise.all([
  read("frontend/src/styles/tokens.css"),
  read("frontend/src/main.ts"),
  read("frontend/src/components/ui/AppButton.vue"),
  read("frontend/src/components/ui/AppInput.vue"),
  read("frontend/src/components/ActionBar.vue"),
  read("frontend/src/components/list/ListQueryBar.vue"),
  read("frontend/src/components/DataListPage.vue"),
  read("frontend/src/components/DocumentForm.vue"),
  read("frontend/src/styles/base.css"),
  read("docs/10-前端体验与视觉规范.md")
]);

test("设计变量提供统一色彩、控件和表格密度", async () => {
  const css = await read("frontend/src/styles/workspace.css");
  const shell = await read("frontend/src/app/App.vue");
  const host = await read("frontend/src/modules/workspace/DocumentTabHost.vue");
  const bar = await read("frontend/src/components/TradeBar.vue");
  const search = await read("frontend/src/modules/shell/HomeFeatureSearch.vue");
  const controls = css.slice(css.indexOf(".erp-shell :is(.work-tab," )).split("}")[0];
  for (const token of [".work-tab", ".output-menu > button", ".action-bar > button", ".audit-switch button",
    "height: var(--erp-control-height-regular)", "white-space: nowrap", "flex-shrink: 0"]) assert(controls.includes(token),token);
  for (const [file,slot] of [[shell,"shell-topbar-collab-slot"],[actionBar,"doc-collab-action-slot"],[host,"collaboration-banner"]])
    assert(file.includes('data-slot="'+slot+'"'));
  assert(search.includes("event.shiftKey") && search.includes('!== "k"'));
  assert(search.includes("quickSearchWorkspace") && search.includes("lookup.cancel") && !search.includes("v-html"));
  assert(shell.includes("openDocumentFromModule({type,billNo})") && shell.includes("locateProduct(hit.code)"));
  assert(dataList.includes("<BillNumberCopy"));
  for (const label of ["全部", "待审核", "已审核"]) {
    assert(dataList.includes(`@click="filterAudit('${label}')">${label}</button>`));
  }
  assert.doesNotMatch(bar,/altDown|previewBoth|按住双显/);
  const { stripTypeScriptTypes } = await import("node:module");
  const load = async path => import("data:text/javascript,"+encodeURIComponent(stripTypeScriptTypes(await read("frontend/src/modules/"+path+".ts"))));
  const {parseTradeJson}=await load("../services/tradeJson");
  assert.equal(parseTradeJson('{"stockAvailable":99999999999999.9998}').stockAvailable,"99999999999999.9998");
  const {productionResponse}=await load("../services/productionResponse");
  const stockResponse=()=>new Response('{"stockAvailable":99999999999999.9998}',{headers:{"Content-Type":"application/json"}});
  assert.equal((await productionResponse(stockResponse(),"/api/production/material-issues")).data.stockAvailable,"99999999999999.9998");
  const parse=JSON.parse;
  try {
    JSON.parse=(value,reviver)=>parse(value,(k,v)=>reviver?reviver(k,v):v);
    assert.equal((await productionResponse(stockResponse(),"/api/production/material-issues")).data.stockAvailable,"100000000000000");
  } finally {JSON.parse=parse;}
  const {scheduleContext,visibleSections,failedBills,nextReview}=await load("workspace/assist");
  let lineCalls=0,signal;
  const query=async s=>{lineCalls++;signal=s;};
  const folded=scheduleContext(false,query);
  scheduleContext(true,query)();
  const cancel=scheduleContext(true,query);
  assert.equal(lineCalls,0);
  await new Promise(resolve=>setTimeout(resolve,260));
  assert.equal(lineCalls,1);
  cancel(); folded(); assert(signal.aborted);
  assert.deepEqual(visibleSections({stocks:[],documentChain:[]}),["stocks"]);
  assert.deepEqual(visibleSections({recentPrices:[],documentChain:[{}]}),["recentPrices","documentChain"]);
  const panel=await read("frontend/src/modules/workspace/LinePanel.vue");
  assert(panel.includes('<slot name="extra-sections"') && panel.includes('generation===id'));
  assert(panel.includes("props.sections") && panel.includes("partnerCode") && !panel.includes("fetchMasterCandidates"));
  assert((await read("frontend/src/modules/entry/EntryTools.vue")).includes("#extra-sections"));
  assert(search.includes("composing.value=false"));
  assert((await read("frontend/src/modules/outsourcing/OutsourcingDocumentForm.vue")).includes("line.sourceBalance=undefined"));
  assert(![...failedBills(["A"],[{ok:false,message:"版本冲突 abcde123-1234-1234-1234-123456789abc"}]).values()][0].includes("abcde123"));
  const drawer=await read("frontend/src/modules/workspace/ReviewDrawer.vue");
  assert(drawer.includes("@keydown.enter.prevent.stop") && drawer.includes("result.status===409"));
  assert.equal(nextReview("A",["A","B"],false,true),"A");
  assert.equal(nextReview("A",["A","B"],true,true),"B");
  assert.deepEqual([...failedBills(["A","B","C"],[{ok:true},{ok:false,message:"版本冲突"},{ok:true}])],[["B","版本冲突"]]);
  const {pushOverlay,restoreFocus}=await import("../../frontend/src/modules/workspace/overlayStack.ts");
  const closed=[];
  let listener;
  globalThis.window={addEventListener:(_,fn)=>listener=fn,removeEventListener:()=>listener=null};
  globalThis.document={querySelector:()=>null};
  try {
    const first=pushOverlay(()=>{closed.push("review");first();});
    const second=pushOverlay(()=>{closed.push("search");second();});
    const esc={key:"Escape",preventDefault(){},stopImmediatePropagation(){}};
    globalThis.document.querySelector=selector=>selector.includes("[role=dialog]")?{}:null;
    listener(esc);assert.deepEqual(closed,[]);globalThis.document.querySelector=()=>null;
    listener(esc);listener({...esc,repeat:true});
    assert.deepEqual(closed,["search"]);
    listener(esc);assert.deepEqual(closed,["search","review"]);assert.equal(listener,null);
    globalThis.HTMLElement=class {
      isConnected=true;
      closest(selector){return selector==="[inert]" && this.inert;}
      matches(selector){return selector===":disabled" && this.disabled;}
      focus(){document.activeElement=this;}
    };
    const inert=Object.assign(new HTMLElement(),{inert:true});
    const disabled=Object.assign(new HTMLElement(),{disabled:true});
    const available=new HTMLElement();
    document.querySelectorAll=()=>[inert,available];
    for (const previous of [inert,disabled]) {
      document.activeElement=null;
      restoreFocus(previous);
      assert.equal(document.activeElement,available);
    }
  } finally {delete globalThis.HTMLElement;delete globalThis.window;delete globalThis.document;}
  const { createQuickLookup,searchGroups } = await load("shell/quickLookup");
  const {shortcut} = await load("entry/useEntryKeyboard");
  assert.equal(shortcut("T",true,true,false,false),undefined);
  const {readdir} = await import("node:fs/promises");
  const src = new URL("frontend/src/",root);
  for (const name of await readdir(src,{recursive:true})) {
    if (!/\.(vue|ts)$/.test(name)) continue;
    const code = await read("frontend/src/"+name);
    assert.doesNotMatch(code,/\.(?:key|code)(?:\.toLowerCase\(\))?\s*={2,3}\s*["'](?:[Tt]|KeyT)["']|@key(?:down|up)(?=[^=\s]*\.shift\b)(?=[^=\s]*\.t\b)[^=\s]*=/,name);
  }
  const { previousHeat,shortage,weightWarning } = await load("workspace/lineHints");
  assert.equal(previousHeat([{heatLotNo:"000145"}],1),"000145");
  assert.equal(shortage("99999999999999.0001","99999999999999"),true);
  assert.equal(shortage("2.00","2"),false);
  assert.equal(shortage("2",""),false);
  assert.equal(weightWarning("2.1","2","1"),"");
  assert.equal(weightWarning("1","2",""),"");
  assert.match(weightWarning("1.8999","2","1"),/5%/);
  assert.deepEqual(searchGroups([{kind:"oe"},{kind:"document"},{kind:"product"}]).map(x=>x.title),["业务单据","物料档案","OE 号码"]);
  const lookup = createQuickLookup(), calls = [], results = [];
  let finish;
  const loadHit = (q,signal)=>new Promise(resolve=>{calls.push([q,signal]);finish=resolve});
  for(const q of ["12","old"," ABC "]) lookup.schedule(q,loadHit,x=>results.push(x));
  assert.equal(calls.length,0);
  await new Promise(resolve=>setTimeout(resolve,260));
  assert.deepEqual(calls.map(([q])=>q),["ABC"]);
  lookup.cancel();
  assert(calls[0][1].aborted);
  finish("stale");
  await Promise.resolve();
  assert.deepEqual(results,[]);
  const entry=await read("frontend/src/components/EntryTable.vue");
  assert(entry.includes('mode:()=>props.tradeForm ? businessMode.value : "BOTH"'));
  assert(entry.includes("table.value?.rendered") && entry.includes("legacy-layout-key"));
  assert(css.includes(".work-tab > .tab-close") && !css.includes(".work-tab > button"));
  assert.match(css,/\.form-head-fields textarea\s*\{[^}]*height: auto; min-height: 48px/);
  assert.doesNotMatch(css,/\.form-head-fields [^{}]*textarea[^{}]*\{[^}]*\bheight:\s*(?:32px|var\(--erp-control-height-regular\))/);
  assert(!css.includes("td span button:not") && !css.includes(".entry-inline-pill"));
  assert.match(entry, /<AppButton size="xs" variant="link"[^>]*@click="line.taxIncluded=/);
  for (const path of ["modules/shell/QuickHelp","components/TradeOutputMenu","components/table/ColumnSettingsDialog"]) {
    const source = await read("frontend/src/"+path+".vue");
    if (path.endsWith("Dialog")) {
      assert.match(source, /<AppDialog [^>]*:dirty="JSON.stringify\(columns\) !== initial"/);
      const guard = source.slice(source.indexOf("function missingCode"),source.indexOf("export interface"));
      const missing = Function(stripTypeScriptTypes(guard)+"return missingCode")();
      assert(missing([{key:"productCode",visible:false},{field:"partnerMaterialCode",visible:false}]));
      assert(!missing([{key:"productCode",visible:true},{field:"partnerMaterialCode",visible:false}]));
    } else {
      assert(source.includes("pushOverlay(") && source.includes("restoreFocus(prior)"));
      assert(source.includes("pointerdown"));
    }
  }
  const layoutSource = await read("frontend/src/app/storageMigration.ts") + "\n" +
    await read("frontend/src/components/table/useTableLayout.ts");
  const storage = new Map();
  const makeLayout = Function("computed","shallowRef","watch","columnScope","useColumnReorder","localStorage",
    stripTypeScriptTypes(layoutSource.replace(/^import .*$/gm,"").replace(/^export /gm,""))+"return useTableLayout")(
    fn=>({get value(){return fn();}}), value=>({value}), (key,cb)=>cb(key.value), key=>key, ()=>({}),
    {getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,value),removeItem:key=>storage.delete(key)});
  const salesKey = "form:sales-order/bld:entry-columns:sales-order:codes-v3";
  const legacyKey = "form:sales-order/bld:entry-columns:sales-order:PARTNER";
  const createLayout = () => makeLayout(()=>salesKey,()=>[
    {key:"productCode",title:"物料编码",visible:true},{key:"partnerMaterialCode",title:"客户料号",visible:false}
  ],()=>legacyKey);
  const bomKey = "form:bom/bld:bom-entry-columns:v1";
  const oldBomKey = "form:bom/jdy:bom-entry-columns:v1";
  const seeded = () => makeLayout(()=>bomKey,()=>[{key:"part",title:"配件"},{key:"qty",title:"数量"}]);
  storage.set(oldBomKey,'[{"key":"part","visible":false}]');
  assert.equal(seeded().columns.value[0].visible,false);
  assert(!storage.has(oldBomKey) && storage.has(bomKey));
  storage.set(oldBomKey,"[]");
  assert.equal(seeded().columns.value[0].visible,false);
  seeded().reset();
  assert(!storage.has(oldBomKey) && !storage.has(bomKey));
  assert.equal(seeded().columns.value[0].visible,true);
  const tracking = () => makeLayout(()=>"po-tracking",()=>[
    {key:"productCode",title:"物料编码"},{key:"partnerMaterialCode",title:"供应商料号"},
    {key:"actions",title:"操作"}
  ],undefined,()=>"tracking-columns-v2");
  storage.set("tracking-columns-v2",'["productCode","actions"]');
  assert.deepEqual(tracking().columns.value.map(c=>c.visible),[false,true,true]);
  tracking().reset();
  assert.deepEqual(tracking().columns.value.map(c=>c.visible),[true,true,true]);
  const priorSales = "form:sales-order/jdy:entry-columns:sales-order:PARTNER";
  storage.set(priorSales,'[{"key":"partnerMaterialCode","visible":true,"width":213}]');
  const layout = createLayout();
  assert(!storage.has(priorSales) && storage.has(salesKey));
  assert.equal(layout.columns.value.find(c=>c.key==="partnerMaterialCode").width,213);
  const codeVisibility = table => ["productCode","partnerMaterialCode"].map(key=>table.columns.value.find(c=>c.key===key).visible);
  assert.deepEqual(codeVisibility(layout),[false,true]);
  layout.persist(layout.columns.value.map(c=>({...c,visible:false})));
  assert.deepEqual(codeVisibility(layout),[true,false]);
  storage.set(priorSales,storage.get(legacyKey));
  const oldSalesKey = salesKey.replace("/bld:", "/jdy:");
  storage.set(oldSalesKey,storage.get(salesKey));
  layout.reset();
  for (const key of [priorSales,legacyKey,oldSalesKey]) assert(!storage.has(key));
  assert.equal(storage.get(salesKey),"[]");
  assert.deepEqual(codeVisibility(createLayout()),[true,false]);
  for(const [file,slot] of [[shell,"shell-topbar-collab-slot"],[css,"doc-collab-action-slot"],[host,"collaboration-banner"]])
    assert(file.replaceAll(/\s/g,"").replaceAll(";}","}").includes('[data-slot="'+slot+'"]:empty{display:none}'));
  const {stockWarnings,stockKey,pendingIssue}=await load("workspace/lineHints");
  const item={productCode:"P",warehouseCode:"W",qty:"6"};
  const key=stockKey(item), stock=new Map([[key,"10"]]);
  assert.equal(stockWarnings([item,{...item,warehouseCode:"B"}],stock).size,0);
  assert.match(stockWarnings([item,item],stock).get(key),/合计 12.*10/);
  assert.equal(pendingIssue("99999999999999.0001","99999999999999"),"0.0001");
  assert.equal(pendingIssue("bad","1"),"");
  assert(search.includes("event.keyCode===229") && search.includes("props.switching") && search.includes('maxlength="64"'));
  assert((await read("frontend/src/modules/inventory/stock-count/useStockCountDocument.ts")).includes('validBatchQuantity(value,"stockCount")'));

  for (const token of [
    "--erp-color-primary",
    "--erp-color-danger",
    "--erp-color-focus-ring",
    "--erp-control-height-compact: 28px",
    "--erp-control-height-regular: 32px",
    "--erp-table-row-list: 31px",
    "--erp-table-row-entry: 31px",
    "--erp-table-row-header: 31px"
  ]) assert(tokens.includes(token), `缺少设计变量 ${token}`);
  assert(main.indexOf('import "./styles/tokens.css"') < main.indexOf('import "./styles/base.css"'));
});

test("公共按钮覆盖层级、尺寸、焦点和 loading 禁用", () => {
  for (const variant of ['"default" | "primary" | "danger" | "create" | "source"', '"compact" | "regular"', ":disabled=\"disabled || loading\"", ":aria-busy=\"loading || undefined\"", ".app-button:focus-visible"]) {
    assert(button.includes(variant), `按钮合同缺失 ${variant}`);
  }
  assert(button.includes("prefers-reduced-motion"));
});

test("公共输入框保留 v-model 并覆盖两档尺寸和状态", () => {
  assert(input.includes('emit(\'update:modelValue\''));
  assert(input.includes('"compact" | "regular"'));
  assert(input.includes(".app-input:focus-visible"));
  assert(input.includes(".app-input:disabled"));
  assert(input.includes(".app-input:read-only"));
});

test("共享动作栏使用公共按钮且保留动作协议", () => {
  assert(actionBar.includes('import AppButton from "./ui/AppButton.vue"'));
  assert(actionBar.includes(":variant=\"action.variant\""));
  assert(actionBar.includes(":data-testid=\"action.testId\""));
  assert(actionBar.includes(":disabled=\"!action.enabled\""));
  assert(actionBar.includes('"primary-action": action.variant === "primary"'));
  assert(actionBar.includes('"danger-action": action.variant === "danger"'));
});

test("通用列表和单据组件的控件尺寸", () => {
  assert.equal((dataList.match(/<ActionBar\b/g) ?? []).length, 2);
  assert.doesNotMatch(dataList, /<ActionBar\b[^>]*\bsize="compact"/);
  assert.match(actionBar, /size: "regular"/);
  assert(dataList.includes("computed<ActionBarItem[]>"));
  assert(documentForm.includes("<StandardDocument"));
  assert(!actionBar.includes("size: \"compact\""), "单据动作栏默认应保持 regular");
});

test("查询栏替换控件但保留查询、重置和键盘行为", () => {
  assert(queryBar.includes('import AppSearchTagInput from "../ui/AppSearchTagInput.vue"'));
  assert(queryBar.includes('data-testid="list-keyword"'));
  assert(queryBar.includes('data-testid="list-query"'));
  assert(queryBar.includes('data-testid="list-reset"'));
  assert(queryBar.includes(`@query="emit('query')"`));
  assert(queryBar.includes('@click="search?.submit()"'));
  assert(!queryBar.includes(`@input="emit('query')"`) && !queryBar.includes(`@input="emit(\\"query\\")"`));
  assert(queryBar.includes('ref="quickDateButton" class="date-filter-control"'));
  assert(queryBar.includes('ref="dateRangeButton" class="date-filter-control"'));
});

test("共享样式和文档采用同一尺寸口径", () => {
  assert(baseCss.includes("height: var(--erp-control-height-regular)"));
  assert(baseCss.includes("height: var(--erp-control-height-compact)"));
  assert(baseCss.includes("button:focus-visible"));
  assert(!baseCss.includes("color: #9ba8b5"));
  assert(guide.includes("常规按钮/表单控件 | `32px`"));
  assert(guide.includes("紧凑按钮/查询控件 | `28px`"));
  assert(guide.includes("列表/查询表行高 | `31px`"));
});

test("共享表格集中提供业务列操作及辅助列例外", async () => {
  const [core, layout, style] = await Promise.all([
    read("frontend/src/components/table/TableCore.vue"),
    read("frontend/src/components/table/useTableLayout.ts"),
    read("frontend/src/styles/workspace.css")
  ]);
  for (const part of ["TableCoreHeaderCell", "ColumnFilterPopover", "ColumnSettingsDialog", "useTableLayout", "startColumnResize"]) {
    assert(core.includes(part), `共享表格缺少 ${part}`);
  }
  const frame = await read("frontend/src/components/table/TableCoreFrame.vue");
  assert(frame.includes('aria-label="列设置"') && frame.includes("gear-anchor"));
  assert(core.includes("externalSettings") && !core.includes(">列设置</button>"));
  assert(layout.includes("useColumnReorder"));
  assert(layout.includes("filterable: !auxiliary"));
  assert(layout.includes("resizable: !auxiliary"));
  assert(main.includes('import "./styles/workspace.css"'));
  for (const density of ["list", "entry", "header"]) {
    assert(style.includes(`var(--erp-table-row-${density})`));
  }
});

test("列表主栏和更多均显示禁用提示，空菜单隐藏", () => {
  assert.equal(actionBar.match(/:title="[^"]*action.title"/g)?.length, 2);
  assert(actionBar.includes("保存 (Ctrl+S)"));
  assert(actionBar.includes('v-if="moreActions.length || (menuCollaboration && hasCollaboration())"'));
  assert(dataList.includes(':overflow-keys="listOverflowKeys"'));
});

test("fitment uses the shared grid and a viewport-limited drawer", async () => {
  const base = "frontend/src/modules/master-data/fitment/";
  for (const file of ["ProductFitmentPage.vue","VehicleDictionary.vue"])
    assert.match(await read(base + file), /<TableCore\b/);
  const page = await read(base + "ProductFitmentPage.vue");
  assert.match(page, /min-width:136px; max-width:340px/);
  assert.match(page, /<MasterDialog[^>]+:busy="!!editor\?\.busy"/);
  const dialog = await read("frontend/src/modules/master-data/MasterDialog.vue");
  assert.match(dialog, /size="lg" :active="active"/);
  const shared = await read("frontend/src/components/ui/AppDialog.vue");
  assert.match(shared, /max-width:96vw; max-height:92dvh;[^]*margin:auto/);
  assert.match(shared, /:where\(\.app-dialog\[data-size=lg\]\) \{ width:960px/);
  assert.match(shared, /@pointerdown\.capture=[^]*@pointercancel=[^]*@click=/);
  assert.doesNotMatch(await read("frontend/src/modules/master-data/product/ProductBatchDialog.vue"), /align-items:end/);
});

test("物料字段只允许在旧版模板输入匹配中使用旧称，批填和筛选共用线性图标", async () => {
  const legacy = /[我对]方(?:物料)?(?:编码|名称|料号|品名|码)/;
  const violations = [];
  for (const folder of ["frontend/src", "backend/src/main"]) {
    const files = await readdir(new URL(folder, root), { recursive:true });
    for (const file of files.filter(f => /\.(vue|[cm]?[jt]sx?|css|html|java|json|properties|xml)$/.test(f))) {
      const path = folder + "/" + file;
      let source = await read(path);
      // Allow only exact comparisons, never an output string, even in the adapter files.
      if (path === "frontend/src/app/displayMode.ts")
        source = source.replaceAll(/label === "[我对]方(?:物料)?(?:编码|名称)"/g, "");
      if (path.endsWith("/reports/application/PrintRegistry.java"))
        source = source.replaceAll(/label\.equals\("[我对]方(?:物料)?(?:编码|名称)"\)/g, "");
      if (path.endsWith("/masterdata/application/MasterDataImportWorkbookService.java"))
        source = source.replace('actual.subList(1,4).equals(List.of("我方物料编码","对方编码","对方名称"))', "");
      if (legacy.test(source) || /["'][我对]方["']|>\s*[我对]方\s*</.test(source)) violations.push(path);
    }
  }
  assert.deepEqual(violations, []);
  const header = await read("frontend/src/components/table/TableCoreHeaderCell.vue");
  assert.equal(header.match(/<svg [^>]*width="14" height="14"[^>]*stroke="currentColor"/g)?.length, 2);
  assert.match(baseCss, /\.column-header-actions > button\s*\{[^}]*\bcolor:\s*var\(--erp-color-text-muted\)/);
  assert.match(tokens, /--erp-color-text-muted:\s*#526579;/);
  assert.doesNotMatch(baseCss + await read("frontend/src/styles/workspace.css"), /column-bulk-button::(?:before|after)/);
});
