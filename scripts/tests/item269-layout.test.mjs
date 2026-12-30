import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import test from "node:test";
import { normalizeActions } from "../../frontend/src/components/actions/actionRegistry.ts";
import { runInNewContext } from "node:vm";

const read = file => readFileSync(new URL("../../frontend/src/" + file, import.meta.url), "utf8");
const component = name => read("components/" + name + ".vue");
const styles = read("styles/workspace.css");

test("H1 create follows list actions, review retains first-record fallback in toolbar", () => {
  const list = component("DataListPage");
  for (const watch of ["watch([kitAnalysisMode,()=>props.listKey,displayedRows]", "watch([displayedRows,()=>props.listKey"]) {
    for (const dependency of ["listFilters", "isProductMasterList", "isBomList", "isDetailView"]) {
      const declaration = list.indexOf("const " + dependency + " =");
      assert.ok(declaration >= 0 && declaration < list.indexOf(watch), dependency + " must initialize before " + watch);
    }
  }
  assert.doesNotMatch(list,/business-head list-head/);
  assert.doesNotMatch(list, /query-create|#trailing/);
  assert.match(list, /list-toolbar"[^>]*>[\s\S]*displayedActions[\s\S]*toggle-review[\s\S]*reviewNumbers\[0\][\s\S]*<ActionBar v-if="createAction\?\.visible"/);
});

test("H2 row actions only add and remove, settings and tools do not depend on cell focus", () => {
  const entry = component("EntryTable");
  assert.doesNotMatch(entry, /focusedLine|#tools/);
  assert.match(entry, /table-label="物料明细"[\s\S]*<EntryRowActions [^]*?:line-no="lineLineNo\(line, lineIndex\)"[^]*?@add="insertLineAfter\(lineIndex\)" @remove="removeEntry\(lineIndex\)"/);
  assert.match(component("EntryRowActions"), /quick-actions[\s\S]*data-action="add"[\s\S]*data-action="remove"/);
  assert.doesNotMatch(entry, /copyLine|row-copy|复制本行/);
  assert.match(component("table/TableCore"), /showTools && \$slots.tools\) \|\| activeCount/);
  assert.match(component("DocumentForm"), /refresh-entry-stock/);
});

test("H3 gear stays outside the horizontal scrollport, tool height follows wrapping", () => {
  const frame = component("table/TableCoreFrame");
  assert.match(frame,/class="grid-tools"[\s\S]*table-viewport[\s\S]*<slot \/>[\s\S]*gear-anchor/);
  assert.match(styles,/\.table-viewport\.with-settings \{ grid-template-columns: minmax\(0, 1fr\) 34px/);
  assert.doesNotMatch(styles,/\.header-dock|\.gear-anchor\s*\{[^}]*position:\s*absolute/);
  assert.match(styles,/var\(--tools-height/);
});

test("H4 action availability does not change color semantics, danger stays last", () => {
  const bar = component("ActionBar");
  const state = {
    props:{documentMode:true,actions:[]}, overflow:{value:new Set()},
    normalizeActions, computed: fn => ({get value(){return fn();}})
  };
  runInNewContext(stripTypeScriptTypes(bar.slice(bar.indexOf("const critical ="),bar.indexOf("function closeMenu(")) +
    "globalThis.layout=()=>[mainActions.value,moreActions.value]"),state);
  for (const key of ["save","audit","pushDown"]) {
    state.props.actions=["delete","create","pushDown","sourceSelect","audit","save","print"].map(k=>({key:k,enabled:k===key}));
    for (const compact of [false,true]) {
      const widths=new Map(state.props.actions.map(a=>[a.key,70]));
      const wide=state.fitActions(state.props.actions,widths,520,5,68,0,state.props);
      assert.equal(wide.keys.size,0);
      state.overflow.value=state.fitActions(state.props.actions,widths,compact?370:380,5,68,0,state.props).keys;
      const [main,more]=state.layout();
      assert.deepEqual(main.map(a=>a.key),["save","create","sourceSelect","audit"]);
      assert.deepEqual(main.map(a=>a.variant),["primary","default","source","default"]);
      assert.ok(more.some(a=>a.key==="pushDown"));
      state.props.audited=true;
      assert.ok(!state.layout().flat().some(a=>a.key==="sourceSelect"));
      state.props.audited=false;
      assert.equal(more.at(-1).key,"delete");
    }
  }
});

test("H5 source remains accessible in compact mode", () => {
  const form=component("DocumentForm");
  assert.doesNotMatch(form.slice(form.indexOf('v-if="$slots.sourceActions'),form.indexOf("<FieldRenderer")), /v-show="!fieldsCollapsed"/);
  assert.match(styles,/source-order-field:.*\[data-field="billNo"\]/);
});

test("M7 audit is direct for readers and in a top-layer menu for managers", () => {
  const page=read("modules/master-data/partner-price/PartnerPricePage.vue");
  assert.doesNotMatch(read("modules/master-data/partner-price/PartnerPriceGrid.vue"), /\.price-actions[^{]*\{[^}]*\bwidth\s*:\s*1%/);
  assert.match(page, /<template #menu>[\s\S]*audit\(row\)[\s\S]*<hr>[\s\S]*enabled: !row.enabled[\s\S]*<AppButton size="xs" variant="link" v-else[^>]*audit\(row\)/);
  assert.match(component("ui/AppButton"),/popover="auto"/);
});

test("M10 metadata is shared across layout versions and publishing retains dirty guard", () => {
  assert.match(read("app/App.vue"),/!printTemplateEdited, testId: 'print-template-publish'[\s\S]*menuOnly: true[\s\S]*#metadata>[\s\S]*print-template-name/);
  assert.match(read("modules/print/PrintTemplateDesigner.vue"), /pt-sidebar[\s\S]*slot name="metadata"[\s\S]*<PrintLayoutEditor/);
  assert.doesNotMatch(read("modules/print/printControls.css"), /100vh - 292px/);
});

test("L5 cancel precedes submit and cannot submit either form", () => {
  for (const file of ["print/PrintTemplateList","purchase/OrderTracking"]) {
    const form=read("modules/"+file+".vue").split("<form").at(-1).split("</form>")[0];
    assert.match(form,/@submit.prevent[\s\S]*<AppButton variant="secondary" type="button"[^>]*>取消<\/AppButton>\s*<AppButton[^>]*type="submit"[^>]*>确/);
  }
});

test("保存并新增只在保存成功且草稿干净时打开同类新单", async () => {
  const source=component("StandardDocument");
  const rules=read("components/actions/documentActionRules.ts");
  const {isReadOnlyDocument}=runInNewContext(stripTypeScriptTypes(rules.slice(rules.indexOf("function isReadOnlyDocument"),rules.indexOf("export interface")))+";({isReadOnlyDocument})");
  const state={isReadOnlyDocument,validateDate:()=>true,creating:{value:false},disposed:false,context:0,props:{locked:false,canCreate:true,showCreate:true,
    canSave:true,dirty:true},saveDraft:undefined,newTab:()=>state.opened++,opened:0,nextTick:async()=>{},validate:()=>{}};
  runInNewContext(stripTypeScriptTypes(source.slice(source.indexOf("async function requestCreate"),source.indexOf("</script>"))),state);
  for(const saved of [false,undefined,true]) {
    state.props.saveForNew=async()=>saved;
    await state.requestCreate();
    assert.equal(state.opened,0);
  }
  state.props.saveForNew=async()=>{state.props.dirty=false;return true};
  await state.requestCreate();
  assert.equal(state.opened,1);
  state.props.saveForNew=()=>assert.fail("clean document must not save");
  await state.requestCreate();
  assert.equal(state.opened,2);
  state.props.dirty=true;
  for(const statusLabel of ["已审核","已关闭","已冻结","已作废","已红冲"]) {
    state.props.statusLabel=statusLabel;
    state.props.canCreate=false;
    const before=state.opened;
    await state.requestCreate();
    assert.equal(state.opened,before);
    state.props.canCreate=true;
    await state.requestCreate();
    assert.equal(state.opened,before+1);
  }
  state.props.statusLabel="草稿";
  state.props.saveForNew=async()=>{state.context++;state.props.dirty=false;return true};
  await state.requestCreate();
  assert.equal(state.opened,7);
});

test("blank form entry stays clean and a superseded requisition cannot release a newer request",async()=>{
  const app=read("app/App.vue")
  assert.doesNotMatch(app.slice(app.indexOf("async function openCreateDocumentFromList"),app.indexOf("function createListRecordTarget")),/markActiveDirty\(/)
  const source=read("modules/purchase/purchase-requisition/PurchaseRequisitionForm.vue")
  const state={busy:{value:false}}
  runInNewContext(stripTypeScriptTypes(source.slice(source.indexOf("let busyOwner:"),source.indexOf("watch(busy,"))),state)
  const old=state.beginRequest(), current=state.beginRequest()
  old()
  assert.equal(state.busy.value,true)
  current()
  assert.equal(state.busy.value,false)
  const save=source.slice(source.indexOf("async function save()"),source.indexOf("async function audit()"))
  assert.match(save,/finally \{ release\(\); \}/)
  let finish;
  Object.assign(state,{form:{remark:"保留"},tradeForm:{},entryLines:{value:[{supplierCode:"S",qty:1}]},
    validation:{value:0},message:{value:""},manual:{value:true},canSave:{value:true},quantityError:{value:""},
    pricePayload:()=>({}),requestKey:{get:()=>"retry"},checkTrade:()=>"",optionalNumber:()=>undefined,
    accessEpoch:0,active:{value:true},canRead:{value:true},mountedKey:"A",sessionKey:()=>"A",
    accessStillCurrent:epoch=>epoch===state.accessEpoch,
    savePurchaseRequisitionDraft:()=>new Promise(resolve=>{finish=resolve})});
  runInNewContext(stripTypeScriptTypes(save),state);
  const pending=state.save();
  assert.equal(state.busy.value,true);
  state.accessEpoch++;
  finish({ok:true,data:{}});
  assert.equal(await pending,false);
  assert.equal(state.busy.value,false);
  assert.equal(state.form.remark,"保留");
  assert.match(state.message.value,/权限已变化/);
})

test("22 张单据均在写入或回执未完成时阻止保存并新增", () => {
  const exceptional = {
    CashTransferForm: "!busy && hasPermission('finance.cash_transfer.audit')",
    OutsourcingDocumentForm: "canCreate && !submitting",
    PurchaseRequisitionForm: "canCreate && !busy",
    ProductionTaskForm: "canCreate && !saving && !pushing && !reading",
    ProductionPlanForm: "canCreate && !saving && !pushing",
    BomForm: "!writing",
    MaterialScrapForm: "document.canCreate.value && !document.mutationInFlight.value && !document.retrying.value"
  };
  const paths = readdirSync(new URL("../../frontend/src/modules/",import.meta.url),{recursive:true})
    .filter(file=>file.endsWith("Form.vue") && /<(StandardDocument|DocumentForm)\b/.test(read("modules/"+file)));
  assert.equal(paths.length,22);
  for (const file of paths) {
    const name=file.split("/").at(-1).slice(0,-4);
    assert.equal(read("modules/"+file).match(/:can-create="([^"]+)"/)?.[1],
      exceptional[name] ?? "document.canCreate.value && !document.stockCountBusy.value", file);
  }
  const guard=read("modules/documents/useDocumentModule.ts").match(/stockCountBusy: computed\(\(\) => ([^)]*)\)/)[1];
  for (const value of [true,false]) for (const blocked of [true,false]) {
    assert.equal(runInNewContext(guard,{stockCountBusy:{value},receipt:{blocked}}),value || blocked);
  }
  assert.match(read("modules/documents/useDraftReceipt.ts"),/get blocked\(\) \{ return writing.value \|\| needsDetail.value/);
});

test("document commands stay compact below 1160 including 856, and fold only when necessary",()=>{
  const bar=component("ActionBar"),state={};
  runInNewContext(stripTypeScriptTypes(bar.slice(bar.indexOf("const critical ="),bar.indexOf("const normalizedActions ="))),state);
  const shell=read("styles/shell.css");
  assert.doesNotMatch(shell, /@container workbench \(min-width: 900px\).*1160px/);
  const css=shell.split("@container workbench (max-width: 1160px)")[1].split("/*")[0];
  assert.match(css,/gap:2px; --doc-padding:2px/);
  assert.match(css,/doc-wide-label \{ display:none/);
  assert.match(css,/doc-short-label \{ display:inline/);
  assert.match(component("StandardDocPage"),/class="doc-wide-label"/);
  assert.match(bar,/class="doc-short-label">待办/);
  const keys=["save","create","sourceSelect","audit","reverse","freeze","unfreeze","close","unclose","void","delete","pushDown"];
  for(const workbench of [1256,1032,856,776,600]) for(const saved of [false,true]) {
    const compact=workbench<=1160, gap=compact?2:3;
    const widths=new Map(keys.map(key=>[key,(key==="create"?60:["sourceSelect","reverse","unclose"].includes(key)?36:24)+(compact?6:12)]));
    const host=workbench-(workbench<=800?20:44);
    const identity=saved?148:132, pager=compact?83:87, toggle=compact?28:80;
    const available=host-1-identity-pager-toggle-(saved?(compact?54:60):0)-(saved?4:3)*gap;
    const collaboration=(compact?54:60)+(saved?(compact?32:96):0);
    const fit=state.fitActions(keys.map(key=>({key})),widths,available,gap,56,collaboration,{documentMode:true});
    assert.equal(fit.keys.has("save"),false);
    const all=[...widths.values()].reduce((sum,w)=>sum+w+gap,collaboration);
    assert.equal(fit.collaboration,all>available);
    if(workbench>=1032 || all<=available) assert.equal(fit.keys.size,0);
    const visible=[...widths].filter(([key])=>!fit.keys.has(key)).map(([,width])=>width);
    visible.push(fit.collaboration?56:collaboration);
    assert.ok(visible.reduce((total,w)=>total+w+gap,-gap)<=available);
  }
});

test("master records and lists use regular single-line controls, scrap facts follow the toolbar",()=>{
  assert.match(component("ActionBar"),/'doc-toolbar': documentMode \|\| desk/);
  const list=component("DataListPage").split('<div class="list-toolbar"')[1].split('<ProductBatchDialog')[0];
  assert.doesNotMatch(list,/size="compact"/);
  assert.match(styles,/\.list-toolbar \.list-toolbar-actions,[^{}]*\{ flex-wrap: nowrap/);
  assert.match(styles,/\.content-area \.list-toolbar > \.app-button \{[^}]*min-height: var\(--erp-control-height-regular\)/);
  const scrap=read("modules/production/material-scrap/MaterialScrapForm.vue");
  assert.doesNotMatch(scrap.split("<StandardDocument")[0],/<p\b|ownerName|auditorName/);
  assert.match(scrap,/<DocumentFacts[^]*?document.canRead.value[^]*?'AUDITED'[^]*?ownerName[^]*?auditorName[^]*?<\/DocumentFacts>/);
});

test("document slots, ordinary commands and transfer headers share one button box and palette",()=>{
  const shell=read("styles/shell.css");
  const common=shell.slice(shell.indexOf("/* Apply one control box"),shell.indexOf(".doc-short-label"));
  for(const selector of [".doc-toolbar > button",'[data-slot="doc-collab-action-slot"] > button',
    ".command-menu > .command-trigger",".doc-output > button",".detail-toggle",".uc-pager > button"])
    assert.ok(common.includes(selector),selector);
  for(const rule of ["display:inline-flex","align-items:center","justify-content:center",
    "height:var(--erp-control-height-regular)","min-height:var(--erp-control-height-regular)",
    "font:500 var(--uc-font)/1 var(--erp-font-family)","padding:0 var(--doc-padding,10px)",
    "border:1px solid var(--doc-field-line, #718299)","border-radius:var(--erp-radius-sm)","background:var(--uc-default)",
    "&:enabled:hover { color:#084f9e; border-color:#3881ca; background:var(--erp-accent-soft)"]) assert.ok(common.includes(rule),rule);
  assert.match(read("styles/tokens.css"),/--erp-control-height-regular: 32px/);
  assert.match(component("ActionBar"),/'doc-toolbar': documentMode/);
  assert.match(component("StandardDocument"),/TradeOutputMenu[^>]*class="doc-output"/);
  assert.match(read("modules/inventory/plant-transfer-core/TransitDesk.vue"),/<ActionBar desk [^]*defineAction\('save', \{ visible: editing/);
  for (const saved of [false,true]) {
    const keys=["create","audit","reverse","void","print","delete","export","sourceSelect"];
    if(!saved) keys.push("save");
    const actions=normalizeActions(keys.map((key,order)=>({key,order,enabled:true})),true);
    for(const action of actions)
      assert.equal(action.variant,action.key==="save"?"primary":action.key==="sourceSelect"?"source":"default");
  }
});
