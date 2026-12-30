import { PERMISSIONS } from "../../frontend/src/shared/standards/permissions/permissionCatalog.generated.ts"
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire, stripTypeScriptTypes } from "node:module";
import * as model from "../../frontend/src/modules/workbench/model.ts";

const frontend = createRequire(new URL("../../frontend/package.json", import.meta.url));
const vue = frontend("vue");
const { transformSync } = createRequire(frontend.resolve("vite"))("esbuild");
const read = path => readFileSync(new URL("../../" + path, import.meta.url), "utf8");
function load(path, imports = {}, fetch, window) {
  const module = {exports:{}};
  const js = transformSync(stripTypeScriptTypes(read("frontend/src/modules/" + path + ".ts")), {format:"cjs"}).code;
  Function("module", "exports", "require", "fetch", "window", js)(module,module.exports,id => id.endsWith('permissionCatalog.generated.ts') ? { PERMISSIONS } : imports[id],fetch,window);
  return module.exports;
}

test("menu keys and any-of permissions match the tenant pin whitelist", () => {
  const { moduleCatalog } = load("catalog", {"./inventory/stock-alert/definition":load("inventory/stock-alert/definition")});
  const entries = moduleCatalog.flatMap(m => m.groups.flatMap(g => g.entries));
  const hidden = ["role-permission-settings","product-name-list","product-category-list"];
  const { deliveryEntryPolicies } = load("../app/deliveryEntryPolicy.generated");
  const menu = Object.fromEntries(entries.filter(e => !hidden.includes(e.id) && deliveryEntryPolicies[e.id]?.accessible).map(e => [e.id,e.permissions || [e.permission]]));
  const java = read("backend/src/main/java/com/bld/erp/workbench/WorkbenchEntries.java");
  const allowed = Object.fromEntries([...java.matchAll(/MENU\.put\("([^"]+)", List\.of\(([^)]*)\)/g)]
    .map(([,id,codes]) => [id,JSON.parse("["+codes+"]")]));
  // Desktop capture uses the controller's anyOf contract. Server-side pinning still requires view.
  assert.deepEqual(menu["sales-shipment-photos"],["sales.shipment_photo.view","sales.shipment_photo.capture"]);
  assert.deepEqual(allowed,{...menu, "sales-shipment-photos":["sales.shipment_photo.view"]});
  for (const card of [...model.metrics,...model.warnings]) assert.ok(menu[card.entry]);
});

test("moving a pinned entry is stable and ignores an unrelated drop", () => {
  const pins = ["a","b","c"];
  assert.deepEqual(model.movePin(pins,"a","c"), ["b","c","a"]);
  assert.deepEqual(model.movePin(pins,"c","b"), ["a","c","b"]);
  assert.equal(model.movePin(pins,"x","a"),pins);
  assert.deepEqual(pins,["a","b","c"]);
});

test("recent pages deduplicate reopened bills and keep eight, without rounding money", () => {
  let recent = [];
  for (let i=0; i<10; i++) recent=model.remember(recent,{id:"t"+i,type:"salesOrder",billNo:"S"+i});
  recent=model.remember(recent,{id:"new",type:"salesOrder",billNo:"S3"});
  assert.deepEqual(recent.map(row=>row.id), ["new","t9","t8","t7","t6","t5","t4","t2"]);
  assert.equal(model.displayMetric("9007199254740993.04"),"9,007,199,254,740,993.04");
  assert.deepEqual([-1,0,3].map(model.countdown),["超期 1 天","剩 0 天","剩 3 天"]);
});

const dependencies = {vue,"./model":model,"../../services/clientUuid":load("../services/clientUuid")};

test("scope change cancels old results, saves only to the current account and refetches on home", async () => {
  const calls = [];
  const {useWorkbench} = load("workbench/useWorkbench",dependencies, (path,options) =>
    new Promise(resolve=>calls.push({path,options,reply:(data,ok=true)=>resolve({ok,json:()=>data})})));
  const context = vue.ref("first"), home = vue.ref(true);
  const scope = vue.effectScope();
  const board = scope.run(()=>useWorkbench(()=>context.value,()=>context.value,()=>home.value));
  const tick = () => new Promise(resolve=>setImmediate(resolve));
  try {
    context.value="next";
    assert.equal(calls.length,4);
    assert.ok(calls.slice(0,2).every(c=>c.options.signal.aborted));
    calls[2].reply({version:7,pinnedEntries:["b"],visibleSections:{pins:false}});
    calls[3].reply({today:"new"});
    calls[0].reply({pinnedEntries:["a"]});
    calls[1].reply({today:"old"});
    await tick();
    assert.equal(board.summary.value.today,"new");
    board.toggle("c");
    board.toggle("d");
    assert.equal(calls.length,5);
    assert.equal(calls[4].options.method,"PUT");
    assert.equal(calls[4].options.headers["X-Account-Set-Id"],"next");
    const {requestId,...change} = JSON.parse(calls[4].options.body);
    assert.match(requestId,/^[a-f0-9-]{36}$/);
    assert.deepEqual(change,{pinnedEntries:["b","c"],visibleSections:{pins:true},expectedVersion:7});
    calls[4].reply(null,false);
    await tick();
    assert.deepEqual(board.preferences.value.pinnedEntries,["b"]);
    assert.ok(board.layoutError.value);
    home.value=false;
    assert.equal(board.summary.value,undefined);
    home.value=true;
    assert.equal(calls[5].path,"/api/workbench/summary");
  } finally { scope.stop(); }
  assert.equal(calls.at(-1).options.signal.aborted,true);
});

function workbenchPage(document, Node) {
  const {parse,compileScript} = frontend("vue/compiler-sfc");
  const filename = "frontend/src/modules/workbench/WorkbenchPage.vue";
  const {descriptor} = parse(read(filename), {filename});
  const script = compileScript(descriptor, {id:"workbench",inlineTemplate:true});
  const js = transformSync(script.content,{loader:"ts",format:"cjs"}).code;
  const module = {exports:{}};
  const imports = {vue,"./model":model,"./useBoardSort":load("workbench/useBoardSort",dependencies),"../shell/ShellIcon.vue":()=>null,"./PinButton.vue":()=>null};
  Function("module","exports","require","document","Node",js)(module,module.exports,key=>imports[key],document,Node);
  const close = parse(read("frontend/src/components/ui/ModalClose.vue")).descriptor;
  const code = compileScript(close,{id:"modal-close",inlineTemplate:true}).content;
  const compiled = {exports:{}};
  Function("module","exports","require",transformSync(code,{loader:"ts",format:"cjs"}).code)(
    compiled,compiled.exports,key=>key==="vue" ? vue : {});
  module.exports.default.components = {ModalClose:compiled.exports.default};
  return module.exports.default;
}

test("desktop home renders independent deadlines, filtered pins, and an empty audit queue", async () => {
  const Page=workbenchPage();
  const entries = model.warnings.map(card=>({id:card.entry,label:card.label,module:"工厂",mode:"form"}));
  const deadlines = Object.fromEntries(model.warnings.map((card,i) =>
    [card.key,[{billNo:"BILL-"+i,date:"2026-12-31",days:i-1}]]));
  const render = (visibleSections,menu=entries) => frontend("vue/server-renderer").renderToString(vue.h(Page,{
    account:"工厂",entries:menu,preferences:{productionReadable:true,pinnedEntries:["sales-order-form","production-task-form"],visibleSections},
    summary:{today:"2026-12-31",timeZone:"Asia/Shanghai",metrics:{pending:"12"},deadlines,approvals:[]},
    saving:false,layoutError:"",summaryError:"",recent:[]
  }));
  const first=await render({});
  assert.match(first,/wb-tile[^>]+draggable="true"/);
  assert.doesNotMatch(first,/左移|右移|wb-edit|wb-left/);
  const page=read("frontend/src/modules/workbench/WorkbenchPage.vue");
  assert.match(page,/class="wb-link" @click="emit\('open',entry.id\)"/);
  assert.match(page,/<PinButton class="wb-unpin".*pinned.*@toggle="emit\('toggle',entry.id\)"/);
  assert.match(read("frontend/src/modules/workbench/workbench.css"),/\.wb-tile:not\(:hover,:focus-within\) \.wb-unpin/);
  const events=[];
  const drag=page.slice(page.indexOf("const dragging ="),page.indexOf("</script>"));
  const {start,drop}=Function("ref","emit",stripTypeScriptTypes(drag)+";return {start,drop}")(vue.ref,(...args)=>events.push(args));
  start({},"sales-order-form");
  drop("production-task-form");
  drop("sales-order-form");
  assert.deepEqual(events,[["move","sales-order-form","production-task-form"]]);
  assert.match(first,/wb-config-head.*自定义工作台.*关闭自定义工作台/s);
  for (const text of ["Asia/Shanghai","超期 1 天","剩 0 天","剩 1 天","BILL-0","BILL-1","BILL-2","暂无待审核单据"])
    assert.ok(first.includes(text),text);
  const hidden=await render({productionTask:false});
  assert.doesNotMatch(hidden,/BILL-1/);
  assert.match(hidden,/BILL-0.*BILL-2/s);
  const revoked=await render({},entries.slice(1));
  assert.doesNotMatch(revoked,/销售订单|BILL-0/);
});

const tick = () => new Promise(resolve=>setImmediate(resolve));
const initial = {productionReadable:true,version:2,pinnedEntries:[],visibleSections:{}};

test("same-role revocation clears old deadlines on refusal and fences late summaries during reload",async()=>{
  for (const status of [400,403,200]) {
    const scope=vue.effectScope(), events=[], reads=[];
    const allowed={...initial,productionReadable:true,visibleSections:{"productionTask:HJ":false}};
    const denied={...initial,productionReadable:false};
    const old={deadlines:{productionTask:[{billNo:"OLD"}]},productionTaskDeadlines:{workshops:[{workshopName:"焊接"}]}};
    let current=allowed;
    const {useWorkbench}=load("workbench/useWorkbench",dependencies,async(path,init)=>{
      if (init.method==="PUT") return Response.json(denied,{status});
      if (path.endsWith("preferences")) return Response.json(await current);
      return new Promise(resolve=>reads.push({signal:init.signal,reply:data=>resolve(Response.json(data))}));
    },{dispatchEvent:event=>events.push(event.type)});
    const board=scope.run(()=>useWorkbench(()=>"same",()=>"A",()=>true));
    try {
      reads[0].reply(old);
      await tick();
      assert.equal(board.summary.value.deadlines.productionTask[0].billNo,"OLD");
      current=denied;
      await board.layout({...allowed,visibleSections:{...allowed.visibleSections,recent:false}});
      assert.equal(board.summary.value?.productionTaskDeadlines,undefined);
      assert.equal(board.summary.value?.deadlines.productionTask,undefined);
      assert.equal(events.includes("partner-permission-refresh"), status !== 400);
      void board.refresh();
      const stale=reads.at(-1);
      await board.layout();
      assert.equal(stale.signal.aborted,true);
      stale.reply(old);
      reads.at(-1).reply({deadlines:{}});
      await tick();
      assert.equal(board.preferences.value.productionReadable,false);
      assert.deepEqual(board.summary.value.deadlines,{});
      void board.refresh();
      reads.at(-1).reply(old);
      await tick();
      assert.equal(board.summary.value?.productionTaskDeadlines,undefined);
      assert.equal(board.summary.value?.deadlines.productionTask,undefined);

      // Inverse arrival order. A stale summary wins the network race but cannot survive the denial.
      let finish;
      current=new Promise(resolve=>{ finish=resolve; });
      const reload=board.layout();
      reads.at(-1).reply(old);
      await tick();
      assert.equal(board.preferences.value,undefined);
      finish(denied);
      await reload;
      assert.equal(board.summary.value,undefined);
      assert.match(board.layoutError.value,/重新加载/);
    } finally { scope.stop(); }
  }
});

test("account fence precedes ordinary preference conflict handling for GET and PUT", async () => {
  const scope=vue.effectScope();
  let conflict=false;
  const {useWorkbench}=load("workbench/useWorkbench",dependencies,async (path,init) =>
    !conflict && init.method==="GET" ? Response.json(initial)
      : new Response(null,{status:409,headers:conflict?{"X-Account-Conflict":"true"}:{}}));
  const board=scope.run(()=>useWorkbench(()=>"A",()=>"A",()=>true));
  try {
    await tick();
    await board.layout({reset:true});
    assert.match(board.layoutError.value,/其他页面/);
    conflict=true;
    await Promise.all([board.layout({reset:true}),board.refresh()]);
    assert.equal(board.layoutError.value,"账套已切换，请刷新后重试");
    assert.equal(board.summaryError.value,board.layoutError.value);
    assert.equal(board.saving.value,false);
  } finally { scope.stop(); }
});

test("timeouts cover fetch and response bodies and preserve the command for a safe retry", async t => {
  t.mock.timers.enable({apis:["setTimeout"]});
  const scope=vue.effectScope(), writes=[];
  const hang=()=>new Promise(()=>{});
  const {useWorkbench}=load("workbench/useWorkbench",dependencies,async (path,options)=>{
    if (options.method==="GET") return Response.json(initial);
    writes.push(options);
    if (writes.length===1) return hang();
    if (writes.length===2) return {ok:true,json:hang};
    return Response.json({...initial,version:3});
  });
  const board=scope.run(()=>useWorkbench(()=>"A",()=>"A",()=>false));
  try {
    await tick();
    for (let i=0;i<2;i++) {
      const pending=board.layout({reset:true});
      await tick();
      t.mock.timers.tick(15001);
      await pending;
      assert.ok(writes[i].signal.aborted);
      assert.equal(board.saving.value,false);
      assert.match(board.layoutError.value,/超时/);
    }
    await board.layout({reset:true});
    assert.equal(new Set(writes.map(w=>w.body)).size,1);
    assert.equal(board.preferences.value.version,3);
    assert.equal(board.layoutError.value,"");
  } finally { scope.stop(); }
});

test("changing roles with unchanged grants clears recents and rejects late responses", async () => {
  const source=read("frontend/src/app/App.vue");
  const session={};
  for (const key of ["masterDataSessionKey","accountSetId","accountSetCode","userRoleCode","platformRoleCode","permissionCodes","isPlatformAdmin"])
    session[key]=vue.ref(key);
  const expr=source.slice(source.indexOf("const homeSessionContext ="),source.indexOf("const recentPages ="));
  const scope=vue.effectScope(), recentPages=vue.ref(["old"]), replies=[];
  const {useWorkbench}=load("workbench/useWorkbench", dependencies, (path,init)=>
    new Promise(resolve=>replies.push({signal:init.signal,reply:data=>resolve(Response.json(data))})));
  const board=scope.run(()=>{
    const home=Function("computed","session","isAuthenticated","accountSetSwitching",expr+";return homeSessionContext;")(
      vue.computed,session,vue.ref(true),vue.ref(false));
    const watch=source.slice(source.indexOf("watch(homeSessionContext,"),source.indexOf("watch(session.masterDataSessionKey, closeShellMenus)"));
    Function("watch","homeSessionContext","recentPages","keyword","recentIds","savedProductFilters","pendingTodosByList",watch)(
      vue.watch,home,recentPages,vue.ref(),vue.ref(),vue.ref(),{});
    return useWorkbench(()=>home.value,()=>"A",()=>true);
  });
  try {
    session.userRoleCode.value="new";
    assert.deepEqual(recentPages.value,[]);
    assert.equal(replies.length,4);
    assert.ok(replies.slice(0,2).every(r=>r.signal.aborted));
    replies[2].reply(initial); replies[3].reply({today:"new"});
    replies[0].reply({...initial,version:7}); replies[1].reply({today:"old"});
    await tick();
    assert.equal(board.preferences.value.version,2);
    assert.equal(board.summary.value.today,"new");
  } finally { scope.stop(); }
});

test("customize closes on button, Escape, outside press and workbench context changes", async () => {
  const handlers = new Map();
  const document = {
    addEventListener: (type, fn) => handlers.set(type,fn),
    removeEventListener: (type, fn) => { if (handlers.get(type)===fn) handlers.delete(type); }
  };
  class Element {
    contains(node) { return node===this || this===settings && node===button; }
    querySelector() { return {focus() {}}; }
  }
  let settings, button;
  const renderer=vue.createRenderer({
    createElement(tag) {
      const el=vue.markRaw(new Element());
      if(tag==="details") settings=el;
      return el;
    },
    patchProp(el,key,old,value) {
      el[key]=value;
      if(key==="aria-label" && value==="关闭自定义工作台") button=el;
    },
    createText:()=>new Element(), createComment:()=>new Element(),
    setElementText(){}, setText(){}, insert(){}, remove(){}, setScopeId(){},
    parentNode:()=>null, nextSibling:()=>null
  });
  const Page=workbenchPage(document,Element);
  const state=vue.reactive({account:"A",entries:[],preferences:initial});
  const app=renderer.createApp({render:()=>vue.h(Page,{...state,recent:[],saving:false,layoutError:"",summaryError:""})});
  app.mount(new Element());
  try {
    settings.open=true;
    handlers.get("pointerdown")({target:button});
    assert.equal(settings.open,true);
    button.onClick({stopPropagation(){}});
    assert.equal(settings.open,false);
    settings.open=true;
    handlers.get("keydown")({key:"Escape"});
    assert.equal(settings.open,false);
    settings.open=true;
    handlers.get("pointerdown")({target:new Element()});
    assert.equal(settings.open,false);
    settings.open=true;
    state.preferences={...initial,version:3};
    await vue.nextTick();
    assert.equal(settings.open,true);
    for (const change of [{account:"B"},{entries:[]},{preferences:undefined}]) {
      settings.open=true;
      Object.assign(state,change);
      await vue.nextTick();
      assert.equal(settings.open,false);
    }
  } finally { app.unmount(); }
  assert.equal(handlers.size,0);
});

test("production warnings and switches share the authorized groups and hide independently",async()=>{
  const Page=workbenchPage();
  const entries=model.warnings.map(card=>({id:card.entry,label:card.label,module:"工厂",mode:"form"}));
  const item=billNo=>({billNo,date:"2026-12-29",days:0});
  const deadlines={salesOrder:[item("SO-1")],purchaseOrder:[item("PO-1")],productionTask:[item("GLOBAL")]};
  const workshops=[
    {workshopCode:"CY",workshopName:"冲压车间",totalCount:1,overdueCount:0,dueSoonCount:1,items:[item("CY-1")]},
    {workshopCode:"HJ",workshopName:"焊接车间",totalCount:11,overdueCount:9,dueSoonCount:2,
      items:Array.from({length:8},(_,i)=>item("HJ-"+(i+1)))},
    {workshopCode:"ZP",workshopName:"装配车间",totalCount:0,overdueCount:0,dueSoonCount:0,items:[]}
  ];
  const render=(visibleSections={},menu=entries,allowed=deadlines,productionReadable=true)=>frontend("vue/server-renderer").renderToString(vue.h(Page,{
    account:"A",entries:menu,preferences:{productionReadable,pinnedEntries:[],visibleSections},recent:[{type:"productionTask",title:"旧单",billNo:"RECENT1"}],saving:false,layoutError:"",summaryError:"",
    summary:{today:"2026-12-29",metrics:{},deadlines:allowed,productionTaskDeadlines:{workshops},approvals:[{type:"productionTask",bills:["AUDIT1"]}]}
  }));
  const page=await render();
  assert.match(page,/SO-1.*PO-1.*冲压车间 · 生产任务.*CY-1.*焊接车间 · 生产任务.*超期 9.*临期 2.*仅显示最急 8 张.*HJ-8.*装配车间 · 生产任务.*暂无临期\/超期/s);
  assert.equal(page.match(/ · 生产任务</g)?.length,6);
  assert.doesNotMatch(page,/未分配车间|生产任务临期\/超期/);
  assert.doesNotMatch(await render({},entries,deadlines,false),/冲压车间|焊接车间|HJ-8|CY-1|GLOBAL|RECENT1|AUDIT1/);
  const hiddenWelding=await render({"productionTask:HJ":false});
  assert.match(hiddenWelding,/aria-checked="false"[^>]*><span>焊接车间 · 生产任务/);
  assert.match(hiddenWelding,/CY-1.*装配车间 · 生产任务/s);
  assert.doesNotMatch(hiddenWelding,/HJ-8|GLOBAL/);
  const allOff={salesOrder:false,purchaseOrder:false,...Object.fromEntries(workshops.map(w=>["productionTask:"+w.workshopCode,false]))};
  assert.doesNotMatch(await render(allOff),/wb-deadlines|GLOBAL/);
  workshops.push({...workshops[0],workshopCode:"CY2",items:[item("NEW")]});
  assert.match(await render(allOff),/冲压车间（CY2） · 生产任务.*NEW/s);
  workshops.push({...workshops[0],workshopName:"其他",workshopCode:"",items:[item("UNASSIGNED")]});
  assert.match(await render(allOff),/未分配车间 · 生产任务.*UNASSIGNED/s);
  assert.doesNotMatch(await render({...allOff,"productionTask:":false}),/UNASSIGNED/);
  workshops.splice(3);
  assert.doesNotMatch(page,/GLOBAL/);
  const legacy=await render({productionTask:false});
  assert.match(legacy,/aria-checked="false"[^>]*><span>冲压车间 · 生产任务/);
  assert.doesNotMatch(legacy,/HJ-8|CY-1|GLOBAL/);
  for(const hidden of [
      await render({},entries.filter(e=>e.id!=="production-task-form")),
      await render({},entries,{salesOrder:deadlines.salesOrder,purchaseOrder:deadlines.purchaseOrder})]){
    assert.doesNotMatch(hidden,/冲压车间|焊接车间|装配车间|HJ-8|CY-1|GLOBAL/);
    assert.match(hidden,/SO-1.*PO-1/s);
  }
  assert.doesNotMatch(await render({deadlines:false}),/HJ-8|CY-1|SO-1|PO-1/);
  assert.match(read("frontend/src/modules/workbench/WorkbenchPage.vue"),/@click="emit\('document',card.key,row.billNo\)"/);
  assert.match(read("frontend/src/modules/workbench/workbench.css"),/\.wb-deadlines \{ display:grid; grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
});

test("opening a workshop from a disabled legacy layout saves only that choice and keeps the bill route", async()=>{
  const Page=workbenchPage({addEventListener(){},removeEventListener(){}},Object);
  const labels=new Map();
  const renderer=vue.createRenderer({
    createElement:tag=>({tag}),createText:()=>({}),createComment:()=>({}),
    patchProp(el,key,old,value){ el[key]=value; },
    setElementText(el,text){ el.text=text; },setText(){},
    insert(el,parent){ el.parent=parent; if (parent.tag==="button" && el.text) labels.set(el.text,parent); },
    remove(){},setScopeId(){},parentNode:el=>el.parent,nextSibling:()=>null
  });
  const workshops=["CY","HJ"].map(code=>({workshopCode:code,workshopName:code,totalCount:1,
    overdueCount:0,dueSoonCount:1,items:[{billNo:code+"1",days:0,date:"2026-12-29"}]}));
  const prefs=vue.ref({...initial,visibleSections:{productionTask:false,salesOrder:false}});
  const events=[];
  const app=renderer.createApp({render:()=>vue.h(Page,{
    account:"A",entries:[{id:"production-task-form"}],preferences:prefs.value,
    recent:[],saving:false,layoutError:"",summaryError:"",
    summary:{metrics:{},deadlines:{productionTask:[]},productionTaskDeadlines:{workshops},approvals:null},
    onSave:change=>{ prefs.value=change; },onDocument:(...args)=>events.push(args)
  })});
  app.mount({});
  try {
    for(const [code,flags] of [["CY",{"productionTask:HJ":false}],["HJ",{}],["CY",{"productionTask:CY":false}]]) {
      labels.get(code+" · 生产任务").onClick();
      await vue.nextTick();
      assert.deepEqual(prefs.value,{...initial,visibleSections:{salesOrder:false,productionTask:true,...flags}});
    }
    labels.get("HJ1").onClick();
    assert.deepEqual(events,[["productionTask","HJ1"]]);
    labels.get("交期临期 / 超期预警").onClick();
    await vue.nextTick();
    labels.get("CY · 生产任务").onClick();
    assert.deepEqual(prefs.value.visibleSections,{salesOrder:false,productionTask:true,deadlines:true,"productionTask:HJ":false});
    await vue.nextTick();
    labels.get("CY · 生产任务").onClick();
    await vue.nextTick();
    const parent=labels.get("交期临期 / 超期预警");
    assert.equal(parent["aria-checked"],false);
    parent.onClick();
    assert.deepEqual(prefs.value.visibleSections,{salesOrder:false,productionTask:true});
  } finally { app.unmount(); }
});

test("workbench orders both surfaces by stable key, appends new workshops and never renders stale ones", async()=>{
  const Page=workbenchPage();
  const entries=model.warnings.map(card=>({id:card.entry,label:card.label}));
  const summary={metrics:{},approvals:[],deadlines:{salesOrder:[],purchaseOrder:[],productionTask:[]},
    productionTaskDeadlines:{workshops:["新车间","冲压","焊接"].map(workshopCode=>({
      workshopCode,workshopName:workshopCode,items:[],totalCount:0,overdueCount:0,dueSoonCount:0
    }))}};
  const preferences={...initial,sectionOrder:["recent","approvals","deadlines","pins"],
    deadlineCardOrder:["productionTask:焊接","salesOrder","productionTask:已停用","productionTask:冲压","purchaseOrder"]};
  const render=prefs=>frontend("vue/server-renderer").renderToString(vue.h(Page,{
    account:"A",entries,preferences:prefs,summary,recent:[],saving:false,layoutError:"",summaryError:""
  }));
  const html=await render(preferences);
  assert.doesNotMatch(html,/已停用/);
  for(const part of html.split("</details>")){
    assert.match(part,/最近打开.*待我审核.*交期.*焊接.*销售订单.*冲压.*采购订单.*新车间.*我的常用入口/s);
    assert.equal(part.match(/class="wb-grip"/g).length,9);
  }
  assert.doesNotMatch(await render({...preferences,productionReadable:false}),/焊接|冲压|新车间|已停用/);
});

test("home and panel drops isolate lists, preserve hidden slots and cancel on permission change",()=>{
  const {useBoardSort}=load("workbench/useBoardSort",dependencies);
  const scope=vue.effectScope(), prefs=vue.ref(initial), saves=[];
  const all=["salesOrder","productionTask:HJ","purchaseOrder","productionTask:CY"];
  const {SortHandle,landing}=scope.run(()=>useBoardSort(()=>prefs.value,()=>!prefs.value,
    list=>list.group==="sections"?model.defaultSections:list.all||list.surface==="panel"?all:all.filter(id=>id!==all[1]),
    change=>saves.push(change)));
  const handle=(surface,group,id)=>SortHandle({surface,group,id,label:id}).props;
  const event={dataTransfer:{setData(){}},stopPropagation(){},preventDefault(){}};
  try{
    handle("home","cards",all[3]).onDragstart(event);
    assert.equal(landing("panel","cards",all[0]).onDrop,undefined);
    assert.equal(landing("home","sections","pins").onDrop,undefined);
    landing("home","cards",all[0]).onDragover(event);
    assert.equal(landing("home","cards",all[0]).class,"wb-before");
    landing("home","cards",all[0]).onDrop(event);
    assert.deepEqual(saves[0].deadlineCardOrder,[all[3],all[1],all[0],all[2]]);
    handle("panel","cards",all[1]).onDragstart(event);
    landing("panel","cards",all[3]).onDrop(event);
    assert.deepEqual(saves[1].deadlineCardOrder,[all[0],all[2],all[3],all[1]]);
    handle("home","sections","recent").onKeydown({...event,key:"ArrowUp"});
    assert.deepEqual(saves[2].sectionOrder,["pins","deadlines","recent","approvals"]);
    handle("panel","sections","pins").onDragstart(event);
    const stale=landing("panel","sections","recent");
    prefs.value={...initial,productionReadable:false};
    stale.onDrop(event);
    assert.equal(saves.length,3);
  }finally{scope.stop();}
});

test("order changes are versioned, retry with the same ID and reset omits both arrays",async()=>{
  const scope=vue.effectScope(), writes=[];
  const {useWorkbench}=load("workbench/useWorkbench",dependencies,async(path,init)=>{
    if(init.method==="GET")return Response.json(initial);
    writes.push(JSON.parse(init.body));
    return writes.length===1?new Response(null,{status:500}):Response.json({...initial,version:3});
  });
  const board=scope.run(()=>useWorkbench(()=>"A",()=>"A",()=>false));
  const change={...initial,sectionOrder:["pins","recent","approvals","deadlines"],deadlineCardOrder:["productionTask:CY","salesOrder"]};
  try{
    await tick();
    await board.layout(change);
    assert.equal(board.preferences.value.version,2);
    await board.layout(change);
    assert.deepEqual(writes[0],writes[1]);
    assert.equal(writes[0].expectedVersion,2);
    assert.deepEqual(writes[0].sectionOrder,change.sectionOrder);
    assert.deepEqual(writes[0].deadlineCardOrder,change.deadlineCardOrder);
    await board.layout({reset:true});
    assert.deepEqual(writes[2],{reset:true,expectedVersion:3,requestId:writes[2].requestId});
    assert.notEqual(writes[2].requestId,writes[1].requestId);
  } finally {scope.stop();}
});
