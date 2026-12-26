import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync,readdirSync} from "node:fs";
import {summarizeDiff} from "../../frontend/src/modules/production/bom/bomQuery.ts";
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

test("half quantum, raw thirds and five-digit percent limit", () => {
  assert.equal(unitQuantity("1","20000"),"0.0001");
  assert.equal(unitQuantity("1","20001"),"0.0000");
  const show = lossRate => lossUsage({materialQty:"1",productQty:"3",fixedLossQty:"0",lossRate});
  assert.equal(show("200"),"1.0000");
  assert.equal(show("99999.9999"),"333.6667");
  assert.equal(show("100000"),"—");
  const row = {materialCode:"Q",unitUsageText:"0.3333"};
  assert.equal(summarizeDiff({headerDiffs:[],lineDiffs:[{type:"MODIFIED",before:row,after:row}]})[0][1],"精确单位用量");
});

const read = file => readFileSync(file,"utf8")
  .replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|<!--[^]*?-->/g," ");
function section(text,marker) {
  const index = text.indexOf(marker);
  assert.ok(index >= 0,"missing source anchor: "+marker);
  return text.slice(index);
}
const arithmetic = /\.\s*(?:divide|divideToIntegralValue|doubleValue|floatValue|round|setScale)\s*\(|\bMathContext\b|RoundingMode\./;
const sql = /\b(?:loss_rate|unit_qty|material_qty|product_qty|fixed_loss_qty|qty_numerator|qty_denominator)\b[^;,]{0,120}?[*/]|[*/][^;,]{0,120}?\b(?:loss_rate|unit_qty|material_qty|product_qty|fixed_loss_qty|qty_numerator|qty_denominator)\b/i;
test("BOM consumers cannot implement their own rounding or SQL explosion", () => {
  const root = "backend/src/main/java/com/bld/erp/";
  const dir = root+"production/";
  const consumers = new Set(["BomDiffService","BomImportService","BomQueryService","ProductionKitQuery","ProductionTaskAppService"]);
  for (const file of readdirSync(dir,{recursive:true}).filter(f => f.endsWith(".java"))) {
    const name = file.split("/").pop().replace(/\.java$/,"");
    if (name === "BomQuantityPolicy") continue;
    let source = read(dir+file);
    if (consumers.delete(name)) assert.match(source,/BomQuantityPolicy/,name);
    // Existing non-BOM money rounding and frozen net-issue execution limits only.
    if (name === "MaterialReturnAppService") source = source.replace("qty.multiply(price).setScale(2,RoundingMode.HALF_UP)","");
    if (name === "ProductionMaterialQuantityService") {
      for (const op of ["required.multiply(completed).divide(taskQty, 4, RoundingMode.CEILING)",
        "material.issued().multiply(state.qty()).divide(material.required(), 4, RoundingMode.FLOOR)",
        "available.subtract(state.completed()).max(BigDecimal.ZERO).setScale(4, RoundingMode.FLOOR)"])
        source = source.replace(op,"");
    }
    assert.doesNotMatch(source,arithmetic,name);
    assert.doesNotMatch(source,sql,name);
  }
  assert.equal(consumers.size,0);
  const provider = read(root+"system/application/list/StubListSeedRowsProvider.java");
  const kit = section(provider,"private ListSqlQuery.Source kitAnalysisRows()").split("}")[0];
  assert.match(kit,/source\(ProductionKitQuery\.LIST_SQL, ProductionKitQuery\.listPayload\(jdbcTemplate\)\)/);
  assert.doesNotMatch(kit,sql);
  assert.doesNotMatch(kit,arithmetic);
  assert.doesNotMatch(provider,/ProductionKitQuery\.sql\(/);
  for (const col of ["fixed_loss_qty","qty_numerator","qty_denominator"])
    assert.match('s."'+col+'"\n * x',sql);
});

test("UI uses raw numbers through the final display boundary", () => {
  const dir = "frontend/src/modules/production/bom/";
  const decimal = read(dir+"bomDecimal.ts");
  assert.doesNotMatch(section(decimal,"export function lossUsage"),/unitQuantity\(/);
  for (const path of [dir+"BomForm.vue",dir+"BomQueryPage.vue",dir+"bomQuery.ts","frontend/src/components/BomEntryTable.vue",dir+"bomDecimal.ts"]) {
    let source = read(path);
    if (path.endsWith(".vue")) {
      const script = section(source,"<script").split("</script>")[0];
      const bindings = source.match(/(?:v-bind:|:)[\w-]+="[^"]*"|\{\{[^}]*\}\}/g) ?? [];
      source = script+"\n"+bindings.map(binding => binding.replace(/^[^=]+="(.*)"$/s,"$1")).join("\n");
    }
    // Only the final formatting function may divide. Scan both exports and helpers preceding it.
    if (path.endsWith("bomDecimal.ts")) {
      const display = section(source,"function display(").split("\n}")[0];
      source = source.replace(display,"");
    }
    const expressions = Array.from(source.matchAll(/\$\{([^}]+)\}/g), m => m[1]);
    const code = (source+"\n"+expressions.join("\n")).replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\x60[^\x60]*\x60/g,"0");
    assert.doesNotMatch(code,/[\w)\]]\s*\/\s*[\w(]|\.toFixed\(|Math\.round/,path);
  }
});

import {emptyCard,resetNewCard,access,convert,fields,geometry,suggested,kg} from "../../frontend/src/modules/master-data/costing/model.ts";
test("F107 preserves decimal prices and limits BOM references to valid loss-free kg rows", () => {
  const draft=emptyCard();
  Object.assign(draft.g,{gradeId:"old",innerMm:"18",lengthMm:"100"});
  draft.p.operations.push({name:"切管",mode:"PIECE",rate:"2"});
  Object.assign(draft,{inner:true,w:{netWeightKg:"1"},q:{status:"OK"},offers:[{}],repair:true});
  resetNewCard(draft); // Refresh after discarding a new card with no persisted result.
  draft.g.od="22";
  assert.deepEqual(draft,{...emptyCard(),g:{shape:"ROUND_TUBE",sheetMode:"A",od:"22"}});
  assert.equal(convert("4250.1234567",true),"");
  assert.equal(convert("4250",true),"4.2500");
  assert.equal(convert("99999999999999.999999",true),"99999999999.999999999");
  assert.equal(convert("99999999999.999999999",false),"99999999999999.999999");
  assert.equal(convert("1e6",false),"");
  assert.equal(kg("0.123456500"),"0.123457");
  const row={unit:"kg",fixedLossQty:"0",lossRate:0,productQty:"10"};
  assert.equal(suggested("0.123455000",row),"1.2346");
  for(const override of [{lossRate:1},{unit:"件"},{fixedLossQty:"0.1"},{productQty:"0"}])
    assert.equal(suggested("1",{...row,...override}),"");
  assert.deepEqual(access(k=>k==="master.data.manage"),{read:true,prices:false,geometry:true,manage:false});
  assert.deepEqual(access(k=>k.endsWith(".read")),{read:true,prices:true,geometry:false,manage:false});
  assert.deepEqual(access(()=>false),{read:false,prices:false,geometry:false,manage:false});
  const sheet={shape:"SHEET_STAMPING",sheetMode:"A",lengthMm:"5",pitchMm:"9",lossPct:"2"};
  assert.deepEqual(geometry(sheet,false),{shape:sheet.shape,sheetMode:"A",lengthMm:"5"});
  assert.equal(fields({...sheet,sheetMode:"B"},false).includes("pitchMm"),true);
  assert.equal(fields({shape:"ROUND_TUBE"},true).includes("t"),false);
  assert.equal(fields({shape:"RECT_TUBE"},false).includes("heightMm"),true);
  assert.deepEqual(fields({shape:"MANUAL_FALLBACK"},false),["lockedKg","netKg"]);
});
