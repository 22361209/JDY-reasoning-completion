import test from "node:test";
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
    calls, form: { id: "key", revision: "rev", code: "shared", lines: [] },
    props: { dirty: false }, message: {}, hasError: {},
    fetch: async (url, options) => {
      calls.push([url, options.method, JSON.parse(options.body ?? "{}")]);
      return Response.json({message:"已被引用，请升版修改"}, {status:409});
    }
  };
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
