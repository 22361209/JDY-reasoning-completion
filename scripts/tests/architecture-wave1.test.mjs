import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { createRequire, stripTypeScriptTypes } from "node:module";
import { runInNewContext } from "node:vm";
import { readWithin } from "../../frontend/src/services/readWithin.ts";

const require = createRequire(new URL("../../frontend/package.json", import.meta.url));
const { parse } = require("vue/compiler-sfc");
const ts = require("typescript");
const root = new URL("../../frontend/src/", import.meta.url);
const read = path => readFileSync(new URL(path, root), "utf8");
const files = readdirSync(root, { recursive: true }).filter(p => /\.(vue|[cm]?[jt]sx?)$/.test(p)).sort();
const templates = new Map();
const scripts = new Map();
for (const path of files) {
  const source = read(path);
  if (!path.endsWith(".vue")) {
    scripts.set(path, source);
    continue;
  }
  const { descriptor, errors } = parse(source, {filename:path});
  assert.deepEqual(errors, [], path);
  if (descriptor.template) templates.set(path, descriptor.template.ast);
  scripts.set(path, [descriptor.script, descriptor.scriptSetup].map(s => s?.content ?? "").join("\n"));
}

function visit(node, fn) {
  if (node.type === 1) fn(node);
  node.children?.forEach(child => visit(child, fn));
}

// Resolve static property names, optional chains, local aliases and simple destructuring.
// Compare exact occurrences, including guarded references in the two fallback implementations.
function secureApis(source) {
  if (!/crypto|navigator|randomUUID|subtle|locks/.test(source)) return [];
  const ast = ts.createSourceFile("source.ts", source, ts.ScriptTarget.Latest, true);
  const aliases = new Map();
  const found = [];
  const identify = node => {
    if (ts.isIdentifier(node)) return aliases.get(node.text) ?? node.text;
    if (ts.isParenthesizedExpression(node) || ts.isNonNullExpression(node) || ts.isAsExpression(node))
      return identify(node.expression);
    if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
      const key = node.name ?? node.argumentExpression;
      if (!key || (!node.name && !ts.isStringLiteralLike(key))) return "";
      return identify(node.expression) + "." + key.text;
    }
    return "";
  };
  function check(name) {
    const path = name.replace(/^(?:window|globalThis|self)\./, "");
    if (["crypto.randomUUID","crypto.subtle","navigator.locks"].includes(path)) found.push(path);
  }
  function walk(node) {
    if (ts.isVariableDeclaration(node) && node.initializer) {
      const name = identify(node.initializer);
      if (ts.isIdentifier(node.name)) aliases.set(node.name.text, name);
      if (ts.isObjectBindingPattern(node.name)) for (const part of node.name.elements) {
        const path = name + "." + (part.propertyName ?? part.name).text;
        aliases.set(part.name.text, path);
        check(path);
      }
    }
    if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) check(identify(node));
    ts.forEachChild(node, walk);
  }
  walk(ast);
  return found;
}

test("普通 HTTP 下仅两个有后备的实现可以引用安全上下文能力", () => {
  assert.deepEqual(secureApis('const c=window["crypto"]; c?.randomUUID(); globalThis.crypto?.subtle; const {locks:l}=navigator'),
    ["crypto.randomUUID","crypto.subtle","navigator.locks"]);
  assert.deepEqual(secureApis('// crypto.subtle\nconst text="navigator.locks"; obj.crypto.randomUUID()'), []);
  const hits = [];
  for (const [path, source] of scripts) {
    for (const api of secureApis(source)) hits.push([path,api]);
    if (templates.has(path)) visit(templates.get(path), el => {
      for (const prop of el.props) if (prop.exp)
        for (const api of secureApis(prop.exp.content)) hits.push([path,api]);
      for (const child of el.children) if (child.type === 5)
        for (const api of secureApis(child.content.content)) hits.push([path,api]);
    });
  }
  assert.deepEqual(hits, [["services/clientUuid.ts","crypto.randomUUID"],["services/clientUuid.ts","crypto.randomUUID"],
    ["services/productionRetry.ts","crypto.subtle"]]);
  assert.match(read("services/clientUuid.ts"), /if \(browserCrypto\?\.randomUUID\) return browserCrypto.randomUUID\(\);/);
  assert.match(read("services/productionRetry.ts"), /subtle \? subtle.digest\("SHA-256", data\) : sha256\(data\)/);
});

test("整块 inert 的来源、位置和次数保持受控，读忙态不得扩大", () => {
  const actual = [];
  for (const [path, ast] of templates) visit(ast, node => {
    for (const prop of node.props) if (prop.arg?.content === "inert" || prop.name === "inert")
      actual.push([path,node.tag,prop.exp?.content ?? "static"].join("|"));
  });
  assert.deepEqual(actual, [
    "app/App.vue|div|drawerOverlay",
    "app/App.vue|main|drawerOverlay",
    "components/DataListPage.vue|ListQueryBar|documentBatchBusy",
    "components/DataListPage.vue|div|documentBatchBusy",
    "components/DataListPage.vue|div|documentBatchBusy",
    "components/MaterialCreate.vue|ProductMasterForm|saving || reading || undefined",
    "components/table/TableCore.vue|tbody|static",
    "modules/collaboration/Bell.vue|aside|compose || !!candidates.length",
    "modules/master-data/costing/CostCardEditor.vue|div|busy",
    "modules/master-data/costing/CostCenter.vue|div|busy",
    "modules/master-data/fitment/ProductFitmentPage.vue|form|!!selected",
    "modules/master-data/fitment/ProductFitmentPage.vue|TableCore|!!selected",
    "modules/master-data/partner-price/PartnerPricePage.vue|nav|adjusting || !!mode || saving",
    "modules/master-data/partner-price/PartnerPricePage.vue|div|adjusting || !!mode || saving",
    "modules/outsourcing/OutsourcingDocumentForm.vue|div|submitting",
    "modules/production/bom/BomForm.vue|div|writing",
    "modules/quality/QualityWorkbench.vue|section|paused",
    "modules/system/permission/PermissionMatrixPage.vue|aside|modalOpen",
    "modules/system/permission/PermissionMatrixPage.vue|main|modalOpen",
    "modules/system/user/UserManagementPage.vue|div|matrix?.modalOpen",
    "modules/workspace/DocumentTabHost.vue|div|tab.loadingDetail || tab.loadFailed || tab.externalConflict",
    "shared/ui-constitution/UnifiedSourcePickerModal.vue|div|loading || undefined"
  ]);
});

function rawOptions(ast) {
  const hits = [];
  visit(ast, node => {
    if (node.tag !== "option") return;
    const text = node.children.map(child => child.loc.source).join("").trim();
    const loop = node.props.find(prop => prop.name === "for")?.exp?.content ?? "";
    if (/^[A-Z][A-Z0-9_-]+$/.test(text) ||
        /^\{\{\s*(?:[\w$]+\.)*(?:\w*Code|code|key|value)\s*\}\}$/.test(text) ||
        /^\{\{\s*\w+\s*\}\}$/.test(text) && /(?:\bin\s+\w*codes?\b|\[\s*['"][A-Z][A-Z_-]+)/i.test(loop))
      hits.push([loop,text]);
  });
  return hits;
}
test("下拉不显示裸枚举或代码，保留牌号和标准纸张", () => {
  const example = parse('<template><select><option>CREATED</option><option>{{r.code}}</option><option>{{r.name}}</option></select></template>');
  assert.equal(rawOptions(example.descriptor.template.ast).length, 2);
  const actual = [];
  for (const [path, ast] of templates) for (const item of rawOptions(ast)) actual.push([path,...item]);
  assert.deepEqual(actual, [
    ["modules/master-data/costing/CostCenter.vue","g in grades","{{g.code}}"],
    ["modules/print/PrintTemplateDesigner.vue","","A4"],
    ["modules/print/PrintTemplateDesigner.vue","","A5"]
  ]);
});

test("修订历史关闭取消读取，旧响应和旧 finally 不得覆盖新一轮", async () => {
  const code = read("modules/print/PrintTemplateDesigner.vue");
  const source = code.slice(code.indexOf("const historyLoading"),code.indexOf("watch(() => [props.form.documentType"));
  const jobs = [];
  const state = runInNewContext(stripTypeScriptTypes(source+"\n({compare,closeHistory,historyLoading,history})"), {
    ref:value=>({value}),props:{form:{}},AbortController,readWithin,
    printRevisions:(_type,_code,_no,signal)=>new Promise(resolve=>jobs.push({resolve,signal}))
  });
  const old = state.compare();
  state.closeHistory();
  assert.equal(jobs[0].signal.aborted,true);
  const latest = state.compare();
  jobs[0].resolve({ok:true,data:[{status:"PUBLISHED",revisionNo:1}]});
  await old;
  assert.equal(state.historyLoading.value,true);
  jobs[1].resolve({ok:true,data:[{status:"PUBLISHED",revisionNo:2}]});
  await latest;
  assert.equal(state.history.value[0].revisionNo,2);
  assert.equal(state.historyLoading.value,false);
});

test("待办只读跳转超时可退，关闭和后来的选择使旧任务失效", async t => {
  t.mock.timers.enable({apis:["setTimeout"]});
  const code = read("modules/collaboration/Bell.vue");
  const source = code.slice(code.indexOf("let jumpRequest"),code.indexOf("watch([drawer,compose"))+
    code.slice(code.indexOf("async function jump("),code.indexOf("</script>"));
  const jobs = [], events = [], errors = [];
  const state = runInNewContext(stripTypeScriptTypes(source+"\n({jump,cancelJump})"), {
    alive:true,busy:{value:false},desktop:{value:true},AbortController,readWithin,qualityTarget:()=>false,
    drawer:{value:true},compose:{value:false},candidates:{value:[]},box:{value:"inbox"},activeTabId:{value:"home"},
    emit:(_,task)=>events.push(task.id),c:{scope:{value:0},fail:e=>errors.push(e.message),
      read:(_path,signal)=>new Promise(resolve=>jobs.push({resolve,signal}))}
  });
  const old = state.jump({id:1});
  const latest = state.jump({id:2});
  assert.equal(jobs[0].signal.aborted,true);
  jobs[1].resolve({id:2,docType:"order",docNo:"B"});
  jobs[0].resolve({id:1,docType:"order",docNo:"A"});
  await Promise.all([old,latest]);
  assert.deepEqual(events,[2]);
  const closed = state.jump({id:3});
  state.cancelJump();
  await closed;
  assert.equal(jobs[2].signal.aborted,true);
  const slow = state.jump({id:4});
  t.mock.timers.tick(15000);
  await slow;
  assert.match(errors[0],/读取超时/);
  assert.deepEqual(events,[2]);
});
