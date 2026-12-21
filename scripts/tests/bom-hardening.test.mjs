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
    calls, scaled, unitQuantity, editSeq: 0, formGeneration: 0, writing: false, form: { id: "key", revision: "rev", code: "shared", lines: [] },
    props: { dirty: false }, message: {}, hasError: {},
    fetch: async (url, options) => {
      calls.push([url, options.method, JSON.parse(options.body ?? "{}")]);
      return Response.json({message:"已被引用，请升版修改"}, {status:409});
    }
  };
  handlers(form, ["guardedWrite", "markDirty"], state);
  handlers(api, ["requestJson","parseJson","errorMessage","postJson","compactPayload","fetchBomDetail",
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
    lines:[{materialCode:"Q",productQty:1,materialQty:1.25,issueWarehouseCode:"",childBomCode:"",lineRemark:""}] });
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
  Object.assign(s,{selectedBomRows:{value:[s.form]},batchMessage:{},isBomRowEnabled:()=>false,reload(){}});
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
    lines:[{materialCode:"Q",productQty:"1",materialQty:"1.25",issueWarehouseCode:"",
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
  assert.equal(s.writing,false);
});

for (const mode of ["edit","reset","switch"]) {
  test("late save cannot overwrite or clear dirty after "+mode, async () => {
    const s = editable();
    const pending = Promise.withResolvers();
    s.saveBom = () => pending.promise;
    const saving = s.save();
    if (mode === "edit") {
      s.form.remark = "new input";
      s.markDirty();
    } else if (mode === "reset") s.startNew();
    else {
      s.fetchBomDetail = async () => ({ok:true,data:{id:"another"}});
      await s.loadBom("another");
    }
    const before = JSON.stringify([s.form,s.events]);
    pending.resolve({ok:true,data:{id:"obsolete",remark:"old"}});
    await saving;
    assert.equal(JSON.stringify([s.form,s.events]),before);
    assert.equal(s.writing,false);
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
    warehouseCode:"W",departmentCode:"",qty:1,planDeliveryDate:"",lineRemark:""}));
  Object.assign(s,{accessEpoch:1,canSave:{value:true},requestedLines:{value:lines},accessStillCurrent:()=>true,
    form:{billNo:"",warehouseCode:"W",departmentCode:""},fetch:async (url,options)=>{
      s.calls.push(JSON.parse(options.body));
      return Response.json({message:"BOM 已换版，请重新选择母件"},{status:409});
    }});
  await s.save();
  assert.deepEqual(s.calls[0].lines.map(x=>x.expectedBomVersion),[1,3]);
  assert.equal(s.hasError.value,true);
  assert.match(s.message.value,/重新选择母件/);
  assert.equal(s.requestedLines.value,lines);
});
