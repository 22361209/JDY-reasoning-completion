import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {stripTypeScriptTypes} from "node:module";

const text = path => readFileSync(path, "utf8");
const ui = path => text("frontend/src/" + path);
const issue = "modules/production/material-issue/MaterialIssueForm.vue";
const completion = "modules/production/product-in/ProductInForm.vue";
const documents = "modules/documents/useDocumentModule.ts";

function extract(file, name) {
  const source = ui(file);
  const from = source.indexOf("function " + name + "(");
  const to = source.indexOf("\n}", from);
  assert.ok(from >= 0 && to > from, name);
  return Function(stripTypeScriptTypes(source.slice(from, to + 2)) + "\nreturn " + name)();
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
  const server = "backend/src/main/java/com/jdy/erp/system/";
  const rows = text(server+"application/list/StubListSeedRowsProvider.java");
  assert.match(rows,/string_agg\(lot\.heat_lot_no,'、' ORDER BY lot\.first_line\)/);
  assert.match(rows,/l\.heat_lot_no AS "heatLotNo"/);
  assert.match(rows,/c\.mold_no AS "moldNo"/);
  assert.match(text(server+"api/ListStubController.java"),/CsvSafety\.startsFormula\(value\)/);
  const integration = text("backend/src/test/java/com/jdy/erp/ErpTestRebuildTest.java");
  for (const sample of ["0045A、=1+1", "009M", "0045A"]) assert.ok(integration.includes('"'+sample+'"'));
  assert.match(integration,/assertThat\(csv\)\.contains\(.*prefix/);
  assert.match(text(server+"application/list/ListExportColumnProvider.java"),/"heatLotNo","炉批号","moldNo","模具号"/);
});

test("production fields initialize before watchers and expose only manual and controlled issue modes", () => {
  for (const file of [issue, completion, "modules/production/material-return/MaterialReturnForm.vue", "components/EntryTable.vue", "services/productionResponse.ts", "services/tradeJson.ts", "components/DocumentForm.vue", "components/list/useDataListDefinition.ts",
    "app/documentModel.ts", documents, "modules/production/material-return/useMaterialReturnDocument.ts",
    "services/documentApi.ts", "services/productionApi.ts"]) {
    const source = ui(file);
    assert.doesNotMatch(source,/backflush|倒冲/i,file);
    const script = file.endsWith(".vue") ? source.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)?.[1] : source;
    assert.ok(script,file);
    checkOrder(script,file);
  }
  assert.match(ui(issue),/value="SUPPLEMENT">超额称重补料/);
  assert.match(ui(issue),/v-model="line.heatLotNo" type="text"/);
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
});

import {createRequire} from "node:module";
import {productionResponse} from "../../frontend/src/services/productionResponse.ts";
import {parseTradeJson} from "../../frontend/src/services/tradeJson.ts";

const ts = createRequire(import.meta.url)("typescript");
function checkOrder(script,file) {
  // Parse the complete setup body. Comments, literals and nested callbacks aren't declarations.
  const tree=ts.createSourceFile("setup.ts",script,ts.ScriptTarget.Latest,true);
  assert.deepEqual(tree.parseDiagnostics.map(d=>d.messageText),[],file);
  function check(statements) {
    let watched=false;
    function visit(node) {
      if (ts.isFunctionLike(node)) return;
      if (ts.isCallExpression(node) && /^(?:watch|watchEffect)$/.test(node.expression.getText())) watched=true;
      ts.forEachChild(node,visit);
    }
    for (const statement of statements) {
      if (ts.isVariableStatement(statement)) {
        for (const d of statement.declarationList.declarations) {
          assert.ok(!watched,file+" late "+d.name.getText());
          visit(d);
        }
      } else visit(statement);
      if (ts.isFunctionDeclaration(statement) && statement.name?.text==="useDocumentModule") check(statement.body.statements);
    }
  }
  check(tree.statements);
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
  write(line,false,false,{target:{value:"12"}});assert.equal(line.qty,12);
});

test("task lookup accepts only latest request, resets on new and denies unauthorized supplement",async()=>{
  const pending=[],writes=[],taskNumber={value:"A"},fetchingTask={value:false};
  const source=ui(issue),start=source.indexOf("function resetTaskLoad"),end=source.indexOf("function noop()",start);
  assert.ok(start>0&&end>start);
  const make=Function("taskNumber","fetchingTask","fetchMaterialIssuePreviewFromTask","applyMaterialIssuePreview",stripTypeScriptTypes(
    "let loadTaskSeq=0;const loadingNumber={},canSupplement={value:false},wrapperActive=true,props={},sourceContextRevision={value:1},document={form:{},canEdit:{value:true},startNew(){}};\n"+
    source.slice(start,end))+"\nreturn {loadTask,startNew,changeIssueType,document};");
  const api=make(taskNumber,fetchingTask,()=>new Promise(resolve=>pending.push(resolve)),v=>writes.push(v));
  const a=api.loadTask();taskNumber.value="B";const b=api.loadTask();
  pending[0]({ok:true,data:"A"});await a;assert.ok(fetchingTask.value);
  pending[1]({ok:true,data:"B"});await b;assert.deepEqual(writes,["B"]);
  const c=api.loadTask();api.startNew();assert.equal(taskNumber.value,"");taskNumber.value="B";
  pending[2]({ok:true,data:"old B"});await c;assert.deepEqual(writes,["B"]);assert.equal(fetchingTask.value,false);
  api.changeIssueType({target:{value:"SUPPLEMENT"}});assert.equal(api.document.form.issueType,undefined);
  assert.equal(source.match(/:disabled="!canSupplement"/g).length,3);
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
