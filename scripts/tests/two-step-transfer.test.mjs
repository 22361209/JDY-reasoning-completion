import { PERMISSIONS } from "../../frontend/src/shared/standards/permissions/permissionCatalog.generated.ts"
import test from "node:test";
import assert from "node:assert/strict";
import {groupSources, validate, saveFields} from "../../frontend/src/modules/inventory/plant-transfer-core/transferBillModel.ts";

const header={billDate:"2026-12-28",sourceId:"a",targetId:"b"};
const line={productId:"p",qty:"0.0001",available:"99999999999999.9999"};

test("dispatch aggregates duplicate material rows without floating point rounding",()=>{
  const bill={...header,lines:[line,{...line,qty:"99999999999999.9998"}]};
  assert.equal(validate(bill,"OUT"),"");
  assert.match(validate({...bill,lines:[line,...bill.lines]},"OUT"),/超过可用量/);
  assert.match(validate({...bill,targetId:"a"},"OUT"),/不同/);
  for(const qty of ["0","-1","1e2","1.00001",""]) assert.ok(validate({...bill,lines:[{...line,qty}]},"OUT"));
});

test("partial receipts omit zero rows, reject over-receipts and keep source identity",()=>{
  const item={...line,lineId:"1",due:"0.0001"};
  const bill={...header,dispatchId:"x",lines:[item,{...item,lineId:"2",qty:"0"}]};
  assert.equal(validate(bill,"IN"),"");
  assert.deepEqual(saveFields(bill).lines,[{lineId:"1",productId:"p",qty:"0.0001",remark:undefined}]);
  assert.ok(validate({...bill,lines:[{...item,qty:"0"}]},"IN"));
  assert.match(validate({...bill,lines:[{...item,qty:"0.0002"}]},"IN"),/超过/);
  assert.deepEqual(groupSources([bill,{...bill,targetId:"c"},bill,{...bill,dispatchId:"y"}]).map(g=>g.length),[2,1,1]);
});

import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { deliveryEntryPolicies } from "../../frontend/src/app/deliveryEntryPolicy.generated.ts";
import { stockAlertListEntry } from "../../frontend/src/modules/inventory/stock-alert/definition.ts";
import { transferApi } from "../../frontend/src/modules/inventory/plant-transfer-core/transferApi.ts";

const source=path=>readFileSync(new URL("../../frontend/src/"+path,import.meta.url),"utf8");
function load(path,names,imports={}) {
  imports={PERMISSIONS,...imports}
  const js=stripTypeScriptTypes(source(path).replace(/^import .*$/gm,"").replace(/^export /gm,""));
  return Function(...Object.keys(imports),js+";return {"+names+"}")(...Object.values(imports));
}
test("all four DBCK and DBRK entries pass delivery, desktop menu and global search checks",()=>{
  const {moduleCatalog}=load("modules/catalog.ts","moduleCatalog",{stockAlertListEntry});
  const {isImplementedHomeEntry,searchHomeNavigation}=load("modules/shell/homeNavigation.ts",
    "isImplementedHomeEntry,searchHomeNavigation",{hasDataListDefinition:()=>false,isRegisteredReportEntry:()=>false});
  const {isDeliveryEntryAccessible,deliveryPolicyForEntry}=load("app/deliveryEntryPolicy.ts",
    "isDeliveryEntryAccessible,deliveryPolicyForEntry",{deliveryEntryPolicies});
  const entries=searchHomeNavigation(moduleCatalog,"调拨",e=>isDeliveryEntryAccessible(e.id)).flatMap(g=>g.entries);
  const app=source("app/App.vue");
  for(const id of ["transfer-out","transfer-out-list","transfer-in","transfer-in-list"]) {
    const row=entries.find(e=>e.id===id);
    assert.ok(row && isImplementedHomeEntry(row),id);
    assert.equal(deliveryPolicyForEntry(id).featureId,"F045");
    assert.equal(row.permission,id.startsWith("transfer-in")?"inventory.transfer.receive":"inventory.stock_transfer.read");
    assert.ok(app.includes('["'+id+'",TransitDesk]'));
  }
  assert.match(app,/entryId:entry.id/);
});

test("a zero line is deferred unless its shortage is explicitly confirmed",()=>{
  const zero={...line,lineId:"1",due:"5",qty:"0.0000",confirmShortage:true};
  const doc={...header,dispatchId:"x",lines:[zero]};
  assert.equal(validate(doc,"IN"),"");
  assert.equal(saveFields(doc).lines[0].confirmShortage,true);
  assert.ok(validate(doc,"OUT"));
  assert.ok(validate({...doc,lines:[{...zero,qty:"1"}]},"IN"));
  assert.ok(validate({...doc,lines:[{...zero,due:"0"}]},"IN"));
});

test("ticket and defaults reads end on dialog close, page switch or timeout even with a stalled transport",async t=>{
  t.mock.timers.enable({apis:["setTimeout"]});
  let page=new AbortController();
  const api=transferApi("id",new AbortController().signal,()=>"id",()=>page.signal);
  const signals=[];
  t.mock.method(globalThis,"fetch",(_url,{signal})=>{signals.push(signal);return new Promise(()=>{});});
  const dialog=new AbortController();
  const first=api.manifest("1",dialog.signal);
  dialog.abort();
  await assert.rejects(first,{name:"AbortError"});
  const second=api.read("/defaults/IN");
  page.abort();
  page=new AbortController();
  await assert.rejects(second,{name:"AbortError"});
  const third=api.manifest("2");
  t.mock.timers.tick(15_000);
  await assert.rejects(third,/超时/);
  assert.equal(signals.length,3);
  assert.ok(signals.every(s=>s.aborted));
});

import { createRequire } from "node:module";
import { ScopeConflict, TransferError, quantity } from "../../frontend/src/modules/inventory/plant-transfer-core/transferApi.ts";

import { matchesTerms } from "../../frontend/src/components/ui/searchTerms.ts"

function mountedDesk(t,entryId="transfer-in") {
  const vue=createRequire(new URL("../../frontend/package.json",import.meta.url))("vue");
  const instance=vue.effectScope(), cleanup=[], pending=[];
  const session={accountSetId:vue.ref("A"),masterDataSessionKey:vue.ref("1"),permissionCodes:vue.ref(["receive"]),hasPermission:()=>true};
  const props=vue.reactive({active:true,entryId});
  t.after(()=>{cleanup.forEach(fn=>fn());instance.stop();});
  t.mock.method(globalThis,"fetch",(url,{signal})=>{
    const task=Promise.withResolvers();
    pending.push({...task,url,signal});
    return task.promise;
  });
  const events=[];
  const env={PERMISSIONS,matchesTerms,ref:vue.ref,computed:vue.computed,watch:vue.watch,nextTick:vue.nextTick,transferApi,TransferError,ScopeConflict,
    routingAccess:()=>({read:vue.ref(false)}),useSessionStore:()=>session,onBeforeUnmount:fn=>cleanup.push(fn),defineProps:()=>props,defineEmits:()=>(...args)=>events.push(args),
    clientUuid:()=>"id",quantity,groupSources,blank:()=>({})};
  function setup(file,names) {
    const text=source("modules/inventory/plant-transfer-core/"+file).split("</script>")[0]
      .replace(/^<script setup lang="ts">/,"").replace(/^import .*$/gm,"").replace(/^export /gm,"");
    return instance.run(()=>Function(...Object.keys(env),stripTypeScriptTypes(text)+";return {"+names+"}")(...Object.values(env)));
  }
  Object.assign(env,setup("useTransfer.ts","useTransfer,useTransferDirty,useTransferDialog"));
  const desk=setup("TransitDesk.vue","bill,busy,writing,picking,read,choose,selectSource,closeSource,stage,progress,refreshAvailability,lookup,blocked,error,lineColumns,groups,choices,sourceTerms");
  const turn=()=>new Promise(resolve=>setImmediate(resolve));
  const defaults=()=>Response.json({today:"2026-12-28",maker:"仓管"});
  return {desk,turn,defaults,pending,props,session,events};
}

test("closing the source dialog or switching tabs preserves the active receipt draft",async t=>{
  const {desk,turn,defaults,pending,props,session}=mountedDesk(t);
  pending.shift().resolve(defaults());
  await turn();
  assert.equal(desk.stage({status:"AUDITED",dispatchId:"A",progress:"在途"}),"已审核");
  assert.equal(desk.progress({status:"DRAFT",dispatchId:"A",archived:true}),"已反审留痕");
  const draft=desk.bill.value;
  const rows=[{...line,...header,lineId:"1",dispatchId:"D",due:"2"}];
  const open=desk.read(desk.selectSource);
  pending.shift().resolve(Response.json(rows));
  assert.ok(await open);
  assert.ok(desk.picking.value);
  const loading=desk.read(s=>desk.choose(rows,s));
  const stale=pending.shift();
  assert.ok(desk.busy.value && !desk.writing.value);
  desk.closeSource();
  assert.ok(stale.signal.aborted);
  assert.equal(await loading,false);
  draft.remark="保留";
  stale.resolve(defaults());
  await turn();
  assert.equal(desk.bill.value,draft);
  const next=desk.read(desk.selectSource);
  const late=pending.shift();
  props.active=false;
  props.active=true;
  late.resolve(Response.json(rows));
  assert.equal(await next,false);
  assert.ok(!desk.picking.value && !desk.busy.value);
  assert.equal(desk.bill.value.remark,"保留");
  const denied=desk.read(desk.selectSource);
  const old=pending.shift();
  session.permissionCodes.value=[];
  old.resolve(Response.json(rows));
  assert.equal(await denied,false);
  assert.ok(old.signal.aborted && !desk.picking.value);
});

async function dispatchDesk(t) {
  const setup=mountedDesk(t,"transfer-out");
  const {pending,turn,defaults,desk}=setup;
  pending.shift().resolve(defaults());
  await turn();
  pending.shift().resolve(Response.json({warehouses:[]}));
  await turn();
  Object.assign(desk.bill.value,{sourceId:"warehouse",lines:[{productId:"p"}]});
  return setup;
}

const conflict=()=>new Response("",{status:409,headers:{"X-Account-Conflict":"true"}});
test("availability fails closed on a cross-account response and retains the actual reason",async t=>{
  const {desk,pending}=await dispatchDesk(t);
  const read=desk.refreshAvailability();
  pending.shift().resolve(conflict());
  await read;
  assert.equal(desk.blocked.value,true);
  assert.match(desk.error.value,/账套已切换/);
  assert.equal(desk.bill.value.lines[0].available,undefined);
});

test("material lookup blocks the desk and rethrows scope errors to the picker",async t=>{
  const {desk,pending}=await dispatchDesk(t);
  const read=desk.lookup("CP",new AbortController().signal);
  pending.shift().resolve(conflict());
  await assert.rejects(read,ScopeConflict);
  assert.equal(desk.blocked.value,true);
  assert.match(desk.error.value,/账套已切换/);
});

test("business conflicts surface their reason without blocking or aborting completed reads",async t=>{
  const {desk,pending,events,turn}=await dispatchDesk(t);
  const read=desk.lookup("CP",new AbortController().signal);
  pending.shift().resolve(Response.json({message:"库存已预留"},{status:409}));
  await assert.rejects(read,{message:"库存已预留"});
  assert.equal(desk.blocked.value,false);
  const next=desk.lookup("CP",new AbortController().signal);
  const result=pending.shift();
  result.resolve(Response.json({products:[]}));
  await next;
  assert.equal(result.signal.aborted,false);
  desk.bill.value.billNo="DBCK123";
  await turn();
  assert.deepEqual(events.filter(([name])=>name==="tabTitle").at(-1),["tabTitle","调拨出库单 · DBCK123"]);
  assert.ok(desk.lineColumns.value.some(c=>c.resizeTestId==="transfer-OUT-resize-qty"));
});

test("legacy transfers hide write actions without changing shared document defaults",()=>{
  const core=source("components/DocumentForm.vue");
  const legacy=source("modules/inventory/stock-transfer/StockTransferForm.vue");
  for(const key of ["Create","Save","Audit","Reverse","Void"]) {
    const attribute=":show-"+key.toLowerCase();
    assert.ok(core.includes(attribute+'="show'+key+'"'));
    assert.ok(core.includes("show"+key+": true"));
    assert.ok(legacy.includes(attribute+'="false"'));
  }
  assert.ok(legacy.includes(':show-delete="false"'));
  assert.ok(legacy.includes(':show-red-reverse="false"'));
  assert.ok(legacy.includes(':can-output="document.canOutput.value"'));
});

test("调拨入库选源按整单跨行逐词匹配，保留短语且不跨单拼接",t=>{
  const {desk}=mountedDesk(t)
  desk.groups.value=[[{sourceNo:"DB-1",name:"TOYOTA CAMRY"},{sourceNo:"DB-1",code:"AX"}],
                     [{sourceNo:"DB-2",name:"Toyota Camry"},{sourceNo:"DB-2",code:"B"}]]
  desk.sourceTerms.value=["toyota camry","ax"]
  assert.deepEqual(desk.choices.value.map(rows=>rows[0].sourceNo),["DB-1"])
  desk.sourceTerms.value=["DB-2","ax"]
  assert.equal(desk.choices.value.length,0)
  desk.sourceTerms.value=[]
  assert.equal(desk.choices.value.length,2)
})
