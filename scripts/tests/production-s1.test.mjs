import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync, readdirSync} from "node:fs";
import {runInNewContext} from "node:vm";
import {stripTypeScriptTypes} from "node:module";
import {productionDraftId, bindProductionOwner, productionAttempt, resetProductionAttempts, resetProductionDraft} from "../../frontend/src/services/productionRetry.ts";
import {productionResponse} from "../../frontend/src/services/productionResponse.ts";
import {cleanProductionReason} from "../../frontend/src/modules/production/productionReason.ts";

const read = file => readFileSync(file,"utf8");
const ui = file => read("frontend/src/"+file);
const production = file => ui("modules/production/"+file);
test("production request keys survive ambiguous responses only for the same draft and payload",async()=>{
  const original = Object.getOwnPropertyDescriptor(globalThis, "crypto");
  const native = globalThis.crypto;
  const first = await productionAttempt("/http", { qty: 1 });
  try {
    for (const value of [{ getRandomValues: native.getRandomValues.bind(native) }, undefined]) {
      Object.defineProperty(globalThis, "crypto", { configurable: true, value });
      assert.equal((await productionAttempt("/http", { qty: 1 })).body.requestId, first.body.requestId);
      const ids = [productionDraftId(), productionDraftId(), (await productionAttempt("/new", {})).body.requestId];
      assert.equal(new Set(ids).size, ids.length);
      for (const id of ids) assert.match(id, /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
      (await productionAttempt("/new", {})).settle();
    }
  } finally {
    Object.defineProperty(globalThis, "crypto", original);
    first.settle();
  }
  const attempt = (qty,draftId="a") => productionAttempt("/draft",{draftId,qty});
  const one={},two={};
  let active=one;
  const unbind=bindProductionOwner(()=>active);
  const a = await attempt(1);
  active=two;
  assert.notEqual((await attempt(1)).body.requestId,a.body.requestId);
  active=one;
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
  unbind();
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
    if (form.includes("sourceSelectorColumns")) assert.match(form,/productionWarehouseColumn\(/);
    assert.doesNotMatch(form,/现名|current(?:Product|Warehouse|Workshop|Department|TargetWarehouse)Name/);
    assert.match(dialog,new RegExp(name[0].toLowerCase()+name.slice(1)));
    assert.doesNotMatch(form,/crypto\.randomUUID|window\.prompt|\.includes\(["']版本冲突/);
  }
  for(const src of [production("production-plan/ProductionPlanForm.vue"),production("production-task/ProductionTaskForm.vue"),
    production("material-scrap/useMaterialScrapDocument.ts"),ui("modules/documents/useDocumentModule.ts")]) {
    assert.match(src,/resetProductionInteraction\(/);
    assert.match(src,/permissionCodes|canRead.value,\s*canCreate.value/);
  }
  assert.match(production("material-issue/MaterialIssueForm.vue"),/requestPushMaterialScrap".*expectedVersion: document.form.version/);
  assert.match(production("production-task/ProductionTaskForm.vue"),/!blocker.documentType \|\| !blocker.billNo">\{\{ blocker.reason \}\}/);
  assert.match(ui("components/DataListPage.vue"),/\["purchaseOrder", "purchaseIn", "purchaseReturn", "productionTask", "productionPlan"/);
  assert.equal(cleanProductionReason("\u00a0\u200b\u3000\ufeffx\u001c\u200d"),"x");
  assert.match(production("productionReason.ts"),/dialog\?\.ask\(/);
  assert.match(ui("components/ActionConfirm.vue"),/value.length > 1000/);
  for (const id of ["F058","F066"]) {
    const entry=read("config/feature-delivery-status.json").split('"id": "'+id+'"')[1].split('\n    }')[0];
    assert.match(entry,/"exposure": "published"/);
    assert.doesNotMatch(entry,/"runtime"|有限试用/);
  }
});
test("production read SQL never substitutes live master values or constant departments",()=>{
  const root="backend/src/main/java/com/bld/erp/";
  for(const file of readdirSync(root,{recursive:true}).filter(x=>x.endsWith(".java"))) {
    const module=file.startsWith("production/");
    if (!module && !/(?:ListQueryAdapter|StubListSeedRowsProvider|ListStubController|DocumentOutputController|PrintRegistry)\.java$/.test(file)) continue;
    const src=read(root+file);
    const queries=module?[src]:[...src.matchAll(/"""([\s\S]*?)"""/g)].map(m=>m[1]).filter(q=>/\bproduction_/.test(q));
    for(const sql of queries) {
      assert.doesNotMatch(sql,/COALESCE\(\s*(?:NULLIF\((?:btrim\()?\w+\.\w+_snapshot\)?,\s*''\)|\w+\.\w+_snapshot)\s*,\s*\w+\.(?:name|code|unit|spec|net_weight|gross_weight|version_no)\b/i,file);
      assert.doesNotMatch(sql,/['"]生产(?:车间|部)['"]/,file);
    }
  }
});

test("six saves, plan task creation, pushes and both red reversals keep their request IDs after a lost reply",async()=>{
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
  const api={productionAttempt,productionResponse,AbortSignal,useSessionStore:()=>({accountSetId:{value:"SCOPE"}}),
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
  await api.createProductionTask({billNo:"T",planNo:"P",expectedVersion:9});
  assert.equal(calls.at(-1).url,"/api/production/tasks");
  assert.equal(calls.at(-1).body.expectedVersion,9);
});

function between(src, start, end) {
  const i=src.indexOf(start), j=src.indexOf(end,i+start.length);
  assert.ok(i>=0 && j>i, start);
  return src.slice(i,j);
}

test("shared production callers never mint per-click keys or infer conflicts from copy",()=>{
  for (const file of readdirSync("frontend/src", { recursive: true })) {
    if (/\.[cm]?[jt]sx?$|\.vue$/.test(file) && file !== "services/clientUuid.ts") {
      assert.doesNotMatch(ui(file), /\brandomUUID\b/, file);
    }
  }
  const list = ui("components/DataListPage.vue");
  const watchStart = list.search(/watch\s*\(\s*\[[^\]]*\bdisplayedRows\b/);
  assert.ok(watchStart > 0);
  for (const name of ["columns", "isProductMasterList", "isBomList", "isDetailView", "listFilters", "displayedRows"]) {
    const declaration = list.indexOf("const " + name + " =");
    assert.ok(declaration >= 0 && declaration < watchStart, name);
  }
  for (const path of ["modules/production/material-scrap/useMaterialScrapDocument.ts","modules/documents/useDocumentModule.ts",
    "services/productionApi.ts","services/documentApi.ts","components/DataListPage.vue","app/App.vue"]) {
    const lines=ui(path).split("\n").filter(line=>!line.includes('localStorage.setItem("erp.account.changed"')
      && !line.includes('type.startsWith("purchase") && globalThis.crypto?.randomUUID'));
    assert.doesNotMatch(lines.join("\n"),/crypto\??\.randomUUID|window\.prompt|\.includes\(["']版本冲突/,path);
  }
});

test("opening a different bill drops unresolved keys, 409 keeps the draft",async()=>{
  const src=ui("modules/documents/useDocumentModule.ts");
  const ctx={config:{saveType:"materialIssue"},manufacturing:true,resetProductionDraft,
    form:{billNo:"A",remark:"尚未提交"},versioned:true,versionConflict:{value:false}};
  const code=between(src,"const previousBillNo = form.billNo","form.version = normalizeDocumentVersion")
    +between(src,"if (manufacturing && document.billNo !==","form.department = document.department");
  runInNewContext(stripTypeScriptTypes("function open(document){"+code+"}\n"+between(src,"function mutationError(","function cleanReason(")),ctx);
  const key=async()=> (await productionAttempt("/api/production/material-issues/draft",{qty:1})).body.requestId;
  const original=await key();
  ctx.open({billNo:"A"});
  assert.equal(await key(),original);
  const failed=await productionResponse(Response.json({code:"PRODUCTION_VERSION_CONFLICT"},{status:409}),"/");
  assert.match(ctx.mutationError(failed),/保留/);
  assert.equal(ctx.versionConflict.value,true);
  assert.equal(ctx.form.remark,"尚未提交");
  assert.equal(await key(),original);
  ctx.open({billNo:"B"});
  assert.notEqual(await key(),original);
  resetProductionAttempts();
});

test("production task and plan selections submit a single atomic batch and report 4xx rollback",async()=>{
  const src=ui("components/DataListPage.vue");
  for (const [listKey,type] of [["production-task-form-list","productionTask"],["production-plan-list","productionPlan"]]) {
    const calls=[];
    const ctx={AbortController,session:{accountSetId:{value:"account"}},props:{listKey},computed:fn=>({value:fn()}),documentBatchBusy:{value:false},
      pendingAction:{value:"反审核"},pendingReason:{value:" 复核 "},pendingActionRequiresReason:{value:true},
      pendingVoidUsername:{value:""},pendingVoidPassword:{value:""},pendingActionAttempt:{value:0},pendingActionMessage:{},isMasterList:{value:false},
      pendingDocumentContext:1,masterListContext:()=>1,canSubmitDocumentAction:()=>true,listUnmounted:false,
      selectedUniqueBillRows:{value:[{id:1,billNo:"A",version:0},{id:2,billNo:"B",version:5}]},
      listOwner:{},runListWrite:(_,fn)=>fn(),batchSerial:0,batchController:null,batchMessage:{},closePendingAction(){},refreshInPlace(){},
      purchaseBatch:async(...args)=>{ calls.push(args); return {ok:false,status:409,message:"请刷新"}; }};
    runInNewContext(stripTypeScriptTypes([
      between(src,"const documentActionTypeByListKey:","const deleteSupportedDocumentTypes"),
      between(src,"const purchaseBatchActions:","const pendingActionRequiresReason"),
      between(src,"async function submitPendingAction()","function closePendingAction()"),
      between(src,"function purchaseMutation(","function singleDocumentType(")
    ].join("\n")),ctx);
    ctx.selectedRows={value:[...ctx.selectedUniqueBillRows.value]};
    ctx.pendingAction.value="作废";
    for(const reason of ["","复核"]){
      ctx.pendingReason.value=reason;
      const start=ctx.pendingActionAttempt.value;
      for(let count=1;count<=2;count++){
        await ctx.submitPendingAction();
        assert.equal(ctx.pendingActionAttempt.value,start+count);
        assert.equal(ctx.pendingActionMessage.value,reason?"作废需要当前账号和密码确认。":"请填写操作原因。");
      }
    }
    assert.equal(calls.length,0);
    ctx.pendingAction.value="反审核";
    assert.match(src,/:message="pendingActionMessage" :attempt="pendingActionAttempt"/);
    const events=[];
    ctx.publishBatch=(...args)=>events.push(args);
    ctx.runListWrite=async(_,write,publish)=>{const receipt=await write();publish(receipt);return receipt;};
    await ctx.submitPendingAction();
    assert.equal(calls.length,1);
    assert.equal(calls[0][0],type);
    assert.equal(calls[0][1],"reverse");
    assert.deepEqual(Array.from(calls[0][2],x=>x.expectedVersion),["0","5"]);
    assert.equal(calls[0][3],"复核");
    assert.equal(ctx.selectedRows.value.length,2);
    assert.deepEqual(events,[]);
    assert.match(ctx.batchMessage.value,/整批未修改/);
    assert.equal(ctx.documentBatchBusy.value,false);
    ctx.purchaseBatch=async()=>({ok:true});
    await ctx.submitPendingAction();
    assert.equal(ctx.selectedRows.value.length,0);
    assert.deepEqual(Array.from(events[0][2]),["A","B"]);
    ctx.pendingAction.value="审核";
    ctx.pendingReason.value="";
    ctx.pendingActionRequiresReason.value=false;
    ctx.purchaseBatch=async(...args)=>{calls.push(args);return {ok:true};};
    ctx.props.masterContextSwitching=true;
    await ctx.submitPendingAction();
    ctx.props.masterContextSwitching=false;
    for (const version of [undefined,-1,Number.MAX_SAFE_INTEGER+1,"9223372036854775808"]) {
      ctx.selectedUniqueBillRows.value[0].version=version;
      await ctx.submitPendingAction();
    }
    assert.equal(calls.length,1);
    ctx.selectedUniqueBillRows.value[0].version=0;
    await ctx.submitPendingAction();
    assert.equal(calls.length,2);
    assert.equal(calls[1][1],"audit");
    assert.deepEqual(Array.from(calls[1][2],x=>x.expectedVersion),["0","5"]);
    assert.equal(ctx.documentBatchBusy.value,false);
  }
});

test("redacted task blockers and six latest-version projections",async()=>{
  const template=production("production-task/ProductionTaskForm.vue");
  const [,condition,copy]=template.match(/<template v-if="([^"]*blocker.documentType[^"]*)">([^<]*)<\/template>/);
  for (const blocker of [{reason:"无权查看"},{documentType:"REQUISITION",reason:"无权查看"}]) {
    assert.equal(runInNewContext(condition,{blocker}),true);
    assert.equal(copy.replace("{{ blocker.reason }}",blocker.reason),"无权查看");
  }
  const compare=between(production("ProductionConflict.vue"),"async function compare()","function reload()");
  for (const type of ["productionPlan","productionTask","materialIssue","materialReturn","materialScrap","productIn"]) {
    const line=type==="productionPlan"?{plannedQty:2,productLineRemark:"备注",warehouseCode:"W"}:
      type==="productionTask"?{requiredQty:2,lineRemark:"备注",warehouseCode:"W"}:
      type==="materialScrap"?{scrapQty:2,scrapReason:"备注",sourceWarehouseCode:"W"}:{qty:2,lineRemark:"备注",warehouseCode:"W"};
    const data=type==="productionPlan"?{version:8,lines:[line]}:{document:{version:8},[type==="productionTask"?"materialLines":"lines"]:[line]};
    const fetch=async()=>({ok:true,data});
    const ctx={props:{type,billNo:"B"},loading:{},panel:{value:{open:true}},latest:{},message:{},
      comparison:{run:async (load,apply)=>apply(await load(new AbortController().signal))},
      fetchProductionPlanDetail:fetch,fetchProductionTaskDetail:fetch,fetchMaterialScrapDetail:fetch,fetchDocumentDetail:fetch};
    runInNewContext(stripTypeScriptTypes(compare),ctx);
    await ctx.compare();
    const {document,lines:[result]}=ctx.latest.value;
    assert.deepEqual([document.version,result.qty,result.warehouseCode,result.lineRemark],[8,2,"W","备注"]);
  }
});
