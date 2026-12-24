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
  for (const reason of ["", "　\u200b", "a\u0001b", "钢".repeat(1001)]) assert.ok(validate(1, reason, "2.45"));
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
  assert.match(integration,/assertThat\(csv\)\.contains\(value\)/);
});

test("production fields initialize before watchers and expose only manual and controlled issue modes", () => {
  for (const file of [issue, completion, "components/DocumentForm.vue", "components/list/useDataListDefinition.ts",
    "app/documentModel.ts", documents, "modules/production/material-return/useMaterialReturnDocument.ts",
    "services/documentApi.ts", "services/productionApi.ts"]) {
    const source = ui(file);
    assert.doesNotMatch(source,/backflush|倒冲/i,file);
    const script = file.endsWith(".vue") ? source.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)?.[1] : source;
    assert.ok(script,file);
    const first = script.match(/^( *)watch(?:Effect)?\(/m);
    if (first) {
      const block = script.slice(first.index).split(/^}/m)[0];
      assert.doesNotMatch(block, new RegExp("^"+first[1]+"(?:const|let) ","m"),file);
    }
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
