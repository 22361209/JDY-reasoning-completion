import { outputFixture } from "./output-fixture.mjs"
import test from "node:test";
import { readFileSync } from "node:fs";
import { createRequire,stripTypeScriptTypes } from "node:module";
import { auditLabels } from "../../frontend/src/components/list/displayLabels.ts";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { supportsAccountZone } from "../../frontend/src/shared/ui-constitution/dateFormat.ts";
import { accountInstant } from "../../frontend/src/components/ui/accountDateTime.ts";
import { instructions, matching, scopesFor, states } from "../../frontend/src/modules/system/api-tokens/tokenModel.ts";
import { copyNumber } from "../../frontend/src/modules/mobile/copyNumber.ts";

test("密钥搜索、状态过滤和草稿权限联动", () => {
  const rows = [{ name:"仓库", tokenPrefix:"bld_live_AB", accountName:"总厂", accountCode:"A", roleName:"采购员", status:"ACTIVE" }];
  for (const q of ["仓库", "live_ab", "总厂", "采购员"]) assert.deepEqual(matching(rows,q,"ACTIVE"),rows);
  assert.deepEqual(matching(rows,"","REVOKED"),[]);
  assert.deepEqual(scopesFor(["sales.order.create","master.product.read"],false),["master.product.read"]);
  assert.deepEqual(scopesFor(["sales.order.create"],true),["sales.order.create","sales.order.read"]);
  assert.deepEqual(scopesFor(["sales.out.read"],false),["sales.out.read"]);
  assert.deepEqual(scopesFor(["purchase.in.read"],false),["purchase.in.read"]);
});

test("接入示例跟随当前源且不携带真实密钥", () => {
  const origin = "http://erp.test:8000";
  const docs = instructions(origin);
  assert.equal(docs.address,origin+"/api/open/v1/openapi.json");
  assert.ok(docs.curl.includes(origin+"/api/open/v1/whoami"));
  assert.equal(JSON.parse(docs.config).mcpServers["bld-erp"].env.BLD_ERP_BASE_URL,origin);
  assert.ok(!docs.config.includes("bld_live_"));
});

test("HTTP 复制降级在弹窗内完成且移除明文节点", async t => {
  let removed=false,selected=false;
  const field={style:{},focus(){},select(){selected=true},setSelectionRange(){},remove(){assert.equal(this.value,"");removed=true}};
  globalThis.window={isSecureContext:false};
  globalThis.HTMLElement=class {};
  globalThis.document={createElement:()=>field,execCommand:cmd=>cmd==="copy" && selected};
  t.after(()=>{delete globalThis.window;delete globalThis.document;delete globalThis.HTMLElement});
  assert.equal(await copyNumber("测试",{append:el=>assert.equal(el,field)}),true);
  assert.ok(removed);
});

test("真实 MCP stdio 初始化、十六工具联调、幂等键与错误脱敏", {timeout:15000}, async t => {
  const token="bld_live_"+"1".repeat(64);
  const calls=[];
  const server=createServer(async (req,res)=>{
    let body="";
    for await (const data of req) body+=data;
    calls.push({url:req.url,method:req.method,headers:req.headers,body});
    res.setHeader("Content-Type","application/json");
    if (req.url.includes("redirect")) {
      res.writeHead(307,{Location:"/should-not-follow"});
      res.end();
    } else if (req.url.includes("timeout") || req.headers["x-idempotency-key"]==="write-timeout") {
      return;
    } else if (req.url.includes("declared")) {
      res.writeHead(200,{"Content-Length":4194305});
      res.flushHeaders();
    } else if (req.url.includes("stream")) {
      res.write(" ".repeat(4194304));
      res.end("{}");
    } else if (req.headers["x-idempotency-key"]==="repeat") {
      res.end(JSON.stringify({billNo:"A001",status:"DRAFT",replayed:true}));
    } else if (req.url.includes("denied")) {
      res.writeHead(403);
      res.end(token);
    } else res.end(JSON.stringify(req.method==="POST"?{billNo:"A001",status:"DRAFT"}:{items:[]}));
  });
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  // Shorten only the child timeout. Still exercise real fetch, abort and stdio.
  const preload="const timeout=AbortSignal.timeout; AbortSignal.timeout=ms=>timeout(Math.min(ms,1500))";
  const child=spawn(process.execPath,["--import","data:text/javascript,"+encodeURIComponent(preload),fileURLToPath(new URL("../../integrations/bld-erp-mcp/server.mjs",import.meta.url))],
    {env:{BLD_ERP_BASE_URL:"http://127.0.0.1:"+server.address().port,BLD_ERP_API_TOKEN:token}});
  const exit=once(child,"exit");
  t.after(async ()=>{
    child.stdin.end();
    if (child.exitCode===null) child.kill();
    await exit;
    server.closeAllConnections();
    await new Promise(resolve=>server.close(resolve));
  });
  const output=createInterface({input:child.stdout})[Symbol.asyncIterator]();
  let id=0,stderr="";
  child.stderr.on("data",data=>{stderr+=data});
  async function rpc(method,params={}) {
    child.stdin.write(JSON.stringify({jsonrpc:"2.0",id:++id,method,params})+"\n");
    const {value}=await output.next();
    assert.ok(value && !value.includes(token));
    const reply=JSON.parse(value);
    assert.equal(reply.jsonrpc,"2.0");
    assert.equal(reply.id,id);
    return reply;
  }
  const init=await rpc("initialize",{protocolVersion:"2025-06-18"});
  assert.equal(init.result.protocolVersion,"2025-06-18");
  child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
  const {tools}=(await rpc("tools/list")).result;
  assert.deepEqual((await rpc("ping")).result,{});
  assert.equal((await rpc("unknown")).error.code,-32601);
  for (const [line,code] of [["{",-32700],["[]",-32600],["汉".repeat(360000),-32600]]) {
    child.stdin.write(line+"\n");
    assert.equal(JSON.parse((await output.next()).value).error.code,code);
  }
  assert.deepEqual((await rpc("ping")).result,{});
  for (const tool of tools) assert.equal(tool.annotations.idempotentHint,!tool.name.includes("create"));
  assert.equal(tools.length,21);
  const paths={
    erp_purchase_analytics:"analytics/purchase",erp_production_analytics:"analytics/production",
    erp_outsourcing_analytics:"analytics/outsourcing",erp_quality_analytics:"analytics/quality",erp_boss_brief:"analytics/boss-brief",
    erp_sales_trends:"analytics/sales-trends",erp_inventory_analytics:"analytics/inventory",
    erp_inventory_movements:"analytics/inventory-movements",erp_bom_kitting:"analytics/bom-kitting",
    erp_trade_and_margin:"analytics/trade-and-margin",
    erp_query_shortage:"shortage",erp_sales_analytics:"analytics/sales",
    erp_whoami:"whoami",erp_query_stock:"stock",erp_search_materials:"materials",
    erp_query_sales_orders:"sales-orders",erp_query_purchase_orders:"purchase-orders",
    erp_query_production_tasks:"production-tasks",erp_query_price_history:"prices/history",
    erp_create_sales_order_draft:"drafts/sales-orders",erp_create_purchase_order_draft:"drafts/purchase-orders"
  };
  assert.deepEqual(tools.map(t=>t.name).sort(),Object.keys(paths).sort());
  const dates={dateFrom:"2026-01-01",dateTo:"2026-12-29"};
  const filters={...dates,product:" 甲 & X-2 "};
  const stats={...filters,customer:"客户 A",basis:"OUTBOUND",topN:5,comparePreviousYear:true,
    compareFrom:"2025-01-01",compareTo:"2025-12-29"};
  const draft={partnerCode:"S",lines:[{productCode:"P",warehouseCode:"W",qty:1,unitPrice:2,taxRate:13}]};
  const business={
    erp_purchase_analytics:{...dates,product:"轴",supplier:"甲",currency:"USD",comparePreviousYear:true,topN:50},
    erp_production_analytics:{...dates,workshop:"一车间",product:"轴",topN:3},
    erp_outsourcing_analytics:{...dates,vendor:"乙",product:"管",topN:1},
    erp_quality_analytics:{...dates,product:"管",topN:10},
    erp_boss_brief:{window:"WEEK"},
    erp_sales_trends:{...dates,basis:"OUTBOUND",granularity:"QUARTER",comparePreviousYear:true,topN:50},
    erp_inventory_analytics:{q:"物料",warehouseCode:"W",dormantDays:3650,topN:1},
    erp_inventory_movements:{...dates,q:"物料",warehouseCode:"W",page:200,size:50},
    erp_bom_kitting:{productCode:"CP-001",qty:"22.1234"},
    erp_trade_and_margin:{...dates,supplier:"甲",customer:"乙",currency:"USD",comparePreviousYear:false}
  };
  for (const [name,path] of Object.entries(paths)) {
    const write=path.startsWith("drafts/");
    const args=write?draft:["stock","shortage"].includes(path)?{q:"甲 & 乙",warehouseCode:"WH-1",page:2,size:7}
      :path.endsWith("-orders")?filters:path==="analytics/sales"?stats:business[name]??{};
    assert.equal(tools.find(t=>t.name===name).annotations.readOnlyHint,!write);
    assert.equal(tools.find(t=>t.name===name).annotations.destructiveHint,false);
    const {result}=await rpc("tools/call",{name,arguments:args});
    assert.equal(result.isError,false);
    const last=calls.at(-1);
    assert.equal(last.method,write?"POST":"GET");
    assert.equal(last.url.split("?")[0],"/api/open/v1/"+path);
    assert.equal(last.headers.authorization,"Bearer "+token);
    if (!write) assert.deepEqual(Object.fromEntries(new URL(last.url,"http://localhost").searchParams),
      Object.fromEntries(Object.entries(args).map(([key,value])=>[key,String(value)])));
    if (write) {
      const key=last.headers["x-idempotency-key"];
      assert.ok(key && result.content[0].text.includes(key));
      assert.match(result.content[0].text,/已创建草稿，等待真人审核/);
      await rpc("tools/call",{name,arguments:{...draft,idempotencyKey:key}});
      assert.equal(calls.at(-1).headers["x-idempotency-key"],key);
      assert.deepEqual(JSON.parse(calls.at(-1).body),draft);
    }
  }
  assert.equal((await rpc("tools/call",{name:"erp_query_stock",arguments:{q:"denied"}})).result.isError,true);
  for(const q of ["redirect","declared","stream","timeout"]) {
    const reply=await rpc("tools/call",{name:"erp_query_stock",arguments:{q}});
    assert.equal(reply.result.isError,true);
    assert.doesNotMatch(reply.result.content[0].text,/127\.0\.0\.1|bld_live_|TimeoutError/);
  }
  for (const name of ["erp_sales_analytics","erp_query_shortage"]) {
    for (const q of ["denied","timeout"]) {
      const args=name==="erp_query_shortage"?{q}:{...dates,product:q};
      const reply=await rpc("tools/call",{name,arguments:args});
      assert.equal(reply.result.isError,true);
      assert.doesNotMatch(reply.result.content[0].text,/127\.0\.0\.1|bld_live_|TimeoutError/);
    }
  }
  assert.ok(!calls.some(c=>c.url.includes("should-not-follow")));
  const exact="100000000000.000001", name="erp_create_sales_order_draft";
  const timeout=await rpc("tools/call",{name,arguments:{...draft,idempotencyKey:"write-timeout"}});
  assert.equal(calls.at(-1).headers["x-idempotency-key"],"write-timeout");
  assert.equal(timeout.result.isError,true);
  assert.match(timeout.result.content[0].text,/结果未确认.*write-timeout/);
  const args={...draft,idempotencyKey:"repeat",lines:[{...draft.lines[0],unitPrice:exact,qty:"10.0000",taxRate:"13.00"}]};
  const replay=await rpc("tools/call",{name,arguments:args});
  assert.match(replay.result.content[0].text,/已复用原幂等回执.*查询当前单据状态/);
  assert.deepEqual(JSON.parse(calls.at(-1).body).lines,args.lines);
  const validArgs={dateFrom:"2024-02-29",dateTo:"2029-02-28",currency:"USD",comparePreviousYear:false};
  assert.equal((await rpc("tools/call",{name:"erp_sales_analytics",arguments:validArgs})).result.isError,false);
  const sent=new URL(calls.at(-1).url,"http://localhost").searchParams;
  assert.equal(sent.get("comparePreviousYear"),"false");
  assert.equal(sent.get("currency"),"USD");
  for (const mode of ["TASK","PLAN"])
    assert.equal((await rpc("tools/call",{name:"erp_bom_kitting",arguments:{mode,billNo:"X",page:2}})).result.isError,false);
  for (const name of ["erp_outsourcing_analytics","erp_boss_brief"])
    assert.equal((await rpc("tools/call",{name,arguments:{}})).result.isError,false);
  const before=calls.length;
  for (const name of Object.keys(paths))
    assert.equal((await rpc("tools/call",{name,arguments:{accountSetId:"other"}})).error.code,-32602);
  for (const [name,args] of Object.entries(business)) {
    const bad={
      erp_purchase_analytics:[{topN:0},{currency:"BAD"},{comparePreviousYear:"false"}],
      erp_production_analytics:[{topN:51},{workshop:123}],
      erp_outsourcing_analytics:[{dateTo:undefined},{topN:0}],
      erp_quality_analytics:[{topN:1.1},{topN:51}],
      erp_boss_brief:[{window:"YEAR"},{window:"today"},{window:"TODAY "},{dateFrom:"2026-01-01"}],
      erp_sales_trends:[{granularity:"WEEK"},{topN:51},{basis:"BAD"},{product:"X\u0085"}],
      erp_inventory_analytics:[{q:"x\n"},{dormantDays:0},{dormantDays:3651},{topN:1.2}],
      erp_inventory_movements:[{q:"x\u007f"},{size:51},{page:201}],
      erp_bom_kitting:[{qty:-1},{qty:"-2"},{q:"extra"},{qty:0},{mode:"TASK"},{qty:"1.00001"},{productCode:" "},{productCode:"X\t"},{qty:undefined}],
      erp_trade_and_margin:[{supplier:"x\r"},{currency:"ZZZ"},{topN:0},{comparePreviousYear:"true"}]
    }[name];
    const keys={erp_purchase_analytics:["supplier","product"],erp_production_analytics:["workshop","product"],
      erp_outsourcing_analytics:["vendor","product"],erp_quality_analytics:["product"],erp_boss_brief:["window"],
      erp_sales_trends:["customer","product"],erp_inventory_analytics:["q","warehouseCode"],
      erp_inventory_movements:["q","warehouseCode"],erp_bom_kitting:["productCode"],erp_trade_and_margin:["supplier","customer","product"]};
    for (const key of keys[name]) for (const value of [" \u3000 ","x\u0000"]) bad.push({[key]:value});
    if (["erp_sales_trends","erp_trade_and_margin","erp_purchase_analytics"].includes(name))
      bad.push({dateFrom:"0001-01-01",dateTo:"0001-12-31",comparePreviousYear:true});
    if (args.dateFrom) bad.push({dateFrom:undefined},{dateTo:"2026-02-29"},{dateFrom:"2020-01-01"},{dateFrom:"2027-01-01"});
    for (const override of [...bad,{accountSetId:"other"}])
      assert.equal((await rpc("tools/call",{name,arguments:{...args,...override}})).error.code,-32602);
  }
  for (const args of [{},{mode:"INVALID"},{mode:"PLAN",q:"  "},{mode:"TASK",billNo:"\u0000"},{mode:"TASK",billNo:" "}])
    assert.equal((await rpc("tools/call",{name:"erp_bom_kitting",arguments:args})).error.code,-32602);
  const trial=JSON.stringify({jsonrpc:"2.0",id:++id,method:"tools/call",params:{name:"erp_bom_kitting",arguments:business.erp_bom_kitting}});
  child.stdin.write(trial.replace('"22.1234"',"999999999999.9999")+"\n");
  assert.equal(JSON.parse((await output.next()).value).error.code,-32602);
  for (const args of [{...draft,partnerCode:" "},...["productCode","warehouseCode"].map(key=>({...draft,lines:[{...draft.lines[0],[key]:"　"}]}))])
    assert.equal((await rpc("tools/call",{name,arguments:args})).error.code,-32602);
  assert.equal(calls.length,before);
  for (const args of [{q:"\u0000"},{q:"x\u0001"},{warehouseCode:"A\u007f"},{warehouseCode:"x".repeat(81)},
    {page:201},{size:0},{product:"X"}])
    assert.equal((await rpc("tools/call",{name:"erp_query_shortage",arguments:args})).error.code,-32602);
  for (const name of ["erp_query_sales_orders","erp_query_purchase_orders","erp_sales_analytics"])
    for (const changes of [{dateFrom:"2026-02-31"},{dateTo:"0000-01-01"},{dateFrom:"2027-01-01"},
      {dateFrom:"2020-01-01"},{dateFrom:"2024-02-29",dateTo:"2029-03-01"},{product:"X\nY"}])
      assert.equal((await rpc("tools/call",{name,arguments:{...dates,...changes}})).error.code,-32602);
  for (const args of [{...draft,remark:"x\u0000"},{...draft,billDate:"2025-02-29"},
    {...draft,lines:[{...draft.lines[0],warehouseCode:"w\u001f"}]}])
    assert.equal((await rpc("tools/call",{name,arguments:args})).error.code,-32602);
  for (const args of [{},{...dates,topN:0},{...dates,topN:51},{...dates,topN:1.1},{...dates,basis:"OTHER"},
    {...dates,comparePreviousYear:"true"},{...dates,comparePreviousYear:"false"},{...dates,currency:"XYZ"},
    {...dates,compareFrom:"2024-01-01"},{...dates,compareTo:"2024-12-31"},
    {...dates,compareFrom:"2024-03-01",compareTo:"2024-02-29"},
    {...dates,compareFrom:"2018-03-01",compareTo:"2024-02-29"},
    {...dates,compareFrom:"2024-02-30",compareTo:"2024-03-01"}]) {
    assert.equal((await rpc("tools/call",{name:"erp_sales_analytics",arguments:args})).error.code,-32602);
  }
  for (const price of [exact,"1000000000000","1.1234567","9007199254740993"]) {
    const request=JSON.stringify({jsonrpc:"2.0",id:++id,method:"tools/call",params:{name,arguments:args}});
    child.stdin.write(request.replace(JSON.stringify(exact),price)+"\n");
    assert.equal(JSON.parse((await output.next()).value).error.code,-32602);
  }
  for (const value of ["1.1234567","-1","1e99",1e20]) {
    const reply=await rpc("tools/call",{name,arguments:{...draft,lines:[{...draft.lines[0],unitPrice:value}]}});
    assert.equal(reply.error.code,-32602);
  }
  assert.equal((await rpc("tools/call",{name:"erp_query_stock",arguments:{size:101}})).error.code,-32602);
  assert.equal((await rpc("tools/call",{name:"erp_create_sales_order_draft",arguments:{...draft,status:"AUDITED"}})).error.code,-32602);
  assert.equal(calls.length,before);
  child.stdin.end();
  assert.equal((await exit)[0],0);
  assert.equal(stderr,"");
});

test("MCP 拒绝非法源且不回显连接信息",async ()=>{
  for (const base of ["bad","file:///","http://private:private@localhost","https://localhost/private"]) {
    const child=spawn(process.execPath,[fileURLToPath(new URL("../../integrations/bld-erp-mcp/server.mjs",import.meta.url))],
      {env:{BLD_ERP_BASE_URL:base,BLD_ERP_API_TOKEN:"bld_live_"+"a".repeat(64)}});
    const exit=once(child,"exit");
    let output="",stderr="";
    child.stdout.on("data",x=>{output+=x});
    child.stderr.on("data",x=>{stderr+=x});
    child.stdin.end(JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/call",params:{name:"erp_whoami"}})+"\n");
    assert.equal((await exit)[0],0);
    assert.equal(JSON.parse(output).result.isError,true);
    assert.doesNotMatch(output,/private|bld_live_/);
    assert.equal(stderr,"");
  }
});

const frontend=createRequire(new URL("../../frontend/package.json",import.meta.url));
const vue=frontend("vue");
const {parse,compileScript}=frontend("vue/compiler-sfc");
const read=path=>readFileSync(new URL("../../frontend/src/"+path,import.meta.url),"utf8");
const page=read("modules/system/api-tokens/ApiTokensPage.vue");
const app=read("app/App.vue");
const token="bld_live_"+"b".repeat(64);
const component=compileScript(parse(page).descriptor,{id:"api-tokens"}).content
  .replace(/^import .*$/gm,"").replace("export default","const pageComponent=");
function setup(fetch, zone="Asia/Shanghai") {
  const props=vue.reactive({accountSetId:"first",isPlatformAdmin:true});
  const events=[],writes=[],ranges=[];
  const block={textContent:token};
  let dispose;
  const env={
    ...outputFixture(),...vue,matching,instructions,scopesFor,states,fetch,
    useSessionStore:()=>({accountTimeZone:vue.ref(zone)}),supportsAccountZone,accountInstant,AppDateInput:{},AppNumberInput:{},_defineComponent:vue.defineComponent,SettingsShell:{},StatusBadge:{},TableCore:{},AppSearchTagInput:{},AppSearchEmpty:{},
    onMounted(){},onBeforeUnmount(fn){dispose=fn},
    window:{location:{origin:"http://erp.test"},dispatchEvent:e=>events.push(e.type),
      getSelection:()=>({removeAllRanges(){},addRange:r=>ranges.push(r.node)})},
    document:{createRange:()=>({selectNodeContents(node){this.node=node}})},
    copyNumber:async()=>false, dialogDismiss:(close,busy)=>({close(){if (!busy()) close()}}),
    showLayer:dialog=>{dialog.open=true;return ()=>{dialog.open=false}}
  };
  const keys=["useOutputTask","runOutputTransfer","useSessionStore","supportsAccountZone","accountInstant","AppDateInput","AppNumberInput","ref","toRefs","computed","watch","nextTick","matching","instructions","scopesFor","states","fetch","_defineComponent",
    "SettingsShell","StatusBadge","TableCore","AppSearchTagInput","AppSearchEmpty","onMounted","onBeforeUnmount","window","document","copyNumber","dialogDismiss","showLayer"];
  const compiled=Function(...keys,stripTypeScriptTypes(component)+"\nreturn pageComponent")(...keys.map(k=>env[k]));
  const vm=compiled.setup(props,{expose(){},emit:(kind,value)=>writes.push([kind,value])});
  vm.modal.value={open:false,querySelectorAll:()=>[block]};
  vm.form.value.scopes=["master.product.read"];
  return {...vm,props,events,writes,ranges,block,dispose};
}
const list=()=>Response.json({items:[],labels:{},roles:[],accounts:[]});

test("密钥页面写锁跨页签，在读取中仍可关闭，复制失败选中明文，关闭和卸载清零",async ()=>{
  const post=Promise.withResolvers(), read=Promise.withResolvers();
  const vm=setup((_,o)=>o.method?post.promise:read.promise);
  await vm.show("新建 API 密钥");
  vm.form.value.scopes=["master.product.read"];
  const work=vm.write(vm.create);
  vm.backdrop.close();
  assert.ok(vm.modal.value.open && vm.writing.value);
  post.resolve(Response.json({token}));
  await work;
  assert.deepEqual(vm.writes,[["writing",true],["writing",false]]);
  assert.ok(vm.loading.value && !vm.writing.value);
  assert.equal(vm.secret.value,token);
  await vm.copy(token);
  assert.deepEqual(vm.ranges,[vm.block]);
  vm.backdrop.close();
  assert.equal(vm.secret.value,"");
  assert.equal(vm.modal.value.open,false);
  read.resolve(list());
  vm.secret.value=token;
  vm.dispose();
  assert.equal(vm.secret.value,"");
  vm.modal.value=undefined;
  await vm.copy(token);
  assert.match(page,/我已保存/);
  assert.match(app,/<ApiTokensPage[^>]*session\.accountSetId\.value[^>]*@writing="markTokenWriting"/);
  const tab={};
  const fn=app.match(/function markTokenWriting[^]*?\n}/)[0];
  const pending=Function("partnerTab",stripTypeScriptTypes(fn)+";return markTokenWriting")(id=>id==="api-tokens" && tab);
  for(const value of [true,false]) {pending(value);assert.equal(tab.pendingWrites,Number(value))}
});

test("密钥页面 409 账套冲突优先清零，403 刷新权限，失效请求不污染新会话",async ()=>{
  for(const status of [409,403]) {
    const vm=setup();
    await vm.show("请立即保存密钥");
    vm.secret.value=token;
    assert.throws(()=>vm.checked(new Response(null,{status,headers:{"X-Account-Conflict":"true"}}),
      new AbortController().signal),status===409?/账套已切换/:/管理员/);
    assert.equal(vm.secret.value,"");
    assert.deepEqual(vm.events,status===403?["partner-permission-refresh"]:[]);
    vm.dispose();
  }
  for(const key of ["accountSetId","isPlatformAdmin"]) {
    const read=Promise.withResolvers();
    const vm=setup(()=>read.promise);
    await vm.show("请立即保存密钥");
    vm.secret.value=token;
    const loading=vm.load();
    vm.props[key]=key==="accountSetId"?"other":false;
    assert.equal(vm.secret.value,"");
    assert.equal(vm.modal.value.open,false);
    read.resolve(new Response(null,{status:403}));
    await loading;
    assert.deepEqual(vm.events,[]);
    vm.dispose();
  }
});

test("密钥列表收到 403 时清除密钥并刷新权限",async ()=>{
  const vm=setup(()=>new Response(null,{status:403}));
  vm.secret.value=token;
  await vm.load();
  assert.equal(vm.secret.value,"");
  assert.deepEqual(vm.events,["partner-permission-refresh"]);
  vm.dispose();
});

test("浏览器不识别账套时区时禁止按显示回退时区创建密钥",async()=>{
  const zone="Unsupported/Account"
  const expiry="2099-01-01T10:00"
  assert.ok(Number.isNaN(accountInstant(expiry,zone)))
  let calls=0
  const vm=setup(()=>{calls++},zone)
  vm.form.value.expiresAt=expiry
  await vm.write(vm.create)
  assert.match(vm.error.value,/无法识别账套时区/)
  assert.equal(calls,0)
  assert.equal(vm.needsCheck.value,false)
  vm.dispose()
})

test("密钥页面拒绝无效日期，创建超时、502、504 或解析失败先核对列表，旧读取不得覆盖",async ()=>{
  for(const failure of [()=>Promise.reject(new DOMException("timeout","TimeoutError")),()=>new Response("{"),
    ()=>new Response(null,{status:502}),()=>new Response(null,{status:504})]) {
    const calls=[],read=Promise.withResolvers();
    const vm=setup((_,o)=>{calls.push(o.method??"GET");return o.method?failure():read.promise});
    for(const expiresAt of ["invalid","2020-01-01"]) {
      vm.form.value.expiresAt=expiresAt;
      await vm.write(vm.create);
      assert.match(vm.error.value,/有效期/);
    }
    vm.form.value.expiresAt="";
    const work=vm.write(vm.create);
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(calls,["POST","GET"]);
    assert.equal(vm.writing.value,true);
    assert.equal(vm.needsCheck.value,true);
    await vm.write(vm.create);
    assert.deepEqual(calls,["POST","GET"]);
    read.resolve(list());
    await work;
    assert.equal(vm.writing.value,false);
    assert.equal(vm.needsCheck.value,false);
    assert.match(vm.error.value,/核对/);
    vm.dispose();
  }
  const slow=Promise.withResolvers();
  let i=0;
  const vm=setup(()=>i++?list():slow.promise);
  const old=vm.load();
  await vm.load();
  slow.resolve(Response.json({items:[{name:"旧值"}]}));
  await old;
  assert.deepEqual(vm.data.value.items,[]);
  vm.dispose();
});

test("吊销需二次确认并使用行版本，审计标签为中文",async ()=>{
  const calls=[], post=Promise.withResolvers();
  let signal, reads=0;
  const vm=setup((path,options)=>{
    if (!options.method) { reads++; return list(); }
    signal=options.signal;
    calls.push([path,JSON.parse(options.body)]);
    return post.promise;
  });
  await vm.show("吊销密钥",{id:"key",version:3});
  assert.equal(calls.length,0);
  assert.match(page,/@click="write\(revoke\)">确认吊销/);
  const writing=vm.write(vm.revoke);
  vm.close();
  await vm.write(vm.revoke);
  assert.equal(vm.modal.value.open,true);
  assert.equal(reads,0);
  assert.equal(signal.aborted,false);
  post.resolve(new Response(null,{status:204}));
  await writing;
  assert.equal(reads,1);
  assert.equal(signal.aborted,false);
  assert.deepEqual(calls,[["/api/system/api-tokens/revoke",{id:"key",expectedVersion:3}]]);
  assert.equal(vm.modal.value.open,false);
  assert.equal(auditLabels.action.API_CREATE_DRAFT,"接口建草稿");
  assert.equal(auditLabels.action.REVOKE,"吊销密钥");
  assert.equal(auditLabels.targetType.sys_api_token,"开放接口密钥");
  vm.dispose();
});
