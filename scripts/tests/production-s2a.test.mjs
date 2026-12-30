import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";
import {stripTypeScriptTypes} from "node:module";
import {productionResponse} from "../../frontend/src/services/productionResponse.ts";

// Consume quoted literals and regular expressions before recognizing comments.
function uncomment(source) {
  const token=/"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|`(?:\\[\s\S]|[^`\\])*`|<!--[\s\S]*?-->|\/\*[\s\S]*?\*\/|\/\/[^\n]*|\/(?:\\.|\[(?:\\.|[^\]\\])*\]|[^\/\n\\])+\/[gimsuy]*/g;
  return source.replace(token,t=>/^(?:<!--|\/\*|\/\/)/.test(t)?t.replace(/[^\n]/g," "):t);
}
const read=path=>uncomment(readFileSync(path,"utf8"));
const task=read("frontend/src/modules/production/production-task/ProductionTaskForm.vue");
const shell=read("frontend/src/app/App.vue");
const dir="frontend/src/modules/production/production-plan/";
const form=read(dir+"ProductionPlanForm.vue");
import { readScope } from "../../frontend/src/services/readScope.ts";
const panel=read(dir+"ProductionPreviewPanel.vue");
const table=read("frontend/src/components/ProductionPlanEntryTable.vue");
const api=read("frontend/src/services/productionApi.ts");
function between(src,start,end) {
  const from=src.indexOf(start);
  assert.ok(from>=0,start);
  const to=src.indexOf(end,from+start.length);
  assert.ok(to>=0,end);
  return src.slice(from,to+end.length);
}
function load(src,names,state) {
  for (const name of names) {
    const prefix=src.includes("async function "+name+"(")?"async ":"";
    const code=between(src,prefix+"function "+name+"(","\n}");
    runInNewContext(stripTypeScriptTypes(code),state);
  }
}
const ref=value=>({value});
test("preview never acquires or sends a write key",async()=>{
  let sent;
  const state={productionResponse,productionAttempt(){assert.fail("write attempt");},AbortSignal,useSessionStore:()=>({accountSetId:{value:"SCOPE"}}),
    fetch:async(url,options)=>{sent={url,...options};return Response.json({previewToken:"test"});}};
  load(api,["requestJson","previewPlanNetting"],state);
  assert.equal((await state.previewPlanNetting("p",{a:"2000"})).ok,true);
  assert.equal(sent.method,"POST");
  assert.doesNotMatch(sent.url+JSON.stringify(sent.headers),/request[-_]?id/i);
  assert.deepEqual(JSON.parse(sent.body),{targetPlanId:"p",releaseOverrides:{a:"2000"}});
  for(const reason of ["  ","409 CONFLICT","400 BAD_REQUEST","  Bad Request  ","Conflict","Forbidden","Unauthorized",
    "NOT FOUND","Service Unavailable","Internal Server Error","Method Not Allowed","Locked","Unprocessable Entity",
    "404 Not Found","409","失败 10000000-0000-0000-0000-000000000000"])
    assert.equal((await productionResponse(Response.json({reason},{status:400}),"/")).message,"生产单据处理失败。");
  for(const message of ["订单已关闭，请重新选源","Conflict 需核对","物料 409 已停用","BOM Locked 已解除"])
    assert.equal((await productionResponse(Response.json({message},{status:409}),"/")).message,message);
});
test("panel invalidates in-flight edits and A/B/A switches, clears all failure states",async()=>{
  const s={previewRead:readScope(),generation:0,props:{planId:"A"},previewToken:ref("old"),busy:ref(false),error:ref(""),result:ref(),
    overrides:ref({}),watch(get,fn){s.change=fn;}};
  load(panel,["invalidate","clear","edit","restore","releaseValue","run"],s);
  runInNewContext(between(panel,"watch(",";"),s);
  const row={path:"edge",minReleaseQty:"800.0000",projectedSurplus:"1200.0000"};
  const edit=value=>s.edit(row.path,{target:{value}});
  for (const action of [()=>edit("2000"),()=>{for(const id of ["B","A"]) {s.props.planId=id;s.change();}}]) {
    const deferred=Promise.withResolvers();
    let request;
    s.previewPlanNetting=(_,__,signal)=>{request=signal;return deferred.promise;};
    const pending=s.run();
    action();
    assert.equal(request.aborted,true);
    deferred.resolve({ok:true,data:{previewToken:"late"}});
    await pending;
    assert.equal(s.result.value,undefined);
    assert.equal(s.previewToken.value,"");
  }
  let sent;
  s.previewPlanNetting=async(_,body)=>{sent=body;return {ok:true,data:{previewToken:"signed",rows:[row,{requiredQty:"751.0000"}]}};};
  edit("2000");
  await s.run();
  assert.equal(sent.edge,"2000");
  assert.equal(s.result.value.rows[1].requiredQty,"751.0000");
  edit("");
  assert.equal(s.releaseValue(row),"");
  await s.run();
  assert.equal(Object.keys(sent).length,0);
  s.restore(row.path);
  assert.equal(s.releaseValue(row),"800.0000");
  for(const status of [400,409,503]) {
    s.previewToken.value="old"; s.result.value={rows:[row]};
    s.previewPlanNetting=async()=>({ok:false,status,message:"失败"});
    await s.run();
    assert.equal(s.result.value,undefined);
    assert.equal(s.previewToken.value,"");
    assert.equal(s.error.value,"失败");
  }
});
test("plan source selection preserves entries and drops stale work on permission and account changes",async()=>{
  const noop=()=>{};
  const s={entryLines:ref([{localId:"a",priority:8,warehouseCode:"W",departmentCode:"D",lineRemark:"note",sourceSalesOrderLineId:"old"}]),
    requestedLines:ref([]),form:{sourceType:"SELF",planReason:"why"},appFeedback:{confirm:async()=>false},
    canSales:ref(true),canEdit:ref(true),sourceIndex:ref(0),sourceEpoch:0,sourceLoading:ref(false),sourceLocalId:ref("a"),
    sourceRows:ref([]),sourceKeyword:ref(""),sourceTerms:ref([]),sourceNotice:ref(""),hasNext:ref(true),sourcePage:ref(1),picking:ref(false),
    invalidateCommand:noop,accessEpoch:0,versionConflict:ref(false),message:ref(""),closeProductLookup:noop,closeProductSelector:noop,
    productApplyRequestSeq:new Map(),markDirty:noop,blankLine:()=>({lineRemark:""}),openSources:noop,text:String,
    todayText:()=>"today",emit:noop,resetProductionInteraction:noop,planId:ref("a"),legacySales:ref(false),
    expectedVersion:ref(),status:ref("AUDITED"),signers:ref(),saving:ref(false),
    props:{dirty:false},hasAction:()=>true,computed:fn=>fn,watch(get,fn){s.reset=fn;s.keys=get;},
    session:{masterDataSessionKey:ref("session"),accountSetId:ref("a"),accountSetCode:ref("code"),permissionCodes:ref(["read"])}};
  load(form,["changeSource","pickSource","searchSources","closeSources"],s);
  const change={target:{value:"SALES"}};
  await s.changeSource(change);
  assert.equal(change.target.value,"SELF");
  const row={productCode:"P",allocatableQty:"99999999999999.1234",sourceSalesOrderLineId:"new"};
  await s.pickSource(row);
  assert.equal(s.entryLines.value[0].sourceSalesOrderLineId,"old");
  s.appFeedback.confirm=async()=>true;
  s.resolveCurrentBom=async()=>({ok:true,bom:{}});
  await s.pickSource(row);
  assert.equal(s.entryLines.value[0].qty,row.allocatableQty);
  assert.equal(s.entryLines.value[0].lineRemark,"note");
  assert.equal(s.entryLines.value[0].priority,8);
  s.fetchPlanSalesSources=async()=>({ok:false,message:"failed"});
  s.hasNext.value=true;
  await s.searchSources(2);
  assert.equal(s.sourcePage.value,1);
  assert.equal(s.hasNext.value,true);
  s.form.billNo="plan"; s.form.sourceType="SALES";
  const canPush=runInNewContext(between(form,"const canPushDown", ";")+"canPushDown",s);
  assert.equal(canPush(),false);
  s.legacySales.value=true;
  assert.equal(canPush(),false);
  const watch=between(form,"watch(() => [session.",'flush: "sync" });');
  assert.match(watch,/canRead.value,canCreate.value[^]*?planId.value=""/);
  s.active=ref(false); s.canRead=ref(true); s.canCreate=ref(true); runInNewContext(watch,s);
  s.reset();
  assert.equal(s.form.billNo,"plan");
  assert.equal(s.entryLines.value[0].sourceSalesOrderLineId,"new");
  s.active.value=true;
  assert.deepEqual(Array.from(s.keys()),["session","a","code",true,true]);
  const deferred=Promise.withResolvers();
  s.resolveCurrentBom=()=>deferred.promise;
  const pending=s.pickSource(row);
  s.reset();
  deferred.resolve({ok:true,bom:{}});
  await pending;
  assert.equal(s.planId.value,"");
  assert.equal(s.entryLines.value[0].sourceSalesOrderLineId,undefined);
  s.form.sourceType="SELF"; s.changeSource({target:{value:"SALES"}});
  assert.equal(s.form.sourceType,"SALES");
});
test("plan saves exact quantity and keeps dirty draft on conflict",async()=>{
  let sent;
  const line={productId:"p",productCode:"P",bomCode:"B",warehouseCode:"W",departmentCode:"D",qty:"99999999999999.1234",
    planDeliveryDate:"2026-12-01",lineRemark:"note"};
  const s={canSave:ref(true),invalidateDetail(){},accessEpoch:1,requestedLines:ref([line]),saving:ref(false),form:{billNo:"p",warehouseCode:"",departmentCode:""},
    expectedVersion:ref("2"),accessStillCurrent:()=>true,versionConflict:ref(false),hasError:ref(false),message:ref(""),
    createProductionPlan:async body=>{sent=body;return {ok:false,status:409,versionConflict:true,message:"冲突"};},
    emit:()=>assert.fail("draft cleared")};
  load(form,["save"],s);
  await s.save();
  assert.equal(sent.lines[0].qty,line.qty);
  assert.equal(s.versionConflict.value,true);
  assert.equal(s.requestedLines.value[0],line);
  assert.equal(s.message.value,"冲突");
});
test("production views keep UUIDs internal and all state above watchers",()=>{
  for(const vue of [form,panel,table,task]) {
    const script=between(vue,"<script setup","</script>");
    const watch=script.search(/\bwatch(?:Effect)?\s*\(/);
    if (watch>=0) assert.doesNotMatch(script.slice(watch),/^(?:const|let)\s/m);
    const template=between(vue,"<template>","<script setup");
    assert.doesNotMatch(template,/\{\{[^}]*\b(?:\w*Id|uuid|path|previewToken)\b|[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/i);
  }
  // App has independent feature watchers. Check the production navigation bindings at their first use.
  const script=between(shell,"<script setup","</script>");
  for (const name of ["modulePanelOpen","productionTaskTabId"]) {
    const index=script.indexOf("const "+name+" =");
    assert.ok(index>=0,name);
    assert.equal(script.slice(0,index).includes(name),false,name);
  }
  assert.doesNotMatch(between(shell,"<template>","<script setup"),/\{\{[^}]*\b(?:production\w*Id|uuid|previewToken)\b|[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/i);
  assert.match(form,/!dirty && canRead/);
  assert.doesNotMatch(panel,/确认落单|下推|pushDown|(?:create|save|audit|submit|confirm)\w*\(|requestId|postJson|fetch\s*\(/i);
  const root="backend/src/main/java/com/bld/erp/";
  const sql=read(root+"purchase/application/PurchaseOrderExecutionQuery.java");
  assert.match(sql,/warning=''/);
  assert.match(sql,/source_executable AND NOT q.invalid_basis/);
  for (const src of [sql,read(root+"production/application/ProductionSupplyQuery.java"),read(root+"production/application/ProductionPlanSourceQuery.java")])
    assert.doesNotMatch(src,/warning\s+is\s+null|(?:warehouse|w)\.name\s*(?:like|=|~)/i);
});

test("confirmation separates request keys and reuses an unacknowledged command only",async()=>{
  const {productionAttempt}=await import("../../frontend/src/services/productionRetry.ts");
  const posted=[];
  const state={productionAttempt,productionResponse,AbortSignal,useSessionStore:()=>({accountSetId:{value:"SCOPE"}}),fetch:async(path,options)=>{
    posted.push([path,JSON.parse(options.body)]);
    if (posted.length===1) throw new Error("timeout");
    if (posted.length===2) return Response.json({},{status:503});
    if (posted.length===3) return Response.json({},{status:409});
    return Response.json({billNo:"ok"});
  }};
  load(api,["requestJson","postJson","confirmProductionPlan"],state);
  const payload={expectedVersion:2,previewToken:"signed",preview:{targetPlanId:"p"}};
  for(const kind of ["tasks","requisition","tasks","requisition","tasks"])
    await state.confirmProductionPlan("plan",kind,payload);
  const ids=posted.map(([,body])=>body.requestId);
  assert.ok(ids.every(Boolean));
  assert.equal(ids[0],ids[2]);
  assert.equal(ids[1],ids[3]);
  assert.notEqual(ids[0],ids[1]);
  assert.notEqual(ids[0],ids[4]);
  assert.equal(posted[0][0],"/api/production/plans/plan/generate-tasks");
  assert.equal(posted[1][0],"/api/production/plans/plan/generate-requisition");
});
test("confirmation retains input on conflicts and refreshes only on success",async()=>{
  const calls=[];
  const s={pushToken:0,canTasks:ref(true),props:{dirty:false},form:{billNo:"p"},canCreate:ref(true),canRead:ref(true),canBuy:ref(true),
    invalidateDetail(){},accessEpoch:1,accessStillCurrent:()=>true,pushing:ref(false),saving:ref(false),status:ref("AUDITED"),
    expectedVersion:ref(2),message:ref(""),hasError:ref(false),versionConflict:ref(false),
    panel:ref({clear:()=>calls.push("clear"),run:()=>calls.push("run")}),
    loadPlan:async()=>calls.push("reload"),nextTick:async()=>{},confirmProductionPlan:async()=>({status:409,versionConflict:true})};
  load(form,["generate"],s);
  await s.generate("tasks",{});
  assert.equal(s.versionConflict.value,true);
  assert.deepEqual(calls,[]);
  s.confirmProductionPlan=async()=>({ok:true});
  await s.generate("requisition",{});
  assert.deepEqual(calls,["clear","reload","run"]);
  assert.doesNotMatch(form,/pushDownProductionPlan|createTasksFromPlan/);
});
test("command buttons bind their own token and cannot bypass busy or permission gates",()=>{
  const sent=[];
  const s={props:{planId:"P",canTasks:true,canBuy:true,pending:true},busy:ref(false),previewToken:ref("T"),
    overrides:ref({}),result:ref({requisitionToken:"R",requisitionStatus:"NONE"}),emit:(_,kind,b)=>sent.push([kind,b.previewToken])};
  load(panel,["send"],s);
  s.send("tasks");s.props.pending=false;s.send("tasks");s.send("requisition");
  s.props.canTasks=false;s.send("tasks");s.result.value.requisitionStatus="DRAFT";s.send("requisition");
  assert.deepEqual(sent,[["tasks","T"],["requisition","R"]]);
  const redirect=between(shell,'if (entry.id==="production-task-form"', 'return;');
  assert.match(redirect,/entry.mode==="form"/);
  assert.match(redirect,/modulePanelOpen.value=false;\s*await openCreateListRecord/);
  assert.match(task,/qty: form.qty/);
  assert.match(uncomment('const url="https://a"; /* remove */ // drop'),/https:\/\/a/);
});
test("old completion cannot clear a newer generation's busy flag",async()=>{
  const pending=Promise.withResolvers();
  const s={pushToken:0,invalidateDetail(){},accessEpoch:1,form:{billNo:"A"},props:{dirty:false},canRead:ref(true),canTasks:ref(true),
    pushing:ref(false),saving:ref(false),status:ref("AUDITED"),expectedVersion:ref(0),
    accessStillCurrent:e=>e===s.accessEpoch,confirmProductionPlan:()=>pending.promise};
  load(form,["generate"],s);
  const first=s.generate("tasks",{});
  assert.equal(s.pushing.value,true);
  s.accessEpoch++;s.pushToken++;
  pending.resolve({ok:true});
  await first;
  assert.equal(s.pushing.value,true);
});
