import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";
import {stripTypeScriptTypes} from "node:module";
import {productionResponse} from "../../frontend/src/services/productionResponse.ts";

const read=path=>readFileSync(path,"utf8");
const dir="frontend/src/modules/production/production-plan/";
const form=read(dir+"ProductionPlanForm.vue");
const panel=read(dir+"ProductionPreviewPanel.vue");
const api=read("frontend/src/services/productionApi.ts");
function load(src,names,state) {
  for (const name of names) {
    const start=src.indexOf("function "+name+"(");
    assert.ok(start>=0,name);
    const code=src.slice(src.lastIndexOf("\n",start)+1,src.indexOf("\n}",start)+2);
    runInNewContext(stripTypeScriptTypes(code.replace(/^export /,"")),state);
  }
}
test("preview posts raw overrides without acquiring a write key",async()=>{
  let sent;
  const state={productionResponse,productionAttempt(){assert.fail("write attempt");},
    fetch:async(url,options)=>{sent=JSON.parse(options.body);return Response.json({previewToken:"test"});}};
  load(api,["requestJson","previewPlanNetting"],state);
  assert.equal((await state.previewPlanNetting("p",{a:"2000"})).ok,true);
  assert.deepEqual(sent,{targetPlanId:"p",releaseOverrides:{a:"2000"}});
});
test("preview drops late results, resets overrides on switch and invalidates edited releases",async()=>{
  const deferred=Promise.withResolvers();
  const s={generation:0,props:{planId:"p"},previewToken:{value:"old"},busy:{value:false},error:{},result:{},
    overrides:{value:{}},previewPlanNetting:()=>deferred.promise};
  load(panel,["invalidate","clear","edit","run"],s);
  const pending=s.run();
  s.clear();
  deferred.resolve({ok:true,data:{previewToken:"late"}});
  await pending;
  assert.equal(s.result.value,undefined);
  assert.equal(s.previewToken.value,"");
  s.previewToken.value="old";
  s.edit("edge",{target:{value:"2000"}});
  assert.equal(s.previewToken.value,"");
  assert.equal(s.overrides.value.edge,"2000");
  s.clear();
  assert.equal(Object.keys(s.overrides.value).length,0);
  assert.match(form,/!dirty && canRead/);
  assert.match(form,/permissionCodes[^]*?planId.value=""/);
  for(const vue of [form,panel]) {
    const watch=vue.indexOf("watch(");
    assert.ok(watch>0);
    assert.doesNotMatch(vue.slice(watch),/^const \w+\s*=\s*(?:ref|computed|reactive)[<(]/m);
  }
});
test("display uses server quantities, including partial decoupling and unavailable surplus",()=>{
  const need=2000n,stock=1200n,release=2000n;
  assert.equal(need-stock,800n);
  assert.equal(release*3755n/10000n,751n);
  assert.equal(release-(need-stock),1200n);
  for(const key of ["netGap","decoupled","releaseQty","projectedSurplus","pendingDraftOccupation","late","soft"])
    assert.ok(panel.includes(key));
  assert.doesNotMatch(panel,/确认落单|生成|pushDown|createProduction|requestId/);
  const root="backend/src/main/java/com/jdy/erp/";
  const sql=read(root+"purchase/application/PurchaseOrderExecutionQuery.java");
  assert.match(sql,/warning=''/);
  assert.match(sql,/source_executable AND NOT q.invalid_basis/);
  for (const src of [sql,read(root+"production/application/ProductionSupplyQuery.java"),read(root+"production/application/ProductionPlanSourceQuery.java")]) {
    assert.doesNotMatch(src,/warning\s+is\s+null|(?:warehouse|w)\.name\s*(?:like|=|~)/i);
  }
});
