import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { createRequire, stripTypeScriptTypes } from "node:module";
import test from "node:test";

const root = new URL("../../frontend/src/", import.meta.url);
const read = path => readFileSync(new URL(path, root), "utf8");
const { parse } = createRequire(new URL("../package.json", root))("vue/compiler-sfc");

function* elements(parent) {
  for (const child of parent.children ?? []) {
    if (child.type !== 1) continue;
    yield child;
    yield* elements(child);
  }
}

test("all native dialogs and business modal panels provide a wired SVG close button", () => {
  const popovers = new Set(["components/BillDate.vue", "components/table/ColumnFilterPopover.vue", "modules/shell/QuickHelp.vue"]);
  const missing = [];
  let native = 0;
  for (const path of readdirSync(root, { recursive:true }).filter(p => p.endsWith(".vue"))) {
    const { descriptor, errors } = parse(read(path), { filename:path });
    assert.deepEqual(errors, [], path);
    for (const node of elements(descriptor.template?.ast ?? {})) {
      const location = path + ":" + node.loc.start.line;
      if (node.tag.toLowerCase() === "dialog") {
        native++;
        assert.ok(node.props.some(p => p.loc.source === "@cancel.prevent"), location + " must defer Escape to the modal layer");
      } else {
        const attrs = Object.fromEntries(node.props.map(p => [p.name, p.value?.content]));
        if (attrs.role !== "dialog" && attrs.role !== "alertdialog" && !attrs.class?.split(/\s+/).includes("modal-mask")) continue;
        if (popovers.has(path)) continue;
      }
      const hasClose = [...elements(node)].some(el => el.tag === "ModalClose"
        && el.props.some(p => p.name === "on" && p.arg?.content === "close" && p.exp?.content));
      if (!hasClose) missing.push(location);
    }
  }
  assert.ok(native > 0);
  assert.match(read("modules/master-data/costing/cost.css"), /button:not\(\.app-button,\.uc-btn,\.modal-close\)/);
  assert.deepEqual(missing, []);
  const close = read("components/ui/ModalClose.vue");
  assert.match(close, /aria-label="关闭"[\s\S]*<svg [^>]*fill="none" stroke="currentColor"/);
  assert.match(close, /background: transparent; border: 0;/);
});

test("collaboration rail and drawer share a title, one compose row, then the three panels", () => {
  const { descriptor } = parse(read("modules/collaboration/Bell.vue"));
  const drawer = [...elements(descriptor.template.ast)].find(node => node.tag === "aside");
  const [header, row, mobileTabs, sections, filter] = drawer.children;
  assert.match(mobileTabs.loc.source, /v-if="mobile" class="co-tabs"/);
  assert.match(mobileTabs.loc.source, /@click="box=key"/);
  assert.equal(header.tag, "header");
  assert.deepEqual(header.children.map(node => node.tag), ["strong", "b", "ModalClose", "button"]);
  assert.equal(header.children[0].children[0].content, "协同待办");
  assert.match(header.children[1].loc.source, /v-if="count" class="co-count"/);
  assert.match(header.children[2].loc.source, /v-if="overlay".*@close="close"/);
  assert.match(header.children[3].loc.source, /v-else.*aria-label="收起协同待办".*@click="toggle"/);
  assert.deepEqual(row.children.map(node => node.tag), ["button"]);
  const button = row.children[0];
  assert.equal(button.children[0].content, "+ 发起任务");
  assert.match(button.loc.source, /class="uc-btn compose-trigger" data-kind="default"/);
  assert.match(button.loc.source, /:disabled="busy" @click="c.begin\(\)"/);
  assert.match(sections.loc.source, /class="co-sections">\s*<section v-for="\(list,section\) in panels"/);
  assert.match(filter.loc.source, /<select v-model="status" aria-label="任务状态"/);
});

test("collaboration uses one AA blue for outline, active tab and send, with neutral inactive states", () => {
  const css = parse(read("modules/collaboration/Bell.vue")).descriptor.styles[0].content;
  const brand = read("shared/ui-constitution/constitution.css").match(/--uc-primary: #([a-f0-9]{6})/)[1];
  assert.match(css,/--co-blue:var\(--uc-primary\)/);
  assert.doesNotMatch(css,/#154fa6|#095dbd/i);
  assert.match(css, /\.co-drawer \.compose-trigger\{width:100%;white-space:nowrap\}/);
  assert.match(css, /\.compose-trigger:enabled\{background:white;color:var\(--co-blue\);border:1px solid currentColor\}/);
  assert.match(css, /\.co-tabs button\[aria-pressed=true\]\{[^}]*background:var\(--co-blue\)[^}]*color:white/);
  assert.match(css, /\.co-tabs button\[aria-pressed=false\]\{[^}]*background:white;border-color:#74859b;color:#334155/);
  assert.match(css, /button.blue:enabled\{background:var\(--co-blue\);color:white/);
  assert.match(css, /button.blue:disabled\{background:var\(--uc-disabled-bg\);color:var\(--uc-disabled-text\);border-color:var\(--uc-disabled-border\)/);
  function luminance(hex) {
    return hex.match(/../g).reduce((total, pair, index) => {
      const c = parseInt(pair, 16) / 255;
      return total + [0.2126, 0.7152, 0.0722][index] * (c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4);
    }, 0);
  }
  assert.ok(1.05 / (luminance(brand) + .05) >= 4.5);
  assert.ok((luminance("eff2f6") + .05) / (luminance("49576a") + .05) >= 4.5);
  assert.match(css,/\.co-panel button:disabled\{[^}]*cursor:not-allowed/);
});

test("preview and inquiry use cancellable reads without locking close during loading", () => {
  const stock = read("modules/inventory/stock-count/useStockCountDocument.ts");
  const inquiry = read("modules/sales/catalog-core/InquiryWorkbenchPage.vue");
  assert.match(stock, /function closeRecount\(\) \{\s*previewRead\.cancel\(\)/);
  assert.match(stock, /previewRead\.run\(signal => previewStockCountRecount/);
  assert.doesNotMatch(stock.slice(stock.indexOf("async function openRecount"),stock.indexOf("function enterRecountQuantities")), /recountBusy\.value = true/);
  assert.match(inquiry, /candidates\.cancel\(\)/);
  assert.match(inquiry, /requestsFor\(signal\)\.api/);
  for (const source of [stock,inquiry]) assert.match(source, /useReadChannel\(15_000\)/);
});

test("task grids use the managed TableCore header and totals survive column reordering", () => {
  const grids = read("modules/production/multiparent/MultiParentTaskGrid.vue");
  assert.match(grids, /<TableCore kind="entry"[\s\S]*?:test-id="table.id"/);
  for (const id of ["task-parents","task-children"]) assert.ok(grids.includes(id));
  assert.doesNotMatch(grids, /#header-cell|resizable:\s*false|:show-tools="false"/);
  assert.match(grids, /col.key === \(table.parent \? "qty" : "requiredQty"\) \? table.total/);
  assert.match(read("components/table/TableCore.vue"), /blankRows && \(kind === 'entry' \|\| rows.length\)/);
});

test("single master lookup hides multi-line controls and empty tables have no misleading totals", () => {
  const picker = read("components/SourceSelectorDialog.vue");
  assert.match(picker, /v-if="!singleLookup" class="source-selector-summary"/);
  assert.match(picker, /!singleLookup.value \|\| c.key !== props.selectionKey/);
  assert.match(picker, /:disabled="singleLookup && \(loading \|\| !selectedCount\)"/);
  assert.match(read("components/DataListPage.vue"), /displayedRows.length && !isStockReport && hasListSummary/);
  assert.match(read("modules/master-data/partner-price/PartnerPricePage.vue"), /Array.isArray\(list\) \? list.filter/);
  assert.match(read("modules/print/PrintTemplateList.vue"), /:variant="target \? 'secondary' : 'create'" :disabled="busy \|\| !builtin \|\| inactive"/);
});

// Run the component handlers, shared channel and API adapters against a transport
// that deliberately completes after abort. Only the DOM and HTTP are simulated.
const vue = createRequire(new URL("../package.json", root))("vue");
function evaluate(source, bindings, result) {
  const code = stripTypeScriptTypes(source.replace(/^import .*$/gm, "").replace(/^export /gm, ""));
  return Function(...Object.keys(bindings), code + "\nreturn {" + result + "};")(...Object.values(bindings));
}
const { useReadChannel } = evaluate(read("modules/master-data/useReadChannel.ts"), {
  ref:vue.ref, onScopeDispose:vue.onScopeDispose
}, "useReadChannel");

function mountRead(t, type) {
  const scope = vue.effectScope(), requests = [], beforeUnmount = [];
  const props = vue.reactive({ type, billNo:"ABC", source:{groupKey:"G"}, taskBillNo:"T", contextKey:"C" });
  const session = { accountSetId:vue.ref("A"), masterDataSessionKey:vue.ref("s"), permissionCodes:vue.ref([]) };
  let mount, escape;
  const bindings = {
    ref:vue.ref, computed:vue.computed, reactive:vue.reactive, watch:vue.watch,
    useReadChannel, useSessionStore:()=>session,
    defineProps:()=>props, defineEmits:()=>()=>{},
    onMounted:fn=>{mount=fn;}, onBeforeUnmount:fn=>beforeUnmount.push(fn),
    showLayer:(el,close)=>{ escape=close; el.open=true; return ()=>{ el.open=false; }; },
    modalLayer:(_,close)=>{ escape=close; return ()=>{}; },
    fetch:(url, init)=>{
      const {promise, resolve}=Promise.withResolvers();
      requests.push({url, signal:init.signal, method:init.method ?? "GET",
        finish:value=>resolve(Response.json(value))});
      return promise;
    }
  };
  const api = (file,names)=>Object.assign(bindings,evaluate(read("services/"+file+".ts"),bindings,names));
  api("tradeJson","parseTradeJson");
  api("productionResponse","productionResponse");
  api("listApi","fetchListRows,fetchStockAlertSettings");
  api("documentApi","fetchDocumentDetail");
  api("purchasePlanningApi","fetchPurchasePlanDetail,fetchPurchaseRequisitionDetail");
  api("productionApi","fetchProductionPlanDetail,fetchProductionTaskDetail,fetchMaterialScrapDetail");
  const kit = type==="kit", history = type==="history", stock = type==="stock";
  const file = kit ? "modules/production/kit-analysis/KitDemandSourcesDialog.vue"
    : history ? "modules/purchase/purchase-plan/PurchasePlanForm.vue"
    : stock ? "components/DataListPage.vue"
    : type.startsWith("purchase") ? "modules/purchase/PurchaseConflict.vue" : "modules/production/ProductionConflict.vue";
  const source=read(file);
  let code=parse(source).descriptor.scriptSetup.content;
  let result="panel,open:compare,close:reset,message,loading,value:()=>latest.value?.document.version";
  if (kit) {
    assert.match(source, /@click\.self="close"/);
    assert.match(source, /<ModalClose inline [^>]*@close="close"/);
    result="dialog,open:loadSources,close,message,loading,goPage,changePageSize,value:()=>rows.value[0]?.id";
  } else if (history) {
    assert.match(source, /<ModalClose inline @close="close"/);
    result="drawer,open:loadPlan,close,message,loading:historyRead.loading,value:()=>detail.value?.document.version";
  } else if (stock) {
    assert.match(source, /<ModalClose layer [^>]*@close="closeStockAlertSettings"/);
    assert.match(source, /@click="closeStockAlertSettings">关闭/);
    const part=(a,b)=>code.slice(code.indexOf(a),code.indexOf(b,code.indexOf(a)));
    code=part("const stockAlertSettings =", "const columnFilterSnapshots")+
      part("function closeStockAlertSettings()", "function editStockAlertSetting(");
    Object.assign(bindings, { props, isStockAlertList:vue.ref(true), canReadCurrentList:vue.ref(true),
      canMaintainStockAlert:vue.ref(true), listUnmounted:false, masterListContext:()=>props.contextKey, reload:()=>{} });
    result="open:openStockAlertSettings,close:closeStockAlertSettings,message:stockAlertSettingsMessage,"+
      "loading:stockAlertRead.loading,value:()=>stockAlertSettings.value[0]?.id,changeStockAlertSetting,stockAlertSettingsOpen";
  } else {
    assert.match(source, /<ModalClose @close="reset"/);
    assert.match(source, /@click="reset">保留编辑并关闭/);
  }
  const state=scope.run(()=>evaluate(code, bindings, result));
  if (stock) {
    const buttonScript = parse(read("components/ui/ModalClose.vue")).descriptor.scriptSetup.content;
    const {button} = evaluate(buttonScript, {
      ref:vue.ref, onMounted:bindings.onMounted, onBeforeUnmount:bindings.onBeforeUnmount,
      modalLayer:bindings.modalLayer, defineProps:()=>({layer:true}), defineEmits:()=>state.close
    }, "button");
    button.value={parentElement:{}};
    mount();
    mount=undefined;
  }
  let firstOpen=true; // Kit demand starts in its immediate watcher, before onMounted.
  function open() {
    if (mount) {
      (state.drawer ?? state.dialog).value={open:false};
      mount();
      if (kit && !firstOpen) void state.open();
      firstOpen=false;
    } else {
      if (state.panel) state.panel.value={open:false};
      void state.open();
    }
  }
  function dispose() {
    if (!scope.active) return;
    beforeUnmount.forEach(fn=>fn());
    scope.stop();
  }
  t.after(dispose);
  return { ...state, open, requests, props, session, dispose, escape:()=>escape() };
}

const endpoints = {
  kit:"lists/kit-analysis-list", stock:"inventory/stock-alert-settings", history:"purchase-plans",
  purchaseRequisition:"purchase-requisitions", purchaseOrder:"purchase-orders", purchaseIn:"purchase-ins",
  purchaseReturn:"purchase-returns", productionPlan:"production/plans", productionTask:"production/tasks",
  materialScrap:"production/material-scraps", materialIssue:"production/material-issues",
  materialReturn:"production/material-returns", productIn:"production/product-ins"
};
for (const [type,path] of Object.entries(endpoints)) {
  test(type+" 读取透传信号，关闭和卸载即中止，15 秒超时可重试且忽略迟到响应", async t=>{
    t.mock.timers.enable({apis:["setTimeout"]});
    const s=mountRead(t,type);
    const body=id=>type==="stock" ? [{id}] : type==="kit" ? {rows:[{id}],total:50} : {document:{version:id},lines:[]};
    const start=()=>{
      const count=s.requests.length;
      const alreadyStarted=type==="kit" && s.loading.value;
      s.open();
      assert.equal(s.requests.length,alreadyStarted ? count : count+1);
      const req=s.requests.at(-1);
      assert.equal(req.method,"GET");
      assert.equal(req.url.split("?")[0],"/api/"+path+(["kit","stock"].includes(type)?"":"/ABC"));
      assert.equal(req.signal.aborted,false);
      return req;
    };
    const first=start();
    s.close();
    assert.equal(first.signal.aborted,true);
    const timed=start();
    first.finish(body(1));
    await new Promise(setImmediate);
    assert.equal(s.value(),undefined);
    assert.equal(s.loading.value,true);
    t.mock.timers.tick(14999);
    assert.equal(timed.signal.aborted,false);
    t.mock.timers.tick(1);
    assert.equal(timed.signal.aborted,true);
    assert.equal(s.loading.value,false);
    assert.match(s.message.value,/重试/);
    s.close();
    const retry=start();
    retry.finish(body(3));
    await new Promise(setImmediate);
    assert.equal(s.value(),3);
    timed.finish(body(2));
    await new Promise(setImmediate);
    assert.equal(s.value(),3);
    s.close();
    const esc=start();
    s.escape();
    assert.equal(esc.signal.aborted,true);
    const pending=start();
    if (type==="kit") {
      pending.finish(body(4));
      await new Promise(setImmediate);
      s.goPage(2);
      assert.match(s.requests.at(-1).url,/page=2/);
      const second=s.requests.at(-1);
      s.goPage(3);
      assert.equal(second.signal.aborted,true);
      const third=s.requests.at(-1);
      s.changePageSize();
      assert.equal(third.signal.aborted,true);
      assert.match(s.requests.at(-1).url,/page=1/);
    } else if (type==="history") {
      s.props.billNo="DEF";
      assert.equal(pending.signal.aborted,true);
      assert.match(s.requests.at(-1).url,/\/DEF$/);
    } else if (s.panel) {
      s.session.accountSetId.value="B";
      assert.equal(pending.signal.aborted,true);
      start();
    }
    const current=s.requests.at(-1);
    assert.equal(current.signal.aborted,false);
    s.dispose();
    assert.equal(current.signal.aborted,true);
  });
}

test("安全库存保存期间保持写锁，保存后重读可立即关闭", async t=>{
  const s=mountRead(t,"stock");
  s.open();
  const save=Promise.withResolvers();
  const write=s.changeStockAlertSetting(()=>save.promise,"已保存");
  assert.equal(s.requests[0].signal.aborted,true);
  s.close();
  assert.equal(s.stockAlertSettingsOpen.value,true);
  save.resolve({ok:true});
  await write;
  assert.equal(s.requests.length,2);
  s.close();
  assert.equal(s.requests[1].signal.aborted,true);
  assert.equal(s.stockAlertSettingsOpen.value,false);
});
