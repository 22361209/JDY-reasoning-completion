import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import test from "node:test";
import { SourceTextModule } from "node:vm";

const base = new URL("../../frontend/src/modules/inventory/plant-transfer-core/", import.meta.url);
const read = name => readFileSync(new URL(name, base), "utf8");
const moduleFor = name => new SourceTextModule(stripTypeScriptTypes(read(name)), { identifier: name });
const model = moduleFor("plantTransferModel.ts");
await model.link(path => {
  assert.equal(path, "../../../app/tradeMath");
  return moduleFor(path + ".ts");
});
await model.evaluate();
const { encodeTransferQr, parseTransferQr, createScanGuard, receiptDifference, groupRelayRows, arrivalPercent,
  sameReceiptLine, selectReceipt } = model.namespace;

test("a ticket only selects a unique authorized pending line", () => {
  const row = { ticket: "a".repeat(43), lineId: "L1" };
  const code = encodeTransferQr(row.ticket);
  assert.equal(parseTransferQr(code, [row]), row);
  assert.equal(parseTransferQr(code, []), null);
  assert.equal(parseTransferQr(code, [row, { ...row, lineId: "L2" }]), null);
  for (const bad of [code.slice(0, -1) + "b", code + "?received=500", code.replace(":1:", ":2:"),
    "http://example.org/" + code, code + "\n", "", null, row.ticket]) {
    assert.equal(parseTransferQr(bad, [row]), null);
  }
  for (const bad of ["", "a".repeat(42), "a".repeat(44), "a".repeat(42) + "/"]) {
    assert.throws(() => encodeTransferQr(bad));
  }
});

test("interleaved scans are deduplicated per ticket for two seconds", () => {
  let now = 0;
  const accept = createScanGuard(() => now);
  assert.equal(accept("A"), true);
  now = 100;
  assert.equal(accept("B"), true);
  now = 1999;
  assert.equal(accept("A"), false);
  now = 2000;
  assert.equal(accept("A"), true);
  assert.equal(accept("B"), false);
});

test("500 edited to 485 survives a scan at 2 seconds and a tap, switching waits for confirmation", () => {
  let now = 0;
  const accept = createScanGuard(() => now);
  const first = { ticket: "a".repeat(43), lineId: "L1", version: "1", dispatchQty: "500" };
  const other = { ticket: "b".repeat(43), lineId: "L2", version: "1", dispatchQty: "200" };
  const scan = row => parseTransferQr(encodeTransferQr(row.ticket), [first, other]);
  assert.ok(accept(first.ticket));
  let draft = selectReceipt(undefined, "", scan(first));
  assert.equal(draft.actual, "500");
  draft.actual = "485";
  now = 2000;
  assert.ok(accept(first.ticket));
  for (const incoming of [scan(first), { ...first }]) {
    draft = selectReceipt(draft.row, draft.actual, incoming);
    assert.equal(draft.confirmTarget, undefined);
    assert.equal(draft.actual, "485");
    assert.equal(receiptDifference(draft.row.dispatchQty, draft.actual).difference, "-15");
  }
  const switching = selectReceipt(draft.row, draft.actual, scan(other));
  assert.deepEqual(switching.confirmTarget, other);
  assert.deepEqual(switching.row, first);
  assert.equal(switching.actual, "485");
  assert.equal(receiptDifference(switching.row.dispatchQty, switching.actual).difference, "-15");
  assert.equal(selectReceipt(undefined, "", switching.confirmTarget).actual, "200");
});

test("a changed ticket, line, version or quantity cannot silently overwrite a draft", () => {
  const row = { ticket: "a".repeat(43), lineId: "L1", version: "1", dispatchQty: "500" };
  for (const change of [{ ticket: "b".repeat(43) }, { lineId: "L2" }, { version: "2" }, { dispatchQty: "501" }]) {
    const next = { ...row, ...change };
    const choice = selectReceipt(row, "485", next);
    assert.equal(sameReceiptLine(row, next), false);
    assert.equal(choice.actual, "485");
    assert.deepEqual(choice.confirmTarget, next);
    assert.equal(selectReceipt(row, "", next).actual, "");
    assert.deepEqual(selectReceipt(row, "500", next), { row: next, actual: next.dispatchQty });
    next.version = "3";
    assert.equal(sameReceiptLine(choice.confirmTarget, next), false);
  }
});

test("signed shortage is exact at the database precision limit", () => {
  assert.deepEqual(receiptDifference("500.0000", "485.0"), { receivedQty: "485", difference: "-15", shortage: "15" });
  assert.deepEqual(receiptDifference("0.1000", "0.1"), { receivedQty: "0.1", difference: "0", shortage: "0" });
  assert.equal(receiptDifference("99999999999999.9999", "99999999999999.9998").difference, "-0.0001");
  for (const bad of ["500.0001", "0", "-1", "", "1e2", "0.00001", "100000000000000", "1.", " 1", null, 1]) {
    assert.ok(receiptDifference("500", bad).error);
  }
  assert.ok(receiptDifference("0", "1").error);
});

test("relay groups put shortages first and preserve BOM order within each group", () => {
  const rows = ["READY", "SHORT", "IN_TRANSIT", "SHORT"].map((light, index) => ({ light, index }));
  const indices = filter => Object.values(groupRelayRows(rows, filter)).flat().map(row => row.index);
  assert.deepEqual(indices("ALL"), [1, 3, 2, 0]);
  assert.deepEqual(indices("SHORT"), [1, 3]);
  assert.deepEqual(indices("IN_TRANSIT"), [2]);
  assert.deepEqual(indices("READY"), [0]);
  assert.deepEqual(rows.map(row => row.index), [0, 1, 2, 3]);
  assert.equal(arrivalPercent("485", "500"), 97);
  assert.equal(arrivalPercent("99999999999999.9998", "99999999999999.9999"), 99.9);
  assert.equal(arrivalPercent("1200", "1000"), 100);
  assert.equal(arrivalPercent("0", "0"), 0);
});

test("HTTP handheld path needs no randomUUID or faded disabled controls", () => {
  for (const name of ["plantTransferModel.ts", "MobileTransferReceiveView.vue", "PlantRelayKanbanView.vue"]) {
    assert.doesNotMatch(read(name), /crypto\s*(?:\?|)\.\s*randomUUID\s*\(/);
  }
  assert.doesNotMatch(read("MobileTransferReceiveView.vue"), /\bopacity\s*:/);
});

import { checkConstitution } from "../ui-constitution-check.mjs";
import { transferApi, normalizeTicket, ScopeConflict, TransferError } from "../../frontend/src/modules/inventory/plant-transfer-core/transferApi.ts";
import { matrix, selectPermissions } from "../../frontend/src/shared/ui-constitution/permissionMatrixModel.ts";

test("S2 follows the blue action and secure context constraints on every surface",()=>{
  for(const file of ["MobileTransferReceiveView.vue","PlantRelayKanbanView.vue","TransitDesk.vue","RelayDesk.vue",
    "ReceiveDesk.vue","DirectDispatch.vue","transferApi.ts","useTransfer.ts"]) {
    assert.deepEqual(checkConstitution("modules/inventory/plant-transfer-core/"+file,read(file)),[]);
  }
  assert.match(read("TransitDesk.vue"),/<TableCore/);
  assert.match(read("TransitDesk.vue"),/<TransitTicket/);
  assert.match(read("TransitTicket.vue"),/ticketQr\(/);
});

test("account conflicts take priority and stop subsequent requests",async t=>{
  const fetch=t.mock.method(globalThis,"fetch",async()=>new Response("",{status:409,headers:{"X-Account-Conflict":"true"}}));
  const api=transferApi("a",new AbortController().signal,()=>"a");
  await assert.rejects(api.pending(),ScopeConflict);
  await assert.rejects(api.stations(),ScopeConflict);
  assert.equal(fetch.mock.callCount(),1);
});
test("late reads and aborted writes do not cross the account boundary",async t=>{
  let account="a";
  const controller=new AbortController();
  const api=transferApi(account,controller.signal,()=>account);
  t.mock.method(globalThis,"fetch",async()=>({ok:true,text:async()=>{account="b";return "[]";}}));
  await assert.rejects(api.pending(),{name:"AbortError"});
  account="a";
  controller.abort();
  await assert.rejects(api.reissue({lineId:"7",version:3}),{name:"AbortError"});
  const live=transferApi(account,new AbortController().signal,()=>account);
  t.mock.method(globalThis,"fetch",async(url,init)=>{
    assert.equal(url,"/api/inventory/in-transit/7/reissue-ticket");
    const {expectedVersion,requestId}=JSON.parse(init.body);
    assert.equal(expectedVersion,3);
    assert.match(requestId,/^[a-f0-9-]{36}$/);
    return new Response("");
  });
  await live.reissue({lineId:"7",version:3});
});
test("opaque ticket adapters preserve quantities and bind the request to the line",async t=>{
  const ticket=encodeTransferQr("a".repeat(43));
  const row=normalizeTicket({ticket,lineId:"L",version:"2",dispatchQty:"500.0000"});
  assert.equal(row.dispatchQty,"500");
  assert.equal(normalizeTicket({ticket:null,expired:true,dispatchQty:"1"}).ticket,"");
  t.mock.method(globalThis,"fetch",async(url,init)=>{
    assert.equal(url,"/api/inventory/in-transit/L/receive");
    assert.equal(init.headers["X-Account-Set-Id"],"a");
    assert.deepEqual(JSON.parse(init.body),{requestId:"r",ticket,version:"2",receivedQty:"485"});
    return new Response('{"receivedQty":"485"}');
  });
  await transferApi("a",new AbortController().signal,()=>"a").receive({...row,receivedQty:"485"},"r");
});
test("threshold uses station version and not task revision",async t=>{
  t.mock.method(globalThis,"fetch",async(url,init)=>{
    assert.equal(url,"/api/production/relay-kanban/threshold");
    assert.deepEqual(JSON.parse(init.body),{taskId:"t",warehouseId:"w",expectedVersion:3,threshold:10});
    return new Response("");
  });
  await transferApi("a",new AbortController().signal,()=>"a").threshold({taskId:"t",warehouseId:"w",revision:12,version:3},10);
});
test("matrix keeps three independent atomic grants and a read-only relay option",()=>{
  const grants=["inventory.transfer.receive","inventory.transfer.variance.manage","production.relayKanban.read"];
  const catalog=grants.map(permissionCode=>({moduleName:"生产",permissionName:"跨厂",permissionCode}));
  assert.equal(matrix(catalog,grants)[0].rows.length,3);
  assert.deepEqual(selectPermissions(catalog,grants,[],"read"),[grants[2]]);
  for(const code of grants) assert.deepEqual(selectPermissions(catalog,grants,[],"toggle",{code}),[code]);
});

test("relay quantities and thresholds survive a browser without JSON source metadata",async t=>{
  const value="9007199254740993";
  const station={taskId:"t",warehouseId:"w",version:value,threshold:value,board:{readySets:value,targetSets:value,
    rows:[{requiredQty:value+".1250"}]}};
  t.mock.method(globalThis,"fetch",async(url,init)=>{
    if(init.method==="GET")return Response.json([station]);
    assert.deepEqual(JSON.parse(init.body),{taskId:"t",warehouseId:"w",expectedVersion:value,threshold:value});
    return new Response("");
  });
  const api=transferApi("a",new AbortController().signal,()=>"a");
  const [loaded]=await api.stations();
  assert.equal(loaded.board.readySets,value);
  assert.equal(loaded.board.rows[0].requiredQty,value+".125");
  await api.threshold(loaded,loaded.threshold);
  assert.doesNotMatch(read("RelayDesk.vue"),/Number\(limit/);
});

test("solid controls retain AA text on hover and the screen heading is legible",()=>{
  function luminance(hex){
    const rgb=hex.match(/../g).map(part=>parseInt(part,16)/255)
      .map(v=>v<=0.04045?v/12.92:((v+0.055)/1.055)**2.4);
    return rgb[0]*0.2126+rgb[1]*0.7152+rgb[2]*0.0722;
  }
  for(const file of ["MobileTransferReceiveView","DirectDispatch","TransitDesk","RelayDesk","PlantRelayKanbanView"]){
    const source=read(file+".vue");
    const primary=read("../../../shared/ui-constitution/constitution.css").match(/--uc-primary: (#[a-f0-9]{6})/)[1];
    if (file==="MobileTransferReceiveView" || file==="TransitDesk") {
      if (file==="MobileTransferReceiveView") {
        assert.match(source, /<AppButton size="lg" variant="secondary" type="submit"[^>]*>查找/);
        assert.match(source, /<AppButton size="lg" variant="primary"[^>]*@click="confirmReceipt"/);
      } else {
        assert.match(source,/<ActionBar desk [^]*defineAction\('save'/);
        assert.match(source,/<AppButton size="xs" variant="link"[^>]*column.key==='tools'[^]*?>选入<\/AppButton>/);
      }
      const shared=read("../../../components/ui/AppButton.vue");
      assert.match(shared,/\.app-button--primary:not\(:disabled\):hover {[^}]*background: var\(--erp-color-primary-hover\)/);
      const hover=read("../../../styles/tokens.css").match(/--erp-color-primary-hover: #([a-f0-9]{6})/)[1];
      for (const color of [primary.slice(1),hover]) assert.ok(1.05/(luminance(color)+0.05)>=4.5,file);
      continue;
    }
    if(file!=="PlantRelayKanbanView") assert.match(source,/background:\s*var\(--uc-primary\)/);
    const hover=source.replaceAll("var(--uc-primary)",primary).match(/:enabled:hover\s*\{\s*background:\s*#([0-9a-f]{6});\s*color:\s*white/);
    assert.ok(hover,file);
    assert.ok(1.05/(luminance(hover[1])+0.05)>=4.5,file);
    if(["TransitDesk","RelayDesk"].includes(file)) assert.match(source,/<ActionBar desk [^]*defineAction\('save'/);
    else if(file!=="PlantRelayKanbanView")assert.match(source,/class="[^"]*primary-action/);
    if(file.includes("Relay"))assert.match(source,/button\[aria-pressed=true\]:enabled:hover/);
  }
  const screen=read("PlantRelayKanbanView.vue");
  assert.match(screen,/\.screen header span \{ color: #9ec4dc/);
  assert.match(screen,/\.screen \{[^}]+background: #0c2335/);
  assert.ok((luminance("9ec4dc")+0.05)/(luminance("0c2335")+0.05)>=4.5);
});

test("a lost receive response can be checked and retried with the same request",async t=>{
  const sent=[];
  t.mock.method(globalThis,"fetch",async(url,init)=>{
    if(init.method==="GET"){
      assert.match(url,/receipts\/original$/);
      return new Response("",{status:404});
    }
    sent.push(init.body);
    if(sent.length===1)throw new TypeError("offline");
    return Response.json({receivedQty:"485"});
  });
  const api=transferApi("a",new AbortController().signal,()=>"a");
  const row={lineId:"L",version:"1",ticket:"a".repeat(43),receivedQty:"485"};
  await assert.rejects(api.receive(row,"original"),TypeError);
  await assert.rejects(api.receipt("original"),{status:404});
  assert.equal((await api.receive(row,"original")).receivedQty,"485");
  assert.equal(sent[0],sent[1]);
  const desk=read("ReceiveDesk.vue");
  assert.match(desk,/api.receive\(request.row,request.id\)/);
  assert.match(desk,/退出待核并返回工作台/);
});

test("mobile can confirm a full shortage but never silently posts an empty receipt",async t=>{
  assert.ok(receiptDifference("8","0").error);
  assert.ok(receiptDifference("8","1",true).error);
  const result=receiptDifference("8","0",true);
  assert.equal(result.shortage,"8");
  t.mock.method(globalThis,"fetch",async (_url,init)=>{
    const body=JSON.parse(init.body);
    assert.equal(body.confirmShortage,true);
    assert.equal(body.receivedQty,"0");
    return Response.json({billNo:"DBRK1",receivedQty:"0"});
  });
  const api=transferApi("a",new AbortController().signal,()=>"a");
  const receipt=await api.receive({lineId:"1",ticket:"t",version:1,receivedQty:"0",confirmShortage:true},"r");
  assert.equal(receipt.billNo,"DBRK1");
});

test("a rotated ticket requests guidance without selecting the replacement or posting a receipt",async t=>{
  const old=encodeTransferQr("a".repeat(43)),fresh=encodeTransferQr("b".repeat(43));
  const pending=normalizeTicket({ticket:fresh,lineId:"L",version:"2",dispatchQty:"3"});
  const hint="该跟车码已随前次部分签收失效，请重打最新跟车联，或直接点击下方待签收单据办理签收";
  const sent=[],errors=[];
  const other={ticket:encodeTransferQr("c".repeat(43)),lineId:"X",version:"1",dispatchQty:"10"};
  const previous=normalizeTicket({ticket:old,lineId:"L",version:"1",dispatchQty:"8"});
  const list={value:[pending]};
  let refreshFailed=false;
  t.mock.method(globalThis,"fetch",async(url,init)=>{
    if (url.endsWith("/pending")) {
      assert.ok(!list.value.some(row=>row.ticket===previous.ticket));
      sent.push([url]);
      if (refreshFailed) throw new TypeError("offline");
      return Response.json([other,{...pending,ticket:fresh}]);
    }
    sent.push([url,JSON.parse(init.body)]);
    return Response.json({message:hint},{status:409});
  });
  const api=transferApi("A",new AbortController().signal,()=>"A");
  const run=(fn,env)=>Function(...Object.keys(env),"return "+stripTypeScriptTypes("("+fn+")"))(...Object.values(env));
  const desk=read("ReceiveDesk.vue");
  assert.doesNotMatch(desk,/\.receive-notice::?first-line/);
  assert.match(desk,/\.receive-notice\s*\{[^}]*font-size:16px;[^}]*font-weight:400;/);
  const verify=run("()=>{"+desk.slice(desk.indexOf("async function loadPending("),desk.indexOf("async function receive("))+"return verify}",{
    api,encodeTransferQr,sameReceiptLine,normalizeTicket,current:()=>true,pending:list,TransferError,ScopeConflict,
    notice:{},recovery:{},uncertain:{},forbidden:{},
    fail(e){throw e},async read(action){
      try {await action(new AbortController().signal);return true}
      catch(e){errors.push(e.message);return false}
    }
  })();
  const view=read("MobileTransferReceiveView.vue");
  const chosen={value:pending},actual={value:"2"},code={value:old},message={value:""};
  let refreshes=0;
  const scan=run(view.slice(view.indexOf("async function scan("),view.indexOf("async function confirmReceipt(")),{
    busy:{},uncertain:{},switchTarget:{},chosen,actual,code,message,generation:0,rows:list,
    acceptScan:()=>true,sameReceiptLine,choose(){assert.fail("a rejected scan must never choose a line")},
    nextTick:async()=>{},parseTransferQr,props:{verify,async refresh(){refreshes++;return true}}
  });
  await scan();
  code.value=old;
  await scan(true);
  code.value="不是跟车码";
  await scan();
  assert.equal(refreshes,1);
  assert.deepEqual(sent,Array(2).fill(["/api/inventory/in-transit/tickets/verify",{ticket:old}]));
  assert.deepEqual(errors,[hint,hint]);
  assert.match(message.value,/未找到/);
  assert.equal(chosen.value,pending);
  assert.equal(actual.value,"2");

  // Another terminal partially received L while this clerk was entering X.
  chosen.value=normalizeTicket(other);
  list.value=[previous,chosen.value];
  code.value=old;
  await scan();
  assert.deepEqual(sent.slice(-2),[["/api/inventory/in-transit/tickets/verify",{ticket:old}],["/api/inventory/in-transit/pending"]]);
  assert.equal(errors.at(-1),hint);
  assert.deepEqual(list.value.map(r=>r.ticket),[chosen.value.ticket,pending.ticket]);
  assert.ok(sameReceiptLine(chosen.value,list.value[0]));
  assert.equal(actual.value,"2");
  assert.equal(parseTransferQr(old,list.value),null);
  refreshFailed=true;
  list.value=[previous,chosen.value];
  code.value=old;
  await scan();
  assert.ok(errors.at(-1).startsWith(hint));
  assert.deepEqual(list.value,[chosen.value]);
  assert.equal(actual.value,"2");
});
