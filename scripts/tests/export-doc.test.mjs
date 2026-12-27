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

test("失活取消读写，阻止已取消的写入发出", async t => {
  const mock = t.mock.method(globalThis,"fetch",()=>new Promise(()=>{}))
  const parent = new AbortController()
  const pending = api().read("",parent.signal)
  parent.abort()
  await assert.rejects(pending,{name:"AbortError"})
  await assert.rejects(api().write("/lock","1",{},parent.signal),{name:"AbortError"})
  assert.equal(mock.mock.callCount(),1)
  const page = moduleFile("ExportDocPage.vue")
  assert.match(page,/watch\(\(\) => props.active[\s\S]*if \(!active\) stop\(\)/)
  assert.match(page,/instanceof AccountConflict[\s\S]*rows.value = \[\][\s\S]*draft.value = undefined/)
  assert.doesNotMatch(page,/:inert/)
})

test("单证独立菜单与页签身份只依赖当前账套、会话和单证权限", () => {
  const app=read("app/App.vue")
  const key=app.slice(app.indexOf("const exportDocScope"),app.indexOf("function markExportDocWriting"))
  for (const token of ["accountSetId","masterDataSessionKey","sales.export_doc.view","sales.export_doc.manage","sales.export_doc.export"])
    assert.ok(key.includes(token))
  assert.doesNotMatch(key,/permissionCodes/)
  assert.match(app,/<ExportDocPage [^>]*:key="exportDocScope"/)
  assert.match(read("modules/catalog.ts"),/外贸单证 CI\+PL.*sales\.export_doc\.view/)
  const page=moduleFile("ExportDocPage.vue")
  assert.match(page,/<TableCore [^>]*layout-key=[^>]*'sales-export-docs'/)
  assert.match(page,/data-kind="primary"[^>]*>\+ 新建单证/)
})

test("原生弹窗注册层后打开，异常和卸载均释放，保留 IME 取消语义", () => {
  const modal=moduleFile("ExportDialog.vue")
  assert.match(modal,/modalLayer\(element, close\)[\s\S]*try \{ element\.showModal\(\) \}[\s\S]*catch \{ release\(\)/)
  assert.match(modal,/flush:"post"/)
  assert.match(modal,/@cancel\.prevent>/)
  assert.match(modal,/<ModalClose inline [^>]*@close=/)
  assert.match(modal,/dialog\.value\?\.close\(\)[\s\S]*release\?\.\(\)/)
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
  const measured=plan100.pallets.map(p=>({...p.estimate}))
  measured[0].height=28.00000001
  assert.equal(inspect(plan100,"20GP",1500,measured).over,true)
})
