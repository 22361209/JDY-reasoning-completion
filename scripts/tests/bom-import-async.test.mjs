import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { runInNewContext } from "node:vm";
import * as registry from "../../frontend/src/modules/master-data/import/importRegistry.ts";

const source = readFileSync("frontend/src/modules/master-data/import/useMasterDataImport.ts", "utf8");
const script = stripTypeScriptTypes(source.slice(source.indexOf("const MAX_FILE_BYTES")).replace("export function", "function"));

function job(id) {
  return { id, type: "bom", status: "VALIDATED", totalRows: 1, validRows: 1, errorRows: 0,
    canConfirm: true, expiresAt: new Date(Date.now() + 60000).toISOString(),
    rows: [{ businessCode: id, payload: {child: id + "-child"}, errors: [], valid: true }] };
}

function workflow() {
  let unmount;
  const requests = [], downloads = [];
  // Resolve even after abort to model an already consumed response delayed in the browser.
  function deferred(method, id, signal) {
    const { promise, resolve } = Promise.withResolvers();
    requests.push({method, id, signal, resolve});
    return promise;
  }
  const ref = value => ({ value });
  const context = {
    ...registry, AbortController, ref, shallowRef: ref, computed: read => ({ get value() { return read(); } }),
    setTimeout: () => 1, clearTimeout() {}, onBeforeUnmount(fn) { unmount = fn; },
    downloadMasterDataImportTemplate: (id,signal) => deferred("template",id,signal),
    previewMasterDataImport: (id,file,signal) => deferred("preview",id,signal),
    fetchMasterDataImportTemplates: async () => ({ok: true, data: []}),
    fetchMasterDataImportJobs: async () => ({ok: true, data: {jobs: []}}),
    fetchMasterDataImportJob: (id, page, size, signal) => deferred("detail",id,signal),
    confirmMasterDataImport: (id, signal) => deferred("confirm",id,signal),
    downloadMasterDataImportErrorReceipt: (id, signal) => deferred("receipt",id,signal),
    URL: {createObjectURL: () => "blob:test", revokeObjectURL() {}},
    document: { body: {appendChild() {}}, createElement: () => ({
      dataset: {}, remove() {}, click() { downloads.push(this.download); }
    }) }
  };
  runInNewContext(script, context);
  const state = context.useMasterDataImport({ canImport: () => true, onDirtyChange() {} });
  async function open(id) {
    const pending = state.openRecentJob(job(id));
    requests.at(-1).resolve({ok: true, data: job(id)});
    await pending;
    assert.equal(state.currentJob.value.id,id);
  }
  return { state, open, requests, downloads, unmount };
}

test("late receipt from A cannot download or change B after batch switch", async () => {
  const { state, open, requests, downloads } = workflow();
  await open("A");
  const late = state.downloadErrorReceipt();
  const receipt = requests.at(-1);
  await open("B");
  assert.equal(receipt.signal.aborted,true);
  const message = state.message.value;
  receipt.resolve({ok:true,blob:{},fileName:"A.xlsx"});
  await late;
  assert.deepEqual(downloads,[]);
  assert.equal(state.currentJob.value.id,"B");
  assert.equal(state.message.value,message);
  const current = state.downloadErrorReceipt();
  requests.at(-1).resolve({ok:true,blob:{},fileName:"B.xlsx"});
  await current;
  assert.deepEqual(downloads,["B.xlsx"]);
  assert.deepEqual(requests.map(r=>r.method+":"+r.id),["detail:A","receipt:A","detail:B","receipt:B"]);
});

test("late detail after a reset cannot replace a newer preview", async () => {
  const { state, open, requests } = workflow();
  const late = state.openRecentJob(job("A"));
  state.resetWorkspace();
  await open("B");
  assert.equal(requests[0].signal.aborted,true);
  requests[0].resolve({ok:true,data:job("A")});
  await late;
  assert.equal(state.currentJob.value.id,"B");
  assert.equal(state.bomGroups.value[0].lines[0].payload.child,"B-child");
  assert.equal(state.canConfirm.value,true);
});

test("double submit while confirmation is pending sends exactly one confirmation", async () => {
  const { state, open, requests } = workflow();
  await open("B");
  state.openConfirmDialog();
  const first = state.submitConfirm();
  assert.equal(state.committing.value,true);
  assert.equal(state.canConfirm.value,false);
  const second = state.submitConfirm();
  assert.deepEqual(requests.map(r=>r.method+":"+r.id),["detail:B","confirm:B"]);
  requests.at(-1).resolve({ok:true,data:{...job("B"),status:"COMMITTED",committedRows:1,canConfirm:false}});
  await Promise.all([first,second]);
  assert.equal(state.workflowState.value,"COMMITTED");
  assert.equal(state.actualWriteCount.value,1);
  assert.equal(requests.filter(r=>r.method==="confirm").length,1);
});

for (const method of ["downloadTemplate", "downloadErrorReceipt"]) {
  for (const status of [0, 503]) test(method + " retries after " + status, async () => {
    const { state, open, requests, downloads } = workflow();
    await open("A");
    const first = state[method]();
    requests.at(-1).resolve({ok:false, status, message:"timeout"});
    await first;
    assert.match(state.message.value,/重试/);
    assert.equal(state.canConfirm.value,true);
    assert.equal(state.canDownloadErrorReceipt.value,true);
    const retry = state[method]();
    requests.at(-1).resolve({ok:true, blob:{}, fileName:"retry.xlsx"});
    await retry;
    assert.deepEqual(downloads,["retry.xlsx"]);
    assert.equal(state.canConfirm.value,true);
  });
}

for (const request of ["preview","confirm"]) test("unmount cancels " + request, async () => {
  const { state, open, requests, unmount } = workflow();
  await open("A");
  if (request === "preview") state.selectFile({name:"a.xlsx",size:123,lastModified:1});
  const pending = request === "preview" ? state.runPreview() : state.submitConfirm();
  const old = requests.at(-1);
  assert.equal(old.method,request);
  unmount();
  assert.equal(old.signal.aborted,true);
  assert.equal(state.committing.value,false);
  assert.equal(state.currentJob.value,null);
  old.resolve({ok:true,data:job("A")});
  await pending;
  assert.equal(state.currentJob.value,null);
});

test("401 clears committing and a fresh session can preview", async () => {
  const { state, open, requests } = workflow();
  await open("A");
  const pending = state.submitConfirm();
  requests.at(-1).resolve({ok:false,status:401,message:"expired"});
  await pending;
  assert.equal(state.committing.value,false);
  assert.equal(state.currentJob.value,null);
  await open("B");
  assert.equal(state.canConfirm.value,true);
});

for (const batchError of ["", "批次错误：超过20层，检查路径 P → Q，导入行 3"]) {
  test("invalid BOM keeps " + (batchError ? "graph detail" : "row errors") + " out of the status message", async () => {
    const { state, open, requests } = workflow();
    await open("A");
    state.selectFile({name:"bad.xlsx",size:123,lastModified:1});
    const pending = state.runPreview();
    const data = {...job("A"), status:"INVALID", canConfirm:false, errorRows:batchError ? 0 : 1,
      bomSummary:"母件 1 · 错误 1" + (batchError ? " ⚠ 批次错误" : ""), batchError};
    requests.at(-1).resolve({ok:true,data});
    await pending;
    assert.equal(state.message.value,"预检未通过，请查看下方错误明细。");
    assert.equal(state.currentJob.value.batchError,batchError);
    assert.equal(state.currentJob.value.errorRows,batchError ? 0 : 1);
    assert.equal(state.canConfirm.value,false);
  });
}

function bomLine(businessCode, next, error) {
  return { businessCode, payload: next ? { next } : {}, valid: !error, errors: error ? [error] : [] };
}

for (const [type, next, summary] of [["bom", "1", "新建 1 · 升版 0"], ["bomUpgrade", "3", "新建 0 · 升版 1"]]) {
  for (const first of [true, false]) {
    test(`${type} resolves V${next} with CODE_TYPE on the ${first ? "first" : "last"} line`, async () => {
      const { state, requests } = workflow();
      const bad = bomLine("P", undefined, { code: "CODE_TYPE", field: first ? "child" : "warehouse" });
      const good = bomLine("P", next);
      const batch = { ...job("A"), type, status: "INVALID", canConfirm: false, bomSummary: summary,
        rows: first ? [bad, good] : [good, bad] };
      const pending = state.openRecentJob(batch);
      requests.at(-1).resolve({ ok: true, data: batch });
      await pending;
      const group = state.bomGroups.value[0];
      assert.equal(group.next, next);
      assert.equal(group.errors, 1);
      assert.equal(state.currentJob.value.bomSummary, summary);
      assert.equal(state.currentJob.value.status, "INVALID");
      await state.submitConfirm();
      assert.deepEqual(requests.map(r => r.method), ["detail"]);
      assert.equal(state.actualWriteCount.value, 0);
    });
  }
}

test("mixed parents resolve independently and ambiguous or conflicting groups have no version", () => {
  const { state } = workflow();
  const ambiguous = { code: "BOM", message: "母件编码大小写归一后歧义" };
  state.currentJob.value = { ...job("mixed"), type: "bomUpgrade", status: "INVALID", canConfirm: false,
    rows: [bomLine("A", undefined, ambiguous), bomLine("B", "1"), bomLine("C", "2"), bomLine("D", "4"),
      bomLine("A", undefined, ambiguous), bomLine("B", "1"), bomLine("C", "3")] };
  assert.deepEqual(Array.from(state.bomGroups.value, g => [g.code, g.next]),
    [["A", undefined], ["B", "1"], ["C", undefined], ["D", "4"]]);
});

test("STALE detail after a confirm conflict clears the old group version", async () => {
  const { state, requests } = workflow();
  const ready = { ...job("A"), rows: [bomLine("P", "1")] };
  const pending = state.openRecentJob(ready);
  requests.at(-1).resolve({ ok: true, data: ready });
  await pending;
  assert.equal(state.bomGroups.value[0].next, "1");
  const confirming = state.submitConfirm();
  requests.at(-1).resolve({ ok: false, status: 409, message: "资料已变化" });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(requests.map(r => r.method), ["detail", "confirm", "detail"]);
  requests.at(-1).resolve({ ok: true, data: { ...ready, status: "STALE", canConfirm: false,
    bomSummary: "新建 0 · 升版 0", rows: [bomLine("P", undefined, { code: "BOM" })] } });
  await confirming;
  assert.equal(state.currentJob.value.status, "STALE");
  assert.equal(state.bomGroups.value[0].next, undefined);
  assert.equal(state.canConfirm.value, false);
  assert.equal(state.actualWriteCount.value, 0);
});

test("fitment requires an explicit type even with a shared list key", () => {
  assert.equal(registry.masterDataImportDefinitionForList("product-fitment"), null);
  assert.equal(registry.masterDataImportDefinitionForList("bom-list").type, "bom");
  for (const type of ["productVehicle","productOe"]) {
    assert.equal(registry.masterDataImportDefinitionForList("product-fitment",type).type, type);
    assert.equal(registry.masterDataImportDefinitionForList("bom-list",type), null);
  }
});

test("fitment confirmation is single flight and late results cannot cross sessions", async () => {
  const {state,requests} = workflow();
  state.openForList("product-fitment","productOe");
  state.mode.value = "REPLACE";
  state.selectFile({name:"oe.xlsx",size:20,lastModified:1});
  assert.equal(state.mode.value,"REPLACE");
  const preview = state.runPreview();
  const data = {...job("oe"),type:"productOe",fitment:{mode:"REPLACE",collisions:["001"]}};
  requests.at(-1).resolve({ok:true,data});
  await preview;
  assert.equal(state.canConfirm.value,false);
  state.collisionsConfirmed.value = true;
  state.openConfirmDialog();
  const pending = state.submitConfirm();
  await state.submitConfirm();
  assert.deepEqual(requests.map(r=>r.method),["preview","confirm"]);
  state.clearSession();
  assert.ok(requests.at(-1).signal.aborted);
  requests.at(-1).resolve({ok:true,data:{...data,status:"COMMITTED"}});
  await pending;
  assert.equal(state.currentJob.value,null);
  assert.equal(state.selectedFile.value,null);
  assert.equal(state.confirmDialogOpen.value,false);
  assert.equal(state.collisionsConfirmed.value,false);
  assert.equal(state.mode.value,"MERGE");
});

test("clearing a fitment session discards its pending receipt", async () => {
  const {state,requests,downloads,unmount} = workflow();
  const batch = {...job("cars"),type:"productVehicle",fitment:{mode:"MERGE",collisions:[]}};
  const load = state.openRecentJob(batch);
  requests.at(-1).resolve({ok:true,data:batch});
  await load;
  const pending = state.downloadErrorReceipt();
  unmount();
  assert.ok(requests.at(-1).signal.aborted);
  requests.at(-1).resolve({ok:true,blob:{},fileName:"old.xlsx"});
  await pending;
  assert.deepEqual(downloads,[]);
  assert.equal(state.currentJob.value,null);
});

for (const failure of [{status:403},{status:409,accountConflict:true}]) {
  test("receipt access loss clears preview and cancels template "+failure.status, async () => {
    const {state,open,requests,downloads} = workflow();
    await open("A");
    const template = state.downloadTemplate();
    const download = requests.at(-1);
    const receipt = state.downloadErrorReceipt();
    requests.at(-1).resolve({ok:false,...failure});
    await receipt;
    assert.equal(state.currentJob.value,null);
    assert.equal(download.signal.aborted,true);
    download.resolve({ok:true,blob:{},fileName:"late.xlsx"});
    await template;
    assert.deepEqual(downloads,[]);
  });
}

for (const side of ["customer","supplier"]) test(side+" price import cancels on account change", async () => {
  const {state,requests} = workflow();
  const type=side+"MaterialPrice";
  state.openForList(side+"-material-price");
  assert.equal(state.selectedType.value,type);
  state.selectFile({name:"001.xlsx",size:20,lastModified:1});
  const pending=state.runPreview();
  state.clearSession();
  assert.ok(requests.at(-1).signal.aborted);
  requests.at(-1).resolve({ok:true,data:{...job("old"),type}});
  await pending;
  assert.equal(state.currentJob.value,null);
  assert.equal(state.selectedFile.value,null);
});

for (const type of ["customerMaterialPrice","supplierMaterialPrice"]) test(type+" cancels its own template on revocation", async () => {
  const {state,requests,downloads} = workflow();
  state.openForList(registry.masterDataImportDefinition(type).listKey);
  const pending = state.downloadTemplate();
  const request = requests.at(-1);
  assert.equal(request.id,type);
  state.clearSession();
  assert.equal(request.signal.aborted,true);
  request.resolve({ok:true,blob:{},fileName:type+".xlsx"});
  await pending;
  assert.deepEqual(downloads,[]);
});
