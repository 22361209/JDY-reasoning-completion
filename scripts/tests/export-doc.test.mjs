import { outputFixture, signIn } from "./output-fixture.mjs"
import { assertSharedDialog } from "./dialog-contract.mjs"
import "../../frontend/src/modules/sales/export-doc-core/planning.test.mjs"
import { matrix } from "../../frontend/src/shared/ui-constitution/permissionMatrixModel.ts"
import { compileFunction } from "node:vm"
import { createRequire } from "node:module"
import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { AccountConflict, exportDocApi, paymentConflict } from "../../frontend/src/modules/sales/export-doc-core/exportDocApi.ts"
import { inspect, plan } from "../../frontend/src/modules/sales/export-doc-core/planning.ts"

const read = path => readFileSync(new URL("../../frontend/src/"+path,import.meta.url),"utf8")
const moduleFile = file => read("modules/sales/export-doc-core/"+file)
const api = () => exportDocApi("tenant-a")
const signal = () => new AbortController().signal

test("账套冲突先于业务 409，失效单据有独立中文提示", async t => {
  const mock = t.mock.method(globalThis,"fetch",async (_,options) => {
    assert.equal(options.headers["X-Account-Set-Id"],"tenant-a")
    return Response.json({message:"旧单"},{status:409,headers:{"X-Account-Conflict":"true"}})
  })
  await assert.rejects(api().read("",signal()),AccountConflict)
  await assert.rejects(api().write("/save","1",{},signal()),AccountConflict)
  mock.mock.mockImplementation(async () => Response.json({message:"版本过期"},{status:409}))
  await assert.rejects(api().write("/lock","1",{},signal()),/版本过期/)
  mock.mock.mockImplementation(async () => new Response(null,{status:404}))
  await assert.rejects(api().read("/missing",signal()),/不存在/)
})

test("读写均以 15 秒中止请求，丢失响应后相同写入复用请求号", async t => {
  const calls = []
  const original = setTimeout
  t.mock.method(globalThis,"setTimeout",(fn,ms) => {
    assert.equal(ms,15000)
    return original(fn,5)
  })
  t.mock.method(AbortSignal,"timeout",ms => {
    assert.equal(ms,15000)
    const ctrl = new AbortController()
    original(()=>ctrl.abort(new Error("写入超时")),5)
    return ctrl.signal
  })
  const mock = t.mock.method(globalThis,"fetch",(_,options) => {
    calls.push(options)
    return new Promise(()=>{})
  })
  const client = api()
  await assert.rejects(client.read("",signal()),/读取超时/)
  const write = () => client.write("/save","0",{qty:"2"},signal())
  await assert.rejects(write(),/写入超时/)
  assert.ok(calls.every(c=>c.signal.aborted))
  mock.mock.mockImplementation(async (_,options) => {
    calls.push(options)
    return Response.json({ok:true})
  })
  await write()
  await write()
  assert.equal(calls[1].body,calls[2].body)
  assert.notEqual(calls[2].body,calls[3].body)
})

test("卸载中止读取并阻止已取消的写入发出", async t => {
  const mock = t.mock.method(globalThis,"fetch",()=>new Promise(()=>{}))
  const parent = new AbortController()
  const pending = api().read("",parent.signal)
  parent.abort()
  await assert.rejects(pending,{name:"AbortError"})
  await assert.rejects(api().write("/lock","1",{},parent.signal),{name:"AbortError"})
  assert.equal(mock.mock.callCount(),1)
  const page = moduleFile("ExportDocPage.vue")
  assert.match(page,/watch\(\(\) => props.active[\s\S]*if \(!active\) stopRead\(\)/)
  assert.match(page,/instanceof AccountConflict[\s\S]*rows.value = \[\][\s\S]*draft.value = undefined/)
  assert.doesNotMatch(page,/:inert/)
})

test("单证独立菜单与页签身份只依赖当前账套、会话和单证权限", () => {
  const app=read("app/App.vue")
  const key=app.slice(app.indexOf("const exportDocScope"),app.indexOf("function markExportDocWriting"))
  for (const token of ["accountSetId","masterDataSessionKey","SALES_EXPORT_DOC_VIEW","SALES_EXPORT_DOC_MANAGE","SALES_EXPORT_DOC_EXPORT"])
    assert.ok(key.includes(token))
  assert.doesNotMatch(key,/permissionCodes/)
  assert.match(app,/<ExportDocPage [^>]*:key="exportDocScope"/)
  assert.match(read("modules/catalog.ts"),/外贸单证 CI\+PL.*PERMISSIONS\.SALES_EXPORT_DOC_VIEW/)
  const page=moduleFile("ExportDocPage.vue")
  assert.match(page,/<TableCore [^>]*layout-key=[^>]*'sales-export-docs'/)
  assert.match(page,/defineAction\('create', .*'\+ 新建单证', visible: !options, enabled: manage && !busy, title: manage/)
})

test("原生弹窗注册层后打开，异常和卸载均释放，保留 IME 取消语义", () => {
  const modal=moduleFile("ExportDialog.vue")
  assertSharedDialog(modal)
})

test("禁止跨主体、不同账户、不同客户或非美元订单混开", () => {
  const line = {customer:"C",currency:"USD",bank:{owner:"AGENT",number:"001"}}
  assert.equal(paymentConflict([line,{...line,bank:null}]),"")
  for (const alt of [{bank:{...line.bank,owner:"SELF_USD"}},{bank:{...line.bank,number:"002"}},{customer:"D"},{currency:"CNY"}])
    assert.ok(paymentConflict([line,{...line,...alt}]))
})

test("100 托每托 0.28 立方米精确满柜，增加最小尺寸后阻断", () => {
  const line={id:"1",qty:100,pack:1,price:"0.35",unitNet:"1",unitGross:"1.2",box:{length:40,width:30,height:20}}
  const deck={length:100,width:100,height:8,tare:12,limit:1500,maxBoxes:1}
  const plan100=plan([line],deck,true)
  const fit=inspect(plan100,"20GP",1500)
  assert.equal(fit.cbm,28)
  assert.equal(fit.volume,100)
  assert.equal(fit.blocked,false)
  assert.equal(plan100.amount,"35.00")
  assert.equal(fit.netUnits,10000000000n)
  const small=plan([{...line,unitNet:"0.00000003",qty:1}],deck,true)
  assert.equal(small.pallets[0].netUnits,3n)
  const check=inspect(small,"20GP",1500,[{...small.pallets[0].estimate,gross:0.00000002}])
  assert.equal(check.netUnits,3n)
  assert.ok(check.blocked)
  assert.ok(check.pallets[0].red.includes("毛重异常"))
  const measured=plan100.pallets.map(p=>({...p.estimate}))
  measured[0].height=28.00000001
  assert.equal(inspect(plan100,"20GP",1500,measured).over,true)
})

test("403、400、429、503 以中文分流，限流与停服不回显异常细节", async t => {
  let response
  t.mock.method(globalThis,"fetch",async()=>response)
  for (const [status,message] of [[403,/权限/],[400,/请核对箱规/],[429,/导出繁忙/],[503,/服务暂不可用/]]) {
    response=Response.json({message:status===400?"请核对箱规":"internal"},{status})
    await assert.rejects(api().read("",signal()),message)
  }
})

// Run the real page's setup and synchronous lifecycle watchers, with controllable HTTP completions.
function mountPage(t) {
  const load=createRequire(new URL("../../frontend/package.json",import.meta.url))
  const {compileScript,parse}=load("vue/compiler-sfc")
  const vue=load("vue"), ts=load("typescript")
  const code=compileScript(parse(moduleFile("ExportDocPage.vue")).descriptor,{id:"export-page"}).content
  const {outputText}=ts.transpileModule(code,{
    compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}
  })
  const requests=[], events=[], exports={}
  const defer=(path,signal)=>new Promise(resolve=>requests.push({path,signal,resolve}))
  const http={read:defer,write:(path,version,data,signal)=>defer(path,signal)}
  const props=vue.reactive({account:"T",manage:true,active:false,canExport:true})
  let unload
  compileFunction(outputText,["exports","require"])(exports,id=>{
    if (id.endsWith("useOutputTask.ts")) return outputFixture()
    if (id.endsWith("outputPipeline.ts")) return outputFixture({account:"T",document:globalThis.document,
      fetch:async (url,{signal})=>new Response(await defer(url.replace("/api/sales/export-docs",""),signal)),setTimeout:(fn,ms)=>{assert.equal(ms,60000);fn()}})
    if (id==="vue") return {...vue,onBeforeUnmount:fn=>{unload=fn}}
    if (id.startsWith("../../../shared/standards/permissions/")) return load("./src/"+id.slice(9))
    if (id==="./exportDocApi") return {exportDocApi:()=>http,AccountConflict}
    if (id.endsWith(".vue") || id.endsWith(".css")) return {}
    if (id.endsWith("actionRegistry")) return load("./src/components/actions/actionRegistry.ts")
    if (id.endsWith("numberFormat")) return load("../frontend/src/shared/ui-constitution/numberFormat.ts")
    if (id.endsWith("searchTerms.ts")) return load("./src/components/ui/searchTerms.ts")
    throw Error("Unexpected dependency "+id)
  })
  const scope=vue.effectScope()
  const page=scope.run(()=>exports.default.setup(props,{emit:(...args)=>events.push(args),expose(){}}))
  t.after(()=>scope.stop())
  props.active=true
  return {props,page,requests,events,unload}
}

test("新读、关闭选源、返回和失活中止旧读，晚到的回调不重开弹窗", async t => {
  const {page,props,requests}=mountPage(t)
  const a=page.search("a"), b=page.search("b")
  assert.equal(requests[0].signal.aborted,true)
  assert.equal(requests[1].signal.aborted,true)
  page.cancelSource()
  assert.equal(requests[2].signal.aborted,true)
  requests[1].resolve({lines:[1]})
  requests[2].resolve({lines:[2]})
  await Promise.all([a,b])
  assert.equal(page.options.value,undefined)
  const c=page.search("c")
  page.back()
  assert.equal(requests[3].signal.aborted,true)
  props.active=false
  assert.equal(requests[4].signal.aborted,true)
  requests[3].resolve({})
  await c
  assert.equal(page.options.value,undefined)
  const source=moduleFile("ExportSource.vue")
  assert.match(source,/<ExportDialog[^>]*:busy="!!writing"/)
  assert.match(source,/:disabled="writing" @click="cancel"/)
  assert.match(moduleFile("ExportDocPage.vue"),/@cancel="cancelSource"/)
})

test("首存期间切页保留写锁、接收回执，返回不重复创建，卸载清理脏态", async t => {
  const {page,props,requests,events,unload}=mountPage(t)
  requests[0].resolve([])
  await new Promise(resolve=>setImmediate(resolve))
  page.start([],{id:"NY"},{number:"123"})
  page.editor.value={settings:()=>({lines:[]})}
  const inFlight=page.persist(false)
  assert.equal(requests[1].path,"/save")
  props.active=false
  assert.equal(requests[1].signal.aborted,false)
  assert.equal(page.writing.value,true)
  assert.deepEqual(events.filter(([key])=>key==="writing"),[["writing",true]])
  requests[1].resolve({id:"D",version:"1",lines:[],branch:{},data:{bank:{}}})
  await inFlight
  props.active=true
  assert.equal(page.draft.value.saved.id,"D")
  assert.equal(requests.length,2)
  assert.equal(page.changed.value,false)
  assert.equal(page.writing.value,false)
  page.changed.value=true
  const next=page.persist(false)
  unload()
  assert.equal(requests[2].signal.aborted,true)
  assert.deepEqual(events.slice(-2),[["dirty",false],["writing",false]])
  requests[2].resolve({id:"stale"})
  await next
  assert.equal(page.draft.value.saved.id,"D")
  assert.match(read("app/App.vue"),/\.\.\.salesEntries[\s\S]*?!canOpenEntry\(e\)[\s\S]*?tab.dirty=false;tabs.closeNow\(e.id\)/)
})

test("下载返回 Blob，保存后释放临时 URL", async t => {
  const file=new Blob([new Uint8Array([80,75,3,4])])
  const clicked=[],revoked=[]
  const previous=globalThis.document
  t.after(()=>{if (previous) globalThis.document=previous; else delete globalThis.document})
  globalThis.document={body:{appendChild(){}},createElement:()=>({remove(){},click(){clicked.push(this.download)}})}
  const {page,requests}=mountPage(t)
  requests[0].resolve([])
  await new Promise(resolve=>setImmediate(resolve))
  page.restore({id:"D",status:"LOCKED",number:"CI-9",lines:[],branch:{},data:{bank:{}}})
  t.mock.method(URL,"createObjectURL",blob=>{assert.ok(blob instanceof Blob);assert.equal(blob.size,file.size);return "blob:invoice"})
  t.mock.method(URL,"revokeObjectURL",url=>revoked.push(url))
  t.mock.method(globalThis,"setTimeout",fn=>fn())
  const transfer=page.download()
  assert.equal(requests[1].path,"/D/xlsx")
  requests[1].resolve(file)
  await transfer
  assert.equal(clicked.length,1)
  assert.match(clicked[0],/^外贸单证_CI-PL_CI-9_\d{8}\.xlsx$/)
  assert.deepEqual(revoked,["blob:invoice"])
})

test("单证按钮与筛选图标满足对比度，工作区悬停排除主按钮和表头动作",()=>{
  const css=moduleFile("exportDocs.css")
  const light=hex=>hex.match(/../g).map(x=>parseInt(x,16)/255)
    .map(n=>n<=.04045?n/12.92:((n+.055)/1.055)**2.4)
    .reduce((sum,n,i)=>sum+n*[.2126,.7152,.0722][i],0)
  const primary=read("shared/ui-constitution/constitution.css").match(/--uc-primary: #([a-f0-9]{6})/)[1]
  const hover=read("styles/tokens.css").match(/--erp-color-primary-hover: #([a-f0-9]{6})/)[1]
  for(const [ink,paper,min] of [[primary,"ffffff",5.8],[hover,"ffffff",5.8],["49576a","eff2f6",4.5],
    ["475569","f1f5fa",5.49],["1d4ed8","f1f5fa",5.49]]) {
    assert.ok((light(paper)+.05)/(light(ink)+.05)>=min)
  }
  assert.match(css,/data-kind=primary\]:enabled \{ background:var\(--uc-primary\)/)
  assert.match(css,/primary\]:hover:enabled \{ background:var\(--erp-color-primary-hover\)/)
  assert.match(css,/\.uc-btn:disabled[^{]*\{\s*color:var\(--uc-disabled-text\); background:var\(--uc-disabled-bg\)/)
  assert.match(css,/column-filter-button \{[^}]*color:#475569/)
  assert.match(css,/column-filter-button:is\(:hover,:focus-visible,.active\).*#1d4ed8/)
  assert.match(read("styles/workspace.css"),/button:not\([^\n]*column-header-actions[^\n]*\[data-kind="primary"\][^\n]*\):hover/)
  assert.match(moduleFile("workbench.css"),/\.switch button:enabled:hover/)
})

test("外贸单证维护权限采用独立标签卡，收款字段去空白后校验，放弃操作受写锁保护",()=>{
  const permissionCode="sales.export_doc.manage"
  const [group]=matrix([{permissionCode,moduleName:"销售管理",permissionName:"维护与锁定外贸单证"}],[permissionCode])
  assert.equal(group.rows[0].label,"外贸单证")
  assert.equal(group.rows[0].standard,false)
  assert.equal(group.rows[0].fields[0][0].permissionName,"维护与锁定外贸单证")
  assert.match(moduleFile("ExportSource.vue"),/Object.values\(current.value\).every\(value => value.trim\(\).length > 0\)/)
  const footer=moduleFile("ExportDocPage.vue").split('title="放弃未保存的更改？"')[1].split("</footer>")[0]
  assert.match(footer, /<AppButton variant="secondary" type="button" :disabled="!!writing" @click="discard=false">取消<\/AppButton>\s*<AppButton variant="danger" type="button" :disabled="!!writing" @click="back">放弃并返回<\/AppButton>/)
})

test("弹窗重复挂接不重开，打开失败释放层，卸载先关闭再释放", async t => {
  const load=createRequire(new URL("../../frontend/package.json",import.meta.url))
  const {compileScript,parse}=load("vue/compiler-sfc")
  const vue=load("vue"), ts=load("typescript")
  const code=compileScript(parse(read("components/ui/AppDialog.vue")).descriptor,{id:"export-dialog"}).content
  const {outputText}=ts.transpileModule(code,{
    compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}
  })
  const events=[], exports={}
  let unload, dismiss
  compileFunction(outputText,["exports","require"])(exports,id=>{
    if(id==="vue") return {...vue,onBeforeUnmount:fn=>{unload=fn}}
    if(id.endsWith("ModalClose.vue")) return {}
    if(id.endsWith("overlayStack")) return {dialogDismiss:(close,busy)=>({close:()=>{if(!busy())close()},pointercancel(){}}),showLayer:(el,close)=>{
      events.push("register")
      dismiss=close
      try { el.showModal() } catch(e) { events.push("release"); throw e }
      return ()=>{el.close();events.push("release")}
    }}
    throw Error(id)
  })
  const scope=vue.effectScope()
  t.after(()=>scope.stop())
  const props=vue.reactive({busy:true,active:true})
  const modal=scope.run(()=>exports.default.setup(props,{emit:name=>events.push(name),expose(){}}))
  const element={showModal(){events.push("show")},close(){events.push("native-close")}}
  modal.panel.value={...element,showModal(){throw Error("failed")}}
  await vue.nextTick()
  assert.deepEqual(events,["register","release","close"])
  events.length=0
  modal.panel.value=element
  await vue.nextTick()
  modal.panel.value=element
  await vue.nextTick()
  dismiss()
  assert.deepEqual(events,["register","show"])
  props.busy=false
  dismiss()
  scope.stop()
  assert.deepEqual(events,["register","show","close","native-close","release"])
})
