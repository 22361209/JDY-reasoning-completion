import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire, stripTypeScriptTypes } from "node:module";
import * as model from "../../frontend/src/modules/workbench/model.ts";

const frontend = createRequire(new URL("../../frontend/package.json", import.meta.url));
const vue = frontend("vue");
const { transformSync } = createRequire(frontend.resolve("vite"))("esbuild");
const read = path => readFileSync(new URL("../../" + path, import.meta.url), "utf8");
function load(path, imports = {}, fetch) {
  const module = {exports:{}};
  const js = transformSync(stripTypeScriptTypes(read("frontend/src/modules/" + path + ".ts")), {format:"cjs"}).code;
  Function("module", "exports", "require", "fetch", js)(module,module.exports,id => imports[id],fetch);
  return module.exports;
}

test("menu keys and any-of permissions match the tenant pin whitelist", () => {
  const { moduleCatalog } = load("catalog", {"./inventory/stock-alert/definition":load("inventory/stock-alert/definition")});
  const entries = moduleCatalog.flatMap(m => m.groups.flatMap(g => g.entries));
  const hidden = ["role-permission-settings","product-name-list","product-category-list"];
  const { deliveryEntryPolicies } = load("../app/deliveryEntryPolicy.generated");
  const menu = Object.fromEntries(entries.filter(e => !hidden.includes(e.id) && deliveryEntryPolicies[e.id]?.accessible).map(e => [e.id,e.permissions || [e.permission]]));
  const java = read("backend/src/main/java/com/bld/erp/workbench/WorkbenchEntries.java");
  const allowed = Object.fromEntries([...java.matchAll(/MENU\.put\("([^"]+)", List\.of\(([^)]*)\)/g)]
    .map(([,id,codes]) => [id,JSON.parse("["+codes+"]")]));
  assert.deepEqual(allowed,menu);
  for (const card of [...model.metrics,...model.warnings]) assert.ok(menu[card.entry]);
});

test("moving a pinned entry is stable and ignores an unrelated drop", () => {
  const pins = ["a","b","c"];
  assert.deepEqual(model.movePin(pins,"a","c"), ["b","c","a"]);
  assert.deepEqual(model.movePin(pins,"c","b"), ["a","c","b"]);
  assert.equal(model.movePin(pins,"x","a"),pins);
  assert.deepEqual(pins,["a","b","c"]);
});

test("recent pages deduplicate reopened bills and keep eight, without rounding money", () => {
  let recent = [];
  for (let i=0; i<10; i++) recent=model.remember(recent,{id:"t"+i,type:"salesOrder",billNo:"S"+i});
  recent=model.remember(recent,{id:"new",type:"salesOrder",billNo:"S3"});
  assert.deepEqual(recent.map(row=>row.id), ["new","t9","t8","t7","t6","t5","t4","t2"]);
  assert.equal(model.displayMetric("9007199254740993.04"),"9,007,199,254,740,993.04");
  assert.deepEqual([-1,0,3].map(model.countdown),["超期 1 天","剩 0 天","剩 3 天"]);
});

test("scope change cancels old results, saves only to the current account and refetches on home", async () => {
  const calls = [];
  const {useWorkbench} = load("workbench/useWorkbench",{vue,"./model":model}, (path,options) =>
    new Promise(resolve=>calls.push({path,options,reply:(data,ok=true)=>resolve({ok,json:()=>data})})));
  const context = vue.ref("first"), home = vue.ref(true);
  const scope = vue.effectScope();
  const board = scope.run(()=>useWorkbench(()=>context.value,()=>context.value,()=>home.value));
  const tick = () => new Promise(resolve=>setImmediate(resolve));
  try {
    context.value="next";
    assert.equal(calls.length,4);
    assert.ok(calls.slice(0,2).every(c=>c.options.signal.aborted));
    calls[2].reply({pinnedEntries:["b"],visibleSections:{pins:false}});
    calls[3].reply({today:"new"});
    calls[0].reply({pinnedEntries:["a"]});
    calls[1].reply({today:"old"});
    await tick();
    assert.equal(board.summary.value.today,"new");
    board.toggle("c");
    board.toggle("d");
    assert.equal(calls.length,5);
    assert.equal(calls[4].options.method,"PUT");
    assert.equal(calls[4].options.headers["X-Account-Set-Id"],"next");
    assert.deepEqual(JSON.parse(calls[4].options.body),{pinnedEntries:["b","c"],visibleSections:{pins:true}});
    calls[4].reply(null,false);
    await tick();
    assert.deepEqual(board.preferences.value.pinnedEntries,["b"]);
    assert.ok(board.layoutError.value);
    home.value=false;
    assert.equal(board.summary.value,undefined);
    home.value=true;
    assert.equal(calls[5].path,"/api/workbench/summary");
  } finally { scope.stop(); }
  assert.equal(calls.at(-1).options.signal.aborted,true);
});

test("desktop home renders independent deadlines, filtered pins, and an empty audit queue", async () => {
  const {parse,compileScript} = frontend("vue/compiler-sfc");
  const filename = "frontend/src/modules/workbench/WorkbenchPage.vue";
  const {descriptor} = parse(read(filename), {filename});
  const script = compileScript(descriptor, {id:"workbench",inlineTemplate:true});
  const js = transformSync(script.content,{loader:"ts",format:"cjs"}).code;
  const module = {exports:{}};
  const imports = {vue,"./model":model,"../shell/ShellIcon.vue":()=>null,"./PinButton.vue":()=>null};
  Function("module","exports","require",js)(module,module.exports,key=>imports[key]);
  const entries = model.warnings.map(card=>({id:card.entry,label:card.label,module:"工厂",mode:"form"}));
  const deadlines = Object.fromEntries(model.warnings.map((card,i) =>
    [card.key,[{billNo:"BILL-"+i,date:"2026-12-31",days:i-1}]]));
  const render = (visibleSections,menu=entries) => frontend("vue/server-renderer").renderToString(vue.h(module.exports.default,{
    account:"工厂",entries:menu,preferences:{pinnedEntries:["sales-order-form","production-task-form"],visibleSections},
    summary:{today:"2026-12-31",timeZone:"Asia/Shanghai",metrics:{pending:"12"},deadlines,approvals:[]},
    saving:false,layoutError:"",summaryError:"",recent:[]
  }));
  const first=await render({});
  for (const text of ["Asia/Shanghai","超期 1 天","剩 0 天","剩 1 天","BILL-0","BILL-1","BILL-2","暂无待审核单据"])
    assert.ok(first.includes(text),text);
  const hidden=await render({productionTask:false});
  assert.doesNotMatch(hidden,/BILL-1/);
  assert.match(hidden,/BILL-0.*BILL-2/s);
  const revoked=await render({},entries.slice(1));
  assert.doesNotMatch(revoked,/销售订单|BILL-0/);
});
