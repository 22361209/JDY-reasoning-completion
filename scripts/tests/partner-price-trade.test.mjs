import { outputFixture, signIn } from "./output-fixture.mjs"
import { PERMISSIONS } from "../../frontend/src/shared/standards/permissions/permissionCatalog.generated.ts"
import assert from "node:assert/strict";
import test from "node:test";
import * as displayMode from "../../frontend/src/app/displayMode.ts";
import { stripTypeScriptTypes } from "node:module";
import { readFileSync } from "node:fs";

const read = path => readFileSync(new URL("../../frontend/src/"+path,import.meta.url),"utf8");
function load(name,imports={}) {
  const source=stripTypeScriptTypes(read("app/"+name+".ts"));
  const names=Array.from(source.matchAll(/^export (?:async )?(?:function|const) (\w+)/gm),m=>m[1]);
  const code=source.replace(/^import (\{[^}]*\}) from "([^"]+)";?/gm,'const $1 = modules["$2"] ?? {};').replace(/^export /gm,"");
  return Function("modules",code+"\nreturn {"+names.join(",")+"}")({"../shared/standards/permissions/permissionCatalog.generated.ts":{PERMISSIONS},vue:{toRaw:value=>value},
    "../components/ui/useAppFeedback.ts":{appFeedback:{confirm:async ({message})=>window.confirm(message)}},
    "./displayMode":displayMode,"../../app/displayMode":displayMode,...imports});
}
const math = load("tradeMath");
test("six-place price and HALF_UP for both tax bases", () => {
  const bar = read("components/TradeBar.vue");
  const calc = bar.slice(bar.indexOf("const base="),bar.indexOf("async function change("));
  const line = {qty:1,unitPrice:"10",taxRate:13,amount:"10.00",priceTaxTotal:"11.30",sourceOrderNo:"OUT"};
  const form = {billNo:"RETURN",lines:[line],exchangeRate:"1"};
  const evaluate = Function("props","computed","allocateFx","tradeAmounts",stripTypeScriptTypes(calc)+"return base")(
    {form,editable:true},fn=>fn,math.allocateFx,math.tradeAmounts);
  assert.equal(evaluate().amount,"10.00");
  line.qty=5;
  assert.equal(evaluate().priceTaxTotal,"56.50");
  form.exchangeRate="7.2";
  assert.deepEqual([evaluate().amount,evaluate().taxAmount,evaluate().priceTaxTotal],["360.00","46.80","406.80"]);
  assert.match(read("components/EntryTable.vue"), /TradeBar summary :form="tradeForm" :editable="isDraft"/);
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
test("clipboard keeps null and explicit zero distinct and rejects malformed amounts", async () => {
  const {masterSearch,cancelSearch}=load("../modules/entry/useMasterTypeahead");
  const owner={};
  let complete;
  const slow=masterSearch(owner,signal=>new Promise(resolve=>{complete=()=>resolve(signal.aborted?"obsolete":"wrong");}));
  await new Promise(resolve=>setTimeout(resolve,150));
  const next=masterSearch(owner,async()=>"current");
  complete();
  assert.equal(await slow,undefined);
  assert.equal(await next,"current");
  const cancelled=masterSearch(owner,async()=>"unexpected");
  cancelSearch(owner);
  assert.equal(await cancelled,undefined);
  const parser=load("entryPaste");
  assert.deepEqual(parser.clipboardRows("\t00145\t\n"),[["","00145",""]]);
  assert.deepEqual(parser.clipboardRows('"a,b","x""y",'),[["a,b",'x"y',""]]);
  const [two]=parser.pasteColumns("00145\t1,200.5件");
  assert.equal(two.rawCode,"00145");
  assert.equal(two.rawWarehouse,"");
  assert.equal(parser.pasteDecimal(two.quantity,"件"),"1200.5");
  assert.equal(parser.pasteDecimal("1,2,3"),"");
  assert.equal(parser.pasteDecimal("1箱","件"),"");
  assert.equal(parser.pasteColumns("00145\tCK-001\t3")[0].rawWarehouse,"CK-001");
  const [csv]=parser.pasteColumns('数量,物料编码,单价\n"1,200.5",00145,999999999999.999999');
  const paste=load("../modules/entry/useEntryPaste",{"../../app/entryPaste":parser});
  const a={productId:"a",unit:"件"},b={productId:"b",unit:"件"};
  const result={status:"CANDIDATES",candidates:[a,b]};
  assert.equal(paste.previewRow(csv,result).item,undefined);
  assert.equal(paste.previewRow(csv,result,b).price,"999999999999.999999");
  assert.equal(paste.previewRow(csv,result,b).qty,"1200.5");
  assert(paste.exceptional({result,error:""}));
  assert(!paste.exceptional({result:{status:"UNIQUE"},error:""}));
  const history=paste.oneStep();
  let calls=0;
  history.record(()=>calls++);
  history.undo();history.undo();history.record(()=>calls++);history.clear();history.undo();
  assert.equal(calls,1);
  const {gridMove,shortcut,fieldError,canSubmit}=load("../modules/entry/useEntryKeyboard");
  const step=(key,r,c,shift=false,menu=false)=>gridMove(key,shift,[2,2],r,c,true,true,menu);
  assert.deepEqual(step("Enter",0,0),{row:0,col:1});
  assert.deepEqual(step("Enter",1,0,true),{row:0,col:1});
  assert(step("Enter",1,1).insert);
  assert.deepEqual(step("ArrowDown",0,1),{row:1,col:1});
  assert.deepEqual(step("ArrowUp",1,0),{row:0,col:0});
  assert.equal(step("Enter",0,0,false,true),undefined);
  assert(canSubmit(true,false,false,false));
  for(const flags of [[false,false,false,false],[true,true,false,false],[true,false,true,false],[true,false,false,true]]) assert(!canSubmit(...flags));
  assert.equal(shortcut("s",true,false,false,true),"save");
  assert.equal(shortcut("T",true,true,false,false),undefined);
  assert.equal(shortcut("z",true,false,false,true),undefined);
  assert.deepEqual(fieldError("第 2 行数量无效"),{rowKey:"2",field:"qty",message:"第 2 行数量无效"});
  const {verticalTarget,nativeArrow}=load("../modules/entry/useEntryKeyboard");
  assert.equal(verticalTarget([[0,2],[1],[1,2]],0,2,1,c=>c),2);
  assert.equal(verticalTarget([[0,2],[0],[1,2]],2,1,-1,c=>c),undefined);
  for(const key of ["ArrowUp","ArrowDown"])assert(nativeArrow("SELECT",key));
  assert(!nativeArrow("INPUT","ArrowUp"));
  assert.equal(fieldError("请选择币种").field,"currency");
  assert.equal(fieldError("第 2 行报废仓不能为空").field,"warehouse");
  const {bomPasteError}=load("../modules/production/bom/bomDecimal");
  assert(bomPasteError("X"," X ","1"));
  assert(bomPasteError("Y","X","1.00001"));
  assert.equal(bomPasteError("Y","X","99999999999999.9999"),"");
  const resolved={status:"UNIQUE",candidates:[b]};
  assert.equal(parser.pasteColumns("物料名称\t数量\n00145\t2")[0].rawCode,"00145");
  for(const quantity of ["1.00001","100000000000000","999999999999.999999"])
    assert(paste.previewRow({...csv,quantity},resolved).error);
  assert(paste.previewRow({...csv,price:"1000000000000"},resolved).error);
  assert(!paste.pasteRowsVisible([{style:{display:""}},{style:{display:"none"}}]));
  const host=read("modules/entry/EntryTools.vue");
  const keyboard=read("components/EntryTable.vue");
  assert.match(keyboard,/<PartnerMaterialInput[^>]*@paste="handleEntryPaste/);
  assert.match(keyboard,/props.tradeForm \? businessMode.value : "BOTH"/);
  assert.match(host,/!config.partnerId && config.partyCode/);
  assert.match(host,/match\?\.code===code/);
  assert.equal(parser.pasteColumns("物料编码\t物料名称\t数量\n\t00145\t2")[0].rawCode,"");
  const api=load("../services/purchasePlanningApi");
  const body=api.manualRequisitionBody({requestId:"req",billNo:"",documentId:"D",
    lines:[{id:"x",priceSource:"MANUAL",productCode:"A",qty:"3",unitPrice:"12.000001",unknown:true}]});
  assert.deepEqual(Object.keys(body.lines[0]).sort(),["productCode","qty","unitPrice"]);
  assert.equal(body.lines[0].unitPrice,"12.000001");
  assert(!("documentId" in body));
  const req=read("modules/purchase/purchase-requisition/PurchaseRequisitionForm.vue");
  const adapter=req.slice(req.indexOf("useEntryGrid({"));
  assert.match(adapter,/mode:\(\)=>"BOTH"/);
  assert.doesNotMatch(adapter,/partnerId:|partyCode:/);
  const validate=Function("manual","return "+adapter.match(/validate:(.*),\n/)[1])({value:false});
  assert(validate("A","3","0"));assert.equal(validate("A","3",""),"");
  for(const [type,limit] of [["purchaseRequisition",12],["otherStockIn",14],["other-stock-in",14],["stockTransfer",14],["stockCount",14],["materialIssue",14]]){
    const max="9".repeat(limit)+".9999";
    assert(paste.validBatchQuantity(max,type));
    assert.equal(paste.previewRow({...csv,quantity:max},resolved,undefined,{documentType:type}).qty,max);
    for(const bad of ["1"+max,"1.00001"]){
      assert(!paste.validBatchQuantity(bad,type));
      assert(paste.previewRow({...csv,quantity:bad},resolved,undefined,{documentType:type}).error);
    }
  }
  const bom=read("modules/production/bom/BomForm.vue");
  const verifier=Function("fetchProductCandidates","fetchMasterCandidates",
    "return {"+bom.slice(bom.indexOf("async verify(code"),bom.indexOf("validate:(code,qty)"))+"}");
  let attempts=0;
  const source=verifier(async()=>{attempts++;return {ok:false}},async()=>({ok:true,data:{total:0,rows:[]}}));
  const signal=new AbortController().signal;
  await assert.rejects(paste.verifyPasteCodes(["A","B"],signal,source.verify),/子件查询失败/);
  assert.equal(attempts,1);
  assert.equal(await source.warehouse("BAD",signal),false);
  assert.match(host,/rawWarehouse \|\| item\?\.defaultWarehouseCode/);
  assert.match(host,/warehouseStatus:invalid\?"WAREHOUSE_UNRESOLVED"/);
  const runKey=Function("props","tabs","shortcut","canSubmit","document","active","saveCommand","grid","validateDate",
    stripTypeScriptTypes(host.slice(host.indexOf("function hotkey("),host.indexOf('provide("entry-validation"')))+"return hotkey");
  let prevented=0,clicked=0;
  const save={disabled:false};
  const hotkey=runKey({tab:{id:1,documentType:"purchaseOrder"}},{activeTab:{value:{id:1}}},shortcut,canSubmit,
    {querySelector:()=>null},()=>true,()=>{clicked++;return true},{grid:{editable:()=>!save.disabled}},()=>true);
  const event={key:"s",ctrlKey:true,preventDefault:()=>prevented++};
  save.disabled=true;hotkey(event);assert.equal(prevented,0);
  save.disabled=false;hotkey(event);assert.equal(prevented,1);assert.equal(clicked,1);
  assert.match(host,/手工价写入/);
  assert.match(host,/keyCode===229/);
  assert.doesNotMatch(host,/new MutationObserver|entry-undo/);
  const module = read("modules/documents/useDocumentModule.ts");
  const remove = module.slice(module.indexOf("function removeLine("),module.indexOf("function handleLineDragStart("));
  const locked = read("modules/production/material-return/useMaterialReturnDocument.ts");
  assert.match(locked,/sourceLockedLines: true/);
  const persistent = read("components/StandardDocument.vue").match(/const persistent = computed\(\(\) => \/(.+?)\/\.test/);
  const detailFailure = new RegExp(persistent[1]);
  for (const text of ["详情加载失败，已保留当前内容", "操作已完成，但详情刷新失败。", "单据详情刷新失败", "详情读取失败", "单据已保存，但加载完整详情失败。"])
    assert(detailFailure.test(text), text);
  assert(!detailFailure.test("草稿已保存"));
  const removeFirst = Function("form","config","canEdit","isFixedStockCountSource","invalidateLineTargets","markDocumentDirty","receipt",
    stripTypeScriptTypes(remove)+"removeLine(0)");
  for (const identity of [{},{billNo:"SCTL1"},{documentId:"ret1"},{id:"ret1"}]) {
    const form={...identity,lines:[{productCode:"A"},{productCode:"B"}]};
    const failures=[];
    const drop=()=>removeFirst(form,{documentType:"materialReturn",sourceLockedLines:true,initialForm:{lines:[]}},
      {value:true},{value:false},()=>{},()=>{},{fail:reason=>failures.push(reason)});
    drop();
    assert.equal(form.lines.length,1);
    drop();
    if (Object.keys(identity).length) {
      drop();
      assert.deepEqual(form.lines,[{productCode:"B"}]);
      assert.deepEqual(failures,Array(2).fill("已保存退料单至少保留一行来源明细。"));
    } else {
      assert.equal(form.lines.length,0);
      assert.deepEqual(failures,[]);
    }
  }
  const emptyStart={lines:[{}]};
  removeFirst(emptyStart,{initialForm:{lines:[]}},{value:true},{value:false},()=>{},()=>{},{});
  assert.equal(emptyStart.lines.length,0);
  assert.match(host,/source\.focus\(\)/);
  assert.match(read("modules/documents/useDocumentModule.ts"), /receipt\.fail\(preparedLines.message\)/);
  assert.match(read("components/EntryTable.vue"), /reset && table.value\?\.activeCount.*clearFilters/);
  assert.match(read("modules/production/production-plan/ProductionPlanForm.vue"), /filtered\(\)\) return;\s*entryLines.value.push/);
  const reload = read("modules/documents/useDocumentModule.ts").split("async function loadByBillNo")[1].split("async function refreshStock")[0];
  assert.match(reload, /!tracksFulfillment.*form.lines = \[\]/);
  assert(reload.includes("receipt.refresh") && reload.includes("needsDetail.value = true"));
  assert.match(host,/provide\("entry-validation"[\s\S]*nextTick\(\(\) => firstInvalid\(message\)\)/);
  const reveal=Function("nextTick","focus","active",stripTypeScriptTypes(host.slice(host.indexOf("function reveal("),host.indexOf("function firstInvalid(")))+"return reveal");
  const sequence=[];
  reveal(fn=>fn(),()=>sequence.push("focus"),()=>true)({getClientRects:()=>[],isConnected:true,closest:()=>({querySelector:()=>({click:()=>sequence.push("expand")})})});
  assert.deepEqual(sequence,["expand","focus"]);
  const edit=Function("history","undoable","marked","clearError","let revision=0;"+stripTypeScriptTypes(host.slice(host.indexOf("function edited("),host.indexOf("function clearError(")))+"return edited");
  const dirtyInput={closest:()=>true};
  history.record(()=>calls++);
  edit(history,{value:true},{},()=>assert.fail())({target:dirtyInput});history.undo();
  assert.equal(calls,1);
  assert.match(host,/loading \|\| conflict \|\| !dirty\) clear\(\)/);
  assert.match(host,/if\(dialog.value\?\.open \|\| controller\) close\(\)/);
  const backend=name=>read("../../backend/src/main/java/com/bld/erp/shared/application/"+name+".java");
  const allowed=new Set([...backend("NumberingService").matchAll(/new NumberingRule\("(\w+)"/g)].map(m=>m[1]));
  assert.match(backend("WorkspaceAssistQueryService"),/NumberingService\.workspaceRules\(\)/);
  for(const excluded of ["bom","purchasePlan"])allowed.delete(excluded);
  const outsourcing=read("modules/outsourcing/OutsourcingDocumentForm.vue");
  const resolve=Function("props","documentType","return "+outsourcing.match(/paste:index=>\(\{documentType:([^,]+),/)[1]);
  for(const [,kind,type] of outsourcing.matchAll(/case "(\w+)": return "(outsourcing\w+)"/g)){
    const actual=resolve({kind},{value:type});
    assert(allowed.has(actual),actual);
    if(kind==="receipt")assert.equal(actual,"outsourcingReceipt");
  }
  for(const type of ["purchaseOrder","deliveryNotice","salesOrder","salesQuote","purchaseIn","purchaseReturn","salesOut","salesReturn","otherStockIn","otherStockOut","stockCount","stockCountGain","stockCountLoss","stockTransfer","materialIssue","materialReturn","productIn","purchaseRequisition","productionPlan","materialScrap"])assert(allowed.has(type),type);
  assert.doesNotMatch(read("modules/sales/sales-out/useSalesOutDocument.ts"),/function parseEntry|function selectEntryPasteCandidate|function confirmPendingEntryPaste/);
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
test("red reversal distributes signed residuals and rates compare as decimals",()=>{
  const row={amount:"-0.01",priceTaxTotal:"-0.01"};
  assert.deepEqual(math.allocateFx([row,row,row],"7.4").lines.map(r=>r.amount),["-0.07","-0.07","-0.08"]);
  assert.ok(math.sameRate("7.2","7.200000"));
  assert.ok(!math.sameRate("7.2","7.200001"));
});
test("strict quantity syntax and unpriced source editing",()=>{
  const trade=load("trade",{"./tradeMath":math,"./documentModel":{normalizeDocumentCurrency:v=>v}});
  const line={productCode:"P",sourceOrderNo:"REQ",openSourcePrice:true,unitPrice:"1",qty:"1"};
  const form={tradeType:"purchaseOrder",currency:"USD",exchangeRate:"7.2",lines:[line]};
  assert.match(trade.sourceError([{currency:"EUR",exchangeRate:"8"}],{...form,lines:[{productCode:"P",priceSource:"MANUAL",unitPrice:"1"}]}),/分单/);
  assert.equal(trade.sourceFx({currency:null}).currency,undefined);
  assert.ok(trade.sourceLocked(line) && !trade.priceLocked(line));
  assert.equal(trade.sourceError([{currency:"USD",exchangeRate:"7.200000"}],form),"");
  assert.match(trade.sourceError([{fxStatus:"LEGACY_UNKNOWN"}],form),/汇率缺失/);
  for(const qty of ["","abc","1e-7","0.0000001","1234567890123"]){
    line.qty=qty;
    assert.match(trade.checkTrade(form),/数量/);
    assert.throws(()=>load("entryPaste").parseEntryClipboard("P\tW\t"+qty+"\t2",{products:[],warehouses:[]},{fallbackWarehouseCode:""}),/数量/);
  }
  for(const priceSource of ["MANUAL","MAPPING","SOURCE"]) assert.equal(trade.bulkEligible({priceSource}),false);
  assert.equal(trade.bulkEligible(line),false);
  assert.ok(trade.bulkEligible({priceSource:"UNPRICED"}));
});
test("nonblocking candidate order, cancel, reselect, abort and exact reverse",async()=>{
  const candidates=load("partnerCandidates",{vue:{shallowReactive:v=>v,toRaw:v=>v}});
  const line={productCode:"P",productId:"id",unitPrice:"88"};
  const form={tradeType:"salesOrder",partyId:"C",currency:"USD",lines:[line]};
  const choice={mappingId:"m",productCode:"P",productId:"id",unitPrice:"2",isDefault:true};
  const calls=[];
  const trade=load("trade",{"./partnerCandidates":candidates,"../stores/session":{useSessionStore:()=>({accountSetId:{},masterDataSessionKey:{},permissionCodes:{},hasPermission:()=>true})},
    "../services/partnerMaterialPriceApi":{partnerMaterialPriceApi:(_s,_a,signal)=>async path=>{
      calls.push({path,signal});
      return path.startsWith("reverse")?{found:true,candidate:choice}:{status:"MULTIPLE",candidates:[{isDefault:false},choice]};
    }}});
  for(const action of ["cancel","abort","select"]){
    const wait=trade.lookup(form,line);await Promise.resolve();
    assert.equal(candidates.pendingChoices.get(line)[0],choice);
    assert.equal(line.unitPrice,null);
    if(action==="abort"){trade.invalidate(line);assert.ok(calls.at(-1).signal.aborted);}
    else candidates.answerMapping(line,action==="select"?choice:undefined);
    await wait;
    assert.equal(candidates.pendingChoices.size,0);
    assert.equal(line.unitPrice,action==="select"?"2":null);
  }
  await trade.lookup(form,line,"  ");assert.equal(calls.length,3);
  assert.equal(line.partnerMappingId,null);
  assert.equal(line.partnerMaterialCode,"");
  await trade.lookup(form,line," A-2 ");assert.match(calls.at(-1).path,/partnerCode=A-2/);
  assert.equal(line.partnerMappingId,"m");
});
test("switch currency only on confirmation, corrupted preferences revert to OWN",async t=>{
  t.after(()=>{delete globalThis.window;delete globalThis.localStorage;});
  const trade=load("trade",{"./documentModel":{normalizeDocumentCurrency:v=>v}});
  const form={currency:"USD",exchangeRate:"7",lines:[{productCode:"P",unitPrice:"1"}]};
  for(const accept of [false,true]){
    globalThis.window={confirm:msg=>{assert.match(msg,/受影响行 1/);return accept;}};
    if(await trade.confirmCurrency(form)) trade.changeCurrency(form,"JPY");
    assert.equal(form.currency,accept?"JPY":"USD");
    assert.equal(form.exchangeRate,accept?"":"7");
  }
  for(const getItem of [()=>"broken",()=>{throw Error()}]){
    globalThis.localStorage={getItem};assert.equal(load("displayMode").readMode("k"),"OWN");
  }
});
test("unmapped history preserves 18 digits without master permission and never silently applies",async t=>{
  const store={useSessionStore:()=>({accountSetId:{value:"A"},masterDataSessionKey:{},permissionCodes:{},hasPermission:k=>k==="sales.order.read"})};
  const history=load("historyPrice",{"../stores/session":store,"../services/tradeJson":load("../services/tradeJson")});
  const trade=load("trade",{"../stores/session":store,"./historyPrice":history,"../services/partnerMaterialPriceApi":{partnerMaterialPriceApi:()=>null}});
  const key=JSON.stringify(["C","P","USD",null,"","pcs",false]);
  const line={productCode:"P",productId:"P",unit:"pcs",unitPrice:"7",priceSource:"MANUAL"};
  const form={tradeType:"salesOrder",partyCode:"C",currency:"USD",lines:[line]};
  const fetch=globalThis.fetch;
  t.after(()=>{globalThis.fetch=fetch;delete globalThis.window;});
  globalThis.fetch=async (_url,options)=>{
    assert.ok(options.signal);
    assert.deepEqual(JSON.parse(options.body).lines,[{productCode:"P",unit:"pcs",taxIncluded:false}]);
    return new Response('{"buckets":{'+JSON.stringify(key)+':{"productCode":"P","recentPrice":{"value":999999999999.123456}}}}');
  };
  assert.equal(history.canReadHistory({partnerMappingId:"m"}),false);
  for(const accept of [false,true]){
    globalThis.window={confirm:()=>accept};
    assert.equal(!!await trade.lookup(form,line,undefined,true),accept);
    assert.equal(line.unitPrice,accept?"999999999999.123456":"7");
  }
});
test("currency groups, independent columns and unmapped fallback",()=>{
  const summary=load("../components/list/useDataListSummary",{"../../app/tradeMath":math});
  const groups=summary.currencyTotals([{currency:"USD",amount:"999999999999.12"},{currency:"JPY",amount:2},{currency:"USD",amount:"0.01"}]);
  assert.deepEqual(groups.map(g=>[g.currency,g.totals.amount]),[["USD","999999999999.13"],["JPY","2.00"]]);
  assert.equal(summary.cellValue({unitPrice:"1.123456",taxRate:0},{field:"taxInclusiveUnitPrice"}),"1.123456");
  const {buildDefaultEntryColumns}=load("../components/entry-table/useEntryTableColumns");
  for (const [tradeType,code,name] of [["salesOrder","客户料号","客户品名"],["deliveryNotice","客户料号","客户品名"],
    ["purchaseOrder","供应商料号","供应商品名"],["outsourcing-receipt","供应商料号","供应商品名"],["","往来料号","往来品名"]]) {
    const columns=buildDefaultEntryColumns({tradeForm:{tradeType}},"BOTH");
    assert.deepEqual(columns.slice(1,5).map(c=>c.title),["物料编码","物料名称",code,name]);
  }
  for(const mode of ["OWN","PARTNER","BOTH"]){
    const columns=buildDefaultEntryColumns({},mode);
    assert.equal(columns.filter(c=>["productCode","productName","partnerMaterialCode","partnerMaterialName"].includes(c.key)).length,4);
    const keys=columns.filter(c=>c.visible).map(c=>c.key);
    assert.equal(keys.includes("productCode"),mode!=="PARTNER");
    assert.equal(keys.includes("partnerMaterialCode"),mode!=="OWN");
  }
  for(const path of ["components/EntryTable.vue","modules/purchase/purchase-requisition/PurchasePlanningEntryTable.vue"])
    assert.match(read(path),/partnerMaterialCode\s*\|\|\s*["']未维护/);
});
test("output inherits display mode and adjustment preview handles temporary contention and null differences",async t=>{
  let sent;
  const fetch=globalThis.fetch;
  t.after(()=>{globalThis.fetch=fetch;});
  globalThis.fetch=async(url,options)=>{sent={url,options};return new Response("ok",{headers:{"X-Print-Count":"3","Content-Type":"application/pdf"}})};
  const store={useSessionStore:()=>({accountSetId:{value:"A"},masterDataSessionKey:{value:"S"}})};
  const output=load("../services/tradeOutput",{"../app/documentModel":{printTemplateDocumentTypes:[]},
    "./outputPipeline":outputFixture(store),"../stores/session":store,"./clientUuid":load("../services/clientUuid")});
  const tokens=new Set();
  const link={click(){}};
  globalThis.document={createElement:()=>link};globalThis.window={alert:assert.fail};
  t.after(()=>{delete globalThis.document;delete globalThis.window;});
  t.mock.timers.enable({apis:["setTimeout"]});
  for(const outputMode of ["OWN","BOTH","PARTNER"]){
    assert.equal(await output.tradeOutput({tradeType:"purchasePlan",billNo:"P",outputMode},"print.pdf",true),3);
    const query=new URL(sent.url,"https://localhost").searchParams;
    assert.equal(query.get("displayMode"),outputMode);
    assert.match(query.get("requestId"),/^[0-9a-f-]{36}$/);
    tokens.add(query.get("requestId"));
    assert.equal(sent.options.headers.get("X-Account-Set-Id"),"A");
  }
  assert.equal(tokens.size,3);
  assert.equal(await output.tradeOutput({tradeType:"purchaseOrder",billNo:"P",printCount:5},"print.pdf",true),5);
  const closed=load("../services/tradeOutput",{"../app/documentModel":{printTemplateDocumentTypes:[]},
    "./outputPipeline":outputFixture({...store,window:{open:()=>({closed:true})}})});
  assert.equal(await closed.tradeOutput({tradeType:"purchaseOrder",billNo:"P"},"print.pdf",true),3);
  t.mock.timers.tick(60000);
  const dialog=read("modules/master-data/partner-price/PartnerPriceAdjustmentDialog.vue");
  const condition=dialog.match(/if \(\(e as .*?\)\.status (=== 409 .*?)\) \{/)[1];
  const clear=Function("status","error","return status "+condition);
  assert.equal(clear(409,{value:"资料被占用，请重试"}),false);
  assert.equal(clear(409,{value:"预览已失效"}),true);
  assert.match(dialog,/d.difference \?\? "—"/);
});

test("reverse filters by exact partner code and bulk count excludes locked prices",async()=>{
  const workspace = load("../services/workspaceApi");
  const original = globalThis.fetch;
  const signal = new AbortController().signal;
  const options = {accountSetId:" A ",signal};
  try {
    globalThis.fetch = async (url, init) => {
      assert.equal(init.headers["X-Account-Set-Id"],"A");
      assert.equal(init.signal,signal);
      assert.doesNotMatch(url,/undefined|warehouseCode|partnerId|billNo/);
      return {ok:true,status:200,json:async()=>({})};
    };
    assert.deepEqual(await workspace.getWorkspaceLineContext({documentType:"salesOut",productCode:"001",partnerId:"  ",warehouseCode:"",billNo:undefined},options),{ok:true,data:{}});
    assert.equal((await workspace.quickSearchWorkspace("001",options)).ok,false);
    let sent=0;
    globalThis.fetch=async()=>{sent++;throw Object.assign(new Error(),{name:"AbortError"})};
    const stopped={ok:false,status:0,accountConflict:false,aborted:true,message:""};
    assert.deepEqual(await workspace.quickSearchWorkspace("",{...options,signal:AbortSignal.abort()}),stopped);
    for(const rowIndex of [-1,1.2]) assert.equal((await workspace.resolvePasteItems({items:[{rowIndex}]},options)).status,400);
    assert.equal((await workspace.quickSearchWorkspace("001",{accountSetId:"  "})).accountConflict,true);
    assert.equal(sent,0);
    assert.deepEqual(await workspace.quickSearchWorkspace("",options),stopped);
    assert.equal(sent,1);
    globalThis.fetch=async()=>({ok:true,status:200,json:async()=>({items:[{rowIndex:-1,status:"NOT_FOUND",candidates:[]}]})});
    assert.equal((await workspace.resolvePasteItems({items:[{rowIndex:0}]},options)).ok,false);
    globalThis.fetch = async () => ({ok:false,status:409,headers:{get:()=>"true"}});
    assert.equal((await workspace.resolvePasteItems({items:[]},options)).accountConflict,true);
    assert.equal((await load("../services/outsourcingApi").postJson("/test",{})).accountConflict,true);
  } finally { globalThis.fetch = original; }
  let query;
  const trade=load("trade",{
    "../stores/session":{useSessionStore:()=>({accountSetId:{},masterDataSessionKey:{},permissionCodes:{},hasPermission:()=>true})},
    "../services/partnerMaterialPriceApi":{partnerMaterialPriceApi:()=>async()=>({found:false})},
    "../services/masterCandidateApi":{fetchMasterCandidates:async(_,q)=>{query=q;return {data:{rows:[]}}}}
  });
  const line={productCode:"P"};
  await trade.lookup({tradeType:"salesOrder",currency:"USD",partyCode:"001",lines:[line]},line,"001");
  assert.deepEqual(query.columnFilters.code,{operator:"等于",value:"001"});
  assert.equal(query.keyword,"");
  const src=read("components/EntryTable.vue");
  const part=src.slice(src.indexOf("const bulkTargetIndexes"),src.indexOf("const totalQty ="));
  const count=Function("props","bulkEligible","canReadHistory",`
    const computed=f=>f(),bulkFillColumnKey={value:'unitPrice'};
    const table={value:{rendered:[{key:'unitPrice',bulkFillable:true}],rowVisible:(_,i)=>i!==4}};
    ${stripTypeScriptTypes(part)}
    return bulkTargetIndexes;`);
  const lines=["MANUAL","MAPPING","SOURCE","UNPRICED","UNPRICED"].map(priceSource=>({productCode:"P",priceSource}));
  assert.deepEqual(count({lines},trade.bulkEligible,()=>true),[3]);
});

test("历史采购计划保留查询并移除下推和写入封装", () => {
  const api = read("services/purchasePlanningApi.ts");
  assert.match(api, /fetchPurchasePlanDetail/);
  assert.doesNotMatch(api, /pushDown|auditPurchasePlan|reversePurchasePlan|deletePurchasePlan/);
});

test("source material blocks reverse partner-code replacement even on an unpriced request",async()=>{
  const trade=load("trade",{});
  const line={sourceRequisitionLineId:"REQ",openSourcePrice:true,productCode:"P",partnerMaterialCode:"original"};
  const before={...line};
  for (const code of ["new",""]) await trade.lookup({tradeType:"purchaseOrder",lines:[line]},line,code);
  assert.deepEqual(line,before);
});

test("外部料号输入立即阻断旧值保存，切换往来同步清空并丢弃迟到回写",async()=>{
  const vue=await import("../../frontend/node_modules/vue/index.mjs");
  const script=read("components/PartnerMaterialInput.vue").split('<script setup lang="ts">')[1].split("</script>")[0];
  const trade=load("trade",{"./tradeMath":math});
  const setup=Function("bindings","const {ref,watch,computed,nextTick,onBeforeUnmount,defineProps,defineEmits,useSessionStore,"+
    "partnerMaterialPriceApi,applyMapping,canLookup,sourceLocked,invalidate,clearPrice,lineEditVersion}=bindings;\n"+
    stripTypeScriptTypes(script.replace(/^import .*$/gm,""))+"\nreturn {type,blur,search,text,rows,keys};");
  for(const tradeType of ["salesOrder","purchaseOrder","purchaseRequisition"]) {
    const line=vue.reactive({productId:"p",productCode:"OLD",qty:1,unitPrice:10,partnerMaterialCode:"K-0",supplierId:"A"});
    const form=vue.reactive({tradeType,partyId:"A",currency:"CNY",exchangeRate:1,lines:[line]});
    const scope=vue.effectScope();
    let resolve;
    const state=scope.run(()=>setup({...vue,...trade,defineProps:()=>({form,line}),defineEmits:()=>()=>{},
      useSessionStore:()=>({accountSetId:vue.ref("tenant"),masterDataSessionKey:vue.ref("s")}),
      partnerMaterialPriceApi:()=>()=>new Promise(done=>{resolve=done;}),canLookup:()=>true,onBeforeUnmount(){}}));
    const type=value=>state.type({target:{value}});
    const result={partnerId:"A",mappingId:"m",productId:"p",productCode:"NEW",partnerProductCode:"K-1",
      unitPrice:"15",taxRate:13,exactMatch:true};
    for(const [key,value] of [["unitPrice","42.15"],["taxRate",6],["taxIncluded",true]]) {
      type("K-1");
      state.blur();
      line[key]=value;
      trade.manual(line);
      resolve([result]);
      await Promise.resolve();
      assert.equal(line[key],value);
      assert.equal(line.productCode,"OLD");
      assert.equal(line.pendingPartnerCode,undefined);
    }
    type("K-1");
    state.blur();
    trade.manual(line); // Even a same-value edit invalidates an outstanding mapping.
    resolve([result]);
    await Promise.resolve();
    assert.equal(line.productCode,"OLD");
    type("K-1");
    state.blur();
    form.currency="USD";
    assert.equal(state.text.value,"");
    assert.equal(line.pendingPartnerCode,undefined);
    resolve([result]);
    await Promise.resolve();
    assert.equal(line.productCode,"OLD");
    form.currency="CNY";
    type("K-1");
    assert.match(trade.checkTrade(form),/尚未确认/);
    state.blur();
    assert.match(trade.checkTrade(form),/尚未确认/);
    resolve([result]);
    await Promise.resolve();
    assert.equal(trade.checkTrade(form),undefined);
    assert.deepEqual([line.productCode,line.unitPrice,line.partnerMaterialCode],["NEW","15","K-1"]);
    type("K-2");
    const request=state.search("K-2",true);
    const change=id=>{if (tradeType==="purchaseRequisition") line.supplierId=id;else form.partyId=id;};
    change("B");
    assert.equal(state.text.value,"");
    assert.equal(line.partnerMaterialCode,"");
    assert.equal(line.unitPrice,null);
    resolve([result]);
    await request;
    assert.equal(state.rows.value.length,0);
    assert.equal(line.partnerMaterialCode,"");
    line.partnerMaterialCode="B-1";
    change(undefined);
    assert.equal(state.text.value,"");
    assert.equal(line.partnerMaterialCode,"");
    scope.stop();
  }
});

test("导出在切页、撤权和卸载时中止，迟到的 PDF 或 CSV 不触发下载",async t=>{
  const vue=await import("../../frontend/node_modules/vue/index.mjs");
  const activeTabId=vue.ref("one"), allowed=vue.ref(true);
  const session={accountSetId:vue.ref("tenant"),masterDataSessionKey:vue.ref("session")};
  const form=vue.reactive({tradeType:"salesOrder",billNo:"SO1",documentId:"id"});
  let unload,signal,finish;
  const pipeline=outputFixture({useTabStore:()=>({activeTabId}),useSessionStore:()=>session,onBeforeUnmount(fn){unload=fn;}})
  const output=load("../services/tradeOutput",{"../app/documentModel":{printTemplateDocumentTypes:[]},
    "./outputPipeline":pipeline,"../composables/useOutputTask":pipeline,vue:{...vue,onDeactivated(){},onBeforeUnmount(fn){unload=fn;}},
    "../stores/tabs":{useTabStore:()=>({activeTabId})},"../stores/session":{useSessionStore:()=>session},
    "./clientUuid":{clientUuid:()=>"key"}});
  const scope=vue.effectScope(), run=scope.run(()=>output.useTradeOutput(()=>form,()=>allowed.value));
  const fetch=globalThis.fetch;
  t.after(()=>{scope.stop();globalThis.fetch=fetch;delete globalThis.window;delete globalThis.document;});
  globalThis.window={alert:assert.fail};
  globalThis.document={createElement:assert.fail};
  globalThis.fetch=async (_,opts)=>{
    signal=opts.signal;
    const data=new Promise(resolve=>{finish=resolve;});
    return {ok:true,blob:()=>data};
  };
  for(const cancel of [()=>activeTabId.value="two",()=>allowed.value=false,unload]){
    allowed.value=true;
    const result=run(cancel===unload?"export.csv":"print.pdf");
    assert.equal(signal.aborted,false);
    await Promise.resolve();
    cancel();
    assert.equal(signal.aborted,true);
    finish(new Blob(["content"]));
    assert.equal(await result,undefined);
  }
});

test("贸易 PDF 拒绝图片且保留打印次数，HTML 与 CSV 只下载",async()=>{
  let opened=0,closed=0,navigated=0
  const files=[]
  const pipeline=outputFixture({
    window:{open(){opened++;return {close(){closed++},location:{replace(){navigated++}}}}},
    document:{body:{appendChild(){}},createElement:()=>({click(){files.push(this.download)},remove(){}})},
    fetch:async()=>new Response("test",{headers:{"Content-Type":"image/png","X-Print-Count":"7"}})
  })
  const {tradeOutput}=load("../services/tradeOutput",{"../app/documentModel":{printTemplateDocumentTypes:[]},"./outputPipeline":pipeline})
  const form={tradeType:"salesOrder",billNo:"SO123",printCount:3}
  assert.equal(await tradeOutput(form,"print.pdf",true),7)
  assert.match(pipeline.notices[0],/类型不一致/)
  for(const path of ["print.html","export.csv"]) await tradeOutput(form,path,true)
  assert.deepEqual([opened,closed,navigated],[1,1,0])
  assert.deepEqual(files.map(file=>file.split(".").at(-1)),["html","csv"])
})

test("选源只替换唯一空行，保留同码实填行及仅填仓库、数量、备注的行",()=>{
  const {appendTradeSources}=load("trade")
  const selected=[{productCode:"SOURCE"}],blank={productCode:"",warehouseCode:"",qty:0,unitPrice:null,taxRate:13}
  assert.equal(appendTradeSources([blank],selected),selected)
  assert.equal(appendTradeSources([{...blank,initialPlanDeliveryDate:"2027-01-02",planDeliveryDate:"2027-01-02"}],selected),selected)
  for(const input of [{productCode:"CP-001",warehouseCode:"CK-001"},{productCode:"CP-001"},{warehouseCode:"W"},
    {planDeliveryDate:"2027-02-01"},{initialPlanDeliveryDate:"2027-01-02",planDeliveryDate:""},
    {lineRemark:"待核"},{qty:"1"},{qty:"-"},{unitPrice:0},{sourceNoticeLineId:"id"},{customerPoNo:"PO"}]){
    const line={...blank,...input}
    const result=appendTradeSources([line],selected)
    assert.equal(result.length,2)
    assert.equal(result[0],line)
    assert.equal(result[1],selected[0])
  }
})
