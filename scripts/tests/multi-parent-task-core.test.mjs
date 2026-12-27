import test from "node:test";
import assert from "node:assert/strict";
import {
  createGrid, edit, insertAfter, remove, select, selected, totals, trimQuantity
} from "../../frontend/src/modules/production/multiparent/masterDetailModel.ts";

const part = {
  materialLineId: "1", code: "A", name: "轴套", unit: "件",
  materialQty: "1", productQty: "3", lossRate: "5", fixedLossQty: "0.1"
};
const left = {
  code: "K8044LB", name: "前下摆臂 L", unit: "件", version: "V2", warehouse: "一厂",
  components: [part], sources: [{ id: "p1", label: "计划 1" }, { id: "p2", label: "计划 2" }]
};
const right = {
  ...left, code: "K8044RB", name: "前下摆臂 R", version: "V3", warehouse: "二厂",
  components: [{ ...part, code: "B", materialQty: "2" }], sources: []
};
const catalog = [left, right];

function three() {
  let grid = edit(createGrid(), 1, { code: left.code }, catalog);
  grid = edit(grid, 1, { qty: "2", due: "2027-01-02", sourceLineId: "p1" }, catalog);
  grid = edit(insertAfter(grid, 1), 2, { code: right.code, qty: "3" }, catalog);
  grid = edit(insertAfter(grid, 2), 3, { code: left.code, qty: "5" }, catalog);
  return edit(grid, 3, { due: "2027-01-03", sourceLineId: "p2" }, catalog);
}

test("instant expansion and context follow selection even for repeated product and component IDs", () => {
  let grid = three();
  for (const [id, code, qty] of [[1, "A", "0.8"], [2, "B", "2.2"], [3, "A", "1.85"], [1, "A", "0.8"]]) {
    grid = select(grid, id);
    const { row, title } = selected(grid);
    assert.equal(title, `当前母件：行${id} · ${row.code} ${row.bom.name}`);
    assert.equal(row.details.length, 1);
    assert.equal(row.details[0].parentLineId, id);
    assert.equal(row.details[0].code, code);
    assert.equal(row.details[0].requiredQty, qty);
  }
  assert.equal(selected(grid).title, "当前母件：行1 · K8044LB 前下摆臂 L");
  assert.notEqual(grid.rows[0].details[0], grid.rows[2].details[0]);
});

test("only edited row changes and fixed loss is charged once for a batch", () => {
  const grid = three();
  const next = edit(grid, 1, { qty: "10.0000" }, catalog);
  assert.equal(next.rows[0].details[0].unitWithLoss, "0.45");
  assert.equal(next.rows[0].details[0].requiredQty, "3.6");
  assert.equal(grid.rows[0].details[0].requiredQty, "0.8");
  assert.equal(next.rows[1], grid.rows[1]);
  assert.equal(next.rows[2], grid.rows[2]);
  assert.deepEqual(next.rows.map(r => r.sourceLineId), ["p1", "", "p2"]);
  assert.equal(next.rows[2].due, "2027-01-03");
  assert.equal(next.selectedId, 3);
});

test("remove selects next then previous, preserves one row and never recycles IDs", () => {
  let grid = remove(select(three(), 2), 2);
  assert.equal(grid.selectedId, 3);
  assert.equal(selected(grid).title, "当前母件：行2 · K8044LB 前下摆臂 L");
  grid = remove(grid, 3);
  assert.equal(grid.selectedId, 1);
  assert.equal(remove(grid, 1), grid);
  grid = insertAfter(grid, 1);
  assert.equal(grid.selectedId, 4);
  assert.equal(remove(grid, 1).selectedId, 4);
  assert.equal(remove(select(three(), 1), 1).selectedId, 2);
  assert.throws(() => edit(grid, 2, { qty: "1" }, catalog), RangeError);
});

test("unknown, ambiguous or replaced code clears stale source, version and details", () => {
  const grid = three();
  for (const code of ["", "K8044", "无效"]) {
    const row = edit(grid, 1, { code }, catalog).rows[0];
    assert.equal(row.details.length, 0);
    assert.equal(row.sourceLineId, "");
    assert.equal(row.bom, undefined);
  }
  assert.match(edit(grid, 1, {}, [left, left]).rows[0].error, /不唯一/);
  const row = edit(grid, 1, { code: right.code }, catalog).rows[0];
  assert.equal(row.warehouse, "二厂");
  assert.equal(row.bom.version, "V3");
  assert.equal(row.sourceLineId, "");
  assert.equal(row.details[0].code, "B");
  assert.match(edit(grid, 2, { sourceLineId: "p1" }, catalog).rows[1].error, /源单/);
  assert.match(edit(grid, 1, { start: "2027-02-01" }, catalog).rows[0].error, /日期/);
});

function preview(qty, changes = {}) {
  const bom = { ...left, components: [{ ...part, lossRate: "0", fixedLossQty: "0", ...changes }] };
  return edit(createGrid(), 1, { code: left.code, qty }, [bom]).rows[0];
}

test("exact four-place execution ceiling, storage limits and grouped display", () => {
  assert.equal(preview("1").details[0].requiredQty, "0.3334");
  assert.equal(preview("3").details[0].requiredQty, "1");
  assert.equal(preview(".0001").details[0].requiredQty, "0.0001");
  const max = "99999999999999.9999";
  assert.equal(preview(max, { productQty: "1" }).details[0].requiredQty, max);
  assert.match(preview(max, { materialQty: "4" }).error, /超限/);
  assert.equal(trimQuantity("001.2000"), "1.2");
  assert.equal(totals([{ qty: max, unit: "件" }, { qty: "0.0001", unit: "件" }, { qty: "1.00", unit: "kg" }]),
    "100000000000000 件 · 1 kg");
});

test("invalid quantity never shows the previous batch or a partial BOM", () => {
  const grid = three();
  for (const qty of ["", "-1", "0", "1e6", "0.00001", "100000000000000"]) {
    const row = edit(grid, 1, { qty }, catalog).rows[0];
    assert.ok(row.error);
    assert.equal(row.details.length, 0);
  }
  for (const changes of [{ productQty: "0" }, { materialQty: "0" }, { fixedLossQty: "-1" }, { lossRate: "100000" }])
    assert.ok(preview("1", changes).error);
  assert.match(edit(grid, 1, {}, [{ ...left, components: [part, part] }]).rows[0].error, /标识/);
});

test("enforce per-row and whole-task limits before expansion", () => {
  const components = Array.from({ length: 501 }, (_, i) => ({ ...part, materialLineId: String(i) }));
  const bom = { ...left, components: components.slice(0, 500) };
  let grid = createGrid();
  assert.match(edit(grid, 1, { code: left.code }, [{ ...left, components }]).rows[0].error, /500/);
  for (let id = 1; id <= 100; id++) {
    if (id > 1) grid = insertAfter(grid, id - 1);
    if (id <= 11) grid = edit(grid, id, { code: left.code }, [bom]);
  }
  assert.equal(grid.rows[9].details.length, 500);
  assert.match(grid.rows[10].error, /5000/);
  assert.throws(() => insertAfter(grid, 100), RangeError);
});

import { directBom, frozenGrid, parentPayload, patchRow, resolveRow, taskRowKey }
  from "../../frontend/src/modules/production/multiparent/taskBinding.ts";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";

const ref = { bomId:"b", revision:"r2", versionNo:2, code:"B-L" };
const edge = { level:1, bomId:"b", bomVersion:2, bomCode:"B-L", productCode:left.code,
  productName:left.name, parentUnit:"件", lineNo:1, childProductCode:"M", childProductName:"衬套",
  unit:"只", qtyText:"1", productQtyText:"3", lossRateText:"5.0000", fixedLossQtyText:"0.1" };
const bom = directBom(left.code,ref,[edge,{...edge, level:2, productCode:"M"}]);

test("direct edges carry the exact ratio, revision and one fixed loss into S1",()=>{
  const grid = resolveRow(edit(createGrid(),1,{code:left.code,qty:"2"},[]),1,bom);
  const [saved] = parentPayload(grid);
  assert.equal(saved.expectedBomVersion,2);
  assert.equal(saved.expectedBomRevision,ref.revision);
  assert.deepEqual(saved.materials,[{lineNo:1,productCode:"M",requiredQty:"0.8"}]);
  assert.throws(()=>directBom(left.code,ref,[{...edge,bomVersion:3}]),/版本/);
});

test("deferred BOM results never retarget another row, replaced code or deleted row",()=>{
  const grid = insertAfter(edit(createGrid(),1,{code:left.code},[]),1);
  const next = resolveRow(grid,1,bom);
  assert.equal(next.selectedId,2);
  assert.equal(next.rows[1],grid.rows[1]);
  const replaced = edit(next,1,{code:right.code},[]);
  assert.equal(resolveRow(replaced,1,bom),replaced);
  const removed = remove(next,1);
  assert.equal(resolveRow(removed,1,bom),removed);
});

test("S1 snapshots retain independently issued children for identical parts and bind by UUID",()=>{
  const lines = ["p1","p2"].map((parentLineId,i)=>({
    parentLineId,productCode:left.code,productName:left.name,plannedQty:"4.0000",
    expectedBomId:"b",expectedBomVersion:2,expectedBomRevision:"r2",bomCode:"B-L",
    materials:[{materialLineId:"m"+i,lineNo:1,productCode:"M",unit:"只",requiredQty:"1.5",netIssuedQty:String(i)}]
  }));
  const grid=frozenGrid(lines,"p2");
  assert.equal(grid.selectedId,2);
  assert.equal(grid.rows[1].details[0].netIssuedQty,"1");
  assert.equal(grid.rows[0].details[0].materialLineId,"m0");
  assert.deepEqual(parentPayload(grid).map(row=>row.parentLineId),["p1","p2"]);
  assert.throws(()=>resolveRow(grid,2,{...bom,revision:"r3"}),/已保存版本/);
  assert.equal(taskRowKey({billNo:"T",parentLineId:"p2"}),"p2");
  assert.equal(taskRowKey({billNo:"T"}),"T");
});

test("empty or pending parent and invalid dates block the entire save",()=>{
  assert.throws(()=>parentPayload(createGrid()),/第 1 行/);
  const grid=resolveRow(edit(createGrid(),1,{code:left.code},[]),1,bom);
  assert.throws(()=>parentPayload(patchRow(grid,1,{pending:true})),/正在展开/);
  assert.throws(()=>parentPayload(patchRow(grid,1,{start:"2027-01-03",due:"2027-01-01"})),/完工日期/);
});

test("production document commands preserve parent and issue material identities without leaking to sales",()=>{
  const api=readFileSync(new URL("../../frontend/src/services/documentApi.ts",import.meta.url),"utf8");
  const source=api.slice(api.indexOf("function toBackendPayload("),api.indexOf("export async function packingRecipients"));
  const build=Function(stripTypeScriptTypes(source)+"; return toBackendPayload")();
  const payload={parentLineId:"p2",version:7,lines:[{sourceLineNo:1,materialLineId:"m2"}]};
  for(const type of ["materialIssue","materialReturn","productIn"]){
    const cmd=build(type,payload);
    assert.equal(cmd.parentLineId,"p2");
    assert.equal(cmd.expectedVersion,7);
    assert.equal(cmd.lines[0].materialLineId,"m2");
  }
  assert.equal(build("salesOrder",payload).parentLineId,undefined);
});

test("task preview URL and task push use the selected key while legacy calls omit it",()=>{
  const source=readFileSync(new URL("../../frontend/src/services/productionApi.ts",import.meta.url),"utf8");
  const body=source.slice(source.indexOf("export function fetchMaterialIssuePreviewFromTask"),source.indexOf("export function fetchProductionTaskDetail")).replaceAll("export ","");
  const [preview,push]=Function("requestJson","postJson","compactPayload",
    stripTypeScriptTypes(body)+";return [fetchMaterialIssuePreviewFromTask,pushDownProductionTaskMaterialIssue]")(
      path=>path,(_,payload)=>payload,x=>x);
  assert.equal(preview("T"),"/api/production/tasks/T/material-issue-preview");
  assert.equal(preview("T","p/2"),"/api/production/tasks/T/material-issue-preview?parentLineId=p%2F2");
  assert.equal(push("T",{parentLineId:"p2"}).parentLineId,"p2");
});

import { projectSourceRow } from "../../frontend/src/shared/ui-constitution/sourceProjection.ts";
import { validateBasket } from "../../frontend/src/shared/ui-constitution/sourcePickerModel.ts";

test("picker distinguishes identical products and retains original issue line on return and scrap",()=>{
  const data={billNo:"T",productCode:left.code,remainingQty:"2",requiredQty:"5"};
  const project=(n)=>projectSourceRow({...data,parentLineNo:n},"material-issue","p"+n);
  const [a,b]=[project(1),project(2)];
  assert.equal(b.lineNo,"2");
  assert.match(b.material,/母件行 #2/);
  assert.equal(validateBasket([b],[a,b]),"");
  assert.match(validateBasket([b],[a]),/来源已变更/);
  for (const type of ["material-return","material-scrap"]) {
    const source=projectSourceRow({...data,lineNo:7,parentLineNo:2},type,"l7");
    assert.equal(source.lineNo,"7");
    assert.match(source.material,/母件行 #2/);
  }
  assert.equal(projectSourceRow(data,"material-issue","T").material,left.code);
});

import { productionResponse } from "../../frontend/src/services/productionResponse.ts";
import { readScope } from "../../frontend/src/services/readScope.ts";
const taskForm = readFileSync(new URL("../../frontend/src/modules/production/production-task/ProductionTaskForm.vue",import.meta.url),"utf8");

test("task and scrap routes preserve decimal tokens before a query and prioritize account conflicts", async () => {
  for (const path of ["tasks?parentLineId=p","material-scraps/S","tasks/T/material-issue-preview?parentLineId=p"]) {
    const response = new Response('{"qty":99999999999999.9999,"remainingQty":99999999999999.9998,"scrapQty":0.0001}',
      {headers:{"Content-Type":"application/json"}});
    const result = await productionResponse(response,"/api/production/"+path);
    assert.deepEqual(result.data,{qty:"99999999999999.9999",remainingQty:"99999999999999.9998",scrapQty:"0.0001"});
  }
  const conflict = await productionResponse(new Response("stale",{status:409,headers:{"X-Account-Conflict":"true"}}),"/api/production/tasks");
  assert.equal(conflict.accountConflict,true);
  assert.equal(conflict.versionConflict,false);
});

test("a replaced or timed-out read releases promptly even when a loader ignores abort", async t => {
  t.mock.timers.enable({apis:["setTimeout"]});
  const scope=readScope();
  const signals=[];
  const pending=signal=>{ signals.push(signal); return new Promise(()=>{}); };
  const old=scope.run(pending);
  const latest=scope.run(pending);
  assert.equal(await old,undefined);
  assert.ok(signals[0].aborted);
  t.mock.timers.tick(14999);
  assert.equal(signals[1].aborted,false);
  t.mock.timers.tick(1);
  assert.equal(await latest,undefined);
  assert.ok(signals[1].aborted);
  assert.equal(await scope.run(async()=>"next"),"next");
});

test("reloading keeps selection by ID only within a document and legacy tabs serialize a null grid", () => {
  const form={billNo:"A",parentGrid:createGrid()}, materialLines={};
  const body=taskForm.slice(taskForm.indexOf("function applyPreview("),taskForm.indexOf("async function loadByBillNo("));
  const apply=Function("form","materialLines","frozenGrid",stripTypeScriptTypes(`
    const taskHead={},productInfo={},draftId={};
    function resetProductionDraft(){} function clearPreview(){} function applyLifecycleResult(){}
    function normalizedOptionalInt(){}
    ${body}
  `)+"; return applyPreview;")(form,materialLines,frozenGrid);
  const lines=["p1","p2"].map(parentLineId=>({parentLineId,managed:true,materials:[{
    materialLineId:"m",warehouseName:"发料仓",unitWithLoss:"1.2410",lossRate:"1.1000",fixedLossQty:"0.1200"
  }]}));
  const detail=(billNo,parents)=>({document:{billNo,sourceKind:"MANUAL"},parentLines:parents,lines:[{productName:"完整快照"}]});
  apply(detail("A",lines));
  form.parentGrid=select(form.parentGrid,2);
  apply(detail("A",lines.toReversed()));
  assert.equal(form.parentGrid.selectedId,1);
  const material=form.parentGrid.rows[0].details[0];
  assert.deepEqual([material.warehouseName,material.unitWithLoss,material.lossRate,material.fixedLossQty],["发料仓","1.241","1.1","0.12"]);
  apply(detail("B",lines));
  assert.equal(form.parentGrid.selectedId,1);
  apply(detail("OLD",[{managed:false}]));
  const restored=Object.assign({parentGrid:createGrid()},JSON.parse(JSON.stringify(form)));
  assert.equal(restored.parentGrid,null);
  assert.equal(materialLines.value[0].productName,"完整快照");
});

test("task receipt releases the tab write lock before an independently cancellable detail reload", async () => {
  const save=taskForm.slice(taskForm.indexOf("async function save()"),taskForm.indexOf("async function audit()"));
  const gate=Promise.withResolvers();
  const events=[];
  const saving={value:false};
  const run=Function("saving","events","gate",stripTypeScriptTypes(`
    const form={billNo:"T",planNo:"",bomCode:"A",warehouseCode:"C",qty:"1"},productInfo={},message={},canSave={value:true},
      accessEpoch=1,accessStillCurrent=()=>true,expectedVersion={},draftId={},versionConflict={},retryPreview={},hasError={},
      emit=e=>events.push(e),applyLifecycleResult=()=>{},createProductionTask=async()=>({ok:true,data:{billNo:"T"}}),
      loadPreview=()=>{events.push(saving.value);return gate.promise;};
    ${save}
  `)+"; return save;")(saving,events,gate);
  const promise=run();
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(events,["clearDirty",false]);
  gate.resolve(true);
  await promise;
});
