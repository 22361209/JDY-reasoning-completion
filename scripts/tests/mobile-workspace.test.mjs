import { PERMISSIONS } from "../../frontend/src/shared/standards/permissions/permissionCatalog.generated.ts"
import test from "node:test"
import assert from "node:assert/strict"
import { createRequire, stripTypeScriptTypes } from "node:module"
import { readFileSync, readdirSync } from "node:fs"
import { initialWorkspace, rememberWorkspace, mobileRights, mobileScope, safePage } from "../../frontend/src/modules/mobile/mobileModel.ts"
import { AccountConflict, catalogRead, numberKey, readMessage } from "../../frontend/src/modules/mobile/catalogRead.ts"
import { useReadChannel } from "../../frontend/src/modules/master-data/useReadChannel.ts"

import { auditLabel } from "../../frontend/src/components/list/displayLabels.ts"
import { clearOperatorDrafts } from "../../frontend/src/modules/quality/mobileDraftStore.ts"
import { qualityApi } from "../../frontend/src/modules/quality/qualityApi.ts"
import { transferApi, normalizeTicket, TransferError, ScopeConflict } from "../../frontend/src/modules/inventory/plant-transfer-core/transferApi.ts"

const root=new URL("../../frontend/src/modules/mobile/",import.meta.url)
const read=file=>readFileSync(new URL(file,root),"utf8")
const vue=createRequire(new URL("../../frontend/package.json",import.meta.url))("vue")
const rights=(...keys)=>mobileRights(k=>keys.includes(k),()=>true)
const sales="sales.catalog.read", inspection="quality.inspection.record"
const workspace=read("MobileWorkspace.vue")
const list=read("MobileCatalogView.vue")
const detail=read("ProductDetail.vue")
const css=read("mobile.css")
function globalValue(t,key,value) {
  const original=Object.getOwnPropertyDescriptor(globalThis,key)
  Object.defineProperty(globalThis,key,{value, configurable:true})
  t.after(()=>{ if (original) Object.defineProperty(globalThis,key,original); else delete globalThis[key] })
}

test("mobile mode defaults, old links and user-local explicit switches survive refresh",t=>{
  const store=new Map()
  globalValue(t,"localStorage",{getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v)})
  const mode=(width,hash="",user="u",pathname="/")=>initialWorkspace(user,width,{hash,pathname})
  for (const w of [360,430,768]) assert.ok(mode(w).mobile)
  for (const w of [960,1200]) assert.equal(mode(w).mobile,false)
  rememberWorkspace("u",false)
  assert.equal(mode(360).mobile,false)
  assert.equal(mode(360,"","v").mobile,true)
  assert.equal(mode(1200,"#quality").page,"quality")
  assert.equal(mode(1200,"#welding-sop?code=A").page,"welding")
  assert.equal(mode(1200,"","u","/inventory/in-transit-receive").page,"receive")
  rememberWorkspace("u",true)
  assert.ok(mode(1200).mobile)
  assert.equal(mode(360,"#desktop").mobile,false)
  assert.match(read("../../app/App.vue"),/tabs\.tabs\.value\.some\(t=>t\.dirty \|\| t\.pendingWrites \|\| t\.settling\)/)
})

test("mobile scope only changes for identity, account or relevant rights",()=>{
  const scope=(permissions,user="u",tenant="a")=>mobileScope(user,tenant,rights(...permissions))
  const expected=scope([sales,inspection])
  assert.equal(expected,scope(["unrelated",inspection,sales]))
  assert.notEqual(expected,scope([sales]))
  assert.notEqual(expected,scope([sales,inspection],"x"))
  assert.notEqual(expected,scope([sales,inspection],"u","b"))
  assert.doesNotMatch(workspace+read("mobileModel.ts"),/permissionCodes/)
  assert.match(workspace,/v-if="visited && rights.quality" v-show="page==='quality'"/)
})

test("denied modules disappear from cards and menu, bookmarks and revocation return home",()=>{
  for (const page of ["catalog","quality","welding","receive"]) assert.equal(safePage(page,rights()),"home")
  assert.equal(safePage("quality",rights(sales)),"home")
  assert.equal(safePage("catalog",rights(inspection,"master.fitment.read")),"home")
  assert.equal(safePage("quality",rights(inspection)),"quality")
  assert.equal(safePage("quality",rights("quality.inspection.view")),"quality")
  assert.equal(safePage("catalog",mobileRights(()=>true,()=>false)),"home")
  assert.match(workspace,/filter\(item=>rights.value\[item.id\]\)/)
  assert.match(workspace,/watch\(scope,[\s\S]+safePage\(page.value,rights.value\)/)
  assert.match(workspace,/page.value=safePage\(target,rights.value\)/)
})

test("one left drawer highlights the active destination, traps Tab and delegates Escape",()=>{
  assert.match(css,/\.mw-shade nav [^}]*inset:0 auto 0 0/)
  assert.match(css,/@keyframes mw-open [^}]*translateX\(-100%\)/)
  assert.match(css,/prefers-reduced-motion:no-preference/)
  const nav=workspace.match(/<nav [\s\S]*?<\/nav>/g)
  assert.equal(nav.length,1)
  assert.match(nav[0],/role="dialog" aria-modal="true"[\s\S]*<ModalClose @close="closeMenu"/)
  assert.match(nav[0],/in allowed/)
  assert.match(nav[0],/aria-current/)
  assert.match(nav[0],/@keydown.tab="cycle"/)
  assert.match(workspace,/modalLayer\(el, closeMenu\)/)
  assert.match(workspace,/toggle.value\?\.focus\(\)/)
  assert.match(workspace,/@pointerdown.capture="shadeDown"[\s\S]*@click="shadeClick"/)
  assert.match(workspace,/<MobileShell /)
  assert.doesNotMatch(workspace,/<footer/)
})

test("catalog merges OE and text reads with real customer material mappings by product identity",async t=>{
  const calls=[]
  const signal=new AbortController().signal
  globalValue(t,"fetch",async(path,options)=>{
    const u=new URL(path,"http://mobile.test")
    calls.push(u)
    assert.equal(options.headers["X-Account-Set-Id"],"A")
    assert.equal(options.signal,signal)
    assert.equal(options.cache,"no-store")
    assert.equal(options.method,undefined)
    if (u.pathname.endsWith("mappings")) return Response.json([
      {product_id:"p",product_code:"BLD",partner_product_code:"KH-123"},
      {product_id:"unrelated",product_code:"XX",partner_product_code:"Z"}])
    if (u.searchParams.get("q")==="BLD") return Response.json([{catalogVisible:true,bld:"BLD",productId:"p"},{catalogVisible:true,bld:"BLD2",productId:"other"}])
    return Response.json([{catalogVisible:true,bld:"KH-123",productId:"k"},{catalogVisible:false,bld:"KH-123",productId:"hidden"}])
  })
  const data=await catalogRead("A",rights(sales,"master.customerMaterialPrice.manage"),signal).search("KH-123",1)
  assert.deepEqual(data.rows.map(row=>row.productId),["k","p"])
  assert.equal(data.rows[1].customerHit,"KH-123")
  assert.equal(numberKey("ｋＨ / 1-23"),"KH123")
  assert.equal(calls.length,3)
  assert.ok(calls.every(u=>!u.searchParams.has("number")))
  assert.ok(calls.some(u=>u.searchParams.get("q")==="KH-123"))
})

test("customer and fitment reads require independent grants and details exhaust mapping pages",async t=>{
  let calls=0
  globalValue(t,"fetch",async path=>{
    calls++
    assert.match(path,/mappings\?productId=p&page=/)
    return Response.json(Array.from({length:calls===1?50:1},(_,i)=>({partner_product_code:String(calls*50+i)})))
  })
  const reader=can=>catalogRead("A",can,new AbortController().signal)
  assert.deepEqual(await reader(rights(sales)).customerCodes("p",true),[])
  assert.equal(reader(rights(sales)).fitment("p"),undefined)
  assert.equal(calls,0)
  assert.equal((await reader(rights(sales,"master.customerMaterialPrice.read")).customerCodes("p",true)).length,51)
  assert.equal(calls,2)
})

test("actual search component cancels on edit and disposal, quarantines late reads and times out at 15 seconds",async t=>{
  t.mock.timers.enable({apis:["setTimeout"]})
  const scope=vue.effectScope(), pending=[]
  t.after(()=>scope.stop())
  const bindings={...vue,useReadChannel,AccountConflict,readMessage,
    useSessionStore:()=>({accountSetId:vue.ref("a")}),defineModel:()=>vue.ref("OE-1"),
    defineProps:()=>({rights:rights(sales)}),defineEmits:()=>()=>{},onMounted:f=>f(),
    catalogRead:(account,permissions,signal)=>({search:q=>{
      const request=Promise.withResolvers()
      pending.push({...request,q,signal})
      return request.promise
    }})}
  const code=stripTypeScriptTypes(list.split("</script>")[0].split('lang="ts">')[1].replace(/^import .*$/gm,""))
  const view=scope.run(()=>Function(...Object.keys(bindings),code+";return {keyword,search,error,loading,rows}")( ...Object.values(bindings)))
  view.keyword.value="OE-2"
  assert.ok(pending[0].signal.aborted)
  view.search()
  pending[1].resolve({rows:[{productId:"new"}]})
  await Promise.resolve()
  pending[0].resolve({rows:[{productId:"old"}]})
  await Promise.resolve()
  assert.equal(view.rows.value[0].productId,"new")
  view.search()
  t.mock.timers.tick(14999)
  assert.ok(view.loading.value)
  t.mock.timers.tick(1)
  assert.ok(pending[2].signal.aborted)
  assert.match(view.error.value,/超时/)
  view.search()
  scope.stop()
  assert.ok(pending[3].signal.aborted)
  assert.equal(read("useProduct.ts").match(/useReadChannel\(15000\)/g).length,3)
})

test("account conflict precedes body parsing, other errors have distinct safe messages",async t=>{
  let response
  globalValue(t,"window",{dispatchEvent(){}})
  globalValue(t,"fetch",async()=>response)
  const api=catalogRead("A",rights(sales),new AbortController().signal)
  for (const [status,error] of [[409,AccountConflict],[403,/无权/],[404,/不存在/],[503,/繁忙/]]) {
    response=new Response("sensitive",{status,headers:{"X-Account-Conflict":"true"}})
    await assert.rejects(api.image("p"),error)
    assert.equal(response.bodyUsed,false)
  }
  response=new Response("private",{status:409})
  await assert.rejects(api.image("p"),/读取失败/)
  assert.match(readMessage(new TypeError("private")),/网络/)
  assert.match(workspace,/@conflict="locked=true"/)
})

test("insecure HTTP copies inside the native dialog, restores focus and handles denial",async()=>{
  const calls=[]
  class Element {focus(){ calls.push("restore") }}
  const field={style:{},focus(){},select(){},setSelectionRange(){},remove(){calls.push("removed")}}
  const parent={append:f=>calls.push(f.value)}
  const doc={activeElement:new Element(),createElement:()=>field,execCommand:key=>key==="copy"}
  const code=stripTypeScriptTypes(read("copyNumber.ts").replace("export ",""))
  const copy=Function("window","navigator","document","HTMLElement",code+";return copyNumber")({isSecureContext:false},{},doc,Element)
  assert.equal(await copy("OE-1",parent),true)
  assert.deepEqual(calls,["OE-1","removed","restore"])
  doc.execCommand=()=>{throw Error()}
  assert.equal(await copy("OE-2",parent),false)
  assert.equal(calls.at(-1),"restore")
})

test("detail owns a shared modal layer with post-flush open, close then release",()=>{
  assert.match(detail,/ModalClose.vue/)
  assert.match(detail,/<ModalClose inline @close="close"/)
  assert.match(detail,/@cancel.prevent>/)
  assert.match(detail,/modalLayer\(node,close\)[\s\S]*try \{ node.showModal\(\) \}[\s\S]*catch [\s\S]*flush:"post"/)
  assert.match(detail,/dialog.value\?\.close\(\)\s*release\?\.\(\)/)
  assert.match(detail,/onBeforeUnmount\(dispose\)/)
})

test("mobile palette has AA contrast, no solid green control, pictographs, native table or inert binding",()=>{
  const all=readdirSync(root).map(read).join("\n")
  assert.doesNotMatch(all,/[\p{Extended_Pictographic}\p{Emoji_Presentation}]|:inert|<table\b/u)
  assert.doesNotMatch(css,/background[^;}]*(green|#0[89a-f]([0-9a-f])?[0-7][0-9a-f]{0,2}\b)/i)
  const lum=color=>color.match(/../g).map(s=>parseInt(s,16)/255).map(c=>c<=.04045?c/12.92:((c+.055)/1.055)**2.4)
    .reduce((n,c,i)=>n+c*[.2126,.7152,.0722][i],0)
  for (const [fg,bg] of [["a11e35","ffffff"],["162d49","f2f6fb"],["475d76","ffffff"],["104fa8","e9f2ff"],["ffffff","104fa8"],["623400","ffedb0"],["334155","eff5ff"]]) {
    assert.ok(css.includes("#"+fg)||fg==="ffffff")
    assert.ok((Math.max(lum(fg),lum(bg))+.05)/(Math.min(lum(fg),lum(bg))+.05)>=4.5)
  }
  assert.ok((lum("e2e8f0")+.05)/(lum("334155")+.05)>=8)
  assert.match(css,/#mw-bottom \.mw-back:disabled [^}]*color:#334155; background:#e2e8f0; opacity:1/)
  assert.match(css,/#mw-bottom button\[data-kind=primary\]:focus-visible [^}]*outline-color: white/)
  assert.match(css,/min-height:44px/)
})

// Exercise the real component setup and HTTP adapters with a transport that ignores abort.
const turn=()=>new Promise(resolve=>setImmediate(resolve))
const transferRoot="../inventory/plant-transfer-core/"
function mountDesk(t,kind,record=false,options={}) {
  const scope=vue.effectScope(), cleanup=[], requests=[], events=[]
  const props=vue.reactive({active:true,paused:false,mobile:true,embedded:true,signal:new AbortController().signal,...options})
  const session={accountSetId:vue.ref("A"),masterDataSessionKey:vue.ref("s"),authenticatedUsername:vue.ref("u"),
    userRoleCode:vue.ref("ADMIN"),platformRoleCode:vue.ref("ADMIN"),isPlatformAdmin:vue.ref(true),view:vue.ref(true),
    hasPermission:k=>k==="quality.inspection.view"?session.view.value:record && k===inspection}
  t.mock.timers.enable({apis:["setTimeout"]})
  globalValue(t,"fetch",(url,{signal,method,body})=>{
    const request=Promise.withResolvers()
    requests.push({...request,url,signal,method,body})
    return request.promise
  })
  function unmount(){cleanup.splice(0).forEach(fn=>fn());scope.stop()}
  t.after(unmount)
  const env={PERMISSIONS,appFeedback:{confirm:async()=>true},ref:vue.ref,computed:vue.computed,watch:vue.watch,nextTick:vue.nextTick,transferApi,normalizeTicket,TransferError,ScopeConflict,qualityApi,clearOperatorDrafts,
    defineProps:()=>props,defineEmits:()=>(...args)=>events.push(args),defineExpose(){},clientUuid:()=>"id",
    onBeforeUnmount:fn=>cleanup.push(fn),useSessionStore:()=>session}
  function setup(file,names){
    const source=read(file).split("</script>")[0].replace(/^<script setup lang="ts">/,"")
    const code=stripTypeScriptTypes(source.replace(/^import .*$/gm,"").replace(/^export /gm,""))
    return scope.run(()=>Function(...Object.keys(env),code+";return {"+names+"}")(...Object.values(env)))
  }
  if(kind==="receive")Object.assign(env,setup(transferRoot+"useTransfer.ts","useTransfer,useTransferDirty"))
  const desk=kind==="receive" ? setup(transferRoot+"ReceiveDesk.vue","pending,busy,writing,error,refresh,run,api,readDenied,uncertain,forbidden,recovery,notice,receive,exitRecovery,edited,blocked,reissue")
    : setup("../quality/QualityWorkbench.vue","rows,historyPage,doc,busy,sheetBusy,goBack,writeBusy,writing,failure,message,readGuard,run,list,detail,dirty,sheetDirty,repository,draftKey,show,mode,start,find,product,products,search,changeProduct,openSheet,canRemove,confirmRemoval,deleteConfirm,sheetRemoved")
  return {...desk,props,requests,unmount,session,events}
}

test("pending receipt GET leaves immediately and ignores a late response after reactivation",async t=>{
  const d=mountDesk(t,"receive")
  const [first]=d.requests
  assert.match(first.url,/in-transit\/pending$/)
  assert.ok(d.busy.value && !d.writing.value)
  d.props.active=false
  assert.ok(first.signal.aborted && !d.busy.value)
  d.props.active=true
  d.requests[1].resolve(Response.json([{ticket:"new",dispatchQty:1}]))
  await turn()
  first.resolve(Response.json([{ticket:"late",dispatchQty:2}]))
  await turn()
  assert.deepEqual(d.pending.value.map(r=>r.ticket),["new"])
  const reload=d.refresh()
  d.unmount()
  assert.ok(d.requests[2].signal.aborted)
  assert.equal(await reload,false)
  assert.match(read(transferRoot+"MobileTransferReceiveView.vue"),/:disabled="writing \|\| uncertain" @click="leave"/)
  assert.match(workspace,/receive.value\?\.writing \|\| receive.value\?\.uncertain/)
  assert.doesNotMatch(workspace.slice(workspace.indexOf("function navigate(")),/receive.value\??\.busy/)
})

test("pending body parsing stops at 15 seconds while an actual receipt POST remains locked",async t=>{
  const d=mountDesk(t,"receive")
  const [pending]=d.requests
  pending.resolve({ok:true,text:()=>new Promise(()=>{})})
  await turn()
  t.mock.timers.tick(14999)
  assert.ok(!pending.signal.aborted)
  t.mock.timers.tick(1)
  await turn()
  assert.ok(pending.signal.aborted && !d.busy.value)
  assert.match(d.error.value,/超时/)
  const write=d.run(()=>d.api.receive({lineId:"1",ticket:"t",receivedQty:"1"},"id"))
  const post=d.requests[1]
  t.mock.timers.tick(20000)
  assert.equal(post.method,"POST")
  assert.ok(!post.signal.aborted && d.writing.value)
  post.resolve(Response.json({receivedQty:"1"}))
  await write
  assert.ok(!d.busy.value)
})

const shipment={lineId:"L",version:1,ticket:"BLD-PT:1:"+"a".repeat(43),dispatchQty:"3.0000"}
const missingKeeper=()=>Response.json({code:"TRANSFER_KEEPER_REQUIRED",message:"当前账号尚未绑定中转仓仓管员，请联系管理员。"},{status:403})

test("authorized receipt lists normalize admin tickets and discard stale cards on denied refresh",async t=>{
  const d=mountDesk(t,"receive")
  d.requests[0].resolve(Response.json([shipment]))
  await turn()
  assert.equal(d.pending.value[0].ticket,"a".repeat(43))
  assert.equal(d.pending.value[0].dispatchQty,"3")
  const refresh=d.refresh()
  d.requests[1].resolve(missingKeeper())
  assert.equal(await refresh,false)
  assert.equal(d.pending.value.length,0)
  assert.ok(d.readDenied.value && !d.uncertain.value && !d.recovery.value && !d.forbidden.value)
  assert.match(d.error.value,/尚未绑定中转仓仓管员/)
})

test("an initial missing keeper or empty 403 is an inline notice without a recovery lock",async t=>{
  const d=mountDesk(t,"receive")
  d.requests[0].resolve(missingKeeper())
  await turn()
  assert.match(d.error.value,/尚未绑定中转仓仓管员/)
  assert.ok(!d.notice.value && !d.uncertain.value && !d.forbidden.value && !d.recovery.value)
  const refresh=d.refresh()
  d.requests[1].resolve(new Response("",{status:403}))
  await refresh
  assert.match(d.error.value,/无权/)
  assert.ok(!d.uncertain.value && !d.forbidden.value && !d.recovery.value)
  const next=d.refresh()
  d.requests[2].resolve(Response.json([]))
  assert.ok(await next && !d.readDenied.value && !d.error.value)
})

for(const during of ["submit","recovery"]) test("permission loss during receipt "+during+" retains the request and allows explicit exit",async t=>{
  const d=mountDesk(t,"receive")
  d.requests[0].resolve(Response.json([shipment]))
  await turn()
  const write=d.run(()=>d.receive({...d.pending.value[0],receivedQty:"3"}))
  if(during==="submit") d.requests[1].resolve(missingKeeper())
  else d.requests[1].reject(new TypeError("offline"))
  await write
  if(during==="recovery") {
    assert.ok(d.uncertain.value && !d.forbidden.value)
    const refresh=d.refresh()
    assert.match(d.requests[2].url,/receipts\/id$/)
    d.requests[2].resolve(new Response("",{status:403}))
    await refresh
  }
  assert.equal(d.recovery.value.id,"id")
  assert.ok(d.uncertain.value && d.forbidden.value)
  assert.match(d.notice.value,/仓管权限已变化.*切勿重复签收/)
  d.exitRecovery()
  assert.ok(!d.recovery.value && !d.uncertain.value && !d.forbidden.value)
})

for(const status of [409,403]) test("ticket reissue "+status+" clears old cards and edits without receipt recovery",async t=>{
  const d=mountDesk(t,"receive")
  d.requests[0].resolve(Response.json([shipment,{...shipment,lineId:"expired",expired:true,ticket:null}]))
  await turn()
  assert.equal(d.pending.value.length,2)
  d.edited.value=true
  const reissue=d.reissue(d.pending.value[1])
  assert.match(d.requests[1].url,/expired\/reissue-ticket$/)
  d.requests[1].resolve(new Response("",{status,headers:status===409?{"X-Account-Conflict":"true"}:{}}))
  await reissue
  assert.equal(d.requests.length,2)
  assert.equal(d.pending.value.length,0)
  assert.equal(d.blocked.value,status===409)
  assert.equal(d.readDenied.value,status===403)
  assert.match(d.error.value,status===409?/账套已切换/:/无权/)
  assert.ok(!d.edited.value && !d.writing.value && !d.uncertain.value && !d.forbidden.value && !d.recovery.value)
  assert.doesNotMatch(d.notice.value,/仓管权限已变化|待核/)
})

test("receipt action has a Chinese operation log label",()=>{
  assert.equal(auditLabel("action","TRANSFER_RECEIVE"),"调拨签收")
})

test("receipt account changes abort pending reads including a late error body",async t=>{
  const d=mountDesk(t,"receive")
  const body=Promise.withResolvers()
  d.requests[0].resolve({status:403,json:()=>body.promise})
  await turn()
  d.session.accountSetId.value="B"
  assert.ok(d.requests[0].signal.aborted && !d.busy.value)
  body.resolve({code:"TRANSFER_KEEPER_REQUIRED",message:"旧账套"})
  await turn()
  assert.ok(!d.error.value && !d.notice.value && !d.readDenied.value)
})

test("embedded receiving has one return control, floating feedback without layout shift and a guarded recovery exit",()=>{
  const view=read(transferRoot+"MobileTransferReceiveView.vue"), desk=read(transferRoot+"ReceiveDesk.vue")
  assert.match(workspace,/<ReceiveDesk[^>]*active embedded/)
  assert.match(view,/<button v-if="!embedded"[^>]*>返回<\/button>/)
  assert.match(view,/<h1>\{\{ auditLabels\.action\.TRANSFER_RECEIVE \}\}<\/h1>[\s\S]*刷新清单[\s\S]*<\/header>\s*<slot name="feedback"/)
  assert.match(view,/<article v-if="!unavailable && selected && !code"/)
  assert.match(view,/<template v-if="!unavailable">[^]*?class="item"[^]*?<\/template>/)
  assert.match(desk,/<template v-if="!blocked && !readDenied">[^]*?@click="reissue\(row\)"[^]*?<\/template>/)
  assert.match(desk,/<FeedbackToast :message=.*uncertain && notice/)
  assert.match(desk,/v-if="recovery && uncertain && forbidden"[^>]*>退出待核/)
  assert.doesNotMatch(desk,/>返回工作台<\/button>/)
})

test("inspection history and detail are cancelled on hide and stale results never replace visible data",async t=>{
  const d=mountDesk(t,"quality")
  const [first]=d.requests
  assert.match(first.url,/inspections\?page=0/)
  assert.ok(d.busy.value && !d.writing.value)
  d.props.paused=true
  assert.ok(first.signal.aborted && !d.busy.value)
  d.props.paused=false
  d.requests[1].resolve(Response.json([{id:"new"}]))
  await turn()
  first.resolve(Response.json([{id:"old"}]))
  await turn()
  assert.equal(d.rows.value[0].id,"new")
  const detail=d.run(()=>d.detail("old"))
  d.props.paused=true
  assert.ok(d.requests[2].signal.aborted)
  d.requests[2].resolve(Response.json({id:"old",photos:[]}))
  await detail
  assert.equal(d.doc.value,undefined)
  d.props.paused=false
  d.requests[3].resolve({ok:true,json:()=>new Promise(()=>{})})
  await turn()
  t.mock.timers.tick(15000)
  await turn()
  assert.ok(d.requests[3].signal.aborted && !d.busy.value)
  assert.match(d.failure.value,/超时/)
  const retry=d.run(()=>d.detail("retry"))
  d.unmount()
  assert.ok(d.requests[4].signal.aborted)
  await retry
  assert.match(workspace,/:paused="page!=='quality'"/)
  assert.match(workspace,/quality.value\?\.writing/)
  assert.doesNotMatch(workspace.slice(workspace.indexOf("function navigate(")),/quality.value\??\.busy/)
})

test("a cancelled inspection read preserves the live sheet and the submit write has no read deadline",async t=>{
  const d=mountDesk(t,"quality",true)
  assert.equal(d.requests.length,0)
  d.show({id:"sheet",status:"DRAFT",snapshot:{specId:"s",pages:[]},photos:[],readings:[]})
  d.dirty(true)
  const draft=d.doc.value
  globalValue(t,"window",{confirm:()=>true})
  const read=d.run(()=>d.list())
  await turn()
  d.props.paused=true
  await read
  d.props.paused=false
  assert.ok(d.sheetDirty.value && !d.props.signal.aborted && d.requests[0].signal.aborted)
  assert.equal(d.doc.value,draft)
  d.sheetBusy.value=true
  assert.ok(d.busy.value && d.writeBusy.value && d.goBack())
  assert.equal(d.requests.length,1)
  const submission=d.repository.submit("A",d.draftKey.value,{requestId:"key",readings:[]},[])
  await turn()
  const post=d.requests[1]
  t.mock.timers.tick(20000)
  assert.ok(d.writing.value && !post.signal.aborted)
  assert.match(post.url,/sheet\/submit$/)
  post.resolve(Response.json({...draft,status:"PASSED"}))
  await submission
  assert.ok(!d.writing.value && !d.sheetDirty.value)
  d.sheetBusy.value=false
  assert.ok(!d.busy.value && !d.writeBusy.value)
})

test("mobile shell reserves a separate safe-area return row shared with inspection actions",()=>{
  const shell=read("MobileShell.vue")
  const sheet=read("../quality/MobileInspectionSheet.vue")
  assert.doesNotMatch(css+workspace,/mw-fab|mw-session/)
  assert.match(css,/--mw-top:env\(safe-area-inset-top, 0px\)/)
  assert.match(css,/--mw-bar-height:calc\(58px \+ var\(--mw-top\)\)/)
  assert.match(css,/grid-template-rows:var\(--mw-bar-height\) minmax\(0,1fr\) auto/)
  assert.match(css,/\.mw-bar h1[^}]*font-size:18px; font-weight:700; white-space:nowrap/)
  assert.match(css,/\.mw-bar button,[^}]+min-height:48px; min-width:48px/)
  assert.match(css,/\.mw-bar svg[^}]+width:24px; height:24px/)
  assert.match(shell,/<div id="mw-actions"><slot \/><\/div>/)
  assert.match(workspace,/<MobileShell [^]*?>\s*<MobileScanButton v-if="page==='home'"/)
  assert.match(css,/\.mw \.mw-bar \{ background:#1e293b; color:#ffffff/)
  assert.match(css,/\.mw-bar h1[^}]*color:#ffffff/)
  assert.match(css,/\.mw #mw-actions button[^}]*color:#ffffff; background:transparent/)
  assert.match(css,/button:enabled:active[^}]*rgba\(255,255,255,0\.22\)/)
  assert.match(shell,/<header class="mw-bar">\s*<button ref="toggle" aria-label="页面导航"[^]*?<h1 [^]*?<div id="mw-actions">[^]*?<\/div>\s*<\/header>/)
  assert.match(workspace,/await appFeedback.confirm\(.*message: "确认退出登录/)
  assert.doesNotMatch(shell.match(/<header[^]*?<\/header>/)[0],/返回|emit\('back'/)
  assert.match(shell,/<footer v-if="!home" id="mw-bottom">[^]*?class="mw-back" :disabled="backDisabled" @click="\$emit\('back'\)"[^]*?返回/)
  assert.match(sheet,/Teleport v-if="!embedded \|\| !paused" to="#mw-bottom" :disabled="!embedded"[^]*?保存草稿[^]*?提交检验/)
  assert.doesNotMatch(sheet,/paddingBottom: reserved/)
  assert.match(css,/#mw-bottom \{[^}]*grid-row:3;[^}]*grid-template-rows:auto 57px;[^}]*var\(--mw-bottom\)[^}]*border-top:1px solid/)
  assert.match(css,/#mw-bottom \.q-hint[^}]*line-height:26px/)
  assert.match(sheet,/Teleport[^>]*repository.discard[^>]*#mw-actions/)
  assert.match(css,/--mw-bottom:env\(safe-area-inset-bottom, 0px\)/)
})

test("bottom back blocks dispatch during child operations and pending recovery",()=>{
  const source=workspace.slice(workspace.indexOf("const backDisabled"),workspace.indexOf("const expanded"))
  const page=vue.ref("quality"), quality=vue.ref({}), receive=vue.ref({})
  const photoWriting=vue.ref(false), weldingWriting=vue.ref(false), locked=vue.ref(false)
  const calls=[]
  const env={PERMISSIONS,page,quality,receive,photoWriting,weldingWriting,locked,collab:{writing:vue.ref(false)},computed:vue.computed,
    welding:vue.ref(),photos:vue.ref(),navigate:target=>calls.push(target)}
  const {back,backDisabled}=Function(...Object.keys(env),source+";return {back,backDisabled}")(...Object.values(env))
  for(const [name,target,key] of [["quality",quality.value,"busy"],["receive",receive.value,"uncertain"],
    ["receive",receive.value,"writing"],["receive",receive.value,"busy"],["photos",photoWriting,"value"],
    ["welding",weldingWriting,"value"],["home",env.collab.writing,"value"],["catalog",locked,"value"]]) {
    page.value=name
    target[key]=true
    assert.equal(backDisabled.value,true)
    back()
    target[key]=false
    assert.equal(backDisabled.value,false)
  }
  assert.deepEqual(calls,[])
  back()
  assert.deepEqual(calls,["home"])
  assert.match(workspace,/:back-disabled="backDisabled"/)
})

test("inspection draft flush locks synchronously, rejects corrupt or blocked saves and unlocks on disposal",async t=>{
  const sheet=read("../quality/MobileInspectionSheet.vue")
  const script=sheet.split('<script setup lang="ts">')[1].split("</script>")[0].replace(/^import .*$/gm,"")
  const scope=vue.effectScope(), events=[], pending=Promise.withResolvers()
  let dispose, saves=0
  const props={signal:new AbortController().signal,items:[],initial:[]}
  const env={PERMISSIONS,ref:vue.ref,computed:vue.computed,watch:vue.watch,onMounted(){},onBeforeUnmount:fn=>dispose=fn,
    document:new EventTarget(),window:new EventTarget(),defineProps:()=>props,clientUuid:()=>"id",
    draftStore:()=>({flush(){saves++;return pending.promise},dispose(){}}),defineEmits:()=> (...event)=>events.push(event)}
  t.after(()=>scope.stop())
  const d=scope.run(()=>Function(...Object.keys(env),stripTypeScriptTypes(script)+";return {saveDraft,blocked,corrupt}")(...Object.values(env)))
  for(const flag of [d.blocked,d.corrupt]){
    flag.value=true
    await d.saveDraft()
    flag.value=false
  }
  assert.equal(saves,0)
  const save=d.saveDraft()
  assert.deepEqual(events,[["busy",true]])
  await d.saveDraft()
  assert.equal(saves,1)
  dispose()
  scope.stop()
  pending.resolve(1)
  await save
  assert.deepEqual(events,[["busy",true],["busy",false]])
  assert.match(sheet,/:disabled="busy \|\| conflict \|\| blocked \|\| corrupt" @click="saveDraft"/)
  assert.match(read("../quality/QualityWorkbench.vue"),/@busy="sheetBusy=\$event"/)
})

test("手机保存按读数及照片内容复用未确认的请求号，成功后释放且不占用提交号",async t=>{
  const sheet=read("../quality/MobileInspectionSheet.vue")
  const script=sheet.split('<script setup lang="ts">')[1].split("</script>")[0].replace(/^import .*$/gm,"")
  const {sha256}=createRequire(new URL("../../frontend/package.json",import.meta.url))("@noble/hashes/sha2.js")
  const scope=vue.effectScope(),keys=[]
  let seq=0,ok=false
  const props={signal:new AbortController().signal,items:[],initial:[],repository:{
    async save(_,key,data){keys.push(data.requestId);if(!ok)throw Error("丢回执")}
  }}
  const env={PERMISSIONS,ref:vue.ref,computed:vue.computed,watch:vue.watch,onMounted(){},onBeforeUnmount(){},sha256,
    defineProps:()=>props,clientUuid:()=>String(++seq),draftStore:()=>({flush:async()=>1,clear:async()=>{}}),defineEmits:()=>()=>{}}
  t.after(()=>scope.stop())
  const d=scope.run(()=>Function(...Object.keys(env),stripTypeScriptTypes(script)+";return {saveDraft,draft,files}")(...Object.values(env)))
  const submit=d.draft.value.requestId
  const photo=s=>new Blob([s],{type:"image/jpeg"})
  d.files.push(photo("abc"))
  d.draft.value.photos.push({name:"a.jpg",bytes:3})
  await d.saveDraft()
  d.files[0]=photo("abc")
  await d.saveDraft()
  d.files[0]=photo("xyz")
  await d.saveDraft()
  d.draft.value.readings=[{id:"1",sample:1,round:0,value:"42"}]
  await d.saveDraft()
  ok=true
  await d.saveDraft()
  await d.saveDraft()
  assert.equal(keys.length,6)
  assert.equal(keys[0],keys[1])
  assert.equal(keys[3],keys[4])
  assert.equal(new Set([submit,keys[0],keys[2],keys[3],keys[5]]).size,5)
  assert.equal(d.draft.value.requestId,submit)
})

test("检验记录查询不加载图纸，现场手选物料后仅传所选范围",async t=>{
  const d=mountDesk(t,"quality",true,{mobile:false,embedded:false})
  assert.equal(d.mode.value,"list")
  assert.match(d.requests[0].url,/inspections\?page=0$/)
  d.requests[0].resolve(Response.json([]))
  await turn()
  await d.run(d.start)
  d.openSheet()
  assert.equal(d.requests.length,1)
  d.search.value="孔"
  const query=d.run(d.find)
  d.requests[1].resolve(Response.json([{id:"p",code:"P",name:"孔板"}]))
  await query
  assert.equal(d.product.value,undefined)
  assert.equal(d.requests.length,2)
  d.changeProduct({target:{value:"p"}})
  assert.match(d.requests[2].url,/products\/p$/)
  const spec={productId:"p",drawingId:"a",specId:"s",specVersion:2,items:[{id:"x"}],pages:[]}
  d.requests[2].resolve(Response.json({activeInspection:spec}))
  await turn()
  d.openSheet()
  assert.deepEqual(JSON.parse(d.requests[3].body),{requestId:"id",stage:"DAILY",productId:"p",drawingId:"a",
    specId:"s",expectedRevision:2,selected:["x"]})
  d.requests[3].resolve(Response.json({id:"d",status:"DRAFT",snapshot:spec,photos:[]}))
  await turn()
  await d.run(d.start)
  assert.equal(d.product.value,undefined)
  assert.equal(d.requests.length,4)
  const page=read("../quality/QualityWorkbench.vue")
  assert.doesNotMatch(page,/检验类型|模具号|生产任务单|机台|炉批号|fields\.purpose/)
  assert.match(page,/mobile && !engineering && !doc[^]*?开立检验单/)
  assert.match(page,/defineAction\('create', .*visible: !mobile, enabled: canRecord, title: .*, label: '\+ 新建检验单'/)
})

test("定向详情优先，管理员删除时提交记录版本和原因，列表刷新失败也清空旧详情",async t=>{
  const d=mountDesk(t,"quality",true,{mobile:false,embedded:false,target:{id:"x",summary:"检验异常"}})
  d.props.target=undefined
  const item={id:"x",revision:3,status:"FAILED",snapshot:{pages:[],items:[]},photos:[],canDelete:true,deleteRequiresReason:true}
  assert.match(d.requests[0].url,/inspections\/x$/)
  d.requests[0].resolve(Response.json(item))
  await turn()
  assert.equal(d.mode.value,"detail")
  let rule
  d.deleteConfirm.value={cancel(){},ask:async(_,options)=>{rule=options;return "重复记录"}}
  d.confirmRemoval({...item,canDelete:false})
  assert.equal(d.requests.length,1)
  d.confirmRemoval(d.doc.value)
  d.confirmRemoval(d.doc.value)
  await turn()
  assert.deepEqual(rule,{label:"删除原因",min:2,max:200})
  assert.equal(d.requests.length,2)
  const {requestId,...deletionBody}=JSON.parse(d.requests[1].body)
  assert.match(requestId,/^[a-f0-9-]{36}$/)
  assert.deepEqual(deletionBody,{expectedVersion:3,reason:"重复记录"})
  d.requests[1].resolve(Response.json({deleted:true}))
  await turn()
  assert.equal(d.doc.value,undefined)
  assert.equal(d.mode.value,"list")
  d.requests[2].resolve(Response.json({message:"刷新失败"},{status:500}))
  await turn()
  assert.equal(d.failure.value,"刷新失败")
  assert.equal(d.busy.value,false)
})

test("草稿列表删除可取消，冲突保留旧行，成功只清本账套本人的对应草稿",async t=>{
  const d=mountDesk(t,"quality",true,{mobile:false,embedded:false})
  const item={id:"d",revision:4,version:12,status:"DRAFT",canDelete:true,deleteRequiresReason:false}
  const keys=[["A","u","d"],["B","u","d"],["A","v","d"],["A","u","other"]]
    .map(([account,user,id])=>"quality:"+JSON.stringify([account,JSON.stringify([user,id,"s",4])]))
  const storage=Object.fromEntries(keys.map(key=>[key,"raw"]))
  storage.removeItem=key=>delete storage[key]
  globalValue(t,"window",{localStorage:storage})
  d.requests[0].resolve(Response.json([item]))
  await turn()
  let answer=""
  d.deleteConfirm.value={cancel(){},ask:async(_,options)=>{assert.equal(options,false);return answer}}
  d.confirmRemoval(d.rows.value[0])
  await turn()
  assert.equal(d.requests.length,1)
  answer="确认"
  d.confirmRemoval(d.rows.value[0])
  await turn()
  const {requestId,...deletionBody}=JSON.parse(d.requests[1].body)
  assert.match(requestId,/^[a-f0-9-]{36}$/)
  assert.deepEqual(deletionBody,{expectedVersion:4})
  d.requests[1].resolve(Response.json({},{status:409}))
  await turn()
  assert.equal(d.rows.value.length,1)
  assert.ok(keys.every(key=>storage[key]))
  d.confirmRemoval(d.rows.value[0])
  await turn()
  d.requests[2].resolve(Response.json({deleted:true}))
  await turn()
  assert.equal(d.rows.value.length,0)
  assert.equal(storage[keys[0]],undefined)
  assert.ok(keys.slice(1).every(key=>storage[key]))
  d.requests[3].resolve(Response.json([]))
  await turn()
  const page=read("../quality/QualityWorkbench.vue")
  assert.equal(page.match(/v-if="canRemove\(row\)"/g).length,2)
  assert.match(page,/:can-delete="canRemove\(doc\)"/)
  assert.match(read("../quality/MobileInspectionSheet.vue"),/canDelete && repository.discard/)
})

test("慢删只在写入期间锁定所属页签，断网核对不清本机草稿",async t=>{
  const d=mountDesk(t,"quality",true,{mobile:false,embedded:false})
  const item={id:"d",revision:4,status:"DRAFT",canDelete:true,deleteRequiresReason:false}
  const key="quality:"+JSON.stringify(["A",JSON.stringify(["u","d","s",4])])
  const storage={[key]:"未提交",removeItem:k=>delete storage[k]}
  globalValue(t,"window",{localStorage:storage})
  d.requests[0].resolve(Response.json([item]))
  await turn()
  d.deleteConfirm.value={cancel(){},ask:async()=>"确认"}
  const locks=()=>d.events.filter(([name])=>name==="writing").map(([,value])=>value)
  d.confirmRemoval(d.rows.value[0])
  await turn()
  t.mock.timers.tick(20000)
  assert.deepEqual(locks(),[true])
  assert.equal(d.requests[1].signal.aborted,false)
  d.requests[1].reject(new TypeError("网络断开"))
  await turn()
  assert.match(d.requests[2].url,/inspections\/d$/)
  assert.deepEqual(locks(),[true,false])
  d.requests[2].resolve(Response.json({},{status:404}))
  await turn()
  assert.match(d.requests[3].url,/inspections\?page=0/)
  assert.deepEqual(locks(),[true,false])
  assert.ok(d.busy.value)
  d.requests[3].resolve(Response.json([]))
  await turn()
  assert.deepEqual(locks(),[true,false])
  assert.equal(d.rows.value.length,0)
  assert.equal(storage[key],"未提交")
  assert.match(d.failure.value,/未收到删除回执.*查不到/)
  assert.match(read("../../app/App.vue"),/<QualityWorkbench[^]*?@writing="v=>markPartnerBusy\(inspectionList,v\)"/)
  assert.match(read("../../app/App.vue"),/function markPartnerBusy[^]*?partnerTab\(id\)[^]*?tab.pendingWrites=Number\(value\)/)
})

test("角色切换中止旧查询、关闭确认框并重读删除权限，迟到结果不能恢复入口",async t=>{
  const d=mountDesk(t,"quality",true,{mobile:false,embedded:false})
  const item={id:"x",revision:2,status:"FAILED",canDelete:true,deleteRequiresReason:true}
  d.session.userRoleCode.value="MEMBER"
  assert.ok(d.requests[0].signal.aborted)
  await turn()
  d.requests[1].resolve(Response.json([item]))
  await turn()
  const answer=Promise.withResolvers()
  d.deleteConfirm.value={cancel:()=>answer.resolve(""),ask:()=>answer.promise}
  d.confirmRemoval(d.rows.value[0])
  d.session.platformRoleCode.value="MEMBER"
  d.session.isPlatformAdmin.value=false
  assert.ok(!d.canRemove(d.rows.value[0]))
  await turn()
  assert.equal(d.requests[2].method,"GET")
  d.requests[2].resolve(Response.json([{...item,canDelete:false,deleteRequiresReason:false}]))
  d.requests[0].resolve(Response.json([item]))
  await turn()
  assert.ok(!d.canRemove(d.rows.value[0]))
  assert.equal(d.requests.length,3)
})

test("角色切换只刷新草稿权限，未确认的删除核对后保留当前录入",async t=>{
  const d=mountDesk(t,"quality",true)
  const item={id:"x",status:"DRAFT",revision:2,ownDraft:true,snapshot:{specId:"s",pages:[]},photos:[],readings:[],canDelete:true,deleteRequiresReason:false}
  d.show(item)
  d.dirty(true)
  const draft=d.doc.value
  d.session.isPlatformAdmin.value=false
  d.session.view.value=false
  assert.ok(!d.canRemove(draft))
  await turn()
  d.requests[0].resolve(Response.json({...item,canDelete:true}))
  await turn()
  assert.ok(d.canRemove(draft))
  d.sheetBusy.value=true
  const deletion=d.repository.discard("A",d.draftKey.value)
  d.requests[1].resolve(Response.json({},{status:502}))
  await turn()
  assert.match(d.requests[2].url,/inspections\/x$/)
  assert.ok(d.busy.value && !d.writeBusy.value)
  d.requests[2].resolve(Response.json({...item,canDelete:false}))
  await assert.rejects(deletion,/仍可见/)
  assert.equal(d.doc.value,draft)
  assert.ok(d.sheetDirty.value && !d.canRemove(draft))
  assert.equal(d.mode.value,"sheet")
  draft.canDelete=true
  const conflict=d.repository.discard("A",d.draftKey.value)
  d.requests[3].reject(new TypeError("网络中断"))
  await turn()
  d.requests[4].resolve(Response.json({},{status:409,headers:{"X-Account-Conflict":"true"}}))
  await assert.rejects(conflict,/账套已切换/)
})

test("角色变化不打断在途删除，拿到回执再用新权限核对列表",async t=>{
  const d=mountDesk(t,"quality",true,{mobile:false,embedded:false})
  const item={id:"x",revision:3,status:"FAILED",canDelete:true,deleteRequiresReason:true}
  d.requests[0].resolve(Response.json([item]))
  await turn()
  d.historyPage.value=2
  d.deleteConfirm.value={cancel(){},ask:async()=>"重复开单"}
  d.confirmRemoval(d.rows.value[0])
  await turn()
  d.session.userRoleCode.value="MEMBER"
  await turn()
  assert.ok(!d.requests[1].signal.aborted && d.writeBusy.value)
  d.requests[1].resolve(Response.json({deleted:true}))
  await turn()
  assert.ok(!d.writeBusy.value && d.busy.value)
  assert.equal(d.requests[2].method,"GET")
  assert.match(d.requests[2].url,/inspections\?page=1$/)
  d.requests[2].resolve(Response.json([{...item,id:"y",canDelete:false}]))
  await turn()
  assert.ok(!d.canRemove(d.rows.value[0]) && !d.writeBusy.value)
})

test("删除刷新中撤销查看保留录入，新查询失败后迟到列表不能反显他人记录",async t=>{
  const d=mountDesk(t,"quality",true,{mobile:false,embedded:false})
  const mine={id:"mine",revision:0,status:"DRAFT",canDelete:true,deleteRequiresReason:false}
  const other={...mine,id:"other"}
  d.requests[0].resolve(Response.json([mine,other]))
  await turn()
  d.deleteConfirm.value={cancel(){},ask:async()=>"确认"}
  d.confirmRemoval(d.rows.value[0])
  await turn()
  d.requests[1].resolve(Response.json({deleted:true}))
  await turn()
  const stale=d.requests[2]
  assert.match(stale.url,/inspections\?page=0/)
  d.session.view.value=false
  assert.ok(stale.signal.aborted)
  assert.deepEqual(d.rows.value,[])
  await turn()
  d.requests[3].resolve(Response.json({message:"本人草稿读取失败"},{status:500}))
  await turn()
  stale.resolve(Response.json([other]))
  await turn()
  assert.equal(d.failure.value,"本人草稿读取失败")
  assert.deepEqual(d.rows.value,[])
  assert.ok(!d.busy.value && !d.writeBusy.value)
})

test("断网核对中管理员降级，新查询失败后迟到详情不能恢复删除按钮",async t=>{
  const d=mountDesk(t,"quality",true,{mobile:false,embedded:false,target:{id:"x",summary:"检验异常"}})
  d.props.target=undefined
  const item={id:"x",revision:2,status:"FAILED",snapshot:{pages:[],items:[]},photos:[],canDelete:true,deleteRequiresReason:true}
  d.requests[0].resolve(Response.json(item))
  await turn()
  d.deleteConfirm.value={cancel(){},ask:async()=>"重复开单"}
  d.confirmRemoval(d.doc.value)
  await turn()
  d.requests[1].reject(new TypeError("网络中断"))
  await turn()
  const stale=d.requests[2]
  assert.match(stale.url,/inspections\/x$/)
  d.session.userRoleCode.value="MEMBER"
  d.session.platformRoleCode.value="MEMBER"
  d.session.isPlatformAdmin.value=false
  assert.ok(stale.signal.aborted)
  await turn()
  d.requests[3].resolve(Response.json({message:"详情读取失败"},{status:500}))
  await turn()
  stale.resolve(Response.json(item))
  await turn()
  assert.equal(d.failure.value,"详情读取失败")
  assert.ok(!d.doc.value.canDelete && !d.canRemove(d.doc.value))
  assert.ok(!d.busy.value && !d.writeBusy.value)
})

test("草稿删除核对时切换角色或暂停页面，提示中文未确认并释放读写锁",async t=>{
  const d=mountDesk(t,"quality",true)
  const draft={id:"x",status:"DRAFT",revision:2,ownDraft:true,snapshot:{specId:"s",pages:[]},photos:[],readings:[],canDelete:true,deleteRequiresReason:false}
  d.show({...draft})
  d.dirty(true)
  for(const pause of [false,true]){
    d.failure.value="历史告警"
    d.sheetBusy.value=true
    const deletion=d.repository.discard("A",d.draftKey.value)
    d.requests.at(-1).reject(new TypeError("网络中断"))
    await turn()
    const check=d.requests.at(-1)
    assert.match(check.url,/inspections\/x$/)
    if(pause)d.props.paused=true
    else d.session.userRoleCode.value="MEMBER"
    assert.ok(check.signal.aborted && !d.props.signal.aborted)
    await assert.rejects(deletion,{name:"Error",message:"删除结果未确认，请刷新检验记录核对"})
    if(!pause)d.requests.at(-1).resolve(Response.json(draft))
    await turn()
    assert.equal(d.failure.value,"")
    assert.ok(!d.busy.value && !d.writeBusy.value && d.sheetDirty.value)
  }
})

test("删除在途切换角色后断网，自动重查成功仍保留未确认告警并释放读写锁",async t=>{
  const d=mountDesk(t,"quality",true,{mobile:false,embedded:false})
  const item={id:"x",revision:3,status:"FAILED",canDelete:true,deleteRequiresReason:true}
  d.requests[0].resolve(Response.json([item]))
  await turn()
  d.deleteConfirm.value={cancel(){},ask:async()=>"重复开单"}
  d.confirmRemoval(d.rows.value[0])
  await turn()
  assert.match(d.requests[1].url,/\/discard$/)
  d.session.userRoleCode.value="MEMBER"
  await turn()
  assert.ok(d.writeBusy.value && !d.requests[1].signal.aborted)
  d.requests[1].reject(new TypeError("网络中断"))
  await turn()
  assert.match(d.requests[2].url,/inspections\?page=0/)
  d.requests[2].resolve(Response.json([]))
  await turn()
  assert.equal(d.failure.value,"删除结果未确认，请刷新检验记录核对")
  assert.ok(!d.busy.value && !d.writeBusy.value)
})

test("列表和详情断网核对中切换角色，自动重查保留未确认告警，主动刷新清除告警",async t=>{
  const d=mountDesk(t,"quality",true,{mobile:false,embedded:false})
  const item={id:"x",revision:2,status:"FAILED",snapshot:{pages:[],items:[]},photos:[],canDelete:true,deleteRequiresReason:true}
  d.requests[0].resolve(Response.json([item]))
  await turn()
  d.deleteConfirm.value={cancel(){},ask:async()=>"重复开单"}
  for(const step of ["列表","详情","读取序号失效"]){
    if(step!=="列表")d.show({...item})
    d.confirmRemoval(d.doc.value ?? d.rows.value[0])
    await turn()
    d.requests.at(-1).reject(new TypeError("网络中断"))
    await turn()
    const check=d.requests.at(-1)
    assert.match(check.url,/inspections\/x$/)
    if(step==="读取序号失效"){
      d.readGuard()
      assert.ok(!check.signal.aborted)
      check.resolve(Response.json(item))
    }else{
      d.session.userRoleCode.value=step==="列表"?"MEMBER":"ADMIN"
      assert.ok(check.signal.aborted)
      await turn()
      const fresh=d.requests.at(-1)
      assert.equal(fresh.method,"GET")
      fresh.resolve(Response.json(step==="列表"?[]:item))
    }
    await turn()
    assert.equal(d.failure.value,"删除结果未确认，请刷新检验记录核对",step)
    assert.ok(!d.busy.value && !d.writeBusy.value)
    const refresh=d.run(()=>d.list())
    assert.equal(d.failure.value,"")
    d.requests.at(-1).resolve(Response.json([]))
    await refresh
  }
})

test("草稿删除在途变更角色后断网只由表单提示，后续提交清除旧告警",async t=>{
  const d=mountDesk(t,"quality",true)
  const draft={id:"x",status:"DRAFT",revision:2,ownDraft:true,snapshot:{specId:"s",pages:[]},photos:[],readings:[],canDelete:true,deleteRequiresReason:false}
  d.show({...draft})
  d.sheetBusy.value=true
  const deletion=d.repository.discard("A",d.draftKey.value)
  d.session.userRoleCode.value="MEMBER"
  d.session.view.value=false
  d.requests[0].reject(new TypeError("网络中断"))
  await assert.rejects(deletion,/删除结果未确认，请刷新检验记录核对/)
  d.sheetBusy.value=false
  await turn()
  d.requests[1].resolve(Response.json(draft))
  await turn()
  assert.equal(d.failure.value,"")
  d.failure.value="历史告警"
  const submit=d.repository.submit("A",d.draftKey.value,{requestId:"key",readings:[]},[])
  await turn()
  d.requests[2].resolve(Response.json({status:"PASSED"}))
  await submit
  assert.equal(d.failure.value,"")
  assert.match(d.message.value,/检验单已提交/)
  assert.ok(!d.busy.value && !d.writeBusy.value)
})
