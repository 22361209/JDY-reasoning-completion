import { clientUuid } from "../../frontend/src/services/clientUuid.ts";
import { productionResponse } from "../../frontend/src/services/productionResponse.ts";
import { productionAttempt } from "../../frontend/src/services/productionRetry.ts";
import test from "node:test";
import { scaled, unitQuantity } from "../../frontend/src/modules/production/bom/bomDecimal.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { runInNewContext } from "node:vm";

const read = path => readFileSync("frontend/src/" + path, "utf8");
const form = read("modules/production/bom/BomForm.vue");
const api = read("services/productionApi.ts");
const list = read("components/DataListPage.vue");
const plan = read("modules/production/production-plan/ProductionPlanForm.vue");

test("BOM import shows the server summary once and keeps error rows in the statistics card", () => {
  const page = read("modules/master-data/import/MasterDataImportPage.vue");
  assert.match(page, /<p v-if="importState\.currentJob\.value\?\.bomSummary"[^>]*'master-data-import-warning': bomWarning[^>]*>\s*<ControlIcon v-if="bomWarning" name="warning"\s*\/>\s*{{ bomSummary }}\s*<\/p>/);
  assert.doesNotMatch(page, /{{\s*importState\.currentJob\.value\??\.bomSummary\s*}}/);
  assert.match(read("components/ui/ControlIcon.vue"), /warning: "[^"]+"[\s\S]*<svg[^>]*fill="none"[^>]*stroke="currentColor"/);
  const summaryCode = page.match(/const rawSummary = computed\([\s\S]*?const bomWarning = computed\([^\n]+/)[0];
  for (const [bomSummary, batchError, expected, warning] of [
    ["母件 2 · 新建 2", "", "母件 2 · 新建 2", false],
    ["母件 2 · ⚠️批次错误", "", "母件 2 · 批次错误", true],
    ["母件 2 · 错误 1", "超过层数限制", "母件 2 · 错误 1", true]
  ]) {
    const value = { bomSummary, batchError };
    const result = runInNewContext(summaryCode + "\n({ text: bomSummary.value, warning: bomWarning.value })", {
      importState: { currentJob: { value } }, computed: fn => ({ get value() { return fn(); } })
    });
    assert.equal(result.text, expected);
    assert.equal(result.warning, warning);
    assert.equal(value.bomSummary, bomSummary);
  }
  assert.match(page, /data-testid="master-data-import-summary-errors">\s*<span>错误行<\/span>\s*<strong>{{ importState\.currentJob\.value\?\.errorRows \?\? 0 }}/);
});

test("BOM group headings use the resolved group version or the explicit empty state", () => {
  const page = read("modules/master-data/import/MasterDataImportPage.vue");
  assert.match(page, /<span v-if="group\.next"> · V{{ group\.next }}<\/span>\s*<span v-else> · 版本无法确定<\/span>/);
});

function handlers(source, names, state) {
  for (const name of names) {
    const start = source.search(new RegExp("^(?:export )?(?:async )?function " + name + "\\(", "m"));
    assert.notEqual(start, -1, name);
    const code = source.slice(start, source.indexOf("\n}", start) + 2).replace(/^export /, "");
    runInNewContext(stripTypeScriptTypes(code), state);
  }
}

function windowState() {
  const calls = [];
  const state = {
    productionResponse, productionAttempt, calls,AbortSignal,useSessionStore:()=>({accountSetId:{value:"SCOPE"}}), scaled, unitQuantity, editSeq: 0, formGeneration: 0, writing: {value:false}, form: { id: "key", revision: "rev", code: "shared", lines: [] },
    props: { dirty: false }, message: {}, hasError: {}, validationAttempt: {value:0},
    fetch: async (url, options) => {
      calls.push([url, options.method, JSON.parse(options.body ?? "{}")]);
      return Response.json({message:"已被引用，请升版修改"}, {status:409});
    }
  };
  handlers(form, ["guardedWrite", "markDirty", "issuePolicyWarning"], state);
  handlers(api, ["resolveIssuePolicy","requestJson","postJson","compactPayload","fetchBomDetail",
    "fetchBomAuditPreview","auditBom","reverseBom","deleteBom","setBomEnabled","fetchCurrentBom","saveBom"], state);
  return state;
}

test("detail, preview and state transitions use id and displayed revision", async () => {
  const s = windowState();
  await s.fetchBomDetail("key");
  await s.fetchBomAuditPreview("key");
  await s.auditBom("key","rev");
  await s.reverseBom("key","rev");
  await s.setBomEnabled("key","rev",true);
  await s.setBomEnabled("key","rev",false);
  const conflict = await s.deleteBom("key","rev");
  assert.deepEqual(s.calls.map(c => c[0]), ["","/audit-preview","/audit","/reverse","/enable","/disable",""]
    .map(path => "/api/production/boms/key"+path));
  for (const call of s.calls.slice(2)) assert.equal(call[2].expectedRevision, "rev");
  assert.match(conflict.message, /冲突.*刷新.*升版/);
  assert.match(read("app/App.vue"), /copyFromBom\(id\)[\s\S]*loadBom\(id\)/);
  assert.match(form, /copyFromBom\(id:[\s\S]*applyBomData\(result.data\);\s*form.id = "";\s*form.revision = ""/);
});

test("unsaved and incomplete rows block requests", async () => {
  const s = windowState();
  handlers(form, ["canAuditSaved","audit","save"], s);
  s.props.dirty = true;
  await s.audit();
  assert.match(s.message.value,/先保存/);
  s.form.lines = [{materialCode:"Q"},{materialCode:" "}];
  await s.save();
  assert.match(s.message.value,/第 2 行缺少子件编码/);
  assert.equal(s.calls.length,0);
});

test("save sends identity and keeps the local form on conflict", async () => {
  const s = windowState();
  handlers(form, ["save","handleWriteResult","calculatedUnitQty"], s);
  Object.assign(s.form, { productCode:"P",qty:1.25,bomCategory:"",remark:"",
    lines:[{materialCode:"Q",issueMethod:"ISSUE",productQty:1,materialQty:1.25,issueWarehouseCode:"",childBomCode:"",lineRemark:""}] });
  const before = structuredClone(s.form);
  await s.save();
  assert.equal(s.calls[0][2].id,"key");
  assert.equal(s.calls[0][2].expectedRevision,"rev");
  assert.equal(s.calls[0][2].lines[0].materialQty,1.25);
  assert.deepEqual(s.form,before);
  assert.match(s.message.value,/冲突/);
});

test("list selection sends the selected historical identity", async () => {
  const s = windowState();
  Object.assign(s,{listOwner:{},runListWrite:(_,fn)=>fn(),refreshInPlace(){},listUnmounted:false,masterListContext:()=>1,publishBatch(){},selectedBomRows:{value:[s.form]},batchMessage:{},isBomRowEnabled:()=>false,reload(){}});
  handlers(list,["submitBomStatus"],s);
  await s.submitBomStatus(true);
  assert.deepEqual(s.calls[0],["/api/production/boms/key/enable","POST",{expectedRevision:"rev"}]);
  assert.match(s.batchMessage.value,/冲突/);
});

test("planner uses only current lookup", async () => {
  const s = windowState();
  handlers(plan,["resolveCurrentBom"],s);
  await s.resolveCurrentBom("Q &");
  assert.deepEqual(s.calls,[["/api/production/boms/current-lookup?productCode=Q%20%26","GET",{}]]);
});

test("a late preview cannot audit a different record", async () => {
  const s = windowState();
  handlers(form, ["canAuditSaved","audit","performAudit"], s);
  s.fetchBomAuditPreview = async () => {
    s.form.id = "other";
    return { ok: true, data: {} };
  };
  await s.audit();
  assert.equal(s.calls.length, 0);
});

function editable() {
  const s = windowState();
  handlers(form, ["save","calculatedUnitQty","handleWriteResult","startNew","copyFromBom","loadBom"], s);
  Object.assign(s.form, { id:"",revision:"",productCode:"P",qty:"1.25",bomCategory:"",remark:"",
    lines:[{materialCode:"Q",issueMethod:"ISSUE",productQty:"1",materialQty:"1.25",issueWarehouseCode:"",
      childBomCode:"B",childBomId:"child-1",childBomVersionNo:"1",lineRemark:""}] });
  for (const key of ["pendingCopiedAuditConfirm","pendingAuditPreviewMessage","pendingAuditLatestBomCode",
    "pendingAuditLatestVersionNo","pendingAuditBlocked","pendingAuditBlockMessage"]) s[key] = {};
  Object.assign(s, { events: [], emit: name => s.events.push(name), blankLine: () => ({}),
    closeMaterialSelector(){},closeParentMaterialSelector(){},resetParentMaterialLookup(){},
    applyBomData: data => Object.assign(s.form,data),text: value => String(value ?? "") });
  return s;
}

test("double save of a new or copied BOM makes one write with pinned child identity", async () => {
  const s = editable();
  const pending = Promise.withResolvers();
  s.fetch = async (_, options) => {
    s.calls.push(JSON.parse(options.body));
    return pending.promise;
  };
  const first = s.save();
  await s.save();
  assert.equal(s.calls.length,1);
  assert.equal(s.calls[0].lines[0].childBomId,"child-1");
  assert.equal(s.calls[0].lines[0].childBomVersionNo,1);
  pending.resolve(Response.json({id:"created",revision:"new"}));
  await first;
  assert.equal(s.form.id,"created");
  assert.deepEqual(s.events,["clearDirty"]);
  assert.equal(s.writing.value,false);
});

for (const mode of ["reset","switch"]) {
  test("late save cannot overwrite or clear dirty after "+mode, async () => {
    const s = editable();
    const pending = Promise.withResolvers();
    s.saveBom = () => pending.promise;
    const saving = s.save();
    if (mode === "reset") s.startNew();
    else {
      s.fetchBomDetail = async () => ({ok:true,data:{id:"another"}});
      await s.loadBom("another");
    }
    const before = JSON.stringify([s.form,s.events]);
    pending.resolve({ok:true,data:{id:"obsolete",remark:"old"}});
    await saving;
    assert.equal(JSON.stringify([s.form,s.events]),before);
    assert.equal(s.writing.value,false);
  });
}

test("copy is single flight and ignores edits after its request", async () => {
  const s = editable();
  const pending = Promise.withResolvers();
  s.fetchBomDetail = id => { s.calls.push(id); return pending.promise; };
  const first = s.copyFromBom("original");
  await s.copyFromBom("original");
  s.markDirty();
  pending.resolve({ok:true,data:{code:"stale"}});
  await first;
  assert.deepEqual(s.calls,["original"]);
  assert.equal(s.form.code,"shared");
  assert.deepEqual(s.events,["markDirty"]);
});

test("four-place HALF_UP uses decimal digits, rejects underflow and excess digits", async () => {
  const s = editable();
  assert.equal(unitQuantity("0.0001","2"),"0.0001");
  assert.equal(unitQuantity("1.2345","10"),"0.1235");
  assert.equal(unitQuantity("0.0001","2.0001"),"0.0000");
  assert.equal(scaled("1.00000000000000001"),null);
  for (const changes of [{productQty:"3",materialQty:"0.0001"},{materialQty:"1.00001"},
    {materialQty:"1",lossRate:"0.00001"},{lossRate:"0",fixedLossQty:"-1"}]) {
    Object.assign(s.form.lines[0],changes);
    await s.save();
    assert.match(s.message.value,/四位小数/);
  }
  assert.equal(s.calls.length,0);
});

test("plan sends the displayed version of each row and keeps the plan on 409", async () => {
  const s = windowState();
  handlers(api,["createProductionPlan"],s);
  handlers(plan,["save"],s);
  const lines = ["1","3"].map(bomVersionNo => ({productId:"id",productCode:"P",bomCode:"B",bomVersionNo,
    bomId:"id"+bomVersionNo,bomRevision:"rev"+bomVersionNo,warehouseCode:"W",departmentCode:"",qty:1,planDeliveryDate:"",lineRemark:""}));
  Object.assign(s,{crypto,versionConflict:{value:false},expectedVersion:{value:"3"},invalidateDetail(){},accessEpoch:1,saving:{value:false},canSave:{value:true},requestedLines:{value:lines},accessStillCurrent:()=>true,
    form:{billNo:"",warehouseCode:"W",departmentCode:""},fetch:async (url,options)=>{
      s.calls.push(JSON.parse(options.body));
      return Response.json({message:"BOM 已换版，请重新选择母件"},{status:409});
    }});
  await s.save();
  assert.equal(s.calls[0].expectedVersion,"3");
  assert.ok(s.calls[0].requestId);
  assert.deepEqual(s.calls[0].lines.map(x=>x.expectedBomVersion),[1,3]);
  assert.deepEqual(s.calls[0].lines.map(x=>x.expectedBomId),["id1","id3"]);
  assert.deepEqual(s.calls[0].lines.map(x=>x.expectedBomRevision),["rev1","rev3"]);
  assert.equal(s.hasError.value,true);
  assert.match(s.message.value,/重新选择母件/);
  assert.equal(s.requestedLines.value,lines);
});

test("editing during create preserves identity and retries as an update", async () => {
  const s = editable();
  handlers(form,["applyIdentity"],s);
  const pending = Promise.withResolvers();
  s.fetch = async (_, options) => {
    s.calls.push(JSON.parse(options.body));
    return s.calls.length === 1 ? pending.promise : Response.json({id:"new-id",revision:"r2"});
  };
  const saving = s.save();
  assert.equal(s.writing.value,true);
  s.form.remark = "new input";
  s.form.lines[0].materialQty = "9.0001";
  s.markDirty();
  pending.resolve(Response.json({id:"new-id",code:"BOM000001",revision:"r1",versionNo:7,auditStatus:"DRAFT",
    enabled:true,isCurrent:false,remark:"obsolete",lines:[]}));
  await saving;
  assert.equal(s.form.remark,"new input");
  assert.equal(s.form.versionNo,"7");
  assert.equal(s.form.code,"BOM000001");
  assert.equal(s.form.enabled,true);
  assert.equal(s.events.at(-1),"markDirty");
  assert.ok(!s.events.includes("clearDirty"));
  await s.save();
  assert.equal(s.calls[1].id,"new-id");
  assert.equal(s.calls[1].expectedRevision,"r1");
  assert.equal(s.calls[1].remark,"new input");
  assert.equal(s.calls[1].lines[0].materialQty,"9.0001");
  assert.equal(s.events.at(-1),"clearDirty");
});

test("detail decimal strings survive JSON parsing and resave", async () => {
  const s = editable();
  s.clientUuid = clientUuid;
  s.fitments = { value: {} };
  handlers(form,["applyBomData","applyIdentity","lineFromData","decimalText"],s);
  const exact = "10000000000000.0001";
  s.fetchBomDetail = async () => ({ok:true,data:JSON.parse(JSON.stringify({
    id:"key",code:"B",revision:"rev",productCode:"P",qty:Number(exact),qtyText:exact,
    lines:[{materialCode:"Q",issueStrategy:"ISSUE",productQtyText:"1",materialQty:Number(exact),materialQtyText:exact,
      unitQtyText:exact,fixedLossQtyText:exact,lossRateText:"0.0001"}]
  }))});
  await s.loadBom("key");
  await s.save();
  const sent = s.calls[0][2];
  assert.equal(sent.qty,exact);
  assert.equal(sent.lines[0].issueStrategy,"ISSUE");
  assert.ok(!("issueMethod" in sent.lines[0]));
  assert.equal(sent.lines[0].materialQty,exact);
  assert.equal(sent.lines[0].qty,exact);
  assert.equal(sent.lines[0].fixedLossQty,exact);
  assert.equal(sent.lines[0].lossRate,"0.0001");
});

test("explicit child replacement requires confirmation and transmits the selected id", async () => {
  const s = editable();
  handlers(form,["chooseChildVersion"],s);
  s.isAudited = {value:false};
  s.fetchCurrentBom = async () => ({ok:true,data:{code:"B",versionNo:2,bomId:"child-2"}});
  s.appFeedback = {confirm:async()=>false};
  await s.chooseChildVersion(s.form.lines[0]);
  assert.equal(s.form.lines[0].childBomId,"child-1");
  s.appFeedback.confirm = async () => true;
  await s.chooseChildVersion(s.form.lines[0]);
  await s.save();
  assert.equal(s.calls[0][2].lines[0].childBomId,"child-2");
  assert.equal(s.calls[0][2].lines[0].childBomVersionNo,2);
});

test("BOM 新建和复制不预取或携带编码，首存回填，修改只传身份与版本", async () => {
  assert.match(form, /:value="form.code" data-testid="bom-code" placeholder="保存后自动生成" readonly/);
  const s = editable();
  s.startNew();
  assert.equal(s.form.code,"");
  assert.equal(s.calls.length,0);
  const source = editable().form;
  s.fetchBomDetail = async () => ({ok:true,data:{...source,id:"base",revision:"rev",code:"BOM000001"}});
  await s.copyFromBom("base");
  assert.equal(s.form.code,"");
  assert.equal(s.form.baseBomId,"base");
  assert.equal(s.calls.length,0);
  s.fetch = async (_,options) => {
    s.calls.push(JSON.parse(options.body));
    return Response.json({id:"copy",code:"BOM000002",revision:"new"});
  };
  await s.save();
  assert.equal(s.form.code,"BOM000002");
  assert.equal(s.calls[0].id,undefined);
  await s.save();
  assert.equal(s.calls[1].id,"copy");
  assert.equal(s.calls[1].expectedRevision,"new");
  for (const payload of s.calls) assert.ok(!("code" in payload));
});

test("empty BOM details retain edits and show a validation message without saving", async () => {
  const s = windowState();
  handlers(form, ["save"], s);
  Object.assign(s.form, { productCode: "P", bomCategory: "总成" });
  const original = structuredClone(s.form);
  await s.save();
  await s.save();
  assert.equal(s.validationAttempt.value, 2);
  assert.deepEqual(s.form, original);
  assert.equal(s.hasError.value, true);
  assert.match(s.message.value, /子件/);
  assert.equal(s.calls.length, 0);
  assert.equal(s.writing.value, false);
});
