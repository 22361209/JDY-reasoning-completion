import { outputFixture, signIn } from "./output-fixture.mjs"
import { PERMISSIONS } from "../../frontend/src/shared/standards/permissions/permissionCatalog.generated.ts"
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { lossUsage, duplicateCodes } from "../../frontend/src/modules/production/bom/bomDecimal.ts";
import { compareBom, queryBom, summarizeDiff } from "../../frontend/src/modules/production/bom/bomQuery.ts";
import { deliveryEntryPolicies } from "../../frontend/src/app/deliveryEntryPolicy.generated.ts";
import { hasEntryPermission } from "../../frontend/src/modules/master-data/materialNavigation.ts";

test("loss is rounded half up after adding fixed loss once", () => {
  const line = {materialQty:"1", productQty:"1", fixedLossQty:"0.1", lossRate:"0.005"};
  assert.equal(lossUsage(line),"1.1001");
  assert.equal(lossUsage({...line, materialQty:"10000000000000.0001",lossRate:"0"}),"10000000000000.1001");
  assert.equal(lossUsage({...line, productQty:0}),"—");
});

test("duplicates ignore empty lines and do not mutate rows", () => {
  const rows = [""," Q","Q","R","Q",""].map(materialCode => Object.freeze({materialCode}));
  assert.equal(duplicateCodes(Object.freeze(rows)),"Q");
  assert.equal(rows.length,6);
});

test("summary preserves decimals, child versions and unchanged omission", () => {
  const before = {materialCode:"Q",qtyText:"10000000000000.0001",childBomVersion:1};
  const after = {...before,qtyText:"1.0000",childBomVersion:2};
  assert.deepEqual(summarizeDiff({headerDiffs:[{field:"remark",before:"A",after:"B"}],
    lineDiffs:[{type:"MODIFIED",before,after},{type:"UNCHANGED",before,after:before}]}),
    [["表头","备注","A","B"],["修改 Q","材料用量",before.qtyText,"1.0000"],["修改 Q","子件版本","1","2"]]);
});

test("saved and live comparisons use different read endpoints", async t => {
  const calls = [];
  t.mock.method(globalThis,"fetch",async (path,options) => {
    calls.push([path,options]);
    return Response.json({headerDiffs:[],lineDiffs:[]});
  });
  await compareBom("base","", {qty:"10000000000000.0001"});
  await compareBom("base","new",{});
  assert.equal(calls[0][0],"/api/production/boms/diff-preview?baseId=base");
  assert.equal(calls[0][1].method,"POST");
  assert.equal(JSON.parse(calls[0][1].body).qty,"10000000000000.0001");
  assert.equal(calls[1][0],"/api/production/boms/new/diff?baseId=base");
});

test("forward, reverse and CSV use the same filters", async t => {
  const calls = [];
  t.mock.method(globalThis,"fetch", async path => {
    calls.push(path);
    return path.includes(".csv") ? new Response("规格型号") : Response.json({nodes:[]});
  });
  for (const reverse of [false,true]) for (const csv of [false,true]) {
    const data = await queryBom({bomId:"id",productCode:"P+"},reverse,"1.0001",true,csv,new AbortController().signal);
    if (csv) assert.equal(await data.blob.text(),"规格型号");
    else assert.deepEqual(data.nodes,[]);
  }
  assert.deepEqual(calls,["explosion?bomId=id&demandQty=1.0001","explosion/export.csv?bomId=id&demandQty=1.0001",
    "where-used?productCode=P%2B&scope=all","where-used/export.csv?productCode=P%2B&scope=all"].map(s => "/api/production/boms/"+s));
});

test("F062 has a dedicated reachable shell and four independent read grants", () => {
  const policy = deliveryEntryPolicies["bom-query"];
  assert.equal(policy.featureId,"F062");
  assert.equal(policy.exposure,"published");
  assert.equal(policy.accessible,true);
  const read = path => readFileSync("frontend/src/"+path,"utf8");
  const line = read("modules/catalog.ts").split("\n").find(s=>s.includes('"bom-query"'));
  const permissions = Array.from(line.matchAll(/PERMISSIONS\.(\w+)/g), m=>PERMISSIONS[m[1]]);
  for (const grant of ["master.data.manage","production.task.read","production.task.create","inventory.stock.view"])
    assert.equal(hasEntryPermission({permissions},p=>p===grant),true);
  assert.equal(hasEntryPermission({permissions},()=>false),false);
  assert.match(read("modules/shell/homeNavigation.ts"),/implementedShellEntryIds = new Set\(\[\s*"bom-query"/);
  assert.match(read("app/App.vue"),/<BomQueryPage .*'bom-query'/);
});

import { stripTypeScriptTypes } from "node:module";
import { runInNewContext } from "node:vm";

const component = name => readFileSync("frontend/src/modules/production/bom/"+name+".vue","utf8");
const ref = value => ({value});
function page() {
  const source = component("BomQueryPage");
  const pending = [];
  let unmount;
  const state = {
    ...outputFixture(),
    ref, computed: getter => ({get value(){return getter();}}), watch:()=>{}, AbortController,
    props:{seed:{productCode:"",bomId:""},manage:true}, onBeforeUnmount:fn=>{unmount=fn;},
    queryBom(...args) {
      const call = {...Promise.withResolvers(),args};
      pending.push(call);
      return call.promise;
    }
  };
  const code = source.slice(source.indexOf("const output ="),source.indexOf("</script>"));
  runInNewContext(stripTypeScriptTypes(code)+"\nObject.assign(globalThis,{run,applied,data,busy,reverse,code});",state);
  return {state,pending,unmount};
}
const result = code => ({nodes:[{code}],leafSummary:[],allSummary:[]});

test("out of order results cannot replace the applied query", async () => {
  const {state:s,pending} = page();
  s.code.value = "P";
  const first = s.run(false);
  s.code.value = "Q";
  const second = s.run(false);
  pending[1].resolve(result("Q"));
  await second;
  pending[0].resolve(result("P"));
  await first;
  assert.equal(s.applied.value[0].productCode,"Q");
  assert.equal(s.data.value.nodes[0].code,"Q");
});

test("failed refresh with identical filters clears data and disables both exports", async () => {
  for (const reverse of [false,true]) {
    const {state:s,pending} = page();
    s.reverse.value = reverse;
    s.code.value = "Q";
    const initial = s.run(false);
    pending[0].resolve(result("Q"));
    await initial;
    assert.ok(s.applied.value);
    const refresh = s.run(false);
    pending[1].reject(new Error("offline"));
    await refresh;
    assert.equal(s.applied.value,undefined);
    assert.equal(s.data.value.nodes.length,0);
    await s.run(true);
    assert.equal(pending.length,2);
  }
  assert.match(component("BomQueryPage"),/:disabled="busy \|\| !applied \|\| !data.nodes.length"/);
});

test("account remount invalidates in-flight export and resets the query", async () => {
  const shell = readFileSync("frontend/src/app/App.vue","utf8");
  assert.match(shell,/<BomQueryPage[^>]+:key="session.masterDataSessionKey.value"/);
  const {state:s,pending,unmount} = page();
  s.code.value = "P";
  const query = s.run(false);
  pending[0].resolve(result("P"));
  await query;
  const csv = s.run(true);
  unmount();
  assert.ok(pending[1].args.at(-1).aborted);
  pending[1].resolve(new Blob(["P"]));
  await csv;
  assert.equal(s.applied.value,undefined);
  assert.equal(s.data.value.nodes.length,0);
  assert.equal(s.busy.value,false);
  assert.equal(page().state.code.value,"");
});

test("late form comparison leaves current diff, dirty and edit sequence intact", async () => {
  const source = component("BomForm");
  let callback, cleanup, timer;
  const pending = [];
  const state = {ref,form:{baseBomId:"original",lines:[]},writing:ref(false),props:{dirty:true},editSeq:7,
    watch:(_,fn)=>{callback=fn;},window:{setTimeout:fn=>{timer=fn;},clearTimeout:()=>{}},
    compareBom:()=>{const call=Promise.withResolvers(); pending.push(call); return call.promise;}};
  const code = source.slice(source.indexOf("const showDiff ="),source.indexOf("function markDirty()"));
  runInNewContext(stripTypeScriptTypes(code)+"\nshowDiff.value=true; globalThis.rows=differences;",state);
  const start = () => {
    cleanup?.();
    callback(null,null,fn=>{cleanup=fn;});
    return timer();
  };
  const first = start();
  state.form.remark = "new";
  const second = start();
  pending[1].resolve([["new"]]);
  await second;
  pending[0].resolve([["old"]]);
  await first;
  assert.equal(state.rows.value[0][0],"new");
  assert.equal(state.props.dirty,true);
  assert.equal(state.editSeq,7);
});

signIn()
