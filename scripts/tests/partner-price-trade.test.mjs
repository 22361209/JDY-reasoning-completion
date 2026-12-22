import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";

const ts = createRequire(new URL("../../frontend/package.json", import.meta.url))("typescript");
function load(name, imports = {}) {
  const text = readFileSync(new URL("../../frontend/src/app/" + name + ".ts", import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(text, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS }
  });
  const exports = {};
  Function("exports", "require", outputText)(exports, key => imports[key]);
  return exports;
}
const math = load("tradeMath");
test("six-place price and HALF_UP for both tax bases", () => {
  assert.deepEqual(math.tradeAmounts("3","1.234567","13"), {
    amount:"3.70", taxAmount:"0.48", priceTaxTotal:"4.18", taxInclusiveUnitPrice:"1.395061"
  });
  assert.equal(math.tradeAmounts("1","1.005","0").amount,"1.01");
  assert.equal(math.tradeAmounts("1","1.13","13",true).amount,"1.00");
  assert.equal(math.adjustedPrice("999999999999.123455","0.000001","+"),"999999999999.123456");
  for (const rate of ["0","-1","1e-2","1.1234567","",null]) assert.equal(math.validRate(rate),false);
});
test("FX net and gross reconcile in cents including zero rows", () => {
  const cent = math.tradeAmounts(1,"0.01",0);
  const result = math.allocateFx([cent,cent,cent,math.tradeAmounts(1,0,0)],"7.4");
  assert.equal(result.header.amount,"0.22");
  assert.deepEqual(result.lines.map(l=>l.amount),["0.07","0.07","0.08","0.00"]);
  const small = math.allocateFx(Array(8).fill(cent),"0.5");
  assert.equal(math.sumMoney(small.lines.map(l=>l.amount)),"0.04");
});
test("clipboard keeps null and explicit zero distinct and rejects malformed amounts", () => {
  const {parseEntryClipboard} = load("entryPaste");
  const parse = (value,defaultUnitPrice) => parseEntryClipboard("P\tW\t1\t"+value,
    {products:[],warehouses:[]},{fallbackWarehouseCode:"",defaultUnitPrice}).lines[0];
  for (const fallback of [72,86]) {
    assert.equal(parse("",fallback).unitPrice,null);
    assert.equal(parse("0",fallback).unitPrice,"0");
    assert.equal(parse("0",fallback).priceSource,"MANUAL");
    assert.equal(parse("1.234567",fallback).unitPrice,"1.234567");
    for (const v of ["-1","NaN","2e3","0.0000001"]) assert.throws(()=>parse(v,fallback),/单价/);
  }
});
test("display preference is isolated across accounts, logins and document types", () => {
  const {preferenceKey:key}=load("displayMode");
  assert.equal(new Set([key("a","b","c"),key("a","b","d"),key("a","c","c"),key("b","b","c"),
    key("a:b","c","d"),key("a","b:c","d")]).size,6);
});
test("late resolve cannot overwrite manual, changed or removed lines", async () => {
  let finish;
  const session = { accountSetId:{value:"A"},masterDataSessionKey:{value:"login"},
    permissionCodes:{value:[]},hasPermission:()=>true };
  const trade=load("trade", {
    "../stores/session":{useSessionStore:()=>session},
    "../services/partnerMaterialPriceApi":{partnerMaterialPriceApi:()=>()=>new Promise(done=>{finish=done;})}
  });
  for (const change of ["manual","partyId","currency","productId","account","remove","serial"]) {
    session.accountSetId.value="A";
    const line={lineId:"1",productId:"P",productCode:"001"};
    const form={tradeType:"salesOrder",partyId:"C",currency:"USD",lines:[line]};
    const pending=trade.lookup(form,line);
    if (change==="manual") { line.unitPrice="5"; trade.manual(line); }
    else if (change==="remove") form.lines=[];
    else if (change==="account") session.accountSetId.value="B";
    else if (change==="productId") line.productId="Q";
    else if (change==="serial") trade.invalidate(line);
    else form[change]="changed";
    finish({status:"UNIQUE",candidates:[{unitPrice:"99",mappingId:"old"}]});
    await pending;
    assert.equal(line.unitPrice,change==="manual"?"5":null,change);
    assert.equal(line.partnerMappingId,null);
  }
});
