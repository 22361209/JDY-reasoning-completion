import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire, stripTypeScriptTypes } from "node:module";
import test from "node:test";

const vue = createRequire(new URL("../../frontend/package.json", import.meta.url))("vue");
const read = path => readFileSync(new URL("../../frontend/" + path, import.meta.url), "utf8");
const app = read("src/app/App.vue");
function execute(source, env, names) {
  return Function(...Object.keys(env), stripTypeScriptTypes(source) + "\nreturn {" + names + "}")(...Object.values(env));
}

test("all 37 pages retry once, then offer refresh, with a separate timeout and loading state", () => {
  for (const [source, count] of [[app, 31], [read("src/modules/mobile/MobileWorkspace.vue"), 6]]) {
    assert.equal(source.match(/asyncPage\(\(\) => import\(/g).length, count);
    assert.doesNotMatch(source, /defineAsyncComponent/);
  }
  const source = read("src/app/asyncPage.ts").replace(/^import .*$/gm, "").replace("export function", "function");
  const calls = [];
  const { asyncPage } = execute(source, { defineAsyncComponent: opts => opts, h: vue.h,
    window: { location: { reload: () => calls.push("refresh") } } }, "asyncPage");
  const loader = () => Promise.resolve({});
  const opts = asyncPage(loader);
  assert.equal(opts.loader, loader);
  assert.equal(opts.timeout, 20000);
  for (const attempt of [1, 2]) opts.onError(Error(), () => calls.push("retry"), () => calls.push("fail"), attempt);
  assert.equal(opts.loadingComponent.render().props.role, "status");
  const alert = opts.errorComponent.render();
  assert.equal(alert.props.role, "alert");
  alert.children.find(node => node.type === "button").props.onClick();
  assert.deepEqual(calls, ["retry","fail","refresh"]);
});

test("logout clears workspace load failure and Windows paths use the shared runtime chunks", () => {
  const shell = read("src/app/LoginShell.vue");
  assert.match(shell, /if \(!authenticated\) \{\s*failed.value = false/);
  const chunk = Function("id", read("vite.config.ts").match(/manualChunks\(id\) \{([^}]+)\}/)[1]);
  for (const separator of ["/", "\\"]) {
    for (const pkg of ["vue", "@vue/runtime-core", "pdfjs-dist"]) {
      assert.equal(chunk(("root/node_modules/" + pkg + "/index.js").replaceAll("/", separator)),
        pkg === "pdfjs-dist" ? "pdf-preview" : "vue-runtime");
    }
  }
});

function workspace(t) {
  const { ref, computed, watch, reactive } = vue;
  const scope = vue.effectScope();
  t.after(() => scope.stop());
  const activeTabId = ref("home"), printTemplateForm = reactive({templateCode:"T", documentType:"sale"});
  const entries = [{id:"outsourcing-material-return-list"}, {id:"outsourcing-vendor-pool"}];
  const env = {
    ref, computed, watch, active:true, tabs:{activeTabId,activeTab:ref({})}, activeEntryId:activeTabId,
    isAuthenticated:ref(true), shellSession:{endingSession:ref(false)}, accountSetSwitching:ref(false),
    session:{loginEpoch:ref(1), masterDataSessionKey:ref("S"), accountSetId:ref("A"), accountSetCode:ref("A")},
    printDesigning:ref(false), printTemplateForm, printTemplatesReady:ref(true), canManagePrintTemplates:ref(true),
    designer:ref(), printBusy:ref(false), printTemplateEdited:ref(false), printTemplates:ref([printTemplateForm]),
    selectPrintTemplate(){}, keyword:ref(""), isRoutableDocument:()=>false, cashTransferTabId:"cash",
    typedModuleCatalog:[{groups:[{entries}]}], canOpenEntry:()=>true, openEntry:async entry=>{activeTabId.value=entry.id;}
  };
  const fn = name => app.match(new RegExp("async function " + name + "\\([^]*?\\n}"))[0];
  const source = app.slice(app.indexOf("const poolRef ="),app.indexOf("async function openReportSourceDocument")) +
    ["openDirect","openReportSourceDocument","templateAction"].map(fn).join("\n");
  return {...env, ...scope.run(()=>execute(source,env,"poolRef,openDirect,openReportSourceDocument,templateAction"))};
}

test("deferred vendor returns open once on cold and warm tabs, with scrap routing and stale cancellation", async t => {
  const d = workspace(t), calls = [];
  const open = () => d.openReportSourceDocument({type:"outsourcingMaterialReturn",billNo:"R"});
  const mount = () => { d.poolRef.value = {openReturn:(no,scrap)=>calls.push([no,scrap])}; };
  await open();
  assert.deepEqual(calls, []);
  mount();
  await vue.nextTick();
  mount();
  await vue.nextTick();
  await d.openDirect({kind:"document",documentType:"outsourcingPoolScrap",billNo:"S"});
  assert.deepEqual(calls, [["R",false],["S",true]]);
  for (const field of [d.tabs.activeTabId,d.isAuthenticated,d.session.accountSetId,d.session.loginEpoch,d.accountSetSwitching]) {
    d.poolRef.value=null;
    await open();
    const previous=field.value;
    field.value=typeof previous==="boolean" ? !previous : "other";
    field.value=previous;
    mount();
    await vue.nextTick();
  }
  assert.equal(calls.length,2);
});

test("history waits for the designer and never replays after exit, account or template changes", async t => {
  const d = workspace(t);
  d.tabs.activeTabId.value="print-template-settings";
  let opened=0;
  const mount=()=>{d.designer.value={openHistory:()=>opened++};};
  const open=()=>d.templateAction("history",d.printTemplateForm);
  await open();
  assert.equal(opened,0);
  mount();
  await vue.nextTick();
  mount();
  await vue.nextTick();
  assert.equal(opened,1);
  for (const change of [()=>d.printDesigning.value=false,()=>d.printTemplateForm.templateCode+="X",
    ()=>d.session.masterDataSessionKey.value+="X",()=>d.tabs.activeTabId.value="home"]) {
    d.printDesigning.value=false;
    d.designer.value=undefined;
    await open();
    change();
    d.printDesigning.value=true;
    d.tabs.activeTabId.value="print-template-settings";
    mount();
    await vue.nextTick();
  }
  assert.equal(opened,1);
});
