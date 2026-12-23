import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {unitQuantity, lossUsage} from "../../frontend/src/modules/production/bom/bomDecimal.ts";

test("BOM display only rounds the complete fraction", () => {
  for (const [materialQty, productQty, lossRate, fixedLossQty, expected] of [
    ["1","3","0","0","0.3333"], ["2","6","0","0","0.3333"],
    ["1","3","50","0","0.5000"], ["1","3","50","10","10.5000"],
    ["0.3333","1","50","0","0.5000"], ["0.3333","1","200","0","0.9999"],
    ["3","3","0","0","1.0000"], ["751","1","0","0","751.0000"],
    ["1","1","0.004","0","1.0000"], ["10000","1","0.004","0","10000.4000"],
    ["1","0","0","0","—"], ["1","1","-1","0","—"], ["1","1","0","-1","—"]
  ]) assert.equal(lossUsage({materialQty, productQty, lossRate, fixedLossQty}),expected);
  assert.equal(unitQuantity(".3755","1"),"0.3755");
  assert.equal(unitQuantity("0.0001","3"),"0.0000");
});

test("BOM consumers cannot implement their own rounding or SQL explosion", () => {
  const root = "backend/src/main/java/com/jdy/erp/";
  const read = file => readFileSync(file,"utf8");
  for (const name of ["BomDiffService","BomImportService","BomQueryService","ProductionKitQuery","ProductionTaskAppService"]) {
    const source = read(root+"production/application/"+name+".java");
    assert.match(source,/BomQuantityPolicy/,name);
    assert.doesNotMatch(source,/\.\s*(?:divide|setScale)\s*\(|RoundingMode\./,name);
    assert.doesNotMatch(source,/(?:loss_rate|unit_qty|material_qty|product_qty)[^;"]{0,90}[*/]|[*/][^;"]{0,90}(?:loss_rate|unit_qty|material_qty|product_qty)/i,name);
  }
  const provider = read(root+"system/application/list/StubListSeedRowsProvider.java");
  assert.match(provider,/source\(ProductionKitQuery\.LIST_SQL, ProductionKitQuery\.listPayload\(jdbcTemplate\)\)/);
  assert.doesNotMatch(provider,/ProductionKitQuery\.sql\(/);
  const kit = provider.slice(provider.indexOf("private ListSqlQuery.Source kitAnalysisRows()")).split("}")[0];
  assert.doesNotMatch(kit,/loss_rate|unit_qty|material_qty|setScale|divide/);
  const ui = read("frontend/src/modules/production/bom/bomDecimal.ts");
  // The only divisions allowed are final HALF_UP and formatting inside display().
  assert.doesNotMatch(ui.slice(ui.indexOf("export function unitQuantity")),/\s\/\s|\.toFixed\(|Math\.round/);
  assert.doesNotMatch(ui.slice(ui.indexOf("export function lossUsage")),/unitQuantity\(/);
});
