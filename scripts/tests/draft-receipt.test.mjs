import { outputFixture, signIn } from "./output-fixture.mjs"
import { PERMISSIONS } from "../../frontend/src/shared/standards/permissions/permissionCatalog.generated.ts"
import { dateAllowed } from "../../frontend/src/app/documentHeader.ts";
import { overReceiptLabel } from "../../frontend/src/shared/ui-constitution/numberFormat.ts";
import { clientUuid } from "../../frontend/src/services/clientUuid.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { readScope } from "../../frontend/src/services/readScope.ts";
import { runInNewContext } from "node:vm";
import { stripTypeScriptTypes } from "node:module";

const read = path => readFileSync(new URL("../../frontend/src/" + path, import.meta.url), "utf8");
const ref = value => ({value});
const noop = () => {};
function section(src, from, to) {
  const start = src.indexOf(from);
  const end = src.indexOf(to, start + from.length);
  assert.ok(start >= 0 && end > start, from);
  return src.slice(start,end);
}
function run(src, state) {
  state.PERMISSIONS=PERMISSIONS;
  state.dateAllowed=dateAllowed;
  state.session ??= {minimumDate:ref(),accountToday:ref("2026-12-28")};
  return runInNewContext(stripTypeScriptTypes(src.replace(/^export /gm,"")),state);
}
const tradeDependencies = [
  read("app/displayMode.ts"),
  read("services/tradeJson.ts"),
  read("app/tradeMath.ts"),
  section(read("services/partnerMaterialPriceApi.ts"),"const codes =","export type CompareRow"),
  section(read("app/documentModel.ts"),"export function normalizeDocumentCurrency","export interface PendingPushLine"),
  read("app/trade.ts").replace(/^import .*$/gm,"")
].join("\n");
const shared = read("modules/documents/useDocumentModule.ts");
const cash = read("modules/finance/CashTransferForm.vue");
const api = read("services/documentApi.ts");

test("编号占位覆盖两种共享头和独立表单，复制支持拒绝授权后降级", async () => {
  const head = read("components/DocumentForm.vue");
  assert.equal(head.match(/label:"单据编号",placeholder:"保存后自动生成"/g).length,1);
  assert.match(head, /BillNumberCopy v-if="field.name === 'billNo'"/);
  for (const file of ["finance/CashTransfer","outsourcing/OutsourcingDocument",
    "purchase/purchase-requisition/PurchaseRequisition","production/material-scrap/MaterialScrap",
    "production/production-plan/ProductionPlan","production/production-task/ProductionTask"]) {
    const form = read("modules/" + file + "Form.vue");
    assert.match(form,/placeholder="保存后自动生成"/);
    assert.match(form,/<BillNumberCopy /);
  }
  assert.match(read("modules/production/bom/BomForm.vue"), /BillNumberCopy v-if="form.id"/);
  const src = read("components/BillNumberCopy.vue");
  assert.match(src,/v-if="billNo.trim\(\)"/);
  const values = [];
  const field = {style:{}, select:noop, remove(){this.removed=true;}};
  const state = {HTMLElement:class {},props:{billNo:""},hint:ref(""),navigator:{clipboard:{writeText:n=>values.push(n)}},
    document:{body:{append:noop},createElement:()=>field,execCommand:cmd=>cmd==="copy" && values.push(field.value)}};
  run(section(src,"async function copy()", "</script>"),state);
  await state.copy();
  assert.equal(values.length,0);
  state.props.billNo = "XS-1";
  await state.copy();
  assert.equal(state.hint.value,"已复制单号");
  state.navigator.clipboard.writeText = async () => { throw Error(); };
  await state.copy();
  assert.deepEqual(values,["XS-1","XS-1"]);
  assert.ok(field.removed);
});

function draft(type) {
  const state = {
    ref, shallowRef:ref, provide:noop, retryDraftKey:Symbol(), message:ref(""),canSave:ref(true),
    documentSessionKey:ref("one"),stockCountSessionKey:ref("one"),salesRecoveries:new Map(),
    config:{saveType:type,documentType:type},form:{billNo:"",lines:[{sourceDeliveryNoticeNo:"N"}]},
    tracksFulfillment:["salesOrder","salesOut","deliveryNotice"].includes(type),
    needsIdentity:type==="salesReturn",
    usesSalesVersion:["salesReturn","salesOrder","salesOut","salesQuote","deliveryNotice","stockTransfer"].includes(type),
    clientUuid, snapshotInfo:ref(""), manufacturing:false, versioned:type.startsWith("purchase"), purchaseRetry:{}, crypto, mutationError:r=>r.message, versionConflict:ref(false),
    pendingZeroEntrySave:ref(null),hasPersistedDraft:ref(false), purchase:type.startsWith("purchase"), usesStockCountProtocol:false,
    accessEpoch:1,accessStillCurrent:n=>n===state.accessEpoch,
    captureStockCountRequest:()=>{const n=state.accessEpoch;return ()=>n===state.accessEpoch;},
    prepareEntryLinesForSave:lines=>({ok:true,formLines:lines,documentLines:lines}),
    zeroEntryWarnings:()=>[],invalidateLineTargets:noop,clearDocumentDirty:noop,
    formStatusByBackendStatus:{DRAFT:"DRAFT"},fillFromDetail:()=>{state.filled=true;},
    endpointByType:{[type]:"/draft-test"},posts:[],fetchDocumentDetail:async()=>({ok:false,message:"断网"}),
    fetch:async (_,options)=>{
      state.posts.push(JSON.parse(options.body));
      return {ok:true,json:async()=>({billNo:"A1",status:"DRAFT",version:0})};
    }
  };
  const source = shared;
  run([
    read("modules/documents/useDraftReceipt.ts").split("export function useDraftReceipt")[1].replace(/^/,"function useDraftReceipt"),
    "globalThis.receipt=useDraftReceipt(message); let expectedVersion;",
    section(api,"export async function saveDocumentDraft","export async function fetchSalesUnitPriceQuote"),
    section(api,"function toBackendPayload","async function callDocumentLock"),
    read("modules/workspace/assist.ts")+"\n"+section(api,"async function readDocumentErrorMessage","function normalizeDocumentDetail"),
    tradeDependencies, section(shared,"function normalizeDocumentVersion","function normalizeDownstreamDocs"),
    section(shared,"function isOlderSalesDetail","function acceptOpenedDetail"),
    section(shared,"function saveSuccessMessage","function mergeLineRemark"),
    section(source,"async function save(","async function audit()")
  ].join("\n"),state);
  return state;
}
for (const type of ["salesOrder","salesOut"]) {
  test(type + " 先回填，再读详情，失败保留编号和行，双击互斥，重试可恢复", async () => {
    const s = draft(type);
    const gate = Promise.withResolvers();
    s.fetchDocumentDetail = () => gate.promise;
    const pending = s.save();
    await s.save();
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(s.form.billNo,"A1");
    assert.equal(s.posts.length,1);
    gate.resolve({ok:false,message:"断网"});
    await pending;
    assert.match(s.message.value,/单据已保存（单号 A1），但加载完整详情失败/);
    assert.equal(s.form.lines.length,1);
    await s.save();
    assert.deepEqual(s.posts.map(x=>x.billNo),["","A1"]);
    assert.equal(s.posts[1].expectedVersion,"0");
    assert.equal(s.form.version,"0");
    s.fetchDocumentDetail = async()=>({ok:true,data:{document:{billNo:"A1",version:0}}});
    assert.ok(await s.receipt.retry.value());
    assert.ok(s.filled);
    if (type === "salesOut") {
      Object.assign(s, {canRead:ref(true), clearPendingDocumentActions:noop, filled:false,
        fetchDocumentDetail:async()=>({ok:false,message:"加载中断"})});
      Object.assign(s, {clearConflict:noop, invalidateStockCountContext:noop, protectsResponseContext:false, hasUnsavedChanges:ref(false),
        recoveryKey:()=>"key", validSalesDetail:d=>!!d.document.version});
      run(section(shared,"async function loadByBillNo","async function refreshStock"),s);
      const oldLines=s.form.lines;
      assert.equal(await s.loadByBillNo("A1"),false);
      assert.equal(s.form.lines,oldLines);
      assert.equal(s.receipt.blocked,true);
      assert.equal(s.filled,false);
      s.fetchDocumentDetail=async()=>({ok:true,data:{document:{billNo:"A1",version:1}}});
      assert.equal(await s.receipt.retry.value(),true);
      assert.equal(s.receipt.blocked,false);
      assert.equal(s.filled,true);
    }
  });
  test(type + " 旧单据回执丢弃", async () => {
    const s = draft(type);
    const pending = s.save();
    s.accessEpoch++;
    s.form.billNo="NEW";
    await pending;
    assert.equal(s.form.billNo,"NEW");
    assert.equal(s.message.value,"");
  });
}
test("资金转账回执互斥，失败提示保留，切单丢弃过期响应", async () => {
  const posts = [];
  const s = {busy:ref(false),canEdit:ref(true),retryMessage:ref(""),epoch:0,validation:()=>"",emit:noop,
    message:ref(""),form:{billNo:""},fetch:async(_,options)=>{
      if(options.method==="GET") throw Error();
      posts.push(JSON.parse(options.body).billNo);
      return {ok:true,json:async()=>({billNo:"T1",status:"DRAFT",version:3})};
    }};
  Object.defineProperty(s.canEdit,"value",{get:()=>!s.busy.value});
  run(section(cash,"async function save()", "function today()"),s);
  await Promise.all([s.save(),s.save()]);
  assert.match(s.message.value,/单据已保存（单号 T1），但加载完整详情失败/);
  assert.equal(s.form.version,3);
  assert.ok(s.retryMessage.value);
  await s.save();
  assert.deepEqual(posts,[null,"T1"]);
  const pending = s.save();
  s.epoch++;
  s.form.billNo="NEW";
  await pending;
  assert.equal(s.form.billNo,"NEW");
});

test("销售退货保留嵌套回执中的零版本，更新携带原单号和版本", async () => {
  const s = draft("salesReturn");
  const src = read("services/salesReturnApi.ts");
  run(src.slice(src.indexOf("export async function saveSalesReturnDraft")),s);
  s.config.saveDraft = s.saveSalesReturnDraft;
  s.form.lines = [{sourceOrderNo:"CK1",sourceLineNo:1,qty:2}];
  s.fetch = async (_,options) => {
    s.posts.push(JSON.parse(options.body));
    return { ok:true, text:async()=>JSON.stringify({document:{id:"return-id",billNo:"TH1",version:"0",status:"DRAFT"}}) };
  };
  await s.save();
  await s.save();
  assert.equal(s.posts.length,2);
  assert.equal(s.posts[1].expectedVersion,"0");
  assert.equal(s.posts[1].documentId,"return-id");
  assert.equal(s.posts[1].billNo,"TH1");
});

test("生产任务快照失败不会清除回执或被成功提示覆盖", async () => {
  const src = read("modules/production/production-task/ProductionTaskForm.vue");
  const state = {
    emit:noop,detailRead:readScope(),detailSeq:0,editSeq:0,reading:ref(false),
    canSave:ref(true),canRead:ref(true),accessEpoch:1,accessStillCurrent:()=>true,saving:ref(false),
    form:{billNo:"",planNo:"",bomCode:"B",warehouseCode:"",qty:1},productInfo:{},
    crypto,versionConflict:ref(false),expectedVersion:ref(undefined),draftId:ref("id"),retryPreview:ref(false),message:ref(""),hasError:ref(false),
    applyLifecycleResult:noop,createProductionTask:async()=>({ok:true,data:{billNo:"RW-1"}}),
    fetchProductionTaskDetail:async()=>({ok:false,message:"断网"})
  };
  run(section(src,"async function save()", "async function audit()")
    + section(src,"async function loadPreview(","function applyPreview(")
    + section(src,"function applyError(","function materialCellText("),state);
  await state.save();
  assert.equal(state.retryPreview.value,true);
  assert.equal(state.form.billNo,"RW-1");
  assert.match(state.message.value,/单据已保存（单号 RW-1），但加载完整详情失败/);
});

test("切换账套后丢弃共享表单已发出的详情请求", async () => {
  const s = draft("salesOrder");
  const gate = Promise.withResolvers();
  s.fetchDocumentDetail = () => gate.promise;
  const pending = s.save();
  await new Promise(resolve=>setImmediate(resolve));
  s.accessEpoch++;
  s.message.value="已切换账套";
  gate.resolve({ok:false,message:"旧响应"});
  await pending;
  assert.equal(s.message.value,"已切换账套");
  assert.equal(s.receipt.retry.value,null);
});

const computed = get => ({get value() { return get(); }});

test("材料报废重试期间冻结输入，已排队的编辑使慢详情失效并保留脏标记", async () => {
  const src = read("modules/production/material-scrap/useMaterialScrapDocument.ts");
  const view = read("modules/production/material-scrap/MaterialScrapForm.vue");
  assert.match(view, /@click="document.retryDetail\(\)"/);
  assert.match(view, /:editable="document.editable.value"/);
  const s = {
    readScope, ref, computed, reactive: value => value, watch:noop, onBeforeUnmount:noop,
    hasDocumentPermission:()=>true, useSessionStore:()=>({minimumDate:ref(),accountToday:ref("2026-12-28")}),
    rememberForm:noop,useTabStore:()=>({activeTab:ref({})}),crypto,resetProductionDraft:noop,saveMaterialScrapDraft:async()=>({ok:true,data:{billNo:"BF1",version:3}}),
    fetchMaterialScrapDetail:async()=>({ok:false,message:"断网"})
  };
  run(src.slice(src.indexOf("type PendingAction")) + `
    globalThis.doc = useMaterialScrapDocument({ accountSetKey:()=>"one", isLocked:()=>false });
    globalThis.dirty = doc.dirty;
    globalThis.revision = doc.dirtyRevision;
    globalThis.busy = doc.mutationInFlight;
  `, s);
  const doc = s.doc;
  const detail = { document:{billNo:"BF1",sourceIssueNo:"LL1"},lines:[{scrapQty:1,scrapReason:"旧内容"}] };
  doc.applyDetail(detail);
  await doc.save();
  assert.equal(doc.canRetryDetail.value,true);
  s.fetchMaterialScrapDetail = async()=>{throw Error("网络异常");};
  await assert.rejects(doc.retryDetail(),/网络异常/);
  assert.equal(s.busy.value,false);
  const gate = Promise.withResolvers();
  let requests = 0;
  s.fetchMaterialScrapDetail = () => {requests++; return gate.promise;};
  const retry = doc.retryDetail();
  await doc.retryDetail();
  assert.equal(requests,1);
  assert.equal(doc.retrying.value,true);
  assert.equal(s.busy.value,false);
  assert.equal(doc.editable.value,false);
  assert.equal(doc.canSave.value,false);
  assert.equal(doc.canAudit.value,false);
  const before = s.revision.value;
  doc.state.lines[0].scrapReason = "后续编辑";
  doc.markDirty();
  gate.resolve({ok:true,data:detail});
  await retry;
  assert.equal(doc.state.lines[0].scrapReason,"后续编辑");
  assert.equal(doc.state.document.version,3);
  assert.equal(doc.state.document.billNo,"BF1");
  assert.equal(s.dirty.value,true);
  assert.equal(s.revision.value,before+1);
  assert.equal(doc.editable.value,true);
  assert.equal(s.busy.value,false);
});

for (const type of ["salesOrder","salesOut"]) {
  test(type + " 保存、详情刷新与审核双向互斥，异常释放，已审核不会回退草稿", async () => {
    const s = draft(type);
    const src = shared;
    Object.assign(s,{
      computed, canCreate:ref(true), hasAction:()=>true, locallyDirty:ref(false),
      documentSessionKey:ref("one"),stockCountSessionKey:ref("one"),lifecycleMutation:noop,
      isDraft:computed(()=>s.form.status==="DRAFT"),hasUnsavedChanges:ref(false),
      lifecyclePolicyFor:()=>({voidAllowed:true,closeFreezeAllowed:true})
    });
    s.config.allowDraftDelete = true;
    Object.assign(s.form,{billNo:"A1",status:"DRAFT"});
    s.hasPersistedDraft.value = true;
    run([
      section(src,"const canEdit =","const hasAction ="),
      section(src,"const lifecyclePolicy =","const canOutput ="),
      section(src,"async function audit()","function openRiskyAction("),
      "globalThis.buttons={canEdit,canSave,canAudit,canDelete,canReverse,canRedReverse,canVoid,canClose,canUnclose,canFreeze,canUnfreeze};"
    ].join("\n"),s);
    const allDisabled = () => {
      for(const [name,flag] of Object.entries(s.buttons)) assert.equal(flag.value,false,name);
    };
    const post = Promise.withResolvers();
    const detail = Promise.withResolvers();
    const audit = Promise.withResolvers();
    let audits = 0;
    s.fetch = async()=>{s.posts.push(1);return post.promise;};
    s.fetchDocumentDetail = ()=>detail.promise;
    s.auditDocument = ()=>{audits++;return audit.promise;};
    assert.ok(s.buttons.canAudit.value && s.buttons.canSave.value && s.buttons.canDelete.value);
    if (type === "salesOut") {
      assert.equal(s.buttons.canVoid.value,true);
      s.hasUnsavedChanges.value=true;
      assert.equal(s.buttons.canVoid.value,false);
      s.hasUnsavedChanges.value=false;
    }
    const saving = s.save();
    allDisabled();
    await s.audit();
    post.resolve({ok:true,json:async()=>({billNo:"A1",status:"DRAFT",version:2})});
    await new Promise(resolve=>setImmediate(resolve));
    allDisabled();
    await s.audit();
    assert.equal(audits,0);
    detail.resolve({ok:true,data:{document:{billNo:"A1",version:2}}});
    await saving;
    assert.equal(s.buttons.canAudit.value,true);
    const auditing = s.audit();
    allDisabled();
    await s.save();
    await s.audit();
    assert.equal(audits,1);
    assert.equal(s.posts.length,1);
    {
      s.fetchDocumentDetail = async()=>({ok:true,data:{document:{billNo:"A1",status:"AUDITED",version:3},lines:[{}]}});
      s.fillFromDetail = detail => Object.assign(s.form,{status:detail.document.status,version:String(detail.document.version)});
    }
    audit.resolve({ok:true,data:{version:3}});
    await auditing;
    assert.equal(s.form.version,"3");
    await s.save();
    assert.equal(s.posts.length,1);
    assert.equal(s.form.status,"AUDITED");
    assert.equal(s.receipt.writing.value,false);
    s.form.status="DRAFT";
    s.auditDocument=async()=>{throw Error("审核异常");};
    await assert.rejects(s.audit(),/审核异常/);
    assert.equal(s.buttons.canSave.value,true);
    s.form.toJSON = ()=>{throw Error("快照异常");};
    await assert.rejects(s.save(),/快照异常/);
    assert.equal(s.buttons.canAudit.value,true);
  });
}

test("销售订单更新传最新版本，409 保留错误、版本与编辑，不加载详情", async () => {
  const s = draft("salesOrder");
  Object.assign(s.form, {billNo:"A1", status:"DRAFT", version:"3", remark:"保留"});
  let reads = 0;
  s.fetchDocumentDetail = async () => { reads++; return {ok:false}; };
  s.fetch = async (_, options) => {
    s.posts.push(JSON.parse(options.body));
    return {ok:false,status:409,text:async()=>JSON.stringify({reason:"版本已变化"})};
  };
  assert.equal(await s.save(),false);
  assert.equal(s.posts[0].expectedVersion,"3");
  assert.equal(s.message.value,"版本已变化");
  assert.equal(s.form.version,"3");
  assert.equal(s.form.status,"DRAFT");
  assert.equal(s.form.remark,"保留");
  assert.equal(s.receipt.writing.value,false);
  assert.equal(reads,0);
});

function salesLifecycle() {
  const s = draft("salesOrder");
  Object.assign(s.form,{billNo:"A1",version:"0",status:"DRAFT",lines:[{qty:3}]});
  Object.assign(s,{
    canAudit:ref(true),canReverse:ref(true),hasUnsavedChanges:ref(false),
    fillFromDetail:detail=>Object.assign(s.form,detail.document,{lines:detail.lines}),
    calls:[], details:[],
    fetchDocumentDetail:async()=>s.details.shift(),
    fetch:async (url, options)=>{
      s.calls.push([url,JSON.parse(options.body)]);
      return s.response;
    }
  });
  run([
    section(shared,"const versionConflict =","function cleanReason()"),
    section(shared,"function lifecycleMutation(", "const form = reactive"),
    section(api,"export async function auditDocument","export async function fetchDocumentDetail"),
    section(api,"export async function reverseDocument","export async function deleteDocument"),
    section(shared,"async function audit()", "function openRiskyAction("),
    section(shared,"async function reverse()", "async function deleteCurrent()")
  ].join("\n"),s);
  return s;
}

test("销售订单审核和反审核都携带当前版本，冲突不采用回执、不丢失明细",async()=>{
  const s = salesLifecycle();
  s.response = {ok:false,status:409,text:async()=>JSON.stringify({reason:"版本冲突"})};
  for (const [action,status,version] of [["audit","DRAFT","0"],["reverse","AUDITED","2"]]) {
    Object.assign(s.form,{status,version});
    await s[action]();
    assert.deepEqual(s.calls.at(-1),["/draft-test/A1/"+action,{expectedVersion:version}]);
    assert.equal(s.message.value,"版本冲突");
    assert.equal(s.form.status,status);
    assert.equal(s.form.version,version);
    assert.equal(s.form.lines[0].qty,3);
  }
});

test("销售订单跳版后详情失败及旧详情均禁写，重试取得权威明细后才可保存",async()=>{
  const s = salesLifecycle();
  s.response = {ok:true,json:async()=>({version:2,status:"AUDITED"})};
  const detail = version=>({ok:true,data:{document:{billNo:"A1",version,status:"DRAFT"},lines:[{qty:10}]}});
  s.details.push({ok:false,message:"断网"},detail("1"),detail("3"));
  await s.audit();
  assert.match(s.message.value,/详情刷新失败/);
  for (let i=0;i<2;i++) {
    assert.equal(s.receipt.blocked,true);
    assert.equal(s.form.version,"0");
    assert.equal(s.form.lines[0].qty,3);
    assert.equal(await s.save(),false);
    await s.audit();
    await s.reverse();
    assert.equal(s.calls.length,1);
    await s.receipt.retry.value();
  }
  assert.equal(s.receipt.blocked,false);
  assert.equal(s.form.version,"3");
  assert.equal(s.form.lines[0].qty,10);
  s.response = {ok:false,status:409,text:async()=>"冲突"};
  await s.save();
  assert.equal(s.calls[1][1].expectedVersion,"3");
  assert.equal(s.calls[1][1].lines[0].qty,10);
});

function mountSalesWindows() {
  const post = Promise.withResolvers();
  const reads = [];
  const replies = [];
  let mounted, unmount, session, onLoginChange;
  const masterDataSessionKey=ref("user");
  const vm = {
    ref, computed, reactive:x=>x, toRaw:x=>x, shallowRef:ref, provide:noop, retryDraftKey:Symbol(),
    readScope, cancelSearch:noop, onMounted:fn=>{mounted=fn;}, onBeforeUnmount:fn=>{unmount=fn;},
    ...outputFixture(), session:{masterDataSessionKey}, snapshots:new Map(),useTabStore:()=>({activeTab:ref({id:"one"})}),tabSessions:{slot:()=>vm.snapshots,promote:noop},
    watch:(source,fn,options)=>{
      if (source===masterDataSessionKey && options.flush==="sync") onLoginChange=fn;
    },
    useSessionStore:()=>session, hasDocumentPermission:()=>true, zeroReasonOptions:[],
    productSelectionForDocument:noop, lifecyclePolicyFor:()=>({}),
    auditDocument:()=>post.promise,reverseDocument:()=>post.promise,
    fetchDocumentDetail:async (_,billNo)=>{reads.push(billNo);return replies.shift();}
  };
  const receipt=read("modules/documents/useDraftReceipt.ts");
  run([
    receipt.slice(receipt.indexOf("export function useDraftReceipt")),
    tradeDependencies, shared.slice(shared.indexOf("type DocumentModuleSnapshot")),
    read("app/App.vue").split("\n").find(line=>line.startsWith("watch(session.masterDataSessionKey, clearDocumentSessionState")),
    "globalThis.records=salesRecoveries;"
  ].join("\n"),vm);
  function mount(account="A",runtime={}) {
    session={minimumDate:ref(),accountToday:ref("2026-12-28"),accountSetId:ref(account),masterDataSessionKey,permissionCodes:ref([])};
    const doc=vm.useDocumentModule({
      documentType:"salesOrder",saveType:"salesOrder",partyKind:"customer",reversible:true,
      initialForm:{billNo:"",status:"DRAFT",lines:[]}
    },{hasPermission:()=>true,userName:()=>"陈",markDirty:noop,clearDirty:noop,...runtime});
    mounted();
    return {doc,unmount};
  }
  function changeLogin(key) {
    masterDataSessionKey.value=key;
    vm.snapshots.clear();
    onLoginChange();
  }
  return {post,reads,replies,mount,records:vm.records,snapshots:vm.snapshots,changeLogin};
}

const orderDetail=(version,billNo="A1")=>({
  document:{billNo,version,currency:"CNY",exchangeRate:"1",fxStatus:"KNOWN",status:version>=2?"AUDITED":"DRAFT"},
  lines:[{qty:version>=2?10:3,productCode:"P"}]
});
const settled=()=>new Promise(resolve=>setImmediate(resolve));

for (const early of [true,false]) {
  test("销售订单卸载期间审核，重挂载时"+(early?"仍在途":"已落定")+"，完整重读前禁写",async()=>{
    const w=mountSalesWindows();
    const first=w.mount();
    first.doc.applyDetail(orderDetail(0));
    const auditing=first.doc.audit();
    first.unmount();
    const detail=Promise.withResolvers();
    w.replies.push(detail.promise);
    const finish=async()=>{w.post.resolve({ok:true,data:{version:2}});await auditing;};
    if (!early) await finish();
    const {doc}=w.mount();
    assert.equal(doc.canSave.value,false);
    assert.equal(doc.canAudit.value,false);
    assert.equal(await doc.save(),false);
    if (early) {
      assert.equal(w.reads.length,0);
      await finish();
    }
    await settled();
    assert.deepEqual(w.reads,["A1"]);
    assert.equal(doc.canSave.value,false);
    assert.equal(doc.form.version,"0");
    detail.resolve({ok:true,data:orderDetail(2)});
    await settled();
    assert.equal(doc.form.version,"2");
    assert.equal(doc.form.lines[0].qty,"10");
    assert.equal(doc.canReverse.value,true);
    assert.equal(w.records.size,0);
  });
}

test("销售订单重读失败后恢复最低版本，隔离账套、单号和新建态",async()=>{
  const w=mountSalesWindows();
  const first=w.mount();
  first.doc.applyDetail(orderDetail(0));
  w.post.resolve({ok:true,data:{version:2}});
  w.replies.push({ok:false,message:"断网"},{ok:true,data:orderDetail(1)},{ok:true,data:orderDetail(2)});
  await first.doc.audit();
  first.unmount();
  const other=w.mount("B");
  other.doc.applyDetail(orderDetail(0));
  assert.equal(other.doc.canSave.value,true);
  other.unmount();
  const {doc}=w.mount();
  assert.equal(doc.canSave.value,false);
  assert.equal(await doc.retryDraft.value(),false);
  assert.match(doc.message.value,/版本已过期/);
  assert.equal(doc.form.version,"0");
  assert.equal(doc.canSave.value,false);
  doc.applyDetail(orderDetail(1));
  assert.equal(doc.canSave.value,false);
  doc.applyDetail(orderDetail(0,"A2"));
  assert.equal(doc.canSave.value,true);
  await doc.startNew();
  assert.equal(doc.form.billNo,"");
  assert.equal(doc.retryDraft.value,null);
  assert.equal(doc.canSave.value,true);
  assert.equal(w.records.size,1);
  doc.applyDetail(orderDetail(1));
  assert.equal(doc.canSave.value,false);
  assert.equal(await doc.retryDraft.value(),true);
  assert.equal(doc.form.version,"2");
  assert.equal(doc.form.lines[0].qty,"10");
  assert.equal(doc.canReverse.value,true);
  assert.equal(w.records.size,0);
});

test("等待旧单回执时新增，迟到回执只保护原单，不回填新单",async()=>{
  const w=mountSalesWindows();
  const first=w.mount();
  first.doc.applyDetail(orderDetail(0));
  const auditing=first.doc.audit();
  first.unmount();
  const {doc}=w.mount();
  await doc.startNew();
  w.post.resolve({ok:true,data:{version:2}});
  await auditing;
  await settled();
  assert.equal(doc.form.billNo,"");
  assert.equal(doc.canSave.value,true);
  assert.equal(w.reads.length,0);
  w.replies.push({ok:true,data:orderDetail(2)});
  doc.applyDetail(orderDetail(1));
  assert.equal(doc.canSave.value,false);
  await settled();
  assert.equal(doc.form.version,"2");
  assert.equal(w.records.size,0);
});

test("销售订单卸载后响应丢失，重挂载仍要求核对服务端详情",async()=>{
  const w=mountSalesWindows();
  const first=w.mount();
  first.doc.applyDetail(orderDetail(0));
  const auditing=first.doc.audit();
  first.unmount();
  const {doc}=w.mount();
  w.replies.push({ok:false,message:"断网"},{ok:true,data:orderDetail(2)});
  w.post.resolve({ok:false,message:"网络异常"});
  await auditing;
  await settled();
  assert.equal(doc.canSave.value,false);
  assert.equal(await doc.retryDraft.value(),true);
  assert.equal(doc.form.version,"2");
  assert.equal(w.records.size,0);
});

for (const source of ["列表","模块"]) {
  test(source+"预取已审核 v1，等锁期间反审核恢复 v2 并编辑，拒绝旧详情后仍提示未保存",async()=>{
    const w=mountSalesWindows();
    const first=w.mount();
    const audited=orderDetail(1);
    audited.document.status="AUDITED";
    first.doc.applyDetail(audited);
    first.doc.openRiskyAction("reverse");
    const reversing=first.doc.confirmRiskyAction();
    first.unmount();

    const lock=Promise.withResolvers();
    const tab={id:"sales-order-form",kind:"form",dirty:false};
    const target={ref:ref(null),tabId:tab.id,title:"销售订单"};
    const shell={
      captureDocumentAccess:()=>()=>true,outboundDocumentType:"salesOut",
      outboundTabId:"sales-out",deliveryNoticeTabId:"notice",purchaseInTabId:"purchase-in",purchaseReturnTabId:"purchase-return",
      fetchDocumentDetail:async()=>({ok:true,data:audited}),
      openableDocumentTarget:()=>target,
      tabs:{tabs:ref([tab]),activeTab:ref(tab),activeTabId:ref(tab.id),openDocumentTab(){
        if (!target.ref.value) target.ref.value=w.mount("A",{
          markDirty:shell.markActiveDirty,clearDirty:shell.clearActiveDirty
        }).doc;
        return {created:true,tab};
      }},
      session:{masterDataSessionKey:ref("user"),accountSetId:ref("A")},
      documentAcquireSerials:new Map(),hasDocumentPermission:()=>true,
      fetchDocumentLockStatus:()=>lock.promise,activeModuleName:ref(""),nextTick:noop,formMessage:ref(""),
      highlightedSourceBillNo:ref(""),highlightedSourceLineNo:ref(null),scrollHighlightedSourceLineIntoView:noop
    };
    const app=read("app/App.vue");
    run([
      section(app,"async function openDocumentFromList(","function createdDraftTabOverflowMessage("),
      section(app,"async function applyDocumentLock(","function applyLockStateToTab("),
      section(app,"function applyLockStateToTab(","async function overrideActiveDocumentLock("),
      section(app,"function markActiveDirty(","function markMasterDataImportDirty(")
    ].join("\n"),shell);
    const open=()=>source==="列表"
      ? shell.openDocumentFromList({type:"salesOrder",row:{billNo:"A1"}})
      : shell.openDocumentFromModule({type:"salesOrder",billNo:"A1"});
    const opening=open();
    await settled();
    const doc=target.ref.value;
    assert.equal(doc.canSave.value,false);
    const draft=orderDetail(2);
    draft.document.status="DRAFT";
    w.replies.push({ok:true,data:draft});
    w.post.resolve({ok:true,data:{version:2}});
    await reversing;
    await settled();
    assert.equal(w.records.size,0);
    assert.equal(doc.canSave.value,true);
    doc.form.remark="等锁期间编辑";
    doc.markDirty();
    assert.equal(tab.dirty,true);
    lock.resolve({ok:true,data:{readOnly:false}});
    await opening;
    assert.equal(tab.lockedObjectId,undefined);
    assert.equal(tab.lockReadOnly,false);
    assert.equal(tab.dirty,true);
    assert.equal(shell.formMessage.value,"");
    w.replies.push({ok:true,data:audited});
    assert.equal(await doc.loadByBillNo("A1"),false);
    assert.equal(doc.form.version,"2");
    assert.equal(doc.form.status,"DRAFT");
    assert.equal(doc.form.lines[0].qty,"10");
    assert.equal(doc.form.remark,"等锁期间编辑");
    assert.equal(doc.canSave.value,true);
    assert.equal(tab.dirty,true);

    shell.fetchDocumentDetail=async()=>({ok:true,data:orderDetail(3)});
    const apply=doc.applyDetail;
    doc.applyDetail=(...args)=>{
      assert.equal(tab.dirty,true,"有效详情应用前不能清脏");
      return apply(...args);
    };
    await open();
    assert.equal(doc.form.version,"3");
    assert.equal(doc.form.status,"AUDITED");
    assert.equal(tab.dirty,false);
    doc.applyDetail=apply;
    doc.applyDetail(orderDetail(1,"A2"));
    assert.equal(doc.form.billNo,"A2");
    assert.equal(doc.form.version,"1");
    await doc.startNew();
    doc.applyDetail(orderDetail(0,"A1"));
    assert.equal(doc.form.version,"0");
  });
}

test("登出及切换登录代次主动清空卸载组件的恢复记录与快照，迟到回执不复活",async()=>{
  const w=mountSalesWindows();
  const first=w.mount();
  first.doc.applyDetail(orderDetail(1));
  const auditing=first.doc.audit();
  first.unmount();
  assert.equal(w.records.size,1);
  assert.equal(w.snapshots.size,1);
  w.changeLogin("");
  assert.equal(w.records.size,0);
  assert.equal(w.snapshots.size,0);
  w.changeLogin("user:2");
  const next=w.mount();
  next.doc.applyDetail(orderDetail(0));
  w.post.resolve({ok:true,data:{version:2}});
  await auditing;
  assert.equal(w.records.size,0);
  assert.equal(next.doc.form.version,"0");
  assert.equal(next.doc.canSave.value,true);
  next.unmount();
  w.changeLogin("other:3");
  assert.equal(w.snapshots.size,0);
});

test("销售订单保存回执 v2 拒绝旧详情 v1，重试可接受 v2",async()=>{
  const s=draft("salesOrder");
  s.fetch=async()=>({ok:true,json:async()=>({billNo:"A1",version:2,status:"DRAFT"})});
  s.fetchDocumentDetail=async()=>({ok:true,data:orderDetail(1)});
  await s.save();
  assert.equal(s.filled,undefined);
  assert.equal(s.form.version,"2");
  assert.match(s.message.value,/版本已过期/);
  s.fetchDocumentDetail=async()=>({ok:true,data:orderDetail(2)});
  assert.ok(await s.receipt.retry.value());
  assert.ok(s.filled);
});

test("退役采购计划仅有历史详情和关闭按钮", () => {
  const plan = read("modules/purchase/purchase-plan/PurchasePlanForm.vue");
  assert.match(plan, /fetchPurchasePlanDetail/);
  assert.match(plan, /历史只读/);
  assert.equal(plan.match(/<ModalClose inline @close="close"/g)?.length, 1);
  assert.doesNotMatch(plan, /<button\b/);
  assert.doesNotMatch(plan, /StandardDocument|keydown|saveDraft/);
});

test("采购连续回执更新版本，跳号明细按实际行号定位", () => {
  const state = { form: { lines: [{lineNo: 7, lineId: "L7"}, {lineNo: 1, lineId: "L1"}] }, versioned: true };
  run(section(shared, "function syncPurchaseReceipt", "const makerDepartment =") +
    section(shared, "function normalizeDocumentVersion", "function normalizeDownstreamDocs"), state);
  for (const version of [0, 1, "2", "9007199254740993"]) {
    state.syncPurchaseReceipt({id: "P1", version});
    assert.equal(state.lifecycleMutation(7).lineId, "L7");
    assert.equal(state.lifecycleMutation(1).lineId, "L1");
    assert.equal(state.lifecycleMutation().expectedVersion, String(version));
    assert.equal(state.lifecycleMutation().documentId, "P1");
  }
});

test("操作日志引出在同账套撤权时中止，重新授权也不能下载旧响应", async () => {
  const {computed,reactive,ref,watch,effectScope}=await import("../../frontend/node_modules/vue/index.mjs");
  const page=read("components/DataListPage.vue");
  for (const scope of ["current","platform","historical"]) {
    const grants=reactive(new Set(["system.audit_log.view","system.account_set.manage"]));
    const request=Promise.withResolvers();
    let signal;
    const state={computed,ref,watch,AbortController,onBeforeUnmount:noop,
      session:{isPlatformAdmin:ref(true),hasPermission:code=>grants.has(code)},
      outputTask:outputFixture().useOutputTask(), definition:ref({title:"操作日志"}), props:{listKey:"operation-log-list"},query:reactive({page:1,scope}),listContext:ref("same"),
      listUnmounted:false,isStockReport:ref(false),appliedReport:ref(null),isDetailView:ref(false),
      kitAnalysisMode:ref("TASK"),isKitAnalysisList:ref(false),listFilters:ref({request:{}}),
      masterListContext:()=>"same",pageFilterLabels:ref(""),exportMessage:ref(""),
      listSortParams:noop,productionFilters:noop,exportListRows:(_,params,s)=>{signal=s;return request.promise},
      URL:{createObjectURL:()=>assert.fail("已撤权的引出不得创建下载链接")}};
    const effects=effectScope();
    try {
      effects.run(()=>run(section(page,"let exportSerial","let operationLogDetailSerial")+
        section(page,"const isOperationLogList =","const isStockAlertList =")+
        section(page,"const canReadCurrentList =","const maintainPermissionByListKey")+
        section(page,"watch([canReadCurrentList, listContext","function closeStockAlertSettings"),state));
      const pending=state.exportCurrentList();
      assert.equal(signal.aborted,false);
      const permission=scope==="platform"?"system.account_set.manage":"system.audit_log.view";
      grants.delete(permission);
      assert.equal(signal.aborted,true);
      grants.add(permission);
      request.resolve({ok:true,blob:{}});
      await pending;
    } finally { effects.stop(); }
  }
});

test("销售订单批审反审使用勾选版本，采购明细按表头去重", async () => {
  const page=read("components/DataListPage.vue");
  const docs=[{billNo:"A",version:3},{billNo:"B",version:0}];
  const published=[];
  const ctx={query:{page:1,pageSize:200},pendingProductRestore:null,appliedReport:ref(null),quietRefresh:false,reviewNo:ref("A"),
    AbortController,selectedUniqueBillRows:ref(docs),selectedRows:ref(docs),reviewNumber:r=>r.billNo,
    session:{accountSetId:ref("current")},singleDocumentType:()=>"salesOrder",listUnmounted:false,
    documentBatchBusy:ref(false),batchSerial:0,batchController:null,listOwner:{},batchMessage:ref(""),
    masterListContext:()=>1,refreshInPlace:noop,runListWrite:async(_,f,p)=>{const r=await f();p(r);return r;},
    previewDocument:async()=>assert.fail("禁止从详情补版本"),auditDocument:async(_,no,m)=>({ok:no==="A" && m.expectedVersion==="3"}),
    publishBatch:(_,verb,items)=>published.push([verb,...items])};
  run(read("modules/workspace/assist.ts")+section(page,"function auditMutation","function purchaseMutation")+
    section(page,"async function runAuditBatch","async function submitBatchLifecycle"),ctx);
  run(section(page,"function changePageSize(","function handleListAction(")+
    section(page,"async function reload()", "  if (!silent) reportTotals.value")+"}",ctx);
  const id="abcde123-1234-1234-1234-123456789abc";
  for(const version of ["",null,"01","-1",undefined,[1],"9223372036854775808",Number.MAX_SAFE_INTEGER+1]) assert.equal(ctx.auditMutation("salesOrder",{version},"x"),undefined);
  assert.equal(ctx.auditMutation("salesOrder",{version:"9223372036854775807"},"x").expectedVersion,"9223372036854775807");
  assert.equal(ctx.auditMutation("stockCount",{documentId:[id],version:1},"x"),undefined);
  assert.equal(ctx.auditMutation("stockCount",{id:id+"-1",version:1},"x"),undefined);
  assert.equal(ctx.auditMutation("stockCountLoss",{documentId:id,version:0},"x").version,"0");
  for (const action of ["audit","reverse"]) {
    ctx.selectedUniqueBillRows.value=[docs[0],{billNo:"B"}];
    await ctx.runAuditBatch(action);
    assert.match(ctx.batchMessage.value,/刷新列表/);
    assert.equal(published.length,0);
  }
  ctx.selectedUniqueBillRows.value=docs;
  const first=ctx.runAuditBatch("audit");
  const serial=ctx.batchSerial;
  ctx.goPage(2);ctx.changePageSize({target:{value:"500"}});await ctx.reload();
  assert.deepEqual(ctx.query,{page:1,pageSize:200});
  assert.equal(ctx.reviewNo.value,"A");assert.equal(ctx.batchSerial,serial);
  assert(ctx.documentBatchBusy.value);await ctx.runAuditBatch("audit");await first;
  assert.match(ctx.batchMessage.value,/审核完成 1\/2，失败：B/);
  assert.deepEqual(published,[["audit","A"]]);assert.deepEqual(ctx.selectedRows.value,[docs[1]]);
  ctx.selectedUniqueBillRows.value=[docs[1]];
  ctx.reverseDocument=async(_,no,m)=>({ok:no==="B" && m.expectedVersion==="0"});
  await ctx.runAuditBatch("reverse");
  assert.deepEqual(published.at(-1),["reverse","B"]);
  assert.equal(ctx.selectedRows.value.length,0);assert(!ctx.documentBatchBusy.value);
  assert(!page.includes("if (!silent) invalidateBatch()") && page.includes("if (result.ok) selectedRows.value=[]"));

  const source = read("components/DataListPage.vue");
  const rows = [1, 7].map(n => ({id: "P1-" + n, documentId: "P1", billNo: "PO", version: 0}));
  const state = {computed: get => ref(get()), selectedBillRows: ref(rows)};
  run(section(source, "const selectedUniqueBillRows =", "const canOperateLifecycle") +
    section(source, "function purchaseMutation", "async function submitBatchAudit") +
    "globalThis.size=selectedUniqueBillRows.value.length", state);
  assert.equal(state.size, 1);
  for (const kind of ["purchaseOrder", "purchaseIn", "purchaseReturn"]) {
    assert.deepEqual({...state.purchaseMutation(kind, "PO")}, {documentId:"P1", expectedVersion:"0"});
  }
});

test("采购订单锁定时不提供行关闭和行重开", () => {
  const form = read("modules/purchase/purchase-order/PurchaseOrderForm.vue");
  const line = { lineId: "L7", lineNo: 7 };
  const props = { locked: false };
  const rows = run(section(form, "const quantityRows =", "const sourceSelectorColumns") + "\nquantityRows", {
    document: { canClose: ref(true), form: { lines: [line] } },
    computed: getter => getter, overReceiptLabel, quantityText: String, sourcePurchasePlanNos: ref([]), props
  });
  for (const [status, action] of [["OPEN", "行关闭"], ["CLOSED", "行重开"]]) {
    line.lineCloseStatus = status;
    props.locked = false;
    assert.equal(rows()[0].lineAction, action);
    props.locked = true;
    assert.equal(rows()[0].lineAction, "");
  }
});

test("采购版本对照防重入，关闭后旧响应不能覆盖新请求", async () => {
  const form = read("modules/purchase/PurchaseConflict.vue");
  const pending = [];
  const dialog = { open: false, showModal() { this.open = true; } };
  const channel = read("modules/master-data/useReadChannel.ts").replace(/^import .*$/gm,"");
  const state = run(channel + section(form, "const panel =", "function reload()") +
    "\n({ panel, compare, reset, loading, latest })", {
    ref, watch: noop, onBeforeUnmount: noop, onScopeDispose: noop, AbortController, setTimeout, clearTimeout,
    props: { type: "purchaseOrder", billNo: "PO" },
    releaseDialog: undefined, showLayer: el => { el.showModal(); return () => { el.open = false; }; },
    fetchDocumentDetail: () => new Promise(resolve => pending.push(resolve))
  });
  state.panel.value = dialog;
  const first = state.compare();
  await state.compare();
  assert.equal(pending.length, 1);
  dialog.open = false;
  state.reset();
  const second = state.compare();
  pending[0]({ data: { document: { version: 1 } } });
  await first;
  assert.equal(state.latest.value, undefined);
  assert.equal(state.loading.value, true);
  pending[1]({ data: { document: { version: 2 } } });
  await second;
  assert.equal(state.latest.value.document.version, 2);
  assert.equal(state.loading.value, false);
});

test("请购切页签恢复输入、交易快照及订单入口，跨账套不恢复",()=>{
  const source=read("modules/purchase/purchase-requisition/PurchaseRequisitionForm.vue");
  const cache={available:()=>true,value:""};
  const mount=account=>{
    const state={ref,ownerTab:{},actionConfirm:ref(),detailRead:readScope(),session:{masterDataSessionKey:ref("session"),accountSetId:ref(account)},props:{cache,dirty:true},
      entryLines:ref([]),status:ref("DRAFT"),manual:ref(false),legacyUnknown:ref(false),message:ref(""),versionConflict:ref(false),
      active:ref(true),accessEpoch:0,canRead:ref(true),form:{},tradeForm:{},busy:ref(false),invalidate:noop,
      requestKey:{peek:()=>"retry",restore:noop},closeSupplierLookup:noop,closeSupplierSelector:noop,
      onMounted:fn=>fn(),onBeforeUnmount:fn=>{state.unmount=fn;}};
    state.orders=run(section(source,"const sessionKey=","function converted(")+"\ngenerated",state);
    return state;
  };
  const first=mount("A");
  first.versionConflict.value=true;
  first.form.remark="未保存";
  first.tradeForm.currency="EUR";
  first.entryLines.value.push({qty:"1.23"});
  first.manual.value=true;
  first.orders.value.push({billNo:"PO-2"});
  first.unmount();
  const second=mount("A");
  assert.equal(second.manual.value,true);
  assert.equal(second.versionConflict.value,true);
  assert.equal(second.form.remark,"未保存");
  assert.equal(second.entryLines.value[0].qty,"1.23");
  assert.equal(second.tradeForm.currency,"EUR");
  assert.equal(second.orders.value[0].billNo,"PO-2");
  second.unmount();
  assert.equal(mount("B").entryLines.value.length,0);
});

test("请购转单写入忙时 Esc 不关闭，409 清预览及确认",async()=>{
  const source=read("modules/purchase/purchase-requisition/RequisitionConversion.vue");
  assert.match(source, /<dialog ref="modal" @cancel\.prevent>/);
  assert.doesNotMatch(source, /@cancel\.prevent\s*=|@keydown\.esc/);
  assert.match(source, /modalLayer\(modal.value,close\)/);
  assert.match(source,/:disabled="writing" @click="close"/);
  let resolve;
  const events=[];
  const state=run(read("app/tradeMath.ts")+"\n"+read("app/requisition.ts").replace(/^import .*$/gm,"")+
    "\n"+section(source,"const modal=ref","onMounted(()=>")+"\n({run,close,result,confirmDrafts,requestKey,error,rows})",
    {ref,AbortController,clientUuid,readWithin:run(read("services/readWithin.ts").replace("export ","")+"\nreadWithin",
        {AbortController,setTimeout,clearTimeout}),props:{lines:[{lineNo:1,remainingQty:"1"}]},emit:e=>events.push(e),
      convertOrders:()=>new Promise(done=>resolve=done)});
  state.result.value={groups:[{}],drafts:[{}]};
  state.confirmDrafts.value=true;
  const write=state.run(false);
  const key=state.requestKey.get();
  state.close();
  assert.deepEqual(events,[]);
  assert.equal(state.requestKey.peek(),key);
  resolve({ok:false,status:409,message:"冲突"});
  await write;
  assert.equal(state.result.value,undefined);
  assert.equal(state.confirmDrafts.value,false);
  state.rows.value[0].qty="1e1";
  await state.run(true);
  assert.match(state.error.value,/第 1 行/);
  state.rows.value[0].qty="1";
  const preview=state.run(true);
  state.close();
  assert.deepEqual(events,["close"]);
  await preview;
  resolve({ok:true,data:{groups:[{}]}});
  await Promise.resolve();
  assert.equal(state.result.value,undefined);
});

test("采购规划接口保留重量精度、隐藏非 JSON 和权限、服务端错误，标记版本冲突",async()=>{
  const source=read("services/purchasePlanningApi.ts");
  const weight="9999999999999999.12345678";
  const requestDetail=run(read("services/tradeJson.ts")+"\n"+source.replace(/^import .*$/gm,"")+
    "\n[fetchPurchasePlanDetail,fetchPurchaseRequisitionDetail]",{
    fetch:async()=>new Response(`{"lines":[{"netWeight":"${weight}","grossWeight":${weight}}]}`)
  });
  for (const detail of requestDetail) {
    const result=await detail("P1");
    assert.equal(result.data.lines[0].netWeight,weight);
    assert.equal(result.data.lines[0].grossWeight,weight);
  }
  for(const [status,raw] of [[401,'{"message":"private"}'],[403,'{"detail":"private"}'],[502,'{"reason":"private"}'],
    [400,"<html>private"],[200,"private"],[409,'{"code":"PURCHASE_VERSION_CONFLICT"}']]){
    const request=run(source.slice(source.indexOf("async function requestJson"))+"\nrequestJson",{
      fetch:async()=>new Response(raw,{status}),parseTradeJson:JSON.parse});
    const result=await request("/test","GET");
    assert.equal(result.ok,false);
    assert.equal(result.versionConflict,status===409);
    assert.doesNotMatch(result.message,/private/);
    assert.match(result.message,/[一-龥]/);
  }
});

test("订单引入在途提示列出请购单号、行号和精确数量",()=>{
  const form=read("modules/purchase/purchase-order/PurchaseOrderForm.vue");
  const prompts=[];
  const confirm=run(read("app/tradeMath.ts")+"\n"+section(form,"function quantityText","const quantityColumns")+
    section(form,"async function confirmSourceSelector()","  const first = selectedLines")+"}\nconfirmSourceSelector",{
    sourceSelector:{captureContext:()=>()=>true,selectedRowList:ref([{billNo:"PR",lineNo:3,inFlightDraftQty:"0.000001"}])},
    document:{canEdit:ref(true)},props:{},sourceError:()=>"",appFeedback:{confirm:async ({message:m})=>{prompts.push(m);return false;}}});
  confirm();
  assert.match(prompts[0],/PR 第 3 行，在途量 0.000001/);
});

test("无价表权限的请购换供应商保留手工价并清旧映射，不发查价请求",async()=>{
  const lookup=run(tradeDependencies+"\nlookup",{
    useSessionStore:()=>({hasPermission:()=>false}),toRaw:v=>v,
    partnerMaterialPriceApi:()=>assert.fail("不能查价")
  });
  const line={productCode:"P",supplierId:"S",unitPrice:"0",taxRate:"8",priceSource:"MANUAL",partnerMappingId:"old"};
  await lookup({tradeType:"purchaseRequisition",lines:[line]},line);
  assert.equal(line.unitPrice,"0");
  assert.equal(line.taxRate,"8");
  assert.equal(line.partnerMappingId,null);
});

test("请购对照入口只依据版本冲突标记，不依赖提示文案",()=>{
  const source=read("modules/purchase/purchase-requisition/PurchaseRequisitionForm.vue");
  assert.ok(source.includes('v-if="canRead && versionConflict && form.billNo"'));
  const state={versionConflict:ref(false),message:ref("")};
  const apply=run(section(source,"function applyLifecycleResult(","function applyDetail(")+"\napplyLifecycleResult",state);
  apply({ok:false,versionConflict:true,message:"新版已保存"});
  assert.equal(state.versionConflict.value,true);
  apply({ok:false,message:"操作冲突，已有下游单据"});
  assert.equal(state.versionConflict.value,false);
});

test("采购行关冻分别展示，整单操作重读详情并保留行决定", async () => {
  const form = read("modules/purchase/purchase-order/PurchaseOrderForm.vue");
  const line = {lineId:"L7", lineNo:7, lineFrozenStatus:"FROZEN"};
  const props = {locked:false};
  const rows = run(section(form, "const quantityRows =", "const sourceSelectorColumns") + "\nquantityRows", {
    document:{canClose:ref(true),form:{lines:[line]}}, props, computed:get=>get,
    overReceiptLabel, quantityText:String, sourcePurchasePlanNos:ref([])
  });
  assert.equal(rows()[0].lineState,"未关闭 · 已冻结");
  assert.equal(rows()[0].freezeAction,"行解冻");
  assert.equal(rows()[0].lineAction,"");
  line.lineCloseStatus="CLOSED";
  assert.equal(rows()[0].lineAction,"行重开");
  assert.equal(rows()[0].freezeAction,"行解冻");
  props.locked=true;
  assert.equal(rows()[0].lineAction,"");
  assert.equal(rows()[0].freezeAction,"");
  const calls=[];
  const state={
    needsIdentity:false,usesStockCountProtocol:false,tracksFulfillment:false,versioned:true, form:{billNo:"PO",version:3,lines:[line],status:"AUDITED",frozenStatus:"FROZEN"}, config:{saveType:"purchaseOrder",documentType:"purchaseOrder"},
    receipt:{blocked:false,runLifecycle:fn=>fn()}, canUnfreeze:ref(true),canClose:ref(false),canUnclose:ref(false),canFreeze:ref(false),canVoid:ref(false), lifecyclePolicy:ref({lineCloseFreezeAllowed:true}),hasAction:verb=>verb==="audit",
    pendingLifecycleAction:ref("unfreeze"),pendingLifecycleLineNo:ref(null),lifecycleReason:ref("核对"),
    captureStockCountRequest:()=>()=>true,
    lifecycleDocument:(...args)=>{calls.push(args);return {ok:true}},
    trackLifecycle:x=>x,message:ref(""),lifecycleSuccessMessage:noop,cancelLifecycleAction:noop,
    syncPurchaseReceipt:noop,loadByBillNo:no=>calls.push(no)
  };
  run(section(shared,"function cleanReason()","watch(() => form.billNo")+
    section(shared,"function lifecycleMutation(","const form = reactive")+
    section(shared,"function lifecycleActionAllowed(","function openLifecycleAction(")+
    section(shared,"async function confirmLifecycleAction()","async function redReverse"),state);
  assert.equal(state.lifecycleActionAllowed("unfreeze",7),false);
  await state.confirmLifecycleAction();
  assert.equal(calls[0].at(-1).expectedVersion,3);
  assert.equal(calls[1],"PO");
  Object.assign(state,{tracksFulfillment:true,versioned:false,usesSalesVersion:true,config:{saveType:"deliveryNotice",documentType:"deliveryNotice"},
    refreshSalesOrder:()=>{state.form.version=4;}});
  await state.confirmLifecycleAction();
  assert.equal(state.form.version,4);
  const quote={document:{form:{billNo:"Q",enabled:true,version:1},message:ref("")},
    setSalesQuoteValid:async()=>({ok:true,version:2,enabled:false})};
  run(section(read("modules/sales/sales-quote/SalesQuoteForm.vue"),"async function toggleEnabled()", "function todayText()"),quote);
  await quote.toggleEnabled();
  assert.equal(quote.document.form.version,2);
  assert.equal(quote.document.form.enabled,false);
  assert.equal(line.lineFrozenStatus,"FROZEN");
  state.form.frozenStatus="NORMAL";
  for (const verb of ["unfreeze","unclose"]) assert.equal(state.lifecycleActionAllowed(verb,7),true);
  for (const verb of ["freeze","close"]) assert.equal(state.lifecycleActionAllowed(verb,7),false);
});

test("冻结蓝字草稿保留编辑删除，红字草稿头行只读且可审可清理", () => {
  const state={
    computed, config:{documentType:"purchaseIn",saveType:"purchaseIn",allowDraftDelete:true},
    receipt:{blocked:false},form:{billNo:"IN",status:"DRAFT",lines:[{sourceFrozen:true}]},
    isDraft:ref(true),canCreate:ref(true),documentSessionKey:ref("one"),stockCountSessionKey:ref("one"),
    hasPersistedDraft:ref(true),hasAction:()=>true,hasUnsavedChanges:ref(false),
    lifecyclePolicyFor:()=>({voidAllowed:true})
  };
  run(section(shared,"const canEdit =","const hasAction =") +
    section(shared,"const lifecyclePolicy =","const canOutput =") +
    "globalThis.flags={canEdit,canSave,canDelete,canVoid,canAudit}",state);
  for (const flag of Object.values(state.flags)) assert.equal(flag.value,true);
  state.form.redSourceBillNo="ORIGINAL";
  assert.equal(state.flags.canEdit.value,false);
  assert.equal(state.flags.canSave.value,false);
  for (const key of ["canDelete","canVoid","canAudit"]) assert.equal(state.flags[key].value,true);
  state.form.fxStatus="LEGACY_UNKNOWN";
  assert.equal(state.flags.canAudit.value,false);
  assert.match(read("modules/purchase/purchase-in/PurchaseInForm.vue"),/可减量、移出冻结行、删除或作废草稿，不可新增、扩量或审核/);
});

test("采购收退区分单据金额和库存成本，旧汇率缺失有警示", () => {
  const rules = read("modules/shell/RulesPage.vue");
  for (const title of ["采购入库单", "采购退货与额度恢复"]) {
    const rule = rules.split("\n").find(line => line.includes(`["${title}",`));
    assert.match(rule,/库存成本未核算/);
    assert.match(rule,/不会自动重开或解冻原订单/);
  }
  assert.match(read("modules/purchase/purchase-return/PurchaseReturnForm.vue"), /replenishmentError/);
  assert.match(read("components/TradeBar.vue"),/LEGACY_UNKNOWN.*汇率缺失/);
});

test("采购批量只提交一笔，逐单带版本，作废以外不携带验证字段", async () => {
  const calls=[];
  const state={callDocument:(...args)=>calls.push(args)};
  run(section(api,"export function purchaseBatch(","export async function lifecycleDocument("),state);
  const targets=[{billNo:"A",documentId:"1",expectedVersion:"0"},{billNo:"B",documentId:"2",expectedVersion:"2"}];
  await state.purchaseBatch("purchaseIn","reverse",targets,"核查","","");
  assert.equal(calls.length,1);
  assert.equal(calls[0][0],"/api/document-lifecycle/purchaseIn/actions/batch/reverse");
  assert.deepEqual({...calls[0][2]},{targets,reason:"核查"});
  await state.purchaseBatch("purchaseOrder","void",targets,"核查","actor","test-only");
  assert.deepEqual({...calls[1][2]},{targets,reason:"核查",username:"actor",password:"test-only"});
});

test("订单删除拒绝空白，版本冲突保留弹窗与原因，成功才关闭",async()=>{
  const config=run(read("modules/purchase/purchase-order/usePurchaseOrderDocument.ts").replace(/^import .*$/gm,"")+
    "\nusePurchaseOrderDocument({})",{useDocumentModule:x=>x,initialPurchaseOrderForm:{}});
  const state={config,computed,ref,versioned:true,receipt:{blocked:false,runLifecycle:fn=>fn()},
    form:{billNo:"PO",status:"DRAFT",documentId:"row",version:"1"},hasPersistedDraft:ref(true),hasAction:a=>a==="delete",
    pendingDeleteDocument:ref(false),message:ref(""),lifecycleReason:ref(""),captureStockCountRequest:()=>()=>true,
    clearDocumentDirty:noop,resetToEmptyDocument:noop};
  const calls=[];
  state.deleteDocument=async(...args)=>{calls.push(args);return {ok:calls.length===2,versionConflict:true,message:"版本已变"}};
  run(section(shared,"const versionConflict =","watch(() => form.billNo")+
    section(shared,"function lifecycleMutation(","const form = reactive")+
    section(shared,"const showDelete =","const canOutput =")+
    section(shared,"async function deleteCurrent()","function lifecycleActionAllowed(")+
    "globalThis.flags={showDelete,versionConflict}",state);
  assert.equal(state.flags.showDelete.value,true);
  await state.deleteCurrent();
  state.lifecycleReason.value="\u200b\u200d\u00a0";
  await state.confirmDeleteDocument();
  assert.equal(calls.length,0);
  state.lifecycleReason.value="核查";
  await state.confirmDeleteDocument();
  assert.equal(state.flags.versionConflict.value,true);
  assert.equal(state.pendingDeleteDocument.value,true);
  assert.equal(state.lifecycleReason.value,"核查");
  assert.equal(calls[0][2].reason,"核查");
  state.clearConflict();
  assert.equal(state.flags.versionConflict.value,false);
  await state.confirmDeleteDocument();
  assert.equal(state.pendingDeleteDocument.value,false);
});

test("列表批删采购订单防重入，冲突重载，切换丢弃迟到响应",async()=>{
  const src=read("components/DataListPage.vue");
  const off=ref(false),calls=[];
  let gate=Promise.withResolvers(),reads=0;
  const owner={}, context={}, events=[];
  const state={listOwner:owner,appFeedback:{confirm:()=>state.window.confirm()},window:{__bldSessionRequestContext:context,confirm:()=>false},
    useTabStore:()=>({tabs:ref([{documentType:"purchaseOrder",billNo:"A",dirty:true}])}),
    useSessionStore:()=>({accountSetId:ref("A")}),publishBatch:(...args)=>events.push(args),
    computed,ref,AbortController,isMasterList:off,listUnmounted:false,masterListContext:()=>"A",
    pendingDocumentContext:"A",pendingReason:ref("核查"),pendingVoidUsername:ref(""),pendingVoidPassword:ref(""),
    pendingActionAttempt:ref(0),pendingActionMessage:ref(""),pendingActionRequiresReason:ref(true),batchMessage:ref(""),purchaseBatchType:ref("purchaseOrder"),
    props:{listKey:"purchase-order-form-list"},purchaseBatchActions:{"删除":"delete"},
    selectedBillRows:ref([{billNo:"A",status:"草稿"}]),selectedContainsLockedRow:off,hasListDocumentAction:a=>a==="delete",
    selectedUniqueBillRows:ref([{billNo:"A",id:"first",version:2}]),canBatchAudit:off,canBatchReverse:off,
    canBatchClose:off,canBatchUnclose:off,canBatchFreeze:off,canBatchUnfreeze:off,canBatchVoid:off,
    purchaseBatch:(...args)=>{calls.push(args);return gate.promise},refreshInPlace:async()=>{reads++}};
  run(section(src,"const documentBatchBusy =","const pendingAction =")+
    section(src,"const documentActionTypeByListKey","function closeColumnControls")+
    section(read("app/documentLifecyclePolicy.ts"),"const normalizedStatusByText","export function isAuditedBillStatus")+
    section(src,"const supportsBatchDelete =","const supportsBatchCloseFreeze")+
    section(src,"const canOperateDeletion =", "const canBatchReverse =")+
    section(src,"const canBatchDelete =", "const selectedBomRows")+
    'const pendingAction=ref("删除");globalThis.pending=pendingAction;'+
    section(src,"function canSubmitDocumentAction(","async function submitBatchAudit"),state);
  run(section(read("modules/shell/useShellSession.ts"),"async function runListWrite","const publicSessionRequests"),state);
  state.selectedBillRows.value[0].status="已审核";
  assert.equal(state.canSubmitDocumentAction("删除"),false);
  state.selectedBillRows.value[0].status="草稿";
  await state.submitPendingAction();
  assert.equal(calls.length,0);
  state.window.confirm=()=>true;
  const request=state.submitPendingAction();
  await Promise.resolve();
  assert.equal(owner.pendingWrites,1);
  state.closePendingAction();
  await state.submitPendingAction();
  assert.equal(state.pending.value,"删除");
  assert.equal(calls.length,1);
  assert.equal(calls[0][2][0].expectedVersion,"2");
  gate.resolve({ok:false,status:409,message:"旧版"});
  await request;
  assert.equal(reads,1);
  assert.match(state.batchMessage.value,/已回滚，整批未修改/);
  gate=Promise.withResolvers();
  state.pendingDocumentContext="A";
  state.pending.value="删除";
  state.pendingReason.value="核查";
  const next=state.submitPendingAction();
  await Promise.resolve();
  state.listUnmounted=true;
  assert.equal(owner.pendingWrites,1);
  gate.resolve({ok:true});
  await next;
  assert.equal(owner.pendingWrites,0);
  assert.equal(events[0][1],"delete");
  const late=state.runListWrite(owner,async()=>true,()=>events.push("late"));
  state.window.__bldSessionRequestContext={};
  await late;
  assert.equal(events.length,1);
  assert.equal(reads,1);
});

test("采购错误脱敏，冲突结构独立于文案，关闭复核丢弃旧快照",async()=>{
  const source=read("services/purchaseReturnReplenishmentApi.ts");
  const state={preview:ref({snapshotToken:"old"}),reviewBusy:ref(false),requestSeq:0,previewController:null,
    previewBusy:ref(false),dialogOpen:ref(true)};
  run(read("modules/workspace/assist.ts")+"\n"+section(api,"async function readDocumentErrorMessage","function normalizeDocumentDetail")+
    section(source,"async function request(","export function replenishmentStatusLabel")+
    section(read("modules/purchase/purchase-return/usePurchaseReturnDocument.ts"),"function closeReplenishment()","async function confirmReplenishment"),state);
  for(const status of [401,403,500,502,400]){
    const response={status,ok:false,text:async()=>status===400?"<html>private</html>":JSON.stringify({message:"private"})};
    state.fetch=async()=>response;
    for(const result of [await state.documentError(response),await state.request("A","preview","GET")])
      assert.doesNotMatch(result.message,/private|html/);
  }
  const conflict=await state.documentError({status:409,text:async()=>JSON.stringify({code:"PURCHASE_VERSION_CONFLICT",message:"有新版"})});
  assert.equal(conflict.versionConflict,true);
  assert.equal(conflict.message,"有新版");
  state.closeReplenishment();
  assert.equal(state.preview.value.snapshotToken,null);
  assert.equal(state.preview.value.canConfirm,false);
});

test("退货复核被拒后旧令牌立即失效，重新确认前必须刷新预览",async()=>{
  const source=read("modules/purchase/purchase-return/usePurchaseReturnDocument.ts");
  const calls=[];
  const state={computed,ref,preview:ref({status:"LEGACY_PENDING",billId:"A",billNo:"R",expectedVersion:7,
    snapshotToken:"prior",canConfirm:true}),requestSeq:0,documentSession:ref("session"),sessionContext:ref("session"),
    requestContext:ref("context"),disposed:false,error:ref(""),reason:ref("核查"),busy:ref(false),
    reviewBusy:ref(false),needsPreview:ref(false),document:{form:{status:"AUDITED"},versionConflict:ref(false),runLifecycle:fn=>fn()},
    options:{isLocked:()=>false,hasPermission:code=>code==="purchase.return.audit"},
    reviewPurchaseReturnReplenishment:async(no,payload)=>{calls.push([no,payload]);return {ok:false,status:409,versionConflict:true,message:"已变更"}}};
  run(section(source,"const canConfirm =","const statusLabel =")+
    section(source,"async function confirmReplenishment()","// Public document loads"),state);
  await state.confirmReplenishment();
  assert.equal(state.preview.value,null);
  assert.equal(state.needsPreview.value,true);
  assert.equal(state.document.versionConflict.value,true);
  await state.confirmReplenishment();
  assert.equal(calls.length,1);
  assert.equal(calls[0][1].expectedVersion,7);
  assert.equal(calls[0][1].snapshotToken,"prior");
});

const uuidV4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
function purchaseDraft(type, snapshots = new Map()) {
  const s = draft(type);
  if (type === "purchaseReturn") s.crypto = {getRandomValues:crypto.getRandomValues.bind(crypto)};
  Object.assign(s, {
    canRead:ref(true), canCreate:ref(true), stockCountDisposed:ref(false), stockCountContextRevision:ref(0),
    protectsResponseContext:false, hasDocumentPermission:()=>s.canCreate.value, runtime:{userName:()=>"test"},
    activationRead:readScope(),documentModuleSnapshots:snapshots, hasUnsavedChanges:ref(true), plainClone:structuredClone,
    batchWarehouseCode:ref(""), batchPlanDeliveryDate:ref(""), highlightedSourceBillNo:ref(""), highlightedSourceLineNo:ref(null),
    applyConfiguredParty:noop, clearConflict:noop, clearPendingDocumentActions:noop, resumeSalesOrder:noop,
    markDocumentDirty:noop, todayText:()=>"2026-12-24", blankLine:()=>({}), defaultLine:()=>({}),
    onMounted:fn=>{s.mount=fn;}, cancelSearch:noop, onBeforeUnmount:fn=>{s.unmount=fn;},
    watch:(key,fn)=>{s[key===s.stockCountSessionKey ? "sessionChanged" : "permissionsChanged"]=fn;}
  });
  s.config.initialForm = {};
  run([
    section(shared,"const makerDepartment =", "const form = reactive<"),
    section(shared,"function invalidateStockCountContext","const purchase ="),
    section(shared,"onMounted(() => {","watch(\n    () => config.partyOptions"),
    section(shared,"function resetToEmptyDocument","async function loadByBillNo"),
    section(shared,"function applyInboundPushDownDraft","async function save("),
    section(shared,"function snapshotState()","function prepareEntryLinesForSave")
  ].join("\n"),s);
  s.mount();
  s.fetch = async (_,options) => {
    const body = JSON.parse(options.body);
    s.posts.push(body);
    return s.respond(body);
  };
  return s;
}

for (const type of ["purchaseOrder","purchaseIn","purchaseReturn"]) {
  for (const committed of [true,false]) {
    test(type + (committed ? " 已提交丢回执后修改内容，同键冲突" : " 未提交断网后修改内容，同键执行"), async () => {
      const s = purchaseDraft(type);
      const rows = new Map();
      s.respond = body => {
        const prior = rows.get(body.requestId);
        if (prior && JSON.stringify(prior) !== JSON.stringify(body)) {
          return Response.json({message:"请求编号已用于不同内容"}, {status:409});
        }
        if (committed || s.posts.length > 1) rows.set(body.requestId,body);
        if (s.posts.length === 1) throw Error("offline");
        return Response.json({billNo:"A1"},{status:201});
      };
      await s.save();
      s.form.remark = "changed";
      s.form.lines[0].qty = 3;
      await s.save();
      assert.equal(s.posts.length,2);
      for (const body of s.posts) assert.match(body.requestId,uuidV4);
      assert.equal(s.posts[0].requestId,s.posts[1].requestId);
      assert.equal(rows.size,1);
      assert.equal(rows.get(s.posts[0].requestId).remark,committed ? undefined : "changed");
      assert.equal(s.form.billNo,committed ? "" : "A1");
      if (committed) assert.match(s.message.value,/请求编号已用于不同内容/);
      assert.equal(s.purchaseRetry.pending,undefined);
    });
  }

  test(type + " 在途保存后卸载，迟到成功不消费，回切重试复用请求号", async () => {
    const snapshots = new Map();
    const s = purchaseDraft(type,snapshots);
    const gate = Promise.withResolvers();
    s.respond = () => gate.promise;
    const saving = s.save();
    s.unmount();
    const snapshot = [...snapshots.values()][0];
    assert.notEqual(snapshot.purchaseRetry,s.purchaseRetry);
    assert.notEqual(snapshot.purchaseRetry.pending,s.purchaseRetry.pending);
    gate.resolve(Response.json({billNo:"A1"},{status:201}));
    await saving;
    assert.equal(s.form.billNo,"");
    assert.equal(s.purchaseRetry.pending.requestId,s.posts[0].requestId);
    const restored = purchaseDraft(type,snapshots);
    assert.notEqual(restored.purchaseRetry,snapshot.purchaseRetry);
    assert.notEqual(restored.purchaseRetry.pending,snapshot.purchaseRetry.pending);
    restored.respond = () => Response.json({billNo:"A1",replayed:true},{status:200});
    await restored.save();
    for (const body of [...s.posts,...restored.posts]) assert.match(body.requestId,uuidV4);
    assert.equal(restored.posts[0].requestId,s.posts[0].requestId);
    assert.equal(restored.form.billNo,"A1");
    assert.equal(restored.purchaseRetry.pending,undefined);
    assert.equal(snapshot.purchaseRetry.pending.requestId,s.posts[0].requestId);
  });
}

test("采购未知结果保留至确定拒绝，新建、切单、推单、切账套、失权清理", async () => {
  const s = purchaseDraft("purchaseIn");
  for (const status of [503,408,400]) {
    s.respond = () => Response.json({}, {status});
    await s.save();
  }
  assert.equal(new Set(s.posts.map(p=>p.requestId)).size,1);
  assert.equal(s.purchaseRetry.pending,undefined);
  assert.equal(s.snapshotState().purchaseRetry,undefined);
  s.respond = () => { throw Error("offline"); };
  for (const reset of [
    () => s.resetToEmptyDocument(),
    () => s.applyInboundPushDownDraft({billNo:"",lines:[],sourceOrderNo:"P1"}),
    () => {s.stockCountSessionKey.value="two";s.sessionChanged();},
    () => s.fillFromDetail({document:{billNo:"A2"},lines:[]}),
    () => {s.permissionsChanged();assert.ok(s.purchaseRetry.pending);s.canCreate.value=false;s.permissionsChanged();}
  ]) {
    await s.save();
    assert.ok(s.purchaseRetry.pending);
    reset();
    assert.equal(s.purchaseRetry.pending,undefined);
  }
  for (const body of s.posts) assert.match(body.requestId,uuidV4);
  assert.equal(new Set(s.posts.map(p=>p.requestId)).size,6);
});

test("出库草稿手输后重选同客户保留来源，切换客户同步清空通知和急发短发决定", () => {
  const salesOut = read("modules/sales/sales-out/useSalesOutDocument.ts");
  const form = {billNo:"OUT",tradeType:"salesOut",partyCode:"",lines:[]};
  const state = {form,config:{saveType:"salesOut",partyKind:"customer",sourceLockedLines:true},canEdit:ref(true),
    document:{markDirty:()=>state.markDirty()},message:ref(""),isFixedStockCountSource:ref(false),invalidateLineTargets:noop,
    props:{form,partyType:"customer"},partySelectorId:ref("party"),canEditDocumentHead:()=>true,
    emit:(event,...args)=>state[event](...args),searchMasterOptions:noop,
    activeSelector:ref(""),invalidateEntryPasteForEdit:noop,markDocumentDirty:noop,focusNextAfterSelector:noop};
  run([tradeDependencies,
    section(salesOut,"function appendSourceSelectorLines(","function traceSourceDeliveryNotice("),
    salesOut.slice(salesOut.indexOf("function stockHint(")),
    section(shared,"function removeLine(","function handleLineDragStart("),
    section(read("components/DocumentForm.vue"),"function inputDocumentHeadLookup(","function keydownDocumentHeadLookup("),
    section(shared,"function syncNoticeCustomer(","function invalidateEntryPasteForEdit()"),
    section(shared,"function handleMasterInput(","async function searchMasterOptions("),
    section(shared,"async function selectPartyOption(","function masterOptionsForType(")
  ].join("\n"),state);
  const selectA = () => state.selectPartyOption({code:"A",id:"1"},"party");
  selectA();
  form.sourceOrderNo = "OLD";
  const line = {sourceDeliveryNoticeNo:"N",sourceNoticeLineId:"L",urgentDirectShip:true,shortResolution:"SHORT_RELEASE_TO_ORDER"};
  form.lines = [{...line}];
  state.markDirty();
  selectA();
  assert.deepEqual(form.lines,[line]);
  state.inputDocumentHeadLookup({name:"partyCode"},"A");
  selectA();
  assert.deepEqual(form.lines,[line]);
  assert.equal(form.sourceOrderNo,"OLD");
  state.inputDocumentHeadLookup({name:"partyCode"},"B");
  assert.equal(form.partyCode,"B");
  assert.equal(form.partyId,undefined);
  assert.deepEqual(form.lines,[line]);
  state.selectPartyOption({code:"B",id:"2"},"party");
  assert.equal(form.lines.length,0);
  assert.equal(form.sourceOrderNo,"");
  assert.equal(form.partyId,"2");

  const append = code => assert.equal(state.appendSourceSelectorLines([{
    customerCode:code, currency:"CNY", billNo:"N-"+code, noticeLineId:"L-"+code, remainingQty:1
  }]),true);
  for (const removeLast of [false,true]) {
    selectA();
    if (removeLast) {
      append("A");
      assert.equal(form.confirmedCustomerCode,"A");
      state.removeLine(0);
    }
    assert.equal(form.lines.length,0);
    assert.equal(form.confirmedCustomerCode,undefined);
    state.inputDocumentHeadLookup({name:"partyCode"},"B");
    append("B");
    assert.equal(form.confirmedCustomerCode,"B");
    state.selectPartyOption({code:"B",id:"2"},"party");
    assert.equal(form.lines.length,1);
    assert.equal(form.lines[0].sourceNoticeLineId,"L-B");
    selectA();
    assert.equal(form.lines.length,0);
    assert.equal(form.confirmedCustomerCode,undefined);
  }
  form.lines = [{}, {...line}];
  state.markDirty();
  assert.equal(form.confirmedCustomerCode,"A");
  state.removeLine(1);
  assert.equal(form.lines.length,1);
  assert.equal(form.confirmedCustomerCode,undefined);
});
