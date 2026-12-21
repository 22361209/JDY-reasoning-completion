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
    if (csv) assert.equal(await data.text(),"规格型号");
    else assert.deepEqual(data.nodes,[]);
  }
  assert.deepEqual(calls,["explosion?bomId=id&demandQty=1.0001","explosion.csv?bomId=id&demandQty=1.0001",
    "where-used?productCode=P%2B&scope=all","where-used.csv?productCode=P%2B&scope=all"].map(s => "/api/production/boms/"+s));
});

test("F062 has a dedicated reachable shell and four independent read grants", () => {
  const policy = deliveryEntryPolicies["bom-query"];
  assert.equal(policy.featureId,"F062");
  assert.equal(policy.exposure,"published");
  assert.equal(policy.accessible,true);
  const read = path => readFileSync("frontend/src/"+path,"utf8");
  const line = read("modules/catalog.ts").split("\n").find(s=>s.includes('"bom-query"'));
  const permissions = JSON.parse(line.match(/permissions: (\[.*?\])/)[1]);
  for (const grant of ["master.data.manage","production.task.read","production.task.create","inventory.stock.view"])
    assert.equal(hasEntryPermission({permissions},p=>p===grant),true);
  assert.equal(hasEntryPermission({permissions},()=>false),false);
  assert.match(read("modules/shell/homeNavigation.ts"),/implementedShellEntryIds = new Set\(\[\s*"bom-query"/);
  assert.match(read("app/App.vue"),/<BomQueryPage .*'bom-query'/);
});
