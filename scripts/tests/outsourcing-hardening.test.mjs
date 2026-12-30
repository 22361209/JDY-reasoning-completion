import { outputFixture, signIn } from "./output-fixture.mjs"
import { PERMISSIONS } from "../../frontend/src/shared/standards/permissions/permissionCatalog.generated.ts"
import { readScope } from "../../frontend/src/services/readScope.ts";
import { createCandidateRead } from "../../frontend/src/modules/entry/useMasterTypeahead.ts";
import { clientUuid } from "../../frontend/src/services/clientUuid.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as api from "../../frontend/src/services/outsourcingApi.ts";

const form = readFileSync(new URL("../../frontend/src/modules/outsourcing/OutsourcingDocumentForm.vue", import.meta.url), "utf8");

test("missing or nonpositive quantities never request the full balance", async t => {
  const fetch = t.mock.method(globalThis, "fetch", () => { throw Error("unexpected request"); });
  for (const qty of ["", "  ", 0, -2, null, undefined, Infinity, NaN, 0.00001]) {
    for (const push of [api.pushOutsourcingReceipt, api.pushOutsourcingReturn, api.pushOutsourcingScrap]) {
      assert.equal((await push("W", qty)).status, 400);
    }
  }
  assert.equal(fetch.mock.callCount(), 0);
  assert.equal(api.validQuantity("1.0001"), true);
  assert.match(form, /!validQuantity\(lines\[0\]\?\.qty\)/);
});

test("委外加工和四种下推完整回显供应商编码和名称，复用草稿也重载表头明细", async t => {
  assert.match(form,/单据编号[^]*单据日期[^]*供应商编码[^]*form\.supplierCode[^]*供应商名称[^]*\{\{ form\.supplierName \}\}[^]*<DocumentFacts/);
  assert.match(form,/form\.supplierCode = source\.supplierCode;\s*form\.supplierName=source\.supplierName;/);
  const code="GYS-008", name="宁波博材精密汽车零部件加工制造有限公司";
  const s=workOrderWindow();
  Object.assign(s,{canEdit:{value:true},supplierRead:readScope(),loadWarehouses(){},
    fetchMasterCandidates:async(key,query)=>{
      assert.equal(key,"supplier-master-selector");
      assert.equal(query.columnFilters.code.value,code);
      return {ok:true,data:{total:1,rows:[{code,name}]}};
    }});
  s.lookup.value={type:"supplier",line:s.lines[0]};
  s.applyLookup({code,name});
  assert.deepEqual([s.form.supplierCode,s.form.supplierName],[code,name]);
  s.form.supplierName="";
  await s.resolveSupplier();
  assert.equal(s.form.supplierName,name);
  for(const kind of ["workOrder","issue","receipt","return","scrap"]) {
    s.props.kind=kind;
    s.form.supplierName="旧名称";
    s.applyDetail({supplierCode:code,supplierName:name,lines:[{qty:1}]});
    assert.deepEqual([s.form.supplierCode,s.form.supplierName],[code,name]);
  }
  const requests = [];
  t.mock.method(globalThis, "fetch", (url, options) => {
    requests.push([url, options?.body]);
    return Response.json(options?.method === "POST" ? { billNo: "B", reused: true }
      : { billNo: "B", version: 0, sourceBillNo: "W", lines: [{ qty: 2.25 }] });
  });
  for (const [kind, path] of [["Issue","issues"], ["Receipt","receipts"], ["Return","returns"], ["Scrap","scraps"]]) {
    const result = await api["pushOutsourcing" + kind]("W", 2.25);
    assert.equal(requests.at(-1)[0], "/api/outsourcing/" + path + "/B");
    assert.deepEqual(JSON.parse(requests.at(-2)[1]), kind === "Issue" ? {} : {qty: 2.25});
    assert.equal(result.data.sourceBillNo, "W");
    assert.equal(result.data.lines[0].qty, 2.25);
    assert.match(result.message, /复用/);
  }
});

test("a summary or failed reload never replaces detail", async t => {
  t.mock.method(globalThis, "fetch", () => Response.json({ billNo: "B" }));
  const result = await api.pushOutsourcingIssue("W");
  assert.equal(result.ok, false);
  assert.equal(result.data, undefined);
  assert.match(result.message, /重新打开/);
  assert.match(form, /applyDetail\(result.data\)/);
});

test("edit and void retain version zero and surface conflicts", async t => {
  const calls = [];
  t.mock.method(globalThis, "fetch", (url, options) => {
    calls.push([url, JSON.parse(options.body)]);
    return Response.json({}, {status:409});
  });
  const edit = await api.saveOutsourcingWorkOrder({ billNo: "W", expectedVersion: 0 });
  const cancel = await api.voidOutsourcingDraft("issues", "B", 0);
  assert.equal(calls[0][1].expectedVersion, 0);
  assert.deepEqual(calls[1], ["/api/outsourcing/issues/B/void", {expectedVersion:0}]);
  for (const result of [edit, cancel]) assert.match(result.message, /重新打开/);
  assert.match(form, /expectedVersion: version.value/);
});

test("only a persisted clean draft with void permission can be confirmed", () => {
  const allowed = [true, "DRAFT", "B", false, 0];
  assert.equal(api.canVoidDraft(...allowed), true);
  [false, "AUDITED", "", true, undefined].forEach((value, index) => {
    assert.equal(api.canVoidDraft(...allowed.with(index, value)), false);
  });
  assert.equal(api.canVoidDraft(true, "VOID", "B", false, 1), false);
  assert.match(form, /canVoidDraft\(hasAction\("delete"\)/);
  assert.match(form, /async function voidDraft\(\) \{\s*await submitOnce\(async \(\) => \{\s*if \(!canVoid\.value \|\| version\.value == null \|\| !await appFeedback\.confirm/);
});

test("outsourcing void uses only the standard danger menu and disables during submission", () => {
  const header = form.match(/<StandardDocument\b(?:[^">]|"[^"]*")*>/)?.[0] ?? "";
  assert.match(header, /:show-void="canVoid"/);
  assert.match(header, /:can-void="canVoid && !submitting"/);
  assert.match(header, /@void-document="voidDraft"/);
  assert.doesNotMatch(form, /@click="voidDraft"|outsourcing-void-draft/);
  assert.match(frontendSource("components/ActionBar.vue"), /const critical = new Set\(\[[^\]]*"void"/);
});

import { stripTypeScriptTypes } from "node:module";
import { runInNewContext } from "node:vm";
import { pendingIssue } from "../../frontend/src/modules/workspace/lineHints.ts";
import { pushAvailability, quantityTotal } from "../../frontend/src/modules/outsourcing/outsourcingQuantities.ts";

// Execute the form handlers against the actual API, with only the Vue context stubbed.
import { dateAllowed } from "../../frontend/src/app/documentHeader.ts";
function workOrderWindow() {
  const warehouseLoading = { value: false };
  const state = {
    dateAllowed, session:{minimumDate:{},accountToday:{value:"2026-12-28"}},
    warehouseLoading, warehouseRead: createCandidateRead(warehouseLoading), warehouseMessage: {value:""},
    warehouses: {value:[]}, lookup: {value:undefined},
    ...api, pendingIssue, canEdit:{value:true}, validationAttempt:{value:0}, batch:{value:false}, canRead:{value:true}, clientUuid, intent:{value:undefined}, props: { kind: "workOrder", title: "加工单" }, form: { billNo: "W", remark: "原表" },
    lines: [{ qty: 1 }], componentLines: [{ qty: "2" }], version: { value: 0 },
    canAudit: { value: true }, canReverse: { value: true }, rawStatus: { value: "DRAFT" },
    AbortController, receiptReads:new AbortController(), actionConfirm:{value:{ask:async()=>"确认",cancel(){}}}, sourceRead: readScope(), detailRead: readScope(), ownerTab:{}, closeSourcePicker(){}, window: {confirm:()=>true}, remainingQty: { value: 1 }, message: { value: "" }, accessEpoch: 1, editRevision: 0, submitting: {value:false},
    hasAction: () => true, invalidateLineTargets() {}, emit() {}
  };
  const handlers = ["resolveSupplier","applyLookup","refreshExecution","loadDocument","fetchDetailByKind","advanceAccessEpoch", "closeLookup", "ensureWarehouses", "refreshSourceBalance","pushBatch","retryDetail","loadWarehouses","lineFromComponentSource","accessStillCurrent", "recalculate", "markDirty", "primaryPush", "secondaryPush", "handlePushResult", "generateFromSource", "save", "submitOnce", "audit", "reverse", "auditByKind", "reverseByKind", "applyDetail", "lineFromDetail",
    "componentFromDetail", "emptyLine", "todayText", "safeVersion", "textValue", "numberValue", "backendStatusLabel"];
  const code = handlers.map(name => {
    const start = form.search(new RegExp("^(?:async )?function " + name + "\\(", "m"));
    assert.notEqual(start, -1, name);
    return form.slice(start, form.indexOf("\n}", start) + 2);
  }).join("\n");
  runInNewContext(stripTypeScriptTypes(code), state);
  return state;
}

test("audit and reverse send the displayed version and replace header, lines and BOM together", async t => {
  const state = workOrderWindow();
  const calls = [];
  t.mock.method(globalThis, "fetch", (url, options) => {
    calls.push([url, options?.body]);
    const version = Math.ceil(calls.length / 2);
    const header = { version, status: version === 1 ? "AUDITED" : "DRAFT", billNo: "W" };
    return Response.json(options?.body ? header : { ...header, remark: "最新" + version,
      lines: [{ qty: version + 1, remainingQty: 0 }], components: [{ qty: String(version + 2) }] });
  });
  for (const [index, action] of ["audit", "reverse"].entries()) {
    await state[action]();
    const path = "/api/outsourcing/work-orders/W";
    assert.deepEqual(calls.at(-2), [path + "/" + action, JSON.stringify({expectedVersion:index})]);
    assert.deepEqual(calls.at(-1), [path, undefined]);
    assert.equal(state.version.value, index + 1);
    assert.equal(state.form.remark, "最新" + (index + 1));
    assert.equal(state.lines[0].qty, index + 2);
    assert.equal(state.componentLines[0].qty, String(index + 3));
    assert.equal(state.remainingQty.value, 0);
  }
});

test("failed or conflicting reload leaves the entire old form intact", async t => {
  const state = workOrderWindow();
  let conflict = false;
  const fetch = t.mock.method(globalThis, "fetch", (_, options) => options?.body
    ? Response.json({version:1, status:"AUDITED"}, {status:conflict ? 409 : 200})
    : Response.json({}, {status:503}));
  for (conflict of [false, true]) {
    await state.audit();
    assert.equal(state.version.value, 0);
    assert.equal(state.rawStatus.value, "DRAFT");
    assert.deepEqual(state.form, {billNo:"W",remark:"原表"});
    assert.deepEqual(state.lines, [{qty:1}]);
    assert.deepEqual(state.componentLines, [{qty:"2"}]);
    assert.match(state.message.value, conflict ? /版本.*刷新/ : /保留原表.*刷新/);
  }
  assert.equal(fetch.mock.callCount(), 3);
});

test("exhausted balances disable only quantity-based pushes", () => {
  const order = pushAvailability("workOrder", 0);
  assert.equal(order.primary, true);
  assert.equal(order.secondary, false);
  assert.match(order.hint, /查看已有.*入库/);
  const receipt = pushAvailability("receipt", 0);
  assert.equal(receipt.primary || receipt.secondary, false);
  assert.match(receipt.hint, /查看已有.*退货.*报废/);
  assert.deepEqual(pushAvailability("receipt", 0.0001), {primary:true,secondary:true,hint:""});
});

test("selector totals preserve four decimal places without trailing zeros", () => {
  const sum = (...values) => quantityTotal(values.map(remainingQty => ({ remainingQty })));
  assert.equal(sum(), "0");
  assert.equal(sum("0.0001"), "0.0001");
  assert.equal(sum("0.1000",0.2), "0.3");
  assert.equal(sum("0.9999","0.0001"), "1");
  assert.equal(sum("99999999999999.0001", "0.0001"), "99999999999999.0002");
});

test("batch transitions reload the versioned document", async t => {
  const calls=[];
  t.mock.method(globalThis,"fetch",(url,init)=>{
    calls.push([url,init?.body]);
    return Response.json(init?.body ? {version:1} : {version:1,lines:[{qty:0.25}],consumptions:[{actualQty:1}]});
  });
  for (const kind of ["Issue","Receipt"]) for(const action of ["audit","reverse"]) {
    const result=await api[action+"Outsourcing"+kind]("N",0);
    assert.deepEqual(JSON.parse(calls.at(-2)[1]),{expectedVersion:0});
    assert.equal(calls.at(-1)[0],"/api/outsourcing/"+kind.toLowerCase()+"s/N");
    assert.equal(result.data.lines[0].qty,0.25);
  }
});

test("pool shortage and supplement warnings remain visible", async t=>{
  t.mock.method(globalThis,"fetch",()=>Response.json({message:"当前在制余额 0，请先补录委外发料单"},{status:409}));
  assert.match((await api.auditOutsourcingReceipt("R",0)).message,/请先补录/);
  const state=workOrderWindow();
  state.applyDetail({lines:[{qty:4,receivedQty:1,remainingQty:3}],overIssued:true,closeStatus:"CLOSED"});
  assert.equal(state.form.over,true);
  assert.equal(state.form.closed,true);
  assert.equal(state.form.received,1);
  assert.equal(state.remainingQty.value,3);
});

test("ledger shows localized movement directions and protects scrap actions",()=>{
  for(const [type,title] of Object.entries({ISSUE:"发料",MATERIAL_RETURN:"毛坯退料",RECEIPT_CONSUME:"入库核销",POOL_SCRAP:"对账报废"})){
    assert.equal(api.flowLabel(type),title);
    assert.equal(api.flowLabel(type+"_REVERSE"),title+"反审核");
  }
  const ledger=readFileSync(new URL("../../frontend/src/modules/outsourcing/VendorPool.vue",import.meta.url),"utf8");
  assert.match(ledger,/permitted\('create'\) && row.qtyBalance > 0/);
  assert.match(ledger,/permitted\('reverse'\)/);
  assert.match(ledger,/expectedVersion:row.version/);
  assert.match(ledger,/supplierId:row.supplierId,materialId:row.materialId/);
});

test("empty outsourcing drafts report missing sources on every save without a request", async t=>{
  const state=workOrderWindow();
  state.batchEditable={value:false};
  state.form={billNo:"",sourceBillNo:" "};
  const request=t.mock.method(globalThis,"fetch",()=>{throw Error("unexpected request")});
  for(const kind of ["issue","receipt","return","scrap"]){
    state.props.kind=kind;
    const attempts=state.validationAttempt.value;
    await state.save();
    await state.save();
    assert.equal(state.validationAttempt.value,attempts+2);
    assert.equal(state.message.value,"请先选择来源单据。");
    assert.equal(state.submitting.value,false);
  }
  assert.equal(request.mock.callCount(),0);
});

test("draft batch save preserves zero version and sends edited material quantities",async t=>{
  const state=workOrderWindow();
  Object.assign(state,{batchEditable:{value:true},loadWarehouses(){}});
  const start=form.indexOf("async function save() {");
  runInNewContext(stripTypeScriptTypes(form.slice(start,form.indexOf("\n}",start)+2)),state);
  const calls=[];
  t.mock.method(globalThis,"fetch",(url,options)=>{
    const payload=JSON.parse(options.body);
    calls.push({url,method:options.method,payload});
    return Response.json({...payload,version:1,billNo:"W"});
  });
  for(const kind of ["issue","receipt"]) {
    state.props.kind=kind;
    state.version.value=0;
    Object.assign(state.form,{sourceBillNo:"WO",mode:"VENDOR_POOL",consumptions:[{lineNo:1,actualQty:1.5}]});
    state.lines[0]={lineNo:1,qty:2.5,warehouseId:"H"};
    await state.save();
    const call=calls.at(-1);
    assert.equal(call.method,"PUT");
    assert.equal(call.url,"/api/outsourcing/"+kind+"s/W");
    assert.equal(call.payload.expectedVersion,0);
    assert.equal(call.payload.lines[0].qty,2.5);
    assert.equal(call.payload.consumptions[0].actualQty,"1.5");
  }
});

test("late draft acknowledgements preserve queued edits and advance the next save", async () => {
  assert.match(form, /:inert="submitting"/);
  assert.match(form, /:can-source-select="canSourceSelect && !submitting"/);
  for (const kind of ["workOrder","receipt"]) {
    const state=workOrderWindow();
    state.props.kind=kind;
    state.form={billNo:"",remark:"旧",sourceBillNo:"A",supplierCode:"S"};
    state.lines=[{productCode:"P",qty:1}];
    state.version.value=undefined;
    let creates=0;
    let pending;
    const versions=[];
    const save=body=>{
      if (!body.billNo) creates++;
      else {
        assert.equal(body.billNo,"B");
        versions.push([body.expectedVersion,body.qty,body.remark]);
      }
      return pending.promise;
    };
    Object.assign(state,{
      canEdit:{value:true},loadWarehouses(){},
      batchEditable:{get value(){return kind==="receipt" && !!state.form.billNo;}},
      saveOutsourcingWorkOrder:save,pushOutsourcingReceipt:()=>save({}),
      postJson:(url,body,method)=>{
        assert.equal(url,"/api/outsourcing/receipts/B");
        assert.equal(method,"PUT");
        return save({...body,billNo:"B"});
      }
    });
    for(let v=0;v<3;v++){
      pending=Promise.withResolvers();
      const saving=state.save();
      if (v<2) {
        state.form.remark="新"+v;
        state.lines[0].qty=v+2;
        state.markDirty();
      }
      pending.resolve({ok:true,data:{billNo:"B",version:v,status:"DRAFT",sourceBillNo:"A",lines:[{qty:v+1}]}});
      await saving;
      assert.equal(state.form.billNo,"B");
      assert.equal(state.version.value,v);
    }
    assert.equal(creates,1);
    assert.deepEqual(versions,[[0,2,"新0"],[1,3,"新1"]]);
    pending=Promise.withResolvers();
    state.auditByKind=()=>pending.promise;
    const auditing=state.audit();
    state.form.remark="迟到事件";
    state.markDirty();
    pending.resolve({ok:true,data:{billNo:"B",version:3,status:"AUDITED",lines:[{qty:3}]}});
    await auditing;
    assert.equal(state.rawStatus.value,"AUDITED");
    assert.equal(state.version.value,3);
  }
});

test("switching documents invalidates an in-flight approval",async ()=>{
  const state=workOrderWindow();
  const pending=Promise.withResolvers();
  state.auditByKind=()=>pending.promise;
  const auditing=state.audit();
  state.accessEpoch++;
  state.form.billNo="B";
  pending.resolve({ok:true,data:{billNo:"W",version:1,status:"AUDITED",lines:[{qty:3}]}});
  await auditing;
  assert.equal(state.rawStatus.value,"DRAFT");
  assert.equal(state.form.billNo,"B");
  assert.equal(state.version.value,0);
});

test("double clicks share one submission and later edits survive the source response",async ()=>{
  const state=workOrderWindow();
  const pending=Promise.withResolvers();
  let calls=0;
  Object.assign(state,{
    canEdit:{value:true},batchEditable:{value:false},
    canPrimaryPush:{value:true},canSecondaryPush:{value:true},
    pushOutsourcingIssue:()=>{calls++;return pending.promise;},
    pushOutsourcingReceipt:()=>{calls++;return pending.promise;}
  });
  state.props.kind="issue";
  state.form={billNo:"",sourceBillNo:"A"};
  const first=state.save();
  await state.save();
  assert.equal(calls,1);
  state.form.sourceBillNo="B";
  state.markDirty();
  pending.resolve({ok:true,data:{billNo:"late",version:1,lines:[{qty:3}]}});
  await first;
  assert.equal(state.form.billNo,"");
  assert.equal(state.form.sourceBillNo,"B");
  assert.equal(state.submitting.value,false);
  state.props.kind="workOrder";
  for(const action of ["primaryPush","secondaryPush"]) {
    const before=calls;
    await Promise.all([state[action](),state[action](),state.save()]);
    assert.equal(calls,before+1);
  }
  state.pushOutsourcingIssue=async()=>{throw Error("offline");};
  await assert.rejects(state.primaryPush(),/offline/);
  assert.equal(state.submitting.value,false);
});

function poolWindow(returns=false) {
  const source=readFileSync(new URL("../../frontend/src/modules/outsourcing/VendorPool.vue",import.meta.url),"utf8");
  const script=source.slice(source.indexOf("const props="),source.indexOf("</script>"));
  const calls=[];
  const state={
    ...outputFixture(),PERMISSIONS, dialogDismiss:(close,busy)=>({close:()=>{if(!busy())close()}}),validQuantity:api.validQuantity,postJson:api.postJson,defineExpose(){},defineProps:()=>({returns}),dateAllowed,useSessionStore:()=>({accountToday:{value:"2026-12-28"},minimumDate:{},hasPermission:()=>true}),
    ref:value=>({value}),computed:fn=>({get value(){return fn();}}),
    watch:(_,fn)=>{state.switchAccount=fn;},onBeforeUnmount(){},
    URLSearchParams,AbortController,setTimeout,clearTimeout,fetch:(url,{signal}={})=>{
      const request=Promise.withResolvers();
      calls.push({url,signal,reject:request.reject,resolve:(data,ok=true)=>request.resolve({ok,json:async()=>data})});
      return request.promise;
    }
  };
  runInNewContext(stripTypeScriptTypes(script+`
    Object.assign(globalThis,{start,open,refresh,drill,closeFlow,detail,closeDetail,selected,flows,doc,
      warehouses,appliedFilters,supplier,rows,error,from,to,onlyBalance,act,flowError,save,kind,dismiss,flowBusy,busy,display});`),state);
  return {state,calls};
}

test("flow and document drawers invalidate reordered and closed requests",async()=>{
  const {state:s,calls}=poolWindow();
  const a={supplierId:"A",materialId:"A",billNo:"A"}, b={supplierId:"B",materialId:"B",billNo:"B"};
  const old=s.drill(a), latest=s.drill(b);
  calls[1].resolve({rows:["B"],total:1}); await latest;
  calls[0].resolve({rows:["A"],total:1}); await old;
  assert.equal(s.flows.value[0],"B");
  const late=s.drill(a);
  s.closeFlow();
  calls[2].resolve({rows:["late"]}); await late;
  assert.equal(s.selected.value,null);
  assert.equal(s.flows.value.length,0);
  s.open("returns");
  const first=s.detail(a),second=s.detail(b);
  calls.at(-1).resolve(b); await second;
  calls.at(-2).resolve(a); await first;
  assert.equal(s.doc.value.billNo,"B");
  const last=s.detail(b);
  s.closeDetail();
  calls.at(-1).resolve(b); await last;
  assert.equal(s.doc.value,null);
});

test("export follows successful filters and warehouse scope survives view changes only",async()=>{
  const {state:s,calls}=poolWindow();
  s.supplier.value="A";
  const query=s.refresh(1);
  s.supplier.value="B";
  calls[0].resolve({rows:["A"],total:1}); await query;
  assert.equal(new URLSearchParams(s.appliedFilters.value).get("supplier"),"A");
  const bad=s.refresh(1);
  calls[1].resolve({message:"失败"},false); await bad;
  assert.equal(s.appliedFilters.value,"");
  s.open("summary");
  const warehouse=calls.at(-1);
  s.open("returns");
  warehouse.resolve([{id:"W"}]);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(s.warehouses.value[0].id,"W");
  const stale=s.drill({supplierId:"A",materialId:"M"});
  const prior=calls.at(-1);
  s.switchAccount();
  const oldWarehouse=calls.at(-1);
  s.switchAccount();
  calls.at(-1).resolve([{id:"new"}]);
  oldWarehouse.resolve([{id:"old"}]);
  prior.resolve({rows:["A"],total:1}); await stale;
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(s.warehouses.value[0].id,"new");
  assert.equal(s.flows.value.length,0);
});

test("decimal text survives entry, subtraction and the numeric boundary",async()=>{
  const s=workOrderWindow();
  s.props.kind="issue";s.batch.value=true;
  Object.assign(s.form,{supplierCode:"A",sourceBillNo:"WO"});
  s.lines=[{lineNo:1,productCode:"P"}];
  s.fetchOutsourcingWorkOrder=async()=>({ok:true,data:{billNo:"WO",supplierCode:"A",components:[{lineNo:1,productCode:"P",qty:"12",issuedQty:"2"}]}});
  await s.refreshSourceBalance();
  assert.equal(s.lines[0].sourceBalance,"10");
  for (const q of ["99999999999999.9999","0.0001","0.3"]) assert.equal(api.validQuantity(q),true);
  for (const q of ["100000000000000","99999999999999.99999","0.0000","1e3"]) assert.equal(api.validQuantity(q),false);
  assert.equal(s.lineFromDetail({qty:"99999999999999.9999"}).qty,"99999999999999.9999");
  assert.equal(s.lineFromComponentSource("W",{qty:"0.3",issuedQty:"0.1"}).qty,"0.2");
  assert.equal(s.lineFromComponentSource("W",{qty:"99999999999999.9999",issuedQty:"0.0001"}).qty,"99999999999999.9998");
});

test("warehouse HTTP failure is shown and unknown warehouses retain their codes without exposing internal IDs",async()=>{
  const s=workOrderWindow();
  s.warehouses={value:[{id:"old"}]};
  s.fetch=async()=>Response.json([],{status:403});
  await s.loadWarehouses();
  assert.match(s.message.value,/仓库加载失败/);
  assert.equal(s.warehouses.value.length,0);
  assert.match(form,/item\.warehouseCode \|\| '原仓库不可用'/);
  assert.match(form,/line\.warehouseCode \|\| '原仓库不可用'/);
});

test("an ambiguous POST reuses its key and a known bill only retries GET",async t=>{
  const s=workOrderWindow(),keys=[];
  let reads=0;
  t.mock.method(globalThis,"fetch",(_,init)=>{
    if(init?.method==="POST") {
      keys.push(init.headers["Idempotency-Key"]);
      if(keys.length===1) throw Error("timeout");
      return Response.json({billNo:"B"});
    }
    return ++reads===1?Response.json({},{status:503}):Response.json({billNo:"B",lines:[{qty:1}]});
  });
  await s.pushBatch("receipt","W",1);
  await s.pushBatch("receipt","W",1);
  assert.equal(s.intent.value.billNo,"B");
  await s.pushBatch("receipt","W",1);
  await s.retryDetail();
  assert.ok(keys[0]);
  assert.deepEqual(keys,[keys[0],keys[0]]);
  assert.equal(reads,2);
  assert.equal(s.intent.value,undefined);
});

test("pagination back to page one keeps query A until an explicit query B",async()=>{
  const {state:s,calls}=poolWindow();
  s.supplier.value="A";
  for(const [page,explicit,expected] of [[1,true,"A"],[2,false,"A"],[1,false,"A"],[1,true,"B"]]) {
    const pending=s.refresh(page,explicit);
    assert.match(calls.at(-1).url,new RegExp("supplier="+expected));
    calls.at(-1).resolve({rows:[expected],total:51});
    await pending;
    assert.equal(new URLSearchParams(s.appliedFilters.value).get("supplier"),expected);
    s.supplier.value="B";
  }
  s.supplier.value="C";
  const broken=s.refresh(2);
  calls.at(-1).resolve({message:"失败"},false); await broken;
  const retry=s.refresh(1);
  assert.match(calls.at(-1).url,/supplier=B/);
  calls.at(-1).resolve({rows:["B"],total:51}); await retry;
  s.onlyBalance.value=true;
  const applied=s.refresh(1,true);
  calls.at(-1).resolve({rows:["C"],total:51}); await applied;
  s.error.value="主表错误";
  s.from.value=s.to.value="2026-01-01";
  const pending=s.drill({supplierId:"A",materialId:"M"});
  calls.at(-1).resolve({message:"流水失败"},false);
  await pending;
  assert.equal(s.flowError.value,"流水失败");
  s.closeFlow();
  assert.equal(s.from.value+s.to.value,"");
  assert.equal(s.flowError.value,"");
  assert.equal(s.error.value,"主表错误");
  assert.equal(s.onlyBalance.value,true);
  assert.equal(new URLSearchParams(s.appliedFilters.value).get("onlyBalance"),"true");
  const next=s.refresh(2);
  assert.match(calls.at(-1).url,/onlyBalance=true/);
  calls.at(-1).resolve({rows:[],total:51}); await next;
  s.switchAccount([true,"key","new"],[true,"key","old"]);
  assert.equal(s.onlyBalance.value,false);
  s.error.value="旧错误"; s.closeDetail();
  assert.equal(s.error.value,"");
});

test("movement links dispatch to receipt form and material return detail",async()=>{
  const src=readFileSync(new URL("../../frontend/src/app/App.vue",import.meta.url),"utf8");
  const start=src.indexOf("async function openReportSourceDocument(");
  const calls=[];
  const state={confirmDirtyTabReplacement:()=>true,outsourcingReceiptTabId:"R",openCreateListRecord:p=>calls.push(p.row.billNo),
    typedModuleCatalog:[{groups:[{entries:[{id:"outsourcing-material-return-list"}]}]}],canOpenEntry:()=>true,
    accountSetSwitching:{value:false},openVendorReturn(entry,no){
      assert.equal(entry.id,"outsourcing-material-return-list");
      calls.push(no);
    }};
  runInNewContext(stripTypeScriptTypes(src.slice(start,src.indexOf("\n}",start)+2)),state);
  await state.openReportSourceDocument({type:"outsourcingReceipt",billNo:"R"});
  await state.openReportSourceDocument({type:"outsourcingMaterialReturn",billNo:"T"});
  assert.deepEqual(calls,["R","T"]);
});

test("both settlement forms round-trip decimal text and keep inactive warehouse codes",async t=>{
  const source=readFileSync(new URL("../../frontend/src/modules/outsourcing/VendorPool.vue",import.meta.url),"utf8");
  assert.match(source,/inputmode="decimal" v-model="line.qty"/);
  assert.match(source,/!warehouses.some\(w=>w.id===line.warehouseId\)[\s\S]*?disabled>原仓库（已停用或不可选）/);
  assert.doesNotMatch(source,/\{\{[^}]*warehouseId/);
  assert.match(source,/单据编号[^]*单据日期[^]*供应商编码[^]*doc\.supplierCode[^]*供应商名称[^]*\{\{ doc\.supplierName \}\}[^]*<DocumentFacts/);
  const vendor={supplierCode:"S1",supplierName:"温州精密企业有限公司"};
  const amount="10000000000000.0001",sent=[];
  t.mock.method(globalThis,"fetch",(_,options)=>{
    sent.push(JSON.parse(options.body));
    return Response.json({message:"测试保留草稿"},{status:409});
  });
  for(const kind of ["returns","scraps"]) {
    const {state:s,calls}=poolWindow();
    s.start(vendor,kind);
    assert.deepEqual([s.doc.value.supplierCode,s.doc.value.supplierName],Object.values(vendor));
    s.open(kind);
    const result=s.detail({billNo:"R"});
    calls.at(-1).resolve({...vendor,billNo:"R",status:"DRAFT",lines:[{qty:amount,warehouseId:"old",warehouseCode:"CK-OLD"}]});
    await result;
    assert.deepEqual([s.doc.value.supplierCode,s.doc.value.supplierName],Object.values(vendor));
    const line=s.doc.value.lines[0];
    assert.equal(line.warehouseCode,"CK-OLD");
    assert.equal(line.qty,amount);
    await s.save();
    assert.equal(sent.at(-1).lines[0].qty,amount);
    for (const invalid of ["1e3","1.00001","100000000000000","0",10000000000000]) {
      line.qty=invalid;
      await s.save();
      assert.match(s.error.value,/数量必须/);
    }
  }
  assert.equal(sent.length,2);
});

test("receipt reload preserves maximum actual quantity and sends only editable consumption fields",async t=>{
  const state=workOrderWindow(),calls=[];
  state.props.kind="receipt";
  Object.assign(state,{batchEditable:{value:true},loadWarehouses(){}});
  const max="99999999999999.9999";
  const detail={billNo:"R",sourceBillNo:"WO",version:0,supplyMode:"BACKFLUSH_WAREHOUSE",lines:[{qty:"1",warehouseId:"W"}],
    consumptions:[{lineNo:1,materialId:"Q",warehouseId:"W",productName:"Q",qty:100000000000000,
      actualQty:max,theoreticalQty:"2.0000",manualActual:true},
      {lineNo:2,materialId:"R",warehouseId:"W",actualQty:max,theoreticalQty:max,manualActual:false}]};
  t.mock.method(globalThis,"fetch",(_,options)=>{
    calls.push(JSON.parse(options.body));
    return Response.json({...detail,version:calls.length});
  });
  state.applyDetail(detail);
  for(let i=0;i<2;i++) {
    assert.equal(state.form.consumptions[0].actualQty,max);
    assert.equal(state.form.consumptions[1].theoreticalQty,max);
    assert.equal("qty" in state.form.consumptions[0],false);
    await state.save();
    assert.equal(calls[i].expectedVersion,i);
    assert.deepEqual(calls[i].consumptions,[
      {lineNo:1,materialId:"Q",warehouseId:"W",actualQty:max},
      {lineNo:2,materialId:"R",warehouseId:"W"}
    ]);
  }
});

import { stockAlertListEntry } from "../../frontend/src/modules/inventory/stock-alert/definition.ts";
import { deliveryEntryPolicies } from "../../frontend/src/app/deliveryEntryPolicy.generated.ts";
import { hasEntryPermission } from "../../frontend/src/modules/master-data/materialNavigation.ts";
import { permissionReason } from "../../frontend/src/shared/standards/permissions/permissionReason.ts";
import { documentRights, hasDocumentPermission } from "../../frontend/src/app/documentPermissions.ts";
import { isDraftBillStatus, isAuditedBillStatus, lifecyclePolicyFor } from "../../frontend/src/app/documentLifecyclePolicy.ts";
import { defineAction, normalizeActions } from "../../frontend/src/components/actions/actionRegistry.ts";

const frontendSource = path => readFileSync(new URL("../../frontend/src/" + path, import.meta.url), "utf8");
function section(source, start, end) {
  const first = source.indexOf(start);
  const last = source.indexOf(end, first + start.length);
  assert.ok(first >= 0 && last > first, start);
  return source.slice(first, last);
}

// Execute the catalog, shell search and App tab opener together. Only the two
// shell entries under test participate, so no generic list/report registry is needed.
test("pool navigation opens the catalog tab and loads the corresponding vendor view", async () => {
  const app = frontendSource("app/App.vue");
  const moduleBody = path => frontendSource(path).replace(/^import .*$/gm, "").replace(/^export /gm, "");
  const tabs = { activeTab:{value:{}}, activeTabId: {value:""}, openTab(tab) { this.activeTabId.value = tab.id; return true; } };
  const state = {
    PERMISSIONS,tabs, stockAlertListEntry, deliveryEntryPolicies, hasEntryPermission, hasDocumentPermission,
    session: {hasPermission: code => code === "production.document.read"},
    activeModuleName: {}, modulePanelOpen: {}, suppressNavigationUntil: {}, pendingTodosByList: {},
    documentTypeByFormTabId: () => null, documentTypeByListTabId: () => null
  };
  runInNewContext(stripTypeScriptTypes([
    moduleBody("modules/catalog.ts"), moduleBody("modules/shell/homeNavigation.ts"),
    moduleBody("app/deliveryEntryPolicy.ts"), "const typedModuleCatalog = moduleCatalog;",
    section(app, "function documentPermissionTypeByTabId(", "const activeCatalogEntry"),
    section(app, "function canOpenEntry(", "async function loadPrintTemplates("),
    section(app, "async function openEntry(", "function openActiveProductStockAlert("),
    "globalThis.entries = moduleCatalog.flatMap(m => m.groups.flatMap(g => g.entries));"
  ].join("\n")), state);
  const renderer = app.match(/<VendorPool\b[^>]*>/)[0];
  for (const [label, id, path] of [
    ["委外商在制物料台账", "outsourcing-vendor-pool", "vendor-pool/summary"],
    ["委外毛坯退料单", "outsourcing-material-return-list", "material-returns"]
  ]) {
    const entry = state.entries.find(e => e.label === label);
    assert.equal(entry.mode, "shell");
    assert.equal(entry.queryable, false);
    const modules = [{name:entry.module, groups:[{entries:[entry]}]}];
    const results = state.searchHomeNavigation(modules, label, state.canOpenEntry);
    await state.openEntry(results[0].entries[0]);
    assert.equal(tabs.activeTabId.value, id);
    assert.equal(runInNewContext(renderer.match(/v-else-if="([^"]+)"/)[1], state), true);
    const {state:pool, calls} = poolWindow(runInNewContext(renderer.match(/:returns="([^"]+)"/)[1], state));
    pool.switchAccount([]);
    assert.equal(calls[0].url.split("?")[0], "/api/outsourcing/" + path);
  }
  state.session.hasPermission = () => false;
  assert.equal(state.canOpenEntry(state.entries.find(e => e.id === tabs.activeTabId.value)), false);
});

import { isSavedMasterDraft } from "../../frontend/src/modules/master-data/auditedMaintenance.ts";

function listActionFixture() {
  const list = frontendSource("components/DataListPage.vue");
  const bar = frontendSource("components/ActionBar.vue");
  const disabled = {value:false};
  const state = {
    refreshingEmpty:disabled, available:Infinity, isSavedMasterDraft, defineAction, normalizeActions, hasDocumentPermission, isDraftBillStatus, isAuditedBillStatus, lifecyclePolicyFor,
    computed: fn => ({get value(){return fn();}}),
    PERMISSIONS,documentRights,permissionReason,props:{}, session:{}, selectedRows:{value:[]}, query:{}, exporting:{value:false},listFilters:{value:{}},
    masterMaintenance:{busy:disabled,editLabel:{},canEditSelected:disabled,canToggleSelectedStatus:disabled},
    canReadCurrentList:{value:true}, currentLifecyclePolicy:{value:null},
    isMasterList:disabled, isBomList:disabled, isStockAlertList:disabled, isStockReport:disabled,
    supportsMasterDataImport:disabled, canCopyCurrentRecord:disabled, usesSparseMasterPatch:disabled,
    isSalesOrderList:disabled, isPurchaseOrderList:disabled, supportsBatchAudit:disabled,
    canBatchAudit:disabled, isReverseableDocumentList:disabled, canBatchReverse:disabled,
    supportsBatchCloseFreeze:disabled, canBatchClose:disabled, canBatchUnclose:disabled,
    canBatchFreeze:disabled, canBatchUnfreeze:disabled, canBatchVoid:disabled,
    canPushDownSalesOut:disabled, canPushDownPurchaseIn:disabled, isAuditedMasterRow:()=>false
  };
  const block = (a,b) => section(list,a,b);
  runInNewContext(stripTypeScriptTypes([
    block("const auditPermissionByListKey:", "const readOnlyDocumentListTypes:"),
    block("const maintainPermissionByListKey:", "const categoryCollapsed"),
    block("const supportsCreateCurrentList =", "const documentOpenTypeByListKey:"),
    block("const documentOpenTypeByListKey:", "const isOpenableDocumentList"),
    block("function canCreateListRecord(", "function canOpenListRecord("),
    block("const documentActionTypeByListKey:", "function closeColumnControls("),
    block("const currentLifecyclePolicy =", "const selectedBomRows"),
    block("function isAuditedRow(", "function isAuditedMasterRow("),
    block("const selectedContainsLockedRow =", "const {\n  categories: productCategories"),
    "Object.defineProperty(props,'overflowKeys',{get:()=>listOverflowKeys.value}); Object.defineProperty(props,'actions',{get:()=>displayedActions.value});",
    section(bar, "const critical =", "function closeMenu("),
    "const overflow = computed(() => fitActions(orderedActions.value, new Map(orderedActions.value.map(a=>[a.key,60])), available, 4, 60, 0, props).keys);",
    "globalThis.listOverflowKeys=()=>listOverflowKeys.value;globalThis.actions = () => ({create:createAction.value, main:mainActions.value, more:moreActions.value});",
    "Object.assign(globalThis,{documentPermissionTypeByListKey,documentActionTypeByListKey,deleteSupportedDocumentTypes});"
  ].join("\n")),state);
  const grants = new Set(["production.document.read"]);
  state.session.hasPermission = code => grants.has(code);
  return {state,grants};
}

test("selected rows use list permissions, document capabilities and the ActionBar overflow menu", () => {
  const {state,grants}=listActionFixture();
  const draft = {billNo:"TEST",status:"DRAFT"};
  for (const [name,type] of Object.entries({
    "work-order":"outsourcingWorkOrder", issue:"outsourcingIssue", receipt:"outsourcingIn",
    return:"outsourcingReturn", scrap:"outsourcingScrap"
  })) {
    state.props.listKey = "outsourcing-" + name + "-list";
    assert.equal(state.documentPermissionTypeByListKey[state.props.listKey],type);
    state.selectedRows.value = [draft];
    assert.equal(state.actions().create.visible,true);
    assert.equal(state.actions().create.enabled,false);
    assert.match(state.actions().create.title,/需要「.*」权限/);
    assert.equal(state.actions().main.some(a => a.key.startsWith("batch")),false);
    assert.equal(state.actions().more.length,0);
    grants.add("production.document.create");
    assert.equal(state.actions().create.visible,true);
    assert.equal(state.actions().create.enabled,true);
    assert.equal(state.actions().more.length,0);
    grants.add("production.document.delete");
    assert.equal(state.actions().more.length,0); // No batch-delete capability on these lists.
    grants.delete("production.document.create");
    grants.delete("production.document.delete");
  }
  // Exercise the permission gate independently of the currently absent capability.
  // These maps belong only to this isolated VM.
  state.documentActionTypeByListKey[state.props.listKey] = "outsourcingScrap";
  state.deleteSupportedDocumentTypes.add("outsourcingScrap");
  assert.equal(state.actions().more.length,0);
  grants.add("production.document.delete");
  assert.equal(state.actions().main.find(action => action.key === "batchDelete").enabled,true);
  grants.delete("production.document.delete");
  state.props.listKey = "sales-order-form-list";
  grants.add("sales.order.read");
  grants.add("sales.order.delete");
  grants.add("sales.order.audit");
  grants.add("sales.order.reverse");
  state.selectedRows.value = [];
  const batch = actions => actions.filter(a => a.key.startsWith("batch"));
  const keys = actions => Array.from(batch(actions), a => a.key).sort();
  const wide = state.actions();
  assert.equal(wide.more.length,0);
  state.available = (wide.main.length - state.listOverflowKeys().filter(k=>wide.main.some(a=>a.key===k)).length + 1)*64;
  const empty = state.actions();
  assert.deepEqual(keys(empty.main),["batchAudit","batchDelete"]);
  assert.deepEqual(keys(empty.more),["batchClose","batchFreeze","batchReverse","batchUnclose","batchUnfreeze","batchVoid"]);
  for (const a of batch([...empty.main,...empty.more])) {
    assert.equal(a.enabled,false);
    assert.match(a.title,/请先勾选/);
  }
  const enabled = () => {
    const {main,more} = state.actions();
    return keys([...main,...more].filter(a => a.enabled));
  };
  state.selectedRows.value = [draft];
  assert.deepEqual(enabled(),["batchAudit","batchDelete","batchVoid"]);
  const deletion = state.actions().main.find(action => action.key === "batchDelete");
  assert.equal(deletion.label,"删除");
  grants.delete("sales.order.delete");
  state.available -= 64;
  assert.deepEqual(keys(state.actions().main),["batchAudit"]);
  assert.deepEqual(enabled(),["batchAudit"]);
  state.selectedRows.value = [{...draft,status:"AUDITED"}];
  assert.deepEqual(enabled(),["batchClose","batchFreeze","batchReverse"]);
  state.selectedRows.value[0].closeStatus = "CLOSED";
  state.selectedRows.value[0].closeMode = "MANUAL";
  assert.deepEqual(enabled(),["batchReverse","batchUnclose"]);
  state.available = Infinity;
  state.props.listKey = "purchase-summary-report";
  state.selectedRows.value = [];
  assert.deepEqual(keys(state.actions().main),[]);
  assert.equal(state.actions().more.length,0);
  state.isMasterList = {value:true};
  state.canDeleteMaster = {value:true};
  state.masterMaintenance.canStart = {value:true};
  grants.add("master.product.delete");
  state.props.listKey = "product-master-list";
  Object.assign(draft,{id:"row",code:"D",auditStatus:"草稿",version:0});
  assert.deepEqual(keys(state.actions().more),[]);
  state.selectedRows.value = [draft];
  assert.deepEqual(keys(state.actions().main),["batchDelete"]);
});

test("挂起的只读流水可立即关闭，中止旧请求不清除新查询忙态，超时后可重试",async()=>{
  const {state:s,calls}=poolWindow()
  const row={supplierId:"p",materialId:"m"}
  const timers=new Map()
  s.setTimeout=(fn,ms)=>{assert.equal(ms,15000);timers.set(fn,ms);return fn}
  s.clearTimeout=fn=>timers.delete(fn)
  const pending=s.drill(row)
  const first=calls.at(-1)
  first.signal.addEventListener("abort",()=>first.reject(first.signal.reason),{once:true})
  assert.equal(s.flowBusy.value,true)
  s.dismiss()
  assert.equal(first.signal.aborted,true)
  assert.equal(s.selected.value,null)
  assert.equal(s.flowBusy.value,false)
  const next=s.drill(row)
  await pending
  assert.equal(s.flowError.value,"")
  assert.equal(s.flowBusy.value,true)
  assert.equal(timers.size,1)
  const second=calls.at(-1)
  second.signal.addEventListener("abort",()=>second.reject(second.signal.reason),{once:true})
  timers.keys().next().value()
  await next
  assert.equal(second.signal.aborted,true)
  assert.equal(s.flowBusy.value,false)
  assert.match(s.flowError.value,/超时/)
  assert.equal(timers.size,0)
  const retry=s.drill(row)
  calls.at(-1).resolve({rows:["ok"],total:1})
  await retry
  assert.equal(s.flows.value[0],"ok")
  assert.equal(s.flowError.value,"")
  assert.equal(timers.size,0)
  const source=readFileSync(new URL("../../frontend/src/modules/outsourcing/VendorPool.vue",import.meta.url),"utf8")
  assert.match(source,/<ModalClose inline @close="dismiss" \/>/)
  assert.match(source,/modalLayer\(element,dismiss\)/)
  assert.match(source,/v-backdrop="guard.close"/)
})

test("退料提交时禁止关闭，仓库标识不进入列表标题或筛选值",()=>{
  const {state:s}=poolWindow()
  s.doc.value={billNo:"W"}
  s.busy.value=true
  s.dismiss()
  assert.equal(s.doc.value.billNo,"W")
  s.busy.value=false
  s.dismiss()
  assert.equal(s.doc.value,null)
  const warehouse="b35d2117-5a31-4f57-b0b2-cba52cc1b4c9"
  assert.equal(s.display({warehouse},{key:"warehouse"}),"原仓库（已停用或不可选）")
  assert.equal(s.display({warehouse:"三号库"},{key:"warehouse"}),"三号库")
})

test("warehouse reads abort on replacement, picker close and access change without overwriting a newer read", async () => {
  const s = workOrderWindow(), pending = [];
  s.fetch = (url, { signal }) => new Promise(resolve => pending.push({ url, signal, resolve }));
  const first = s.loadWarehouses();
  const second = s.loadWarehouses();
  assert.equal(pending[0].signal.aborted, true);
  await first;
  assert.equal(s.warehouseLoading.value, true);
  s.lookup.value = { type: "batchWarehouse" };
  s.closeLookup();
  assert.equal(pending[1].signal.aborted, true);
  await second;
  assert.equal(s.warehouseLoading.value, false);
  const prior = s.loadWarehouses();
  s.advanceAccessEpoch();
  assert.equal(pending[2].signal.aborted, true);
  const latest = s.loadWarehouses();
  pending[3].resolve(Response.json([{ id: "new" }]));
  await Promise.all([prior, latest]);
  for (const request of pending.slice(0, 3)) request.resolve(Response.json([{ id: "old" }]));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(s.warehouses.value[0].id, "new");
  assert.equal(s.message.value, "");
  assert.equal(s.warehouseLoading.value, false);
});

test("warehouse timeout covers body decoding and reopening can retry without losing the write lock", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const s = workOrderWindow();
  let signal, finish;
  s.submitting.value = true;
  s.fetch = async (_, init) => {
    signal = init.signal;
    return { ok: true, json: () => new Promise(resolve => { finish = resolve; }) };
  };
  const read = s.loadWarehouses();
  await new Promise(resolve => setImmediate(resolve));
  t.mock.timers.tick(15000);
  await read;
  assert.equal(signal.aborted, true);
  assert.match(s.message.value, /超时/);
  assert.equal(s.warehouseLoading.value, false);
  s.fetch = async () => Response.json([{ id: "retry" }]);
  s.ensureWarehouses();
  await new Promise(resolve => setImmediate(resolve));
  finish([{ id: "late" }]);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(s.warehouses.value[0].id, "retry");
  assert.equal(s.warehouseLoading.value, false);
  assert.equal(s.message.value, "");
  assert.equal(s.submitting.value, true);
});

test("367 master audit stays on compact main bar, gated by selection and manage permission",()=>{
  const {state:s,grants}=listActionFixture();
  s.props.listKey="product-name-list";
  s.isMasterList={value:true};
  s.canDeleteMaster={value:true};
  s.masterMaintenance.canStart={value:true};
  s.supportsMasterDataImport={value:true};
  s.available=64*4;
  assert.ok(!s.listOverflowKeys().includes("audit"));
  const audit=()=>s.actions().main.find(a=>a.key==="audit");
  const row={id:"a",code:"A",version:0,auditStatus:"未审核"};
  grants.add("master.data.manage");
  assert.equal(audit().enabled,false);
  assert.equal(audit().title,"请先勾选未审核记录");
  s.selectedRows.value=[row];
  assert.equal(audit().enabled,true);
  assert.equal(s.actions().create.variant,"create");
  assert.ok(s.actions().main.some(a=>a.key==="edit"));
  assert.ok(s.actions().more.some(a=>a.key==="reverse"));
  for(const auditStatus of ["已审核","unknown"]) {
    s.selectedRows.value=[row,{...row,id:"b",auditStatus}];
    assert.equal(audit().enabled,false);
  }
  grants.clear();
  assert.equal(s.actions().create.visible,true);
  assert.equal(s.actions().create.enabled,false);
  assert.deepEqual(Array.from([...s.actions().main,...s.actions().more].filter(a=>a.enabled),a=>a.key),["refresh","export"]);
});

test("367 selected BOM, log and query rows never offer disabled deletion",()=>{
  const {state:s,grants}=listActionFixture();
  grants.add("master.data.manage");
  s.selectedRows.value=[{code:"A"}];
  for (const listKey of ["bom-list","operation-log-list","stock-alert-list","inventory-query-list","purchase-summary-report","kit-analysis-list","task-track-report"]) {
    s.props.listKey=listKey;
    s.isBomList={value:listKey==="bom-list"};
    s.canEnableSelectedBom=s.canDisableSelectedBom={value:false};
    assert.ok(![...s.actions().main,...s.actions().more].some(a=>a.key==="batchDelete"),listKey);
  }
});

test("367 production audit and reverse are independently permission gated on the actual plan and task keys",()=>{
  for (const listKey of ["production-plan-list","production-task-form-list"]) {
    const {state:s,grants}=listActionFixture();
    s.props.listKey=listKey;
    s.selectedRows.value=[{billNo:"A",status:"DRAFT"}];
    const audit=()=>s.actions().main.find(a=>a.key==="batchAudit");
    grants.add("production.task.audit");
    assert.equal(audit().enabled,false);
    assert.match(audit().title,/需要「.*」权限/);
    grants.add("production.task.read");
    assert.equal(audit().enabled,true);
    assert.equal(audit().label,"批量审核");
    assert.ok(!s.actions().main.some(a=>a.key==="batchReverse"));
    grants.add("production.task.reverse");
    s.selectedRows.value[0].status="AUDITED";
    assert.equal(audit().enabled,false);
    assert.equal(s.actions().main.find(a=>a.key==="batchReverse").enabled,true);
    assert.equal(s.actions().main.find(a=>a.key==="batchReverse").label,"批量反审核");
  }
});

test("391 activation refresh applies the new work order and ignores dirty, writing and superseded tabs", async t => {
  const state=workOrderWindow();
  state.form.billNo="W";
  const pending=[];
  t.mock.method(globalThis,"fetch",(url,{signal})=>new Promise(resolve=>{
    assert.equal(url,"/api/outsourcing/work-orders/W");
    pending.push({signal,reply:version=>resolve(Response.json({billNo:"W",version,status:"AUDITED",
      lines:[{lineNo:1,qty:10,receivedQty:version,remainingQty:10-version}],components:[{lineNo:1,qty:20,issuedQty:version}]}))});
  }));
  assert.match(form,/if \(restored\) void refreshExecution\(\)/);
  const stale=state.refreshExecution();
  const fresh=state.refreshExecution();
  assert.equal(pending[0].signal.aborted,true);
  pending[1].reply(6);
  assert.equal(await fresh,true);
  pending[0].reply(2);
  assert.equal(await stale,false);
  assert.equal(state.version.value,6);
  assert.equal(state.form.received,6);
  assert.equal(state.remainingQty.value,4);
  assert.equal(Number(state.componentLines[0].issuedQty),6);
  for (const [object,key] of [[state.props,"dirty"],[state.submitting,"value"],[state.ownerTab,"pendingWrites"],[state.ownerTab,"settling"],[state.ownerTab,"externallyDeleted"]]) {
    object[key]=true;
    assert.equal(state.refreshExecution(),undefined);
    object[key]=false;
  }
  assert.equal(pending.length,2);
  const editing=state.refreshExecution();
  state.editRevision++;
  pending[2].reply(8);
  assert.equal(await editing,false);
  assert.equal(state.version.value,6);
});

test("391 material grants occupy five columns with one shared audit grant", async () => {
  const {matrix,selectPermissions}=await import("../../frontend/src/shared/ui-constitution/permissionMatrixModel.ts");
  const codes=["read","write","audit","delete"].map(action=>"master.product."+action);
  const catalog=codes.map(permissionCode=>({permissionCode,moduleName:"基础资料",permissionName:permissionCode}));
  const [row]=matrix(catalog,codes)[0].rows;
  assert.equal(row.label,"物料资料");
  assert.deepEqual(row.fields.map(c=>c[0].permissionCode),[codes[0],codes[1],codes[2],codes[2],codes[3]]);
  const toggle=chosen=>selectPermissions(catalog,codes,chosen,"toggle",{code:codes[2]});
  assert.deepEqual(toggle([]),[codes[2]]);
  assert.deepEqual(toggle([codes[2]]),[]);
  assert.deepEqual(selectPermissions(catalog,codes,codes,"read"),[codes[0]]);
});

test("391 preset switches preserve the three distinct wire values",()=>{
  const fields=readFileSync("frontend/src/modules/master-data/product-category/fields.ts","utf8");
  assert.equal(fields.match(/"defaultIs\w+"/g).length,5);
  assert.match(fields,/segmented: true/);
  assert.deepEqual([...fields.matchAll(/value: "(.*?)", label: "(.*?)"/g)].map(m=>m.slice(1)),
    [["","不预设"],["true","默认是"],["false","默认否"]]);
  const ui=readFileSync("frontend/src/components/fields/FieldRenderer.vue","utf8");
  assert.match(ui,/:aria-pressed=/);
  assert.match(ui,/@click="emitValue\(fieldOptionValue\(option\)\)"/);
});

test("391 source reversal explains downstream constraints and posting keeps stock impact",()=>{
  const text=readFileSync("frontend/src/modules/documents/useDocumentModule.ts","utf8");
  assert.match(text,/purchaseRequisition.*purchaseOrder.*productionPlan.*productionTask.*outsourcingWorkOrder/);
  assert.match(text,/反审核将退回草稿，已有下游引用/);
  assert.match(text,/反审核将冲销.*库存流水/);
});
