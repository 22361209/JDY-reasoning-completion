import { outputFixture, signIn } from "./output-fixture.mjs"
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";

// Execute the production handlers with only their browser and Vue boundaries replaced.
const read = path => readFileSync(new URL("../../frontend/src/"+path,import.meta.url),"utf8");
const source = read("modules/purchase/OrderTracking.vue").split('<script setup lang="ts">')[1]
  .split("</script>")[0].replace(/^import .*$/gm,"");
function instantiate(code,bindings) {
  return Function(...Object.keys(bindings),"return "+stripTypeScriptTypes("(()=>{"+code+"\n})()"))(...Object.values(bindings));
}
const ref = value=>({value});
const row = {billNo:"PO",lineNo:5,orderId:"order",orderLineId:"line",version:"8"};
function tracking(reply) {
  const calls=[],revoked=[],timers=new Map();
  let unmount;
  const pipeline=outputFixture({
    fetch:async(url,init)=>{calls.push({url:new URL(url,"https://local.invalid"),init});return reply(calls.length);},
    URL:{createObjectURL:()=>"blob:tracking",revokeObjectURL:u=>revoked.push(u)},
    setTimeout:(fn,ms)=>{assert.equal(ms,60000);timers.set(1,()=>{timers.delete(1);fn()})}
  });
  const state=instantiate(source+`
    return {search,sort,load,download,changeLine,filters,rows,totals,selected,reason,message,outputMode,controller,receiveReason,pageSize}
  `,{
    ...pipeline,ref,computed:fn=>({get value(){return fn();}}),reactive:x=>x,defineProps:()=>({columns:[]}),defineEmits:()=>()=>{},
    onMounted:()=>{},onBeforeUnmount:fn=>{unmount=fn;},preferenceKey:()=>"",readMode:()=>"OWN",
    useSessionStore:()=>({accountSetId:ref("tenant"),authenticatedUsername:ref("who")}),
    fetch:async(url,init)=>{calls.push({url:new URL(url,"https://local.invalid"),init});return reply(calls.length);},
    document:{createElement:()=>({click(){}})},URL:{createObjectURL:()=>"blob:tracking",revokeObjectURL:u=>revoked.push(u)},
    setTimeout:fn=>{timers.set(1,fn);return 1;},clearTimeout:id=>timers.delete(id)
  });
  return {...state,calls,revoked,timers,unmount,notices:pipeline.notices};
}
const page=()=>Response.json({total:1,rows:[row],totals:[{unit:"箱"}]});
const csv=()=>new Response("CSV",{headers:{"Content-Type":"text/csv;charset=UTF-8"}});

test("跟踪查询、排序与导出使用相同筛选，下载完成及卸载均释放 URL",async()=>{
  const t=tracking(n=>n<4?page():csv());
  Object.assign(t.filters,{material:"物料",currency:"usd",billDateFrom:"2026-01-01"});
  await t.search();
  t.selected.value=row; t.reason.value="旧行";
  await t.sort("lineNo");await t.sort("lineNo");
  assert.equal(t.selected.value,undefined);assert.equal(t.reason.value,"");
  await t.download();
  for(const {url,init} of t.calls){
    assert.equal(new Headers(init.headers).get("X-Account-Set-Id"),"tenant");
    assert.deepEqual(JSON.parse(url.searchParams.get("columnFilters")),{...t.filters,currency:"USD"});
  }
  const q=t.calls.at(-1).url.searchParams;
  assert.equal(q.get("sortOrder"),"desc");assert.equal(q.get("sortField"),"lineNo");
  assert.equal(q.has("page"),false);
  assert.equal(q.get("displayMode"),"OWN");
  t.timers.get(1)();assert.equal(t.revoked.length,1);
  await t.download();t.unmount();assert.equal(t.revoked.length,1);t.timers.get(1)();assert.equal(t.revoked.length,2);assert.equal(t.timers.size,0);
});
for (const [status,headers] of [[401,{}],[403,{}],[409,{"X-Account-Conflict":"true"}]]) {
  test("认证和账套错误清零并终止 "+status,async()=>{
    const t=tracking(()=>new Response("",{status,headers}));
    t.filters.material="A";t.rows.value=[row];t.reason.value="原因";
    await t.download();assert.equal(t.controller.signal.aborted,true);
    assert.equal(t.rows.value.length,0);assert.deepEqual(t.filters,{});assert.equal(t.reason.value,"");
    assert.match(t.notices.at(-1),status===401?/登录已失效，请重新登录/:/账套|无权/);
    await t.search();assert.equal(t.calls.length,1);
  });
}
test("版本与草稿阻断分开，失败保留输入，非 JSON 和 5xx 不回显",async()=>{
  for(const [response,pattern] of [
    [Response.json({code:"PURCHASE_VERSION_CONFLICT",message:"internal"},{status:409}),/版本/],
    [Response.json({message:"请先处理草稿入库单 [CGRK1]"},{status:409}),/CGRK1/],
    [new Response("<html>internal",{status:409}),/刷新/],
    [new Response("internal",{status:500}),/未完成/]
  ]){
    const t=tracking(()=>response);t.selected.value=row;t.reason.value="原因";t.filters.material="料";
    await t.changeLine(row);assert.match(t.message.value,pattern);assert.doesNotMatch(t.message.value,/internal/);
    assert.equal(t.reason.value,"原因");assert.equal(t.selected.value,row);assert.equal(t.filters.material,"料");
  }
});
test("非 CSV 和中止无下载，操作成功后断网不清屏，禁用原因按生命周期优先",async()=>{
  const t=tracking(n=>n===1?page():n===2?Response.json({}):new Response("",{status:503}));
  await t.search();await t.changeLine(row);assert.equal(t.rows.value.length,1);
  assert.equal(t.totals.value[0].unit,"箱");assert.match(t.message.value,/未完成/);
  for(const status of ["作废","草稿","行关闭","订单关闭","冻结"])
    assert.ok(t.receiveReason({status,warning:"缺汇率"}).startsWith(status));
  const bad=tracking(()=>Response.json({}));await bad.download();assert.equal(bad.timers.size,0);assert.match(bad.notices.at(-1),/类型不一致/);
  const late=tracking(csv);const pending=late.download();late.unmount();await pending;
  assert.equal(late.calls[0].init.signal.aborted,true);assert.equal(late.timers.size,0);
});

const app=read("app/App.vue");
const push=app.slice(app.indexOf("async function openPurchaseInFromPurchaseOrder"),app.indexOf("function remainingLineQty"));
test("快捷收货保护脏单、页签上限、切页及旧版本，并只传入命中行",async()=>{
  for(const scenario of ["cancel","overflow","switched","version","missing","closed","empty","fx","network","ok"]){
    let opened=0,notice="",payload,prompts=0;
    const current=ref("tracking");
    const handler=instantiate(push+"\nreturn openPurchaseInFromPurchaseOrder",{
      captureDocumentAccess:()=>()=>true,sourceFx:()=>({fxStatus:scenario==="fx"?"LEGACY_UNKNOWN":"KNOWN"}),
      fetchDocumentDetail:async()=>({ok:scenario!=="network",data:{
        document:{id:"order",version:scenario==="version"?9:8,status:"AUDITED"},
        lines:[{lineId:"other",remainingQty:5},{lineId:scenario==="missing"?"gone":"line",
          lineCloseStatus:scenario==="closed"?"CLOSED":"OPEN",remainingQty:scenario==="empty"?0:2}]}}),
      tabs:{tabs:ref(scenario==="cancel"?[{id:"in",title:"采购入库",dirty:true}]:[]),activeTabId:current,
        },openForm:()=>{opened++;current.value="in";return scenario==="overflow"?undefined:{tab:{id:"in"}};},
      window:{confirm:()=>{prompts++;return false;}},purchaseInTabId:"in",nextTick:async()=>{if(scenario==="switched")current.value="home";},
      activeModuleName:ref(""),formMessage:ref(""),session:{userName:ref("测试")},toPendingPushLine:l=>l,
      purchaseInFormRef:ref({applyPushDownDraft:d=>{payload=d;}})
    });
    await handler(row,text=>{notice=text;});
    if(scenario==="ok"||scenario==="cancel"){assert.equal(prompts,0);assert.equal(opened,1);assert.equal(payload.lines.length,1);assert.equal(payload.lines[0].lineId,"line");continue;}
    assert.equal(payload,undefined);

    assert.match(notice,scenario==="overflow"?/20/:/[一-龥]/);
  }
});

test("跟踪翻页沿用生效条件，页长只在请求成功后更新", async () => {
  const t = tracking(n => n === 3 ? new Response("", {status:503}) : page());
  t.filters.material = "BLD-1";
  await t.search();
  t.filters.material = "BLD-2";
  await t.load(1, undefined, 50);
  assert.equal(t.pageSize.value, 50);
  assert.equal(JSON.parse(t.calls[1].url.searchParams.get("columnFilters")).material, "BLD-1");
  await assert.rejects(t.load(1, undefined, 100));
  assert.equal(t.pageSize.value, 50);
  assert.equal(t.rows.value.length, 1);
});
