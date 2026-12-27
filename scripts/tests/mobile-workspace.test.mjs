import test from "node:test"
import assert from "node:assert/strict"
import { createRequire, stripTypeScriptTypes } from "node:module"
import { readFileSync, readdirSync } from "node:fs"
import { initialWorkspace, rememberWorkspace, mobileRights, mobileScope, safePage } from "../../frontend/src/modules/mobile/mobileModel.ts"
import { AccountConflict, catalogRead, numberKey, readMessage } from "../../frontend/src/modules/mobile/catalogRead.ts"
import { useReadChannel } from "../../frontend/src/modules/master-data/useReadChannel.ts"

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

test("one floating text menu highlights the active destination, traps Tab and delegates Escape",()=>{
  const nav=workspace.match(/<nav [\s\S]*?<\/nav>/g)
  assert.equal(nav.length,1)
  assert.doesNotMatch(nav[0],/svg|Icon|img|<i\b/)
  assert.match(nav[0],/in allowed/)
  assert.match(nav[0],/aria-current/)
  assert.match(nav[0],/@keydown.tab="cycle"/)
  assert.match(workspace,/pushOverlay\(closeMenu\)/)
  assert.match(workspace,/restoreFocus\(toggle.value/)
  assert.match(workspace,/@click.self="closeMenu"/)
  assert.match(workspace,/class="mw-fab".*>导航<\/button>/)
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
    if (u.searchParams.get("q")==="BLD") return Response.json([{bld:"BLD",productId:"p"},{bld:"BLD2",productId:"other"}])
    return Response.json([{bld:"KH-123",productId:"k"}])
  })
  const data=await catalogRead("A",rights(sales,"master.customerMaterialPrice.manage"),signal).search("KH-123",1)
  assert.deepEqual(data.rows.map(row=>row.productId),["k","p"])
  assert.equal(data.rows[1].customerHit,"KH-123")
  assert.equal(numberKey("ｋＨ / 1-23"),"KH123")
  assert.equal(calls.length,4)
  assert.ok(calls.some(u=>u.searchParams.get("number")==="KH-123"))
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
  for (const [fg,bg] of [["162d49","f2f6fb"],["475d76","ffffff"],["104fa8","e9f2ff"],["ffffff","104fa8"],["623400","ffedb0"],["214875","deebfc"]]) {
    assert.ok(css.includes("#"+fg)||fg==="ffffff")
    assert.ok((Math.max(lum(fg),lum(bg))+.05)/(Math.min(lum(fg),lum(bg))+.05)>=4.5)
  }
  assert.match(css,/min-height:44px/)
})
