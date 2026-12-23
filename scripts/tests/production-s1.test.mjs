import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync, readdirSync} from "node:fs";
import {productionAttempt, resetProductionAttempts} from "../../frontend/src/services/productionRetry.ts";
import {productionResponse} from "../../frontend/src/services/productionResponse.ts";
import {cleanProductionReason} from "../../frontend/src/modules/production/productionReason.ts";

const read = file => readFileSync(file,"utf8");
const ui = file => read("frontend/src/"+file);
const production = file => ui("modules/production/"+file);
test("production request keys survive ambiguous responses only for the same draft and payload",async()=>{
  const attempt = (qty,draftId="a") => productionAttempt("/draft",{draftId,qty});
  const a = await attempt(1);
  assert.equal((await attempt(1)).body.requestId,a.body.requestId);
  const b = await attempt(2);
  assert.notEqual(a.body.requestId,b.body.requestId);
  a.settle();
  assert.equal((await attempt(2)).body.requestId,b.body.requestId);
  b.settle();
  const c = await attempt(2);
  assert.notEqual(c.body.requestId,b.body.requestId);
  const d = await attempt(2,"b");
  assert.notEqual(c.body.requestId,d.body.requestId);
  resetProductionAttempts();
  assert.notEqual((await attempt(2,"b")).body.requestId,d.body.requestId);
});
test("production transport rejects HTML success, sanitizes errors and recognizes only structured conflicts",async()=>{
  for (const status of [401,403,500,502,200,409]) {
    const response = status === 200 ? new Response("<html>confidential</html>") :
      Response.json({message:status===409?"<script>confidential</script>":"confidential"}, {status});
    const r = await productionResponse(response,"/api/production/tasks");
    assert.equal(r.ok,false);
    assert.equal(r.versionConflict,false);
    assert.doesNotMatch(JSON.stringify(r),/confidential/);
  }
  assert.equal((await productionResponse(Response.json({code:"PRODUCTION_VERSION_CONFLICT"},{status:409}),"/")).versionConflict,true);
  for(const name of ["documentApi","productionApi"]) {
    const src=ui("services/"+name+".ts");
    assert.match(src,/await productionResponse\(/);
    assert.match(src,/await productionAttempt\(/);
  }
});
test("six forms use common conflict, request and reason handling",()=>{
  const dialog=production("ProductionConflict.vue");
  assert.doesNotMatch(dialog,/window\.confirm/);
  for (const name of ["ProductionPlan","ProductionTask","MaterialIssue","MaterialScrap","MaterialReturn","ProductIn"]) {
    const dir=name.replace(/[a-z][A-Z]/g,x=>x[0]+"-"+x[1]).toLowerCase();
    const form=production(dir+"/"+name+"Form.vue");
    assert.match(form,/ProductionConflict v-if="showProductionConflict\(/);
    if (form.includes("sourceSelectorColumns")) assert.match(form,/\.\.\.productionReferenceColumns\(/);
    assert.match(dialog,new RegExp(name[0].toLowerCase()+name.slice(1)));
    assert.doesNotMatch(form,/crypto\.randomUUID|window\.prompt|\.includes\(["']版本冲突/);
  }
  for(const src of [production("production-plan/ProductionPlanForm.vue"),production("production-task/ProductionTaskForm.vue"),
    production("material-scrap/useMaterialScrapDocument.ts"),ui("modules/documents/useDocumentModule.ts")]) {
    assert.match(src,/resetProductionInteraction\(/);
    assert.match(src,/permissionCodes/);
  }
  assert.match(production("material-issue/MaterialIssueForm.vue"),/requestPushMaterialScrap".*expectedVersion: document.form.version/);
  assert.match(production("production-task/ProductionTaskForm.vue"),/!blocker.documentType \|\| !blocker.billNo">\{\{ blocker.reason \}\}/);
  assert.match(ui("components/DataListPage.vue"),/\["purchaseOrder", "purchaseIn", "purchaseReturn", "productionTask", "productionPlan"/);
  assert.equal(cleanProductionReason("\u00a0\u200b\u3000\ufeffx\u001c\u200d"),"x");
  assert.match(production("productionReason.ts"),/value.length > 1000/);
  for (const id of ["F058","F066"]) assert.match(read("config/feature-delivery-status.json"),new RegExp('"id": "'+id+'"[^}]*"exposure": "hold"'));
});
test("production read SQL never substitutes live master values or constant departments",()=>{
  const root="backend/src/main/java/com/jdy/erp/";
  for(const file of readdirSync(root,{recursive:true}).filter(x=>x.endsWith(".java"))) {
    const module=file.startsWith("production/");
    if (!module && !/(?:ListQueryAdapter|StubListSeedRowsProvider|ListStubController|DocumentOutputController)\.java$/.test(file)) continue;
    const src=read(root+file);
    const queries=module?[src]:[...src.matchAll(/"""([\s\S]*?)"""/g)].map(m=>m[1]).filter(q=>/\bproduction_/.test(q));
    for(const sql of queries) {
      assert.doesNotMatch(sql,/COALESCE\(\s*(?:NULLIF\((?:btrim\()?\w+\.\w+_snapshot\)?,\s*''\)|\w+\.\w+_snapshot)\s*,\s*\w+\.(?:name|code|unit|spec|net_weight|gross_weight|version_no)\b/i,file);
      assert.doesNotMatch(sql,/['"]生产(?:车间|部)['"]/,file);
    }
  }
});

test("six saves, plan task creation, pushes and both red reversals keep their request IDs after a lost reply",async()=>{
  const {stripTypeScriptTypes}=await import("node:module");
  const {runInNewContext}=await import("node:vm");
  const common=ui("services/documentApi.ts");
  const dedicated=ui("services/productionApi.ts");
  const extract=(src,start,end)=> {
    const i=src.indexOf(start),j=src.indexOf(end,i);
    assert.ok(i>=0 && j>i);
    return src.slice(i,j).replace(/^export /gm,"");
  };
  const src=[
    extract(common,"export async function saveDocumentDraft","export async function fetchSalesUnitPriceQuote"),
    extract(common,"export async function redReverseDocument","export async function exportDocument"),
    extract(common,"function toBackendPayload","async function callDocumentLock"),
    extract(dedicated,"async function requestJson","export async function fetchSelectableProductionTasks")
  ].join("\n");
  const calls=[];
  const api={productionAttempt,productionResponse,
    endpointByType:{materialIssue:"/api/production/material-issues",materialReturn:"/api/production/material-returns",productIn:"/api/production/product-ins"},
    fetch:async(url,options)=>{
      calls.push({url,body:JSON.parse(options.body)});
      if (calls.length%2) throw new Error("lost reply");
      return Response.json({billNo:"A"});
    }
  };
  runInNewContext(stripTypeScriptTypes(src),api);
  resetProductionAttempts();
  const tasks=[
    ...Object.keys(api.endpointByType).map(type=>()=>api.saveDocumentDraft(type,{lines:[]})),
    ()=>api.createProductionTask({expectedBomRevision:"R"}),
    ()=>api.createProductionPlan({lines:[]}),
    ()=>api.saveMaterialScrapDraft({lines:[]}),
    ()=>api.createProductionTask({planNo:"P",expectedVersion:8}),
    ()=>api.pushDownProductionPlan("P",8),
    ()=>api.pushDownMaterialIssueProductIn("A",8),
    ()=>api.pushDownMaterialIssueScrap("A",8),
    ()=>api.pushDownProductionTaskMaterialIssue("T",{expectedVersion:8}),
    ...["materialIssue","productIn"].map(type=>()=>api.redReverseDocument(type,"B",{},{expectedVersion:8}))
  ];
  for(const [index,write] of tasks.entries()) {
    assert.equal((await write()).ok,false);
    assert.equal((await write()).ok,true);
    const [first,next]=calls.slice(-2);
    assert.deepEqual(first,next);
    assert.match(next.body.requestId,/^[a-f0-9-]{36}$/);
    if (index>=6) assert.equal(next.body.expectedVersion,8);
  }
  assert.equal(calls.length,tasks.length*2);
});
