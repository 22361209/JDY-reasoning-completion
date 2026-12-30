import { outputFixture, signIn } from "./output-fixture.mjs"
import { PERMISSIONS } from "../../frontend/src/shared/standards/permissions/permissionCatalog.generated.ts"
import test from "node:test"
import { resolveDocumentStatus } from "../../frontend/src/shared/standards/status/statusRegistry.ts"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { currentStep, groupGuidance, printChain, resequence } from "../../frontend/src/modules/production/routing/routingModel.ts"
import { mobileRights,safePage } from "../../frontend/src/modules/mobile/mobileModel.ts"
import { routeMobileQr } from "../../frontend/src/modules/mobile/mobileQrRouter.ts"
import { matrix } from "../../frontend/src/shared/ui-constitution/permissionMatrixModel.ts"

const read=path=>readFileSync(new URL("../../frontend/src/"+path,import.meta.url),"utf8")
const steps=[
  {productId:"a",seq:10,stepName:"焊接",workshop:"西厂",execMode:"IN_HOUSE",nextDestination:"送电泳厂"},
  {productId:"a",seq:20,stepName:"电泳",workshop:"",vendorName:"电泳厂",execMode:"OUTSOURCE",nextDestination:"入成品仓"}
]

test("current workshop, outsourced vendor and ambiguous destinations",()=>{
  assert.equal(currentStep(steps,"西厂"),0)
  assert.equal(currentStep(steps,"电泳厂"),1)
  assert.equal(currentStep([...steps,...steps],"西厂"),-1)
  assert.equal(currentStep(steps,"成品仓"),-1)
  assert.equal(currentStep(steps,""),-1)
  assert.match(printChain(steps,"电泳厂"),/【本步】电泳（电泳厂）→ 入成品仓/)
  assert.deepEqual(groupGuidance([steps[0],{...steps[0],productId:"b"},steps[1]]).map(s=>s.length),[2,1])
  const moved=structuredClone(steps).reverse()
  resequence(moved)
  assert.deepEqual(moved.map(s=>[s.seq,s.stepName]),[[10,"电泳"],[20,"焊接"]])
})

test("routing read and write remain distinct in navigation, controls and matrix",()=>{
  const rights=mobileRights(p=>p==="production.routing.read",id=>id==="production-routing")
  assert.equal(safePage("routing",rights),"routing")
  assert.equal(safePage("routing",mobileRights(p=>p==="production.routing.write",()=>true)),"home")
  assert.equal(safePage("routing",mobileRights(()=>true,()=>false)),"home")
  const codes=["production.routing.read","production.routing.write"]
  const result=matrix(codes.map(permissionCode=>({permissionCode,moduleName:"生产管理",permissionName:"工艺路线"})),codes)
  const row=result[0].rows[0]
  assert.equal(row.label,"工艺路线")
  assert.deepEqual(row.cells.map(c=>[c.permissionCode,c.column,c.editable]),[[codes[0],"读取",true],[codes[1],"录单",true]])
  const desk=read("modules/production/routing/RoutingDesk.vue")
  assert.match(desk,/defineAction\('create', .*'\+ 新建工艺路线', visible: write, enabled: !busy/)
  assert.match(desk,/<TableCore test-id="production-routing"/)
  assert.match(desk,/@pointerdown.capture="dismiss.pointerdown"/)
  assert.match(read("modules/master-data/MasterDataRecordPage.vue"),/persisted && productId && readOnly/)
})

test("home scan routes parts only with permission and leaves tickets and URLs separate",()=>{
  const seen=[]
  const actions={receive:t=>seen.push("ticket"),routing:code=>seen.push(code)}
  const all=mobileRights(()=>true,()=>true)
  assert.equal(routeMobileQr("CP-001",all,actions),"")
  assert.equal(routeMobileQr("BLD-RP:1:PJ-014",all,actions),"")
  assert.equal(routeMobileQr("BLD-PT:1:"+"a".repeat(43),all,actions),"")
  assert.ok(routeMobileQr("CP-001",{...all,routing:false},actions))
  assert.ok(routeMobileQr("https://example.com",all,actions))
  assert.deepEqual(seen,["CP-001","PJ-014","ticket"])
  for(const page of ["ReceiveDesk","MobileTransferReceiveView","TransitDesk"])
    assert.match(read("modules/inventory/plant-transfer-core/"+page+".vue"),/<RoutingGuide/)
})

import {createRequire,stripTypeScriptTypes} from "node:module"
import {readWithin} from "../../frontend/src/services/readWithin.ts"
import {ScopeConflict,TransferError} from "../../frontend/src/modules/inventory/plant-transfer-core/transferApi.ts"

const vue=createRequire(new URL("../../frontend/package.json",import.meta.url))("vue")
const routeDir="modules/production/routing/"
const transitDir="modules/inventory/plant-transfer-core/"
const turn=()=>new Promise(resolve=>setImmediate(resolve))
const accountConflict=()=>({status:409,headers:new Headers({"X-Account-Conflict":"true"}),
  text(){assert.fail("conflict body must never be read")}})

function harness(t,initial={active:true}) {
  const scope=vue.effectScope(),pending=[],events=[],cleanups=[],mounted=[]
  const props=vue.reactive(initial)
  const session={accountSetId:vue.ref("tenant"),masterDataSessionKey:vue.ref("abc"),permissionCodes:vue.ref([]),hasPermission:()=>true}
  const window={dispatchEvent:e=>events.push([e.type]),confirm:()=>true,print:()=>events.push(["print"])}
  t.after(()=>{cleanups.forEach(fn=>fn());scope.stop()})
  t.mock.method(globalThis,"fetch",(url,options)=>{
    const request=Promise.withResolvers()
    pending.push({...request,...options,url})
    return request.promise
  })
  const env={PERMISSIONS,ref:vue.ref,computed:vue.computed,watch:vue.watch,nextTick:vue.nextTick,window,readWithin,
    useSessionStore:()=>session,isDeliveryEntryAccessible:()=>true,groupGuidance,currentStep,resequence,
    defineProps:()=>props,defineEmits:()=>(...args)=>{events.push(args);if(args[0]==="consumed")props.target=undefined},
    withDefaults:(values,defaults)=>Object.assign({},defaults,values),defineExpose:()=>{},
    onBeforeUnmount:fn=>cleanups.push(fn),onMounted:fn=>mounted.push(fn),
    showLayer:()=>{events.push(["opened"]);return ()=>events.push(["closed"])},dialogDismiss:(close,busy)=>({close:()=>{if(!busy())close()}}),
    ScopeConflict,TransferError}
  function setup(path,names,source=read(path).split("</script>")[0]) {
    const script=source.replace(/^<script setup lang="ts">/,"").replace(/^import .*$/gm,"").replace(/^export /gm,"")
    return scope.run(()=>Function(...Object.keys(env),stripTypeScriptTypes(script)+";return {"+names+"}")(...Object.values(env)))
  }
  Object.assign(env,setup(routeDir+"routingApi.ts","routingAccess,useGuidance,RoutingAccountConflict"))
  const desk=()=>setup(routeDir+"RoutingDesk.vue","routes,products,selected,options,open,opened,close,busy,reading,writing,locked,revoked,error,dirty,draft,save,remove,toggleStatus,filter,search")
  return {env,props,pending,events,mounted,setup,desk,transfer:()=>scope.run(()=>env.useTransfer()),unmount:()=>{cleanups.splice(0).forEach(fn=>fn());scope.stop()}}
}

test("material, single-parent task and mobile lookup mount an active guide and load by id",async t=>{
  const h=harness(t,{})
  const task=read("modules/production/production-task/ProductionTaskForm.vue")
  const noop=()=>{}
  Object.assign(h.env,{taskHead:{},productInfo:{},draftId:vue.ref(""),form:{},materialLines:vue.ref([]),
    resetProductionDraft:noop,clearPreview:noop,normalizedOptionalInt:noop,applyLifecycleResult:noop})
  const {applyPreview}=h.setup("","applyPreview",task.slice(task.indexOf("function applyPreview("),task.indexOf("async function loadByBillNo")))
  applyPreview({parentLines:[{productId:"task"}]})
  assert.equal(h.env.form.parentGrid,null)
  assert.equal(h.env.productInfo.productId,"task")
  for(const [source,id] of [[read("modules/master-data/MasterDataRecordPage.vue"),"part"],[task,h.env.productInfo.productId],
    [read(routeDir+"MobileRouting.vue"),"mobile"]]) {
    assert.match(source,/<RoutingGuide[^>]*\bactive\b/)
    h.props.ids=[id]
    const guide=h.setup(routeDir+"RoutingGuide.vue","rows,loading")
    const request=h.pending.shift()
    assert.ok(request.url.endsWith("/guidance?productIds="+id))
    assert.equal(request.headers["X-Account-Set-Id"],"tenant")
    request.resolve(Response.json(steps))
    await turn()
    assert.equal(guide.rows.value.length,2)
  }
  assert.equal(currentStep([...steps,{...steps[0],workshop:"冲压",nextDestination:"仓库"}].map((s,i)=>
    i===1?{...s,nextDestination:"送西厂"}:s),"西厂"),-1)
})

test("a task snapshot with code and id produces a single guidance request",async t=>{
  const h=harness(t)
  const parent=vue.reactive({code:"",ids:[]})
  h.env.parent=parent
  const {guide}=h.setup("","guide","const guide=useGuidance(()=>parent)")
  parent.code="CP-001"
  parent.ids=["part"]
  parent.code=""
  await turn()
  assert.equal(h.pending.length,1)
  const request=h.pending.shift()
  assert.match(request.url,/guidance\?productIds=part$/)
  request.resolve(Response.json(steps))
  await turn()
  assert.equal(guide.rows.value.length,2)
})

test("mobile scan selects only one exact part code and back retains results",async t=>{
  const h=harness(t,{initialCode:"CP-00"})
  const mobile=h.setup(routeDir+"MobileRouting.vue","find,q,results,selected,goBack,terms")
  h.mounted[0]()
  const request=h.pending.shift()
  assert.match(request.url,/q=CP-00&exact=true/)
  const part={code:"CP-001",productId:"a"}
  request.resolve(Response.json([part]))
  await turn()
  assert.equal(mobile.selected.value,undefined)
  assert.deepEqual(mobile.results.value,[])
  mobile.q.value=part.code
  for(const list of [[part,part],[part]]) {
    const done=mobile.find(true)
    h.pending.shift().resolve(Response.json(list))
    await done
    assert.equal(mobile.selected.value?.code,list.length===1?part.code:undefined)
  }
  assert.equal(mobile.goBack(),true)
  assert.equal(mobile.results.value.length,1)
  assert.equal(mobile.goBack(),false)
  mobile.terms.value=["LOWER ARM","Toyota"]
  const done=mobile.find()
  const manual=h.pending.shift()
  const params=new URL(manual.url,"https://erp.test").searchParams
  assert.deepEqual(params.getAll("terms"),mobile.terms.value)
  assert.ok(!params.has("q") && !params.has("exact"))
  manual.resolve(accountConflict())
  await done
  assert.deepEqual(h.events,[["conflict"]])
  assert.match(read("modules/mobile/MobileWorkspace.vue"),/<MobileRouting[^>]*@conflict="locked=true"/)
})

test("typed account conflict precedes body parsing, stays locked and reaches embedded guides",async t=>{
  const h=harness(t,{active:true,ids:["a"]})
  h.setup(routeDir+"RoutingGuide.vue","rows")
  h.pending.shift().resolve(accountConflict())
  await turn()
  assert.deepEqual(h.events,[["conflict"]])
  const desk=h.desk()
  h.pending.shift().resolve(accountConflict())
  await turn()
  assert.ok(desk.locked.value && desk.busy.value)
  desk.search()
  assert.equal(h.pending.length,0)
})

test("malformed success and error payloads get Chinese fallbacks without locking version conflicts",async t=>{
  const h=harness(t)
  const api=h.env.routingAccess()
  for(const [response,reason] of [[new Response("<html>"),/响应格式/],[Response.json({message:12},{status:429}),/频繁/],
    [Response.json({message:"  "},{status:409}),/请求失败/],[Response.json({message:"路线已变更"},{status:409}),/路线已变更/]]) {
    const done=api.request("",new AbortController().signal)
    h.pending.shift().resolve(response)
    await assert.rejects(done,reason)
    assert.equal(api.locked.value,false)
  }
})

test("revoked access clears list and binding candidates and requests permission refresh",async t=>{
  const h=harness(t)
  const desk=h.desk()
  h.pending.shift().resolve(Response.json([{id:"route"}]))
  await turn()
  assert.equal(desk.routes.value.length,1)
  desk.products.value=[{productId:"part"}]
  desk.selected.value=[{productId:"part"}]
  desk.options.value.vendors.push({id:"vendor"})
  desk.filter()
  h.pending.shift().resolve(new Response(null,{status:403}))
  await turn()
  assert.ok(desk.revoked.value && desk.busy.value)
  assert.ok([desk.routes,desk.products,desk.selected].every(list=>!list.value.length))
  assert.deepEqual(desk.options.value.vendors,[])
  assert.ok(h.events.some(([event])=>event==="partner-permission-refresh"))
  await desk.open("edit","route")
  assert.equal(h.pending.length,0)
})

test("read cancellation preserves edits across tab switches, closes during lookup and defers navigation",async t=>{
  const h=harness(t)
  const desk=h.desk()
  const first=h.pending.shift()
  h.props.active=false
  assert.equal(first.signal.aborted,true)
  h.props.active=true
  await turn()
  h.pending.shift().resolve(Response.json([]))
  await turn()
  const open=desk.open("edit")
  h.pending.shift().resolve(Response.json({}))
  await open
  desk.draft.value.name="待保存"
  desk.dirty()
  h.props.active=false
  await turn()
  h.props.active=true
  h.props.target={id:"second",code:"CP-001"}
  await turn()
  assert.equal(desk.draft.value.name,"待保存")
  assert.match(desk.error.value,/保留/)
  desk.close()
  await turn()
  h.pending.shift().resolve(Response.json([]))
  await turn()
  const target=h.pending.shift()
  assert.match(target.url,/\/second$/)
  target.resolve(Response.json({name:"新路线"}))
  await turn()
  assert.equal(desk.draft.value.name,"新路线")
  h.props.active=false
  h.props.active=true
  await turn()
  assert.deepEqual(h.events.at(-1),["opened"])
  desk.filter()
  const lookup=h.pending.shift()
  assert.ok(desk.reading.value && !desk.writing.value)
  desk.close()
  assert.ok(lookup.signal.aborted && !desk.opened.value)
})

test("navigation requested during a write is consumed after the post-save refresh",async t=>{
  const h=harness(t)
  const desk=h.desk()
  h.pending.shift().resolve(Response.json([]))
  await turn()
  desk.save()
  const saving=h.pending.shift()
  h.props.target={id:"target",code:"Z"}
  await turn()
  assert.equal(h.pending.length,0)
  assert.ok(desk.writing.value)
  saving.resolve(Response.json({id:"saved",code:"S",version:0}))
  await turn()
  h.pending.shift().resolve(Response.json([]))
  await turn()
  const target=h.pending.shift()
  assert.match(target.url,/\/target$/)
  target.resolve(Response.json({name:"目标"}))
  await turn()
  assert.equal(desk.draft.value.name,"目标")
  assert.equal(h.props.target,undefined)
  assert.equal(h.events.filter(([name])=>name==="consumed").length,1)
})

test("writing blocks duplicate actions and emits clean tab flags on unmount",async t=>{
  const h=harness(t)
  const desk=h.desk()
  h.pending.shift().resolve(Response.json([]))
  await turn()
  desk.dirty()
  desk.save()
  desk.remove({})
  desk.toggleStatus({})
  desk.save()
  desk.search()
  assert.ok(desk.busy.value && desk.writing.value)
  assert.equal(h.pending.length,1)
  for(const tag of read(routeDir+"RoutingDesk.vue").split("<dialog")[0].matchAll(/<(?:input|select|button)\b[^>]*>/g))
    assert.match(tag[0],/:disabled="[^"]*busy/)
  h.unmount()
  assert.ok(h.pending[0].signal.aborted)
  assert.deepEqual(h.events.slice(-2),[["dirty",false],["writing",false]])
  h.pending.shift().resolve(Response.json({id:"late"}))
  await turn()
  assert.equal(h.pending.length,0)
})

test("optional guidance failures allow transfer and ticket printing, account conflicts block both",async t=>{
  const h=harness(t)
  const lines=[{productId:"part",ticket:"ticket"}]
  const bill=vue.ref({lines,id:"bill",version:2})
  Object.assign(h.env,{transferApi:()=>({read:async()=>bill.value,manifest:async()=>lines}),
    bill,incoming:vue.ref(true),command:async()=>true,kind:vue.ref("IN"),base:"",tickets:vue.ref([]),
    ...outputFixture({window:Object.assign(new EventTarget(),{document:{title:""},print(){h.events.push(["print"]);this.dispatchEvent(new Event("afterprint"))}})}),
    title:vue.ref("调拨入库单"),printing:vue.ref(false),checkPage:signal=>signal.throwIfAborted()})
  Object.assign(h.env,h.setup(transitDir+"printGuidance.ts","printGuidance"))
  Object.assign(h.env,h.setup(transitDir+"useTransfer.ts","useTransfer"))
  const transfer=h.transfer()
  Object.assign(h.env,transfer)
  const source=read(transitDir+"TransitDesk.vue")
  const desk=h.setup("","printBill,printedSteps",source.slice(source.indexOf("const routing=routingAccess()"),source.indexOf("</script>")))
  const ledger=read(transitDir+"TransitLedger.vue")
  const manifest=vue.ref([])
  Object.assign(h.env,{manifest,routing:h.env.routingAccess(),instructions:vue.ref([]),visible:vue.ref(false),
    selected:vue.ref(),action:vue.ref(),returned:vue.ref(),message:vue.ref("")})
  for(const conflict of [false,true]) {
    const print=desk.printBill()
    h.pending.shift().resolve(conflict?accountConflict():new Response("",{status:503}))
    await print
    assert.equal(transfer.blocked.value,conflict)
    assert.deepEqual(desk.printedSteps.value,[])
    assert.deepEqual(h.events,[["print"]])
  }
  const second=h.transfer()
  Object.assign(h.env,second)
  const fresh=h.setup("","open",ledger.slice(ledger.indexOf("function open("),ledger.indexOf("function close()")))
  for(const conflict of [false,true]) {
    fresh.open("跟车小票",{dispatchId:"one"})
    await turn()
    h.pending.shift().resolve(conflict?accountConflict():new Response("<html>"))
    await turn()
    assert.equal(second.blocked.value,conflict)
    assert.deepEqual(manifest.value,conflict?[]:lines)
  }
})

import {createGrid} from "../../frontend/src/modules/production/multiparent/masterDetailModel.ts"
import {frozenGrid,parentPayload} from "../../frontend/src/modules/production/multiparent/taskBinding.ts"
import {readScope} from "../../frontend/src/services/readScope.ts"

function setupSource(source,env,fields) {
  const body=source.replace(/^import [^;]+;/gm,"").replace(/^export /gm,"")
  return Function(...Object.keys(env),stripTypeScriptTypes(body)+";return {"+fields+"}")(...Object.values(env))
}

test("returning to an audited production task from a warning or a tab restores lines and routing before refresh",async t=>{
  const h=harness(t)
  const task=read("modules/production/production-task/ProductionTaskForm.vue")
  const setup=task.split('<script setup lang="ts">')[1].split("</script>")[0]
  const renderer=vue.createRenderer({
    createElement:tag=>({tag}),createText:text=>({text}),createComment:()=>({}),
    insert(el,parent){parent.child=el;el.parent=parent},remove(el){delete el.parent.child},
    parentNode:el=>el.parent,nextSibling:()=>null,setElementText(el,text){el.text=text},patchProp(el,k,old,value){el[k]=value}
  })
  const tab={id:"task",documentKey:"SCRW000001"},store=new Map(),requests=[]
  const props=vue.reactive({dirty:false})
  const session={accountSetId:vue.ref("FIRST"),accountSetCode:vue.ref("FIRST"),masterDataSessionKey:vue.ref("first"),
    permissionCodes:vue.ref(["production.task.read"])}
  let stockRows
  const env={PERMISSIONS,...vue,resolveDocumentStatus,useSessionStore:()=>session,useTabStore:()=>({activeTab:{value:tab}}),
    stockColumns:[],useLineStockPreview(kind,enabled,document,targets) {
      assert.equal(kind,"productionTask")
      stockRows=targets
      return {text:()=>""}
    },
    tabSessions:{slot:id=>{assert.equal(id,tab.id);return store}},resetProductionDraft(){},useEntryGrid(){},
    productionDraftId:()=>"new",readScope,createGrid,frozenGrid,defineExpose(){},defineProps:()=>props,
    defineEmits:()=>event=>{if(event==="clearDirty") props.dirty=false; if(event==="markDirty") props.dirty=true},hasDocumentPermission:(_,type,action)=>session.permissionCodes.value.includes("production.task."+action),
    resetProductionInteraction:(_conflict,_msg,clear)=>clear(),
    fetchProductionTaskDetail(no){requests.push(no);return Promise.resolve({ok:true,data:{
      document:{billNo:no,status:"AUDITED",sourceKind:"MANUAL",version:7,department:"西厂"},
      productInfo:{productId:"a",productCode:"CP"},lines:[{productCode:"PJ"}],
      parentLines:[{managed:true,parentLineId:"P",productId:"a",productCode:"CP",departmentName:"西厂",materials:[{productCode:"PJ"}]}]
    }})}}
  env.rememberForm=setupSource(read("modules/workspace/tabState.ts"),env,"rememberForm").rememberForm
  const guide=vue.compile(task.match(/<RoutingGuide active[^]*?\/>/)[0])
  const root={},page=vue.ref("task")
  let model
  const Task={setup(){
    model=setupSource(setup,env,"loadByBillNo,form,statusLabel,routingProductId,selected,productInfo,taskHead,expectedVersion,versionConflict,markDirty,reloadConflict")
    const ctx=vue.proxyRefs(model)
    return ()=>vue.h("article",{heading:ctx.form.billNo+" "+ctx.statusLabel+" "+ctx.selected?.details[0]?.code},[guide(ctx,[])])
  }}
  const app=renderer.createApp({render:()=>page.value==="task"?vue.h(Task,{key:tab.id}):vue.h("home")})
  app.component("RoutingGuide",{props:{active:Boolean,ids:Array,place:String,code:String},setup(props){
    const {rows}=h.env.useGuidance(()=>({ids:props.ids,active:props.active,code:props.code}))
    return ()=>vue.h("aside",printChain(rows.value,props.place||""))
  }})
  async function checkRoute(){
    assert.deepEqual(stockRows().map(row=>row.productCode),["CP","PJ"])
    const request=h.pending.shift()
    assert.ok(request?.url.endsWith("/guidance?productIds=a"))
    request.resolve(Response.json(steps))
    await turn()
    assert.match(root.child.child.text,/【本步】焊接（西厂）→ 送电泳厂.*电泳（电泳厂）→ 入成品仓/)
  }
  app.mount(root)
  assert.equal(await model.loadByBillNo(tab.documentKey),true)
  await checkRoute()
  for(const entry of ["交期预警","顶部页签"]) {
    page.value="home"
    await vue.nextTick()
    const saved=JSON.parse(store.get("form"))
    assert.equal(saved.form.billNo,tab.documentKey,entry)
    assert.equal(saved.form.status,"AUDITED")
    assert.equal(saved.materialLines[0].productCode,"PJ")
    page.value="task"
    await vue.nextTick()
    assert.equal(root.child.heading,"SCRW000001 已审核 PJ",entry)
    assert.equal(model.expectedVersion.value,"7")
    await checkRoute()
    assert.equal(root.child.heading,"SCRW000001 已审核 PJ",entry)
  }
  assert.deepEqual(requests,Array(3).fill(tab.documentKey))
  assert.match(task,/@reload="reloadConflict"/)
  session.permissionCodes.value.push("production.task.create")
  model.form.status="DRAFT"
  model.selected.value.remark="保留草稿"
  model.markDirty()
  model.versionConflict.value=true
  assert.equal(props.dirty,true)
  page.value="home"
  await vue.nextTick()
  const latest={ok:true,data:{document:{billNo:tab.documentKey,status:"DRAFT",sourceKind:"MANUAL",version:8},
    parentLines:[{managed:true,parentLineId:"P",productId:"a",productCode:"CP",remark:"新版",materials:[{productCode:"PJ2"}]}]}}
  const replies=[]
  env.fetchProductionTaskDetail=()=>{const request=Promise.withResolvers();replies.push(request);return request.promise}
  page.value="task"
  await vue.nextTick()
  assert.equal(replies.length,0)
  assert.equal(model.versionConflict.value,true)
  const automatic=model.loadByBillNo(tab.documentKey)
  replies.shift().resolve(latest)
  assert.equal(await automatic,false)
  assert.equal(model.selected.value.remark,"保留草稿")
  const late=model.reloadConflict()
  model.selected.value.remark="读取中又修改"
  model.markDirty()
  replies.shift().resolve(latest)
  assert.equal(await late,false)
  assert.equal(model.selected.value.remark,"读取中又修改")
  const failed=model.reloadConflict()
  replies.shift().resolve({ok:false,message:"读取失败"})
  assert.equal(await failed,false)
  assert.equal(props.dirty,true)
  assert.equal(model.versionConflict.value,true)
  assert.equal(model.expectedVersion.value,"7")
  const discard=model.reloadConflict()
  replies.shift().resolve(latest)
  assert.equal(await discard,true)
  assert.equal(model.selected.value.remark,"新版")
  assert.equal(model.selected.value.details[0].code,"PJ2")
  assert.equal(model.expectedVersion.value,"8")
  assert.equal(props.dirty,false)
  assert.equal(model.versionConflict.value,false)
  session.permissionCodes.value=[]
  assert.equal(model.form.billNo,"")
  assert.equal(model.form.status,"DRAFT")
  app.unmount()
})

test("workshop suggestions use approved candidates, preserve exact text and clear stale names",async t=>{
  const h=harness(t),requests=[],changes=[]
  const code=read("modules/production/WorkshopInput.vue").split('<script setup lang="ts">')[1].split("</script>")[0]
  const input=setupSource(code,{...h.env,readScope,useId:()=>"workshops",defineOptions(){},
    defineEmits:()=>((_event,patch)=>changes.push(patch)),
    fetchMasterCandidates(key,query,signal){
      const reply=Promise.withResolvers()
      requests.push({key,query,signal,...reply})
      return reply.promise
    }},"suggest,input,options")
  const pending=input.suggest("")
  input.input({target:{value:"焊接车间"}})
  assert.equal(requests[0].signal.aborted,true)
  assert.equal(requests[1].key,"production-department-list")
  assert.equal(requests[1].query.keyword,"焊接车间")
  requests[1].resolve({ok:true,data:{rows:[{code:"HJ",name:"焊接车间"}]}})
  await pending
  await turn()
  input.input({target:{value:"HJ"}})
  input.input({target:{value:"CY"}})
  assert.deepEqual(changes,[{departmentCode:"焊接车间",departmentName:""},{departmentCode:"HJ",departmentName:"焊接车间"},
    {departmentCode:"CY",departmentName:""}])
  assert.equal(input.options.value.length,1)
  h.env.useSessionStore().accountSetId.value="other"
  assert.deepEqual(input.options.value,[])
  assert.equal(requests.at(-1).signal.aborted,true)
  const grid=frozenGrid([{parentLineId:"1",productCode:"A",departmentCode:"HJ",departmentName:"焊接车间",
    expectedBomRevision:"1",plannedQty:"1",materials:[{productCode:"M",requiredQty:"1"}]}])
  assert.equal(parentPayload(grid)[0].departmentCode,"HJ")
  input.input({target:{value:"新"}})
  h.unmount()
  assert.equal(requests.at(-1).signal.aborted,true)
  for(const path of ["multiparent/MultiParentTaskGrid","production-task/ProductionTaskForm"])
    assert.match(read("modules/production/"+path+".vue"),/<WorkshopInput/)
})

test("账套切换无需等待下一次查询就清掉工艺车间与草稿",t=>{
  const h=harness(t)
  const desk=h.desk()
  desk.options.value.workshops=[{name:"旧厂",code:"C1"}]
  desk.draft.value.steps[0].workshop="C1"
  h.env.useSessionStore().accountSetId.value="next"
  assert.equal(desk.locked.value,true)
  assert.equal(desk.draft.value.steps[0].workshop,"")
  assert.equal(desk.options.value.workshops,undefined)
})
