import { signIn } from "./output-fixture.mjs"
import { PERMISSIONS } from "../../frontend/src/shared/standards/permissions/permissionCatalog.generated.ts"
import { clientUuid } from "../../frontend/src/services/clientUuid.ts";
import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {stripTypeScriptTypes} from "node:module";

const text = path => readFileSync(path, "utf8");
const ui = path => text("frontend/src/" + path);
const issue = "modules/production/material-issue/MaterialIssueForm.vue";
const completion = "modules/production/product-in/ProductInForm.vue";
const documents = "modules/documents/useDocumentModule.ts";

function extract(file, name, scope = {}) {
  const source = ui(file);
  const from = source.indexOf("function " + name + "(");
  const to = source.indexOf("\n}", from);
  assert.ok(from >= 0 && to > from, name);
  const prefix = source.slice(0, from).endsWith("async ") ? "async " : "";
  return Function(...Object.keys(scope),stripTypeScriptTypes(prefix + source.slice(from, to + 2)) + "\nreturn " + name)(...Object.values(scope));
}

test("supplement form requires one line, a real reason and a positive 14+4 decimal", () => {
  const validate = extract(documents, "supplementWarning");
  assert.equal(validate(1, "　实称整板　", "2.4500"), "");
  assert.equal(validate(1, "钢板", "0.0001"), "");
  for (const reason of ["", "　\u200b", "\ufeff　\ufeff", "a\u0001b", "钢".repeat(1001)]) assert.ok(validate(1, reason, "2.45"));
  for (const cap of ["", "0.0000", "-1", "+2", "1e2", "1.12345", "100000000000000"]) assert.ok(validate(1, "板材", cap));
  for (const count of [0, 2]) assert.ok(validate(count, "称重", "1"));
});

test("text identifiers and approval limits remain strings through the actual document serializer", () => {
  const serialize = extract("services/documentApi.ts", "toBackendPayload");
  const body = {issueType:"SUPPLEMENT", supplementReason:"整板", approvedSupplementLimit:"2.4500",
    lines:[{heatLotNo:"0045A", qty:40}], moldNo:"009M"};
  const draft = serialize("materialIssue", body);
  assert.equal(draft.lines[0].heatLotNo, "0045A");
  assert.equal(draft.approvedSupplementLimit, "2.4500");
  assert.equal(draft.moldNo, undefined);
  assert.equal(serialize("productIn",body).moldNo,"009M");
  assert.equal(serialize("materialReturn",body).issueType,undefined);
  const server = "backend/src/main/java/com/bld/erp/system/";
  const rows = text(server+"application/list/StubListSeedRowsProvider.java");
  assert.match(rows,/string_agg\(lot\.heat_lot_no,'、' ORDER BY lot\.first_line\)/);
  assert.match(rows,/l\.heat_lot_no AS "heatLotNo"/);
  assert.match(rows,/c\.mold_no AS "moldNo"/);
  assert.match(text(server+"api/ListStubController.java"),/CsvSafety\.startsFormula\(value\)/);
  const tests = "backend/src/test/java/com/bld/erp/";
  const posting = text(tests+"ProductionPostingTest.java");
  for (const sample of ["0045A、=1+1", "0045A"]) assert.ok(posting.includes('"'+sample+'"'));
  assert.ok(text(tests+"WeldLossTest.java").includes('"009M"'));
  assert.match(text(tests+"RebuildFixture.java"),/assertThat\(csv\)\.contains\(.*prefix/);
  assert.match(text(server+"application/list/ListExportColumnProvider.java"),/col\("heatLotNo", "炉批号"\)/);
  assert.match(text(server+"application/list/ListExportColumnProvider.java"),/col\("moldNo", "模具号"\)/);
});

test("production fields initialize before watchers and expose only manual and controlled issue modes", () => {
  for (const file of ["components/BomEntryTable.vue", "modules/production/bom/BomForm.vue",
    "modules/production/bom/BomQueryPage.vue", "modules/production/bom/bomQuery.ts",
    "modules/production/production-plan/ProductionPlanForm.vue", "modules/production/production-plan/ProductionPreviewPanel.vue",
    "modules/production/material-scrap/MaterialScrapForm.vue", "modules/production/kit-analysis/KitDemandSourcesDialog.vue",
    "modules/production/production-task/ProductionTaskForm.vue", issue, completion, "modules/production/material-return/MaterialReturnForm.vue", "components/EntryTable.vue", "services/productionResponse.ts", "services/tradeJson.ts", "components/DocumentForm.vue", "components/list/useDataListDefinition.ts",
    "app/documentModel.ts", "components/entry-table/types.ts", "components/entry-table/useEntryTableColumns.ts", documents, "modules/production/material-return/useMaterialReturnDocument.ts",
    "services/documentApi.ts", "services/productionApi.ts"]) {
    const source = ui(file);
    assert.doesNotMatch(source,/backflush|倒冲/i,file);
    const script = file.endsWith(".vue") ? source.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)?.[1] : source;
    assert.ok(script,file);
    checkOrder(script,file);
  }
  const bom = ui("components/BomEntryTable.vue").replace(/<!--[\s\S]*?-->/g,"");
  assert.doesNotMatch(bom,/<select[^>]*issueMethod|公用辅料|倒冲领料/);
  assert.match(bom,/设为实领/);
  const registry = text("backend/src/main/java/com/bld/erp/masterdata/application/MasterDataImportDefinitionRegistry.java");
  assert.match(registry,/enumeration\("method", "发料方式", false, Set\.of\("实领"\), "实领"\)/);
  assert.doesNotMatch(bom,/不领料/);
  assert.match(ui(issue),/value="SUPPLEMENT">超额称重补料/);
  assert.match(ui(issue),/v-model="document\.form\.lines\[index\]\.heatLotNo" type="text"/);
  assert.match(ui(completion),/v-model="document.form.moldNo" type="text"/);
});

test("CSV download keeps leading zeros and server formula escapes byte for byte", async t => {
  const {exportListRows} = await import("../../frontend/src/services/listApi.ts");
  const bytes = new TextEncoder().encode("\ufeff炉批号,模具号\n0045A,009M\n'=1+1,'+1\n'-1,'@钢\n");
  const fetch = t.mock.method(globalThis,"fetch", async () => new Response(bytes));
  for (const [key, field, value] of [["material-issue-form-list","heatLotNo","0045A"],["product-in-form-list","moldNo","009M"]]) {
    const result = await exportListRows(key,{keyword:"",page:1,pageSize:10,view:"detail",
      columnFilters:{[field]:{operator:"包含",value}}});
    const url = new URL(fetch.mock.calls.at(-1).arguments[0],"https://example.invalid");
    assert.equal(url.pathname,"/api/lists/"+key+"/export.csv");
    assert.equal(JSON.parse(url.searchParams.get("columnFilters"))[field].value,value);
    assert.deepEqual(new Uint8Array(await result.blob.arrayBuffer()),bytes);
  }
  const controller = new AbortController();
  for (const status of [400,413]) {
    fetch.mock.mockImplementation(async () => Response.json({message:"请缩小筛选范围"}, {status}));
    const result = await exportListRows("unit-master-list",{keyword:"",page:1,pageSize:10},controller.signal);
    assert.equal(result.message,"请缩小筛选范围");
  }
  const signal=fetch.mock.calls.at(-1).arguments[1].signal;
  controller.abort();
  assert.equal(signal.aborted,true);
});

import {productionResponse} from "../../frontend/src/services/productionResponse.ts";
import {parseTradeJson} from "../../frontend/src/services/tradeJson.ts";

// Keep only executable tokens. Interpolations may contain nested templates,
// comments, strings and regular expressions with their own braces.
function tokens(source) {
  let i=0;
  function quoted(end) {
    while (i<source.length) {
      const c=source[i++];
      if (c==="\\") i++;
      else if (c===end) return;
      else if (end==="\x60" && c==="$" && source[i]==="{") { i++; code(true); }
    }
    assert.fail("unterminated literal");
  }
  function regex() {
    let group=false;
    while (i<source.length) {
      const c=source[i++];
      if (c==="\\") i++;
      else if (c==="[") group=true;
      else if (c==="]") group=false;
      else if (!group && c==="/") {
        while (/[a-z]/i.test(source[i]??"")) i++;
        return;
      }
    }
    assert.fail("unterminated regex");
  }
  function code(interpolation) {
    const out=[];
    let depth=0;
    while (i<source.length) {
      const c=source[i++];
      if (/\s/.test(c)) continue;
      if (c==="/" && source[i]==="/") {
        while (i<source.length && !/[\r\n\u2028\u2029]/.test(source[i])) i++;
        continue;
      }
      if (c==="/" && source[i]==="*") {
        const end=source.indexOf("*/",i+1);
        assert.ok(end>=0,"unterminated comment");
        i=end+2;
        continue;
      }
      if (c==="'" || c==='"' || c==="\x60") { quoted(c); out.push("literal"); continue; }
      if (c==="/" && (!out.length || ["return","throw","case","=","(",":",",","!","&","|","?",";",">","{","["].includes(out.at(-1)))) {
        regex(); out.push("literal"); continue;
      }
      if (c==="{") depth++;
      if (c==="}" && --depth<0 && interpolation) return;
      const start=i-1;
      if (/[\w$]/.test(c)) while (/[\w$]/.test(source[i]??"")) i++;
      out.push(source.slice(start,i));
    }
    assert.ok(!interpolation,"unterminated interpolation");
    return out;
  }
  return code(false);
}

function checkOrder(script,file) {
  const stream=tokens(script);
  let braces=0,parens=0,watched=false,moduleBody=false,moduleWatched=false;
  for (const [i,t] of stream.entries()) {
    if (!braces && !parens && t==="function" && stream[i+1]==="useDocumentModule") moduleBody=true;
    if (!parens && (!braces || (moduleBody && braces===1))) {
      if ((t==="watch" || t==="watchEffect") && stream[i+1]==="(") {
        if (braces) moduleWatched=true;
        else watched=true;
      }
      if (t==="const" || t==="let") {
        if (stream[i-1]!=="as") assert.ok(!(braces?moduleWatched:watched),file+" late "+stream[i+1]);
      }
    }
    if (t==="(") parens++;
    if (t===")") parens--;
    if (t==="{") braces++;
    if (t==="}" && --braces===0 && !parens) moduleBody=false;
    assert.ok(braces>=0 && parens>=0,file+" unmatched delimiter");
  }
  assert.equal(braces,0,file);
  assert.equal(parens,0,file);
}

test("setup guard scans after closed blocks and ignores lexical noise",()=>{
  checkOrder("/* watch() */ const t = "+String.fromCharCode(96)+"watch()"+String.fromCharCode(96)+"; const r=/watch()/; let n='watch()';","fixture");
  assert.throws(()=>checkOrder("function f(){\n}\nconst stop=watchEffect(()=>{}); let late=1","fixture"),/late/);
});

test("source and document quantities round trip without binary conversion",async()=>{
  const valid=extract(documents,"validProductionQty");
  const serialize=extract("services/documentApi.ts","toBackendPayload");
  for (const qty of ["12345678901234.5678","99999999999999.9999","0.0001"]) {
    assert.ok(valid(qty));
    const raw='{"qty":'+qty+',"completableQty":'+qty+',"remainingQty":'+qty+'}';
    const row=parseTradeJson(raw);
    assert.equal(row.remainingQty,qty);
    assert.equal(row.completableQty,qty);
    for (const [type,url] of [["materialIssue","material-issues"],["materialReturn","material-returns"],["productIn","product-ins"]]) {
      const result=await productionResponse(new Response(raw),"/api/production/"+url+"/draft");
      const parsed=await productionResponse(new Response(raw,{headers:{"Content-Type":"application/json"}}),"/api/production/"+url+"/draft");
      assert.equal(result.ok,false);
      assert.equal(serialize(type,{lines:[parsed.data]}).lines[0].qty,qty);
    }
  }
  for(const qty of ["0.","0.0","0","-1","1e2","0.00001","100000000000000"]) assert.ok(!valid(qty));
  const capture=ui("components/EntryTable.vue").match(/@input.capture="(line.qty=[^"]+)"/)[1];
  const write=Function("line","productionQty","tradeForm","$event",stripTypeScriptTypes(capture));
  const line={};
  for (const value of ["0.","0.0","99999999999999.9999"]) {
    write(line,true,false,{target:{value}});assert.equal(line.qty,value);
  }
  write(line,false,false,{target:{value:"12"}});assert.equal(line.qty,"12"); write(line,false,false,{target:{value:"999999999999.999999"}}); assert.equal(line.qty,"999999999999.999999");
});

test("task lookup accepts only latest request, resets on new and denies unauthorized supplement",async()=>{
  const pending=[],writes=[],taskNumber={value:"A"},fetchingTask={value:false};
  const source=ui(issue),start=source.indexOf("function resetTaskLoad"),end=source.indexOf("function noop()",start);
  assert.ok(start>0&&end>start);
  const make=Function("taskRead","taskNumber","fetchingTask","fetchMaterialIssuePreviewFromTask","applyMaterialIssuePreview",stripTypeScriptTypes(
    "let loadTaskSeq=0;const loadingNumber={},canSupplement={value:false},wrapperActive=true,props={},sourceContextRevision={value:1},document={form:{},canEdit:{value:true},startNew(){}};\n"+
    source.slice(start,end))+"\nreturn {loadTask,startNew,changeIssueType,document};");
  const api=make((await import("../../frontend/src/services/readScope.ts")).readScope(),taskNumber,fetchingTask,()=>new Promise(resolve=>pending.push(resolve)),v=>writes.push(v));
  const a=api.loadTask();taskNumber.value="B";const b=api.loadTask();
  pending[0]({ok:true,data:"A"});await a;assert.ok(fetchingTask.value);
  pending[1]({ok:true,data:"B"});await b;assert.deepEqual(writes,["B"]);
  const c=api.loadTask();api.startNew();assert.equal(taskNumber.value,"");taskNumber.value="B";
  pending[2]({ok:true,data:"old B"});await c;assert.deepEqual(writes,["B"]);assert.equal(fetchingTask.value,false);
  api.changeIssueType({target:{value:"SUPPLEMENT"}});assert.equal(api.document.form.issueType,undefined);
  assert.equal(source.match(/:disabled="!canSupplement"/g).length,2);
  assert.ok(source.includes(':disabled="locked || !document.canEdit.value || !!document.form.redSourceBillNo || !canSupplement"'));
  assert.match(source,/document.stockCountContextRevision.value/);
});

test("return conflict keeps input and masks internal identifiers",async()=>{
  const body={qty:"0.01"};
  const result=await productionResponse(Response.json({reason:"00000000-1111-2222-3333-444444444444"},{status:409}),"/api/production/material-returns/draft");
  assert.equal(result.message,"生产单据处理失败。");
  assert.equal(result.status,409);
  const src=ui(documents);
  const from=src.indexOf("if (!isCurrent()) return false;",src.indexOf("await saveDocumentDraft("));
  const to=src.indexOf("if (versioned) versionConflict.value = false;",from);
  assert.ok(from>=0 && to>from);
  const message={value:""};
  const handle=Function("result","form","message","isCurrent","versioned","mutationError",src.slice(from,to));
  assert.equal(handle(result,body,message,()=>true,true,r=>r.message),false);
  assert.equal(message.value,result.message);
  assert.equal(body.qty,"0.01");
});

test("nested templates and escaped literals cannot mask a late declaration",()=>{
  const tick=String.fromCharCode(96);
  const noise="const str="+tick+"watch() "+"$"+"{foo("+tick+"nested }"+tick+", /[}]/)}"+tick+
    "; // watchEffect(\nconst escaped=\"\\\"watch()\"; function helper(){watch(()=>{});} let ok;";
  checkOrder(noise,"fixture");
  assert.throws(()=>checkOrder(noise+"const stop = watch(a,()=>{ const local=1; }); const late=2;","fixture"),/late late/);
  assert.throws(()=>checkOrder("function useDocumentModule(){watchEffect(()=>{}); let after;}","fixture"),/late after/);
});

test("production header and detail column labels are registered",()=>{
  const src=ui("components/list/useDataListDefinition.ts");
  for (const [prefix,key,title] of [["material-issue-","heatLotNo","炉批号"],["product-in-","moldNo","模具号"]]) {
    assert.ok(src.includes('if (listKey.startsWith("'+prefix+'")) labels.'+key+' = "'+title+'"'));
    assert.ok(src.includes('listKey().startsWith("'+prefix+'") ? [{ field:"'+key+'", title:"'+title+'"'));
  }
});

test("save blocks supplement without audit before persistence",()=>{
  const src=ui(documents);
  const from=src.indexOf('if (config.saveType === "materialIssue" && form.issueType === "SUPPLEMENT")');
  const to=src.indexOf("const zeroWarnings",from);
  assert.ok(from>=0 && to>from && to<src.indexOf("await saveDocumentDraft(",from));
  const save=Function("config","form","runtime","hasDocumentPermission","receipt","preparedLines","supplementWarning",
    src.slice(from,to)+"return true;");
  const message={value:""};
  const allowed=(issueType,permission)=>save({saveType:"materialIssue"},
    {issueType,supplementReason:"称重",approvedSupplementLimit:"2.45"},{hasPermission:()=>permission},
    (check,type,action)=>{assert.equal(type,"materialIssue");assert.equal(action,"audit");return check();},
    {fail(reason){message.value=reason;}},{formLines:[{}]},extract(documents,"supplementWarning"));
  assert.equal(allowed("SUPPLEMENT",false),false);
  assert.match(message.value,/审核权限/);
  assert.equal(allowed("MANUAL",false),true);
  assert.equal(allowed("SUPPLEMENT",true),true);
});

const resolveIssuePolicy = extract("services/productionApi.ts","resolveIssuePolicy");
const bomForm = "modules/production/bom/BomForm.vue";
test("historical strategies agree with the method and gate task push-down",()=>{
  const task="modules/production/production-task/ProductionTaskForm.vue";
  const display=extract(task,"materialCellText",{resolveIssuePolicy});
  const computed=ui(task).match(/const canPushDown = computed\(\(\) => \(([\s\S]+?)\n\)\);/);
  assert.ok(computed);
  const push=Function("materialLines","resolveIssuePolicy",`
    const saving={}, reading={}, selected={}, issueLines=materialLines, form={billNo:"T",status:"AUDITED",closeStatus:"OPEN",frozenStatus:"NORMAL"},
      props={}, canRead={value:true}, session={}, hasDocumentPermission=()=>true;
    return (${computed[1]});`);
  const lineFromData=extract(bomForm,"lineFromData",{clientUuid,resolveIssuePolicy,text:v=>v??"",decimalText:()=> "1",calculatedUnitQty:()=>"1"});
  for (const strategy of [undefined,null,"ISSUE","COMMON","BACKFLUSH","", "other"]) {
    for (const [method,expected] of [[null,null],[undefined,null],[" 实领 ","ISSUE"],["ISSUE","ISSUE"],["按单领料","ISSUE"],
      ["公用辅料","COMMON"],[" COMMON ","COMMON"],["",""],["   ",""],["倒冲领料",""],["不领料",""],["unknown",""]]) {
      const value=strategy==null ? expected??"ISSUE" : ["ISSUE","COMMON"].includes(strategy) && (expected==null||expected===strategy) ? strategy : "";
      const row={issueStrategy:strategy,issueMethod:method};
      assert.equal(resolveIssuePolicy(strategy,method),value);
      assert.equal(lineFromData(row).issueMethod,value);
      assert.equal(display(row,{key:"issueStrategy"}),value==="COMMON"?"公用辅料":value?"实领":"历史领料方式待确认");
      assert.equal(push({value:[{issueStrategy:"ISSUE"},row]},resolveIssuePolicy),!!value);
      assert.equal(push({value:[row]},resolveIssuePolicy),value==="ISSUE");
    }
  }
});

test("BOM save and diff refuse ambiguous rows before transport, then send only strategy",async()=>{
  const entry="components/BomEntryTable.vue";
  const line={materialCode:"Q",issueMethod:"",childBomCode:"C",childBomId:"id",childBomVersionNo:"3",issueWarehouseCode:"",lineRemark:""};
  const form={baseBomId:"b",lines:[{...line,issueMethod:"ISSUE"},line],productCode:"P",bomCategory:"",remark:""};
  const src=ui(bomForm),start=src.indexOf("const showDiff ="),end=src.indexOf("function markDirty()");
  assert.ok(start>=0 && end>start);
  let callback,timer;
  const sent=[],message={};
  const setup=Function("form","ref","watch","window","props","writing","compareBom",stripTypeScriptTypes(src.slice(start,end))+
    "\nshowDiff.value=true;return {diffMessage,issuePolicyWarning};");
  const state=setup(form,value=>({value}),(_,cb)=>{callback=cb;},{setTimeout:fn=>{timer=fn;}},{dirty:true},{value:false},
    async (_,__,body)=>{sent.push(body); throw new Error("服务端业务提示");});
  const save=extract(bomForm,"save",{form,message,validationAttempt:{value:0},hasError:{},guardedWrite:fn=>fn(()=>false),issuePolicyWarning:state.issuePolicyWarning,
    scaled:()=>1,calculatedUnitQty:()=>"1",saveBom:body=>sent.push(body)});
  await save();
  callback(null,null,()=>{});
  assert.match(message.value,/第 2 行.*实领/);
  assert.equal(state.diffMessage.value,message.value);
  assert.equal(timer,undefined);
  assert.equal(sent.length,0);
  line.issueMethod="COMMON";
  const resetChildVersion=extract(entry,"resetChildVersion",{emit:()=>{}});
  extract(entry,"resetToIssue",{resetChildVersion})(line);
  assert.deepEqual([line.childBomCode,line.childBomId,line.childBomVersionNo],["","",""]);
  await save();
  callback(null,null,()=>{});
  await timer();
  assert.equal(state.diffMessage.value,"服务端业务提示");
  assert.equal(sent.length,2);
  for (const body of sent) {
    assert.equal(body.lines[1].issueStrategy,"ISSUE");
    assert.ok(!("issueMethod" in body.lines[1]));
  }
});

test("welding output keeps decimal strings and requires explicit task creation rights",()=>{
  const valid=extract(documents,"validWeldOutput");
  for(const qty of ["99999999999999.9999","0.0001","2"]) {
    assert.ok(valid("0",qty,"焊损"));
    assert.ok(valid(qty,"0",""));
    const save=extract("services/documentApi.ts","toBackendPayload");
    assert.equal(save("productIn",{lines:[{qty:"0",scrapQty:qty}]}).lines[0].scrapQty,qty);
  }
  for(const args of [["0","0",""],["98","2"," "],["98","0","废"],["0","1e2","废"],["1","-2","废"],["0","1.00001","废"]])
    assert.ok(!valid(...args));
  assert.doesNotMatch(ui(completion),/reworkPendingQty|待判/);
  assert.match(ui("components/EntryTable.vue"),/v-model="line.scrapQty" type="text"/);
  const gate=ui(completion).match(/const canReplenish = computed\(\(\) => ([\s\S]*?)\);/);
  assert.ok(gate);
  const can=Function("props","document","hasDocumentPermission","return "+gate[1]);
  const doc={form:{status:"AUDITED",billNo:"C1"},canRead:{value:true}};
  assert.equal(can({},doc,()=>false),false);
  assert.equal(can({},doc,(_,type,action)=>type==="productionTask" && action==="create"),true);
  doc.canRead.value=false;
  assert.equal(can({},doc,()=>true),false);
});

test("welding form gates, cleanup and async generations", async () => {
  for (const path of [completion, documents, "services/documentApi.ts", "services/productionResponse.ts",
    "components/EntryTable.vue","components/entry-table/useEntryTableColumns.ts","app/documentModel.ts"])
    assert.doesNotMatch(ui(path),/reworkPendingQty|待判/,path);
  const source=ui(completion);
  const a=source.indexOf("const replenishing ="), b=source.indexOf("const sourceSelectorColumns");
  assert.ok(a>=0 && b>a);
  const ref=value=>({value});
  const document={form:{status:"AUDITED",billNo:"C",version:"1",lines:[{lineId:"L",isFinalScrapOutput:true,remainingReplenishQty:"1.0000"}]},
    canRead:ref(true),versionConflict:ref(false),message:ref(""),loadByBillNo:async()=>false};
  let calls=0,resolve;
  const state=Function("PERMISSIONS","document","props","ref","computed","hasDocumentPermission","replenishProductIn","cleanProductionReason",
    stripTypeScriptTypes(source.slice(a,b))+
    "return {canReplenish,openReplenishment,replenish,requestedQty,requestedReason,resetReplenishment,replenishing,replenishMessage,replenishDialog}")(
    PERMISSIONS,document,{hasPermission:()=>true},ref,f=>({get value(){return f()}}),()=>true,()=>{calls++;return new Promise(r=>resolve=r)},s=>s.trim());
  let open=false;
  state.replenishDialog.value={showModal(){open=true},close(){open=false}};
  for(const [key,val] of [["billNo"," "],["frozenStatus","FROZEN"],["closeStatus","CLOSED"]]) {
    const old=document.form[key];document.form[key]=val;assert.equal(state.canReplenish.value,false);document.form[key]=old;
  }
  for (const qty of ["100000000000000","1.12345","1e3"]) {
    state.openReplenishment("L",qty);assert.equal(open,false);
  }
  state.openReplenishment("L","0.0000");assert.equal(open,false);
  state.openReplenishment("L","1.0000");assert.equal(state.requestedQty.value,"1.0000");
  state.requestedReason.value="补产";
  document.form.version=null;
  await state.replenish();assert.match(state.replenishMessage.value,/重新加载/);assert.equal(calls,0);
  document.form.version="1";
  document.form.lines[0].remainingReplenishQty="99999999999999.9998";
  state.requestedQty.value="99999999999999.9999";await state.replenish();assert.equal(calls,0);
  document.form.lines[0].remainingReplenishQty="1.0000";
  state.requestedQty.value="1.0001";await state.replenish();assert.equal(calls,0);
  state.requestedQty.value="1.0000";
  const first=state.replenish();await state.replenish();assert.equal(calls,1);
  resolve({ok:false,message:"冲突",versionConflict:true});await first;
  assert.equal(document.versionConflict.value,true);assert.equal(state.requestedReason.value,"补产");
  const stale=state.replenish();state.resetReplenishment();assert.equal(open,false);
  assert.equal(state.requestedQty.value,"");assert.equal(state.requestedReason.value,"");
  resolve({ok:false,message:"迟到"});await stale;assert.equal(state.replenishMessage.value,"");
  state.openReplenishment("L","1");state.requestedReason.value="补产";
  const failure=state.replenish();resolve({ok:true});await failure;assert.equal(document.message.value,"补产单已生成，请重新加载当前单据，切勿重复提交");
  assert.equal(document.versionConflict.value,true);
  assert.match(source,/watch\(\[\(\) => document.form.billNo, document.stockCountContextRevision, canReplenish\],\s*resetReplenishment, \{ flush: "sync" \}/);
  assert.match(source,/onBeforeUnmount\(resetReplenishment\)/);
  assert.match(source,/openReplenishment\(line.lineId,line.remainingReplenishQty\)/);
});

test("replenishment sends four fields, retries server failures and rotates on conflict",async()=>{
  const {productionAttempt}=await import("../../frontend/src/services/productionRetry.ts");
  const api="services/productionApi.ts", bodies=[];
  const requestJson=extract(api,"requestJson",{productionResponse,productionAttempt,AbortSignal,useSessionStore:()=>({accountSetId:{value:"SCOPE"}}),fetch:async(path,init)=>{
    assert.equal(path,"/api/production/product-ins/C/lines/L/replenish");
    bodies.push(JSON.parse(init.body));
    return Response.json({code:"PRODUCTION_VERSION_CONFLICT"},{status:bodies.length===1?503:409});
  }});
  const send=extract(api,"replenishProductIn",{postJson:extract(api,"postJson",{requestJson})});
  for(let i=0;i<3;i++) assert.equal((await send("C","L","1","1.0000","补产")).versionConflict,i>0);
  assert.deepEqual(Object.keys(bodies[0]).sort(),["expectedVersion","qty","reason","requestId"]);
  assert.deepEqual(bodies[0],bodies[1]);assert.notEqual(bodies[1].requestId,bodies[2].requestId);
});

test("pure scrap survives save and reload, excludes red reversal and shared column pollution",async()=>{
  const build=extract("components/entry-table/useEntryTableColumns.ts","buildDefaultEntryColumns");
  for(const testPrefix of ["product-in","material-issue","sales-order","purchase-order","material-return"])
    assert.equal(build({testPrefix}).filter(c=>c.key.startsWith("scrap")).length,testPrefix==="product-in"?2:0);
  const valid=extract(documents,"validWeldOutput");
  for(const bad of ["\u2060","\u0007","焊损\u202e","字".repeat(1001)])assert.ok(!valid("0","2",bad));
  const blank=extract(documents,"isBlankEntryLine",{entryLineProductCode:()=>"",normalizedQty:()=>0});
  assert.ok(!blank({scrapQty:"1"}));assert.ok(!blank({scrapReason:"损失"}));
  const path="/api/production/product-ins/C";
  const response=await productionResponse(new Response('{"lines":[{"qty":0,"scrapQty":99999999999999.9999,"taskQty":99999999999999.9999,"remainingReplenishQty":99999999999999.9999,"replenishedQty":0}]}',
    {headers:{"Content-Type":"application/json"}}),path);
  const line=response.data.lines[0];
  for (const k of ["taskQty","scrapQty","remainingReplenishQty"]) assert.equal(line[k],"99999999999999.9999");
  assert.equal(line.replenishedQty,"0");
  const gate=ui(documents).match(/const canRedReverse = computed\(\(\) => ([\s\S]*?)\);/);
  const can=Function("config","form","receipt","hasAction","lifecyclePolicy","return "+gate[1]);
  for (const l of [line,{scrapQty:"0"}]) assert.equal(can({saveType:"productIn"},{status:"AUDITED",lines:[l]}, {},()=>true,
    {value:{redReverseAllowed:true}}),l.scrapQty==="0");
  const task="modules/production/production-task/ProductionTaskForm.vue";
  const label=ui(task).match(/const sourceKindLabel = computed\(\(\) => ([\s\S]*?)\);/);
  assert.equal(Function("taskHead","return "+label[1])({sourceKind:"SCRAP_REPLENISH"}),"终废关联补产单");
  const scope={taskHead:{shortOutput:true},lifecycleActionAllowed:()=>true};
  for(const k of ["hasError","pendingLifecycleAction","message","lifecycleReason","voidUsername","voidPassword"])scope[k]={value:"old"};
  extract(task,"openLifecycleAction",scope)("close");
  assert.equal(scope.lifecycleReason.value,"");assert.match(scope.message.value,/短关原因/);
});

test("pure scrap editor restores decimal detail, then prepares a zero-good draft",()=>{
  const src=ui(documents);
  const from=src.indexOf('...(config.saveType === "productIn" ? {',src.indexOf("function fillFromDetail"));
  const end=src.indexOf("lineRemark:",from);
  assert.ok(from>=0 && end>from);
  const config={saveType:"productIn"};
  const restore=Function("config","line","return ({"+src.slice(from,end)+"})");
  const fields=restore(config,{scrapQty:"2.0000",scrapReason:"焊损",replenishedQty:"1.0000",
    remainingReplenishQty:"1.0000",isFinalScrapOutput:true,lineId:"L"});
  assert.equal(fields.remainingReplenishQty,"1.0000");assert.equal(fields.replenishedQty,"1.0000");
  const start=src.indexOf("function prepareEntryLinesForSave("),stop=src.indexOf("\n  }\n}",start);
  assert.ok(start>=0 && stop>start);
  const entryLineProductCode=extract(documents,"entryLineProductCode");
  const deps={config,stockDecimalText:false,form:{},usesStockCountProtocol:false,manufacturing:true,entryLineProductCode,
    isBlankEntryLine:extract(documents,"isBlankEntryLine",{entryLineProductCode,normalizedQty:Number}),
    validWeldOutput:extract(documents,"validWeldOutput"),supportsPlanDeliveryDate:()=>false};
  const prepare=Function(...Object.keys(deps),stripTypeScriptTypes(src.slice(start,stop+4))+
    "\nreturn prepareEntryLinesForSave")(...Object.values(deps));
  const saved=prepare([{...fields,qty:"0",productCode:"R"}]);
  assert.ok(saved.ok);
  const row=saved.documentLines[0];
  assert.deepEqual([row.qty,row.scrapQty,row.scrapReason],["0","2.0000","焊损"]);
});

test("production reason strips edge marks but internal controls remain invalid",()=>{
  const clean=extract("modules/production/productionReason.ts","cleanProductionReason");
  assert.equal(clean("\ufeff\u200b补产\u200d"),"补产");
  for(const c of ["\u2060","\u0007","\u202e"]) assert.match(clean("焊"+c+"损"),/[\p{Cc}\p{Cf}]/u);
  assert.ok(ui(completion).includes(String.raw`/[\p{Cc}\p{Cf}]/u.test(reason)`));
});

test("kit drilldown retains exact task, rejects stale pages and uses opaque key",async()=>{
  const file="modules/production/kit-analysis/KitDemandSourcesDialog.vue";
  const props={source:{groupKey:"a".repeat(64)},taskBillNo:"A",contextKey:"one"};
  let resolve,query;
  const rows={value:[]}, flag=()=>({value:false});
  const load=extract(file,"loadSources",{props,sources:{run:async(load,apply)=>apply(await load(new AbortController().signal))},rows,page:{value:1},pageSize:{value:10},
    loading:flag(),forbidden:flag(),message:flag(),total:flag(),fetchListRows:(_,q)=>{query=q;return new Promise(r=>resolve=r)}});
  const first=load();
  assert.deepEqual(query.columnFilters.taskBillNo,{operator:"等于",value:"A"});
  assert.equal(query.columnFilters.groupKey.value,props.source.groupKey);
  props.taskBillNo="B";
  resolve({ok:true,data:{rows:[1],total:1}});await first;assert.deepEqual(rows.value,[]);
  const current=load();resolve({ok:true,data:{rows:[2],total:1}});await current;assert.deepEqual(rows.value,[2]);
  assert.match(ui(file),/onBeforeUnmount\(\(\) => \{\s*sources\.cancel\(\)/);
});

test("tracking changes reset page and close old sources",()=>{
  let calls=0,closed=0;
  const trackingMode={},kitTask={},query={page:4},page="components/DataListPage.vue";
  const apply=extract(page,"applyProductionFilter",{trackingMode,kitInput:{value:" T "},kitTask,query,cancelExport(){},
    closeKitDemandSources:()=>closed++,reload:()=>calls++});
  for (const mode of ["awaitingIssue","lossMissing","awaitingReplenish","sourceKind","all"]) {
    query.page=4;
    apply(mode);assert.equal(trackingMode.value,mode);assert.equal(query.page,1);
  }
  assert.equal(calls,5);assert.equal(closed,5);assert.equal(kitTask.value,"T");
  assert.match(ui(page),/serial !== reloadSerial/);
  assert.doesNotMatch(ui(page),/\.groupId/);
});

test("production filters reset with the visible query and permission changes prune hidden fields",()=>{
  const file="components/DataListPage.vue";
  const kitTask={value:"X"},kitInput={value:"X"},trackingMode={value:"lossMissing"};
  const props={listKey:"task-track-report"},isKitAnalysisList={value:false},kitAnalysisMode={value:"TASK"};
  const filters=extract(file,"productionFilters",{props,kitTask,trackingMode,isKitAnalysisList,kitAnalysisMode});
  assert.deepEqual(filters(),{lossMissing:{operator:"等于",value:"是"}});
  trackingMode.value="sourceKind";
  assert.equal(filters().sourceKind.value,"SCRAP_REPLENISH");
  isKitAnalysisList.value=true;props.listKey="kit-analysis-list";
  assert.deepEqual(filters(),{taskBillNo:{operator:"等于",value:"X"}});
  kitAnalysisMode.value="PLAN";assert.deepEqual(filters(),{});kitAnalysisMode.value="TASK";
  const query={keyword:"",terms:["丰田"],page:4},reportSort={value:{sortField:"moldNo"}};
  const columnFilters={moldNo:{},billNo:{},sourceScrapCompletionBillNo:{}};
  const seq=[];
  extract(file,"resetProductionColumns",{reportSort,columnFilters,definition:{value:{columns:[{field:"billNo"}]}},
    resetColumns:()=>seq.push("columns"),persistCurrentColumnFilters:()=>seq.push("saved")})();
  assert.deepEqual(seq,["columns","saved"]);assert.deepEqual(reportSort.value,{});assert.deepEqual(columnFilters,{billNo:{}});
  assert.match(ui(file),/watch\(\(\) => JSON.stringify\(\[\s*canReadCurrentList.value[^}]*resetProductionColumns\(\);\s*invalidateListState\(\);\s*void reload\(\)/);
  const noop=()=>{};
  const empty=Function("kitTask","query","kitAnalysisMode","kitOnlyShortage","columnFilters",
    "return (()=>{"+ui(file).split("const kitEmptyState = computed(() => {")[1].split("\n});")[0]+"})()") ;
  assert.match(empty(kitTask,query,kitAnalysisMode,{value:false},{}).title,/无匹配/);
  extract(file,"resetQuery",{query,kitTask,kitInput,trackingMode,reportSort,isKitAnalysisList,committedKeyword:"",
    isOperationLogList:{value:false},selectedProductCategory:{},selectedProductName:{},defaultListStatus:()=>"",
    replaceColumnFilters:noop,closeKitDemandSources:noop,filterDialogOpen:{},activeFilterColumn:{},
    persistCurrentColumnFilters:noop,presetMessage:{}})(false);
  assert.deepEqual([kitTask.value,kitInput.value,trackingMode.value,query.page],["","","all",1]);
  assert.deepEqual(query.terms,[]);assert.deepEqual(filters(),{});assert.match(empty(kitTask,query,kitAnalysisMode,{value:false},{}).title,/暂无执行/);
});

test("task preview clears all output counters and the private source",()=>{
  const file="modules/production/production-task/ProductionTaskForm.vue";
  const fields=["goodQty","scrapQty","processedQty","reportableRemaining","pendingReplenishQty","sourceScrapCompletionBillNo"];
  const taskHead=Object.fromEntries(fields.map(k=>[k,"old"]));
  extract(file,"clearPreview",{taskHead,productInfo:{},materialLines:{}})();
  assert.deepEqual(fields.map(k=>taskHead[k]),["","","","","",undefined]);
  for(const key of ["netUnissued","lossShortage"])
    assert.equal(extract(file,"materialCellText")({issueStrategy:"COMMON"},{key}),"—");
});

test("kit conflicts expose only safe JSON messages",async()=>{
  const file="services/listApi.ts",kitConflictMessage=extract(file,"kitConflictMessage");
  const accountConflict=extract(file,"accountConflict");
  const fallback="列表数据已变化，请重新加载。";
  for(const [type,body,expected=fallback] of [
    ["text/html",'{"message":"拒绝"}'],["application/json","<html>拒绝</html>"],
    ["application/json",'{"message":"<b>拒绝</b>"}'],["application/json",'{"detail":"内部错误"}'],
    ["application/json",'{"message":"编号 A1234567-1234-1234-abcd-123456789abc"}'],
    ["application/problem+json; charset=utf-8",'{"message":" 无主料 "} ',"无主料"]]){
    const fetch=async()=>new Response(body,{status:409,headers:{"Content-Type":type}});
    const result=await extract(file,"fetchListRows",{fetch,kitConflictMessage,accountConflict,buildListSearch:()=>new URLSearchParams()})("kit-analysis-list",{});
    assert.equal(result.status,409);assert.equal(result.message,expected);
  }
});

signIn()
