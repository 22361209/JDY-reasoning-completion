import test, { before, after } from "node:test"
import assert from "node:assert/strict"
import { createRequire, stripTypeScriptTypes } from "node:module"
import { fileURLToPath } from "node:url"
import { readFileSync } from "node:fs"
import { runInNewContext } from "node:vm"
import { chromium } from "playwright-core"

const root = fileURLToPath(new URL("../../frontend/", import.meta.url))
const frontend = createRequire(root + "package.json")
const { build } = await import(frontend.resolve("vite"))
const { default: vue } = await import(frontend.resolve("@vitejs/plugin-vue"))
const fixture = `
import { createApp, ref, h, provide, reactive } from "vue"
import Host from "/src/components/ui/AppFeedbackHost.vue"
import { appFeedback } from "/src/components/ui/useAppFeedback.ts"
import Sales from "/src/modules/sales/sales-order/SalesOrderForm.vue"
import List from "/src/components/DataListPage.vue"
import Doc from "/src/components/StandardDocument.vue"
import Table from "/src/components/table/TableCore.vue"
import { stockTarget, useLineStockPreview } from "/src/modules/documents/useLineStockPreview.ts"
import { useSessionStore } from "/src/stores/session.ts"
import { PERMISSIONS } from "/src/shared/standards/permissions/permissionCatalog.generated.ts"
import Bell from "/src/modules/collaboration/Bell.vue"
import { createCollaboration, collaborationKey } from "/src/modules/collaboration/collaboration.ts"
import AppButton from "/src/components/ui/AppButton.vue"
import DialogFooter from "/src/components/ui/DialogFooter.vue"
import ModalClose from "/src/components/ui/ModalClose.vue"
import PaginationBar from "/src/components/ui/PaginationBar.vue"
import ControlIcon from "/src/components/ui/ControlIcon.vue"
import "/src/styles/shell.css"
import "/src/styles/tokens.css"
import "/src/styles/base.css"
import "/src/styles/workspace.css"

const session=useSessionStore()
session.permissionCodes.value=Object.values(PERMISSIONS)
session.accountSetId.value="fixture"
session.authenticatedUsername.value="tester"
const state=window.state=reactive({view:"list",locked:false,retry:false,code:""})
const sales=ref()
window.openDraft=(code)=>sales.value.applyDetail({
  document:{billNo:"SO1",customerCode:"C1",currencyCode:"CNY",status:"DRAFT",billDate:"2026-12-30",version:1},
  lines:[{lineNo:1,productCode:code,unit:"件",qty:"1",unitPrice:"10",taxIncluded:false}]
})
window.notify=()=>appFeedback.info("文件已生成，请查看下载记录。",{position:"right",persistent:true})
const shared={title:"测试",subtitle:"",dirty:false,statusClass:"",canOverrideLock:true}
const Stock={setup(){
  useLineStockPreview("purchaseOrder",()=>true,()=>1,()=>[stockTarget({productCode:state.code,warehouseCode:"W"})])
  return ()=>h(Doc,{...shared,statusLabel:"草稿",locked:state.locked,message:"",canSave:true,canAudit:true,
    canReverse:false,canDelete:true,canOutput:true,onOverrideLock:()=>state.locked=false},{
    default:()=>[h("div",{class:"form-head-fields"},"物料"),h(Table,{kind:"entry",columns:[{key:"code",title:"物料",width:120}],rows:[],testId:"grid"})],
    retry:()=>state.retry?h(AppButton,{onClick:()=>state.retry=false},()=>"重试加载详情"):null
  })
}}
const app=createApp({setup(){
  provide(collaborationKey,createCollaboration(()=>true,()=>false))
  return ()=>[h(Host),h("div",{class:"erp-shell"},[h("aside"),h("main",{class:"workbench"},[
    h("header",{class:"global-bar"},[h("div",{id:"shell-topbar-collab-slot"})]),
    h("section",{class:"content-area"},[
      state.view==="list"?h(List,{listKey:"sales-order-form-list"}):
      state.view==="sales"?h(Sales,{...shared,locked:false,userName:"tester",hasPermission:session.hasPermission,ref:sales}):
      state.view==="sizes"?["xs","sm","md","lg"].map(size=>h(AppButton,{size},()=>"保存")):h(Stock)
    ])
  ]),h(Bell,{user:"tester",account:"fixture"})])]
}})
for(const [name,c] of Object.entries({AppButton,DialogFooter,ModalClose,PaginationBar,ControlIcon}))app.component(name,c)
app.mount("#app")
`
let browser, bundle
before(async () => {
  const id=root+"stability-fixture.js"
  const [{output}]=await build({root,configFile:false,logLevel:"error",
    define:{"process.env.NODE_ENV":JSON.stringify("production")},
    plugins:[{name:"fixture",resolveId:name=>name===id?id:null,load:name=>name===id?fixture:null},vue()],
    build:{write:false,minify:false,lib:{entry:id,formats:["iife"],name:"stability"}}})
  bundle=output
  browser=await chromium.launch()
})
after(async()=>browser?.close())

const settle=page=>page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))))
async function mount(t,dpr=1) {
  const page=await browser.newPage({viewport:{width:1440,height:900},deviceScaleFactor:dpr,reducedMotion:"reduce"})
  t.after(()=>page.close())
  page.setDefaultTimeout(4500)
  const errors=[]
  page.on("pageerror",e=>errors.push(e.stack))
  t.after(()=>assert.deepEqual(errors,[]))
  await page.route("**/*",route=>route.request().isNavigationRequest()
    ?route.fulfill({contentType:"text/html",body:'<!doctype html><div id="app"></div>'})
    :route.fulfill({json:{rows:[],total:0,items:[],page:1,pageSize:200}}))
  await page.goto("https://fixture.invalid/")
  await page.addStyleTag({content:bundle.filter(x=>x.fileName.endsWith(".css")&&typeof x.source==="string").map(x=>x.source).join("\n")})
  const start=async()=>{
    await page.addScriptTag({content:bundle.find(x=>x.type==="chunk").code})
    await settle(page)
  }
  return {page,start}
}

test("只对同账套、同条件、同页已确认的空结果静默刷新",async()=>{
  const source=readFileSync(root+"src/components/DataListPage.vue","utf8")
  const code=source.slice(source.indexOf("function signature()"),source.indexOf("function refreshInPlace()"))
  const calls=[]
  const value=()=>({value:false})
  const ctx={lastEmptyQuery:undefined,masterListContext:()=>"A",query:{page:1,terms:[]},listFilters:{value:{request:{},page:[]}},
    reportSort:value(),kitAnalysisMode:value(),isDetailView:value(),committedKeyword:"",productionFilters:()=>({}),
    refreshingEmpty:value(),loading:value(),rows:{value:[]},listState:{value:"empty"},
    reload:()=>calls.push("load"),refreshInPlace:()=>calls.push("quiet")}
  runInNewContext(stripTypeScriptTypes(code),ctx)
  await ctx.refreshFromToolbar()
  ctx.lastEmptyQuery=ctx.signature()
  await Promise.all([ctx.refreshFromToolbar(),ctx.refreshFromToolbar()])
  for (const change of [()=>ctx.query.page++,()=>ctx.query.terms.push("球头"),()=>ctx.listFilters.value.page.push("型号"),
    ()=>ctx.isDetailView.value=true,()=>ctx.masterListContext=()=>"B",()=>ctx.rows.value.push({})]) {
    ctx.lastEmptyQuery=ctx.signature()
    change()
    await ctx.refreshFromToolbar()
  }
  assert.deepEqual(calls,["load","quiet",...Array(6).fill("load")])
})

test("空销售订单刷新无一帧骨架，首次和换筛选保留骨架，失败有提示",async t=>{
  const {page,start}=await mount(t)
  let pending=Promise.withResolvers()
  await page.route("**/api/lists/sales-order-form-list?*",async route=>{
    const status=await pending.promise
    await route.fulfill({status,json:{rows:[],total:0,page:1,pageSize:200}})
  })
  await start()
  const skeleton=page.locator(".table-loading .app-loading-row")
  const empty=page.getByTestId("list-empty-state")
  const refresh=page.getByTestId("list-refresh")
  await skeleton.first().waitFor()
  assert.equal(await skeleton.count(),6)
  pending.resolve(200)
  await empty.waitFor()
  await page.evaluate(()=>{
    window.flashes=0
    const original=document.querySelector(".list-state-panel")
    window.probe=new MutationObserver(records=>{
      for(const r of records) for(const el of r.addedNodes)
        if(el.nodeType===1 && (el.matches(".app-loading-row,.canvas-rows") || el.querySelector(".app-loading-row,.canvas-rows"))) window.flashes++
      if(!original.isConnected) window.flashes++
    })
    probe.observe(document.body,{childList:true,subtree:true})
  })
  for(const status of [200,500]){
    pending=Promise.withResolvers()
    await refresh.click()
    await settle(page)
    assert.ok(await refresh.isDisabled())
    assert.equal(await skeleton.count(),0)
    pending.resolve(status)
    await page.waitForFunction(()=>document.querySelector('[data-testid="list-refresh"]:enabled'))
  }
  await page.locator(".app-notice[data-tone=error]").waitFor()
  assert.equal(await page.evaluate(()=>{probe.disconnect();return flashes}),0)
  pending=Promise.withResolvers()
  await page.getByTestId("drafts-only").click()
  await skeleton.first().waitFor()
  pending.resolve(200)
  await empty.waitFor()
})

const positions=page=>page.evaluate(()=>[".form-head-fields",".table-core-frame--entry"].map(s=>document.querySelector(s).getBoundingClientRect().y))
test("锁、接管、重试、库存更新和销售草稿价差清空及回填不移动分录",async t=>{
  const {page,start}=await mount(t)
  const stock=Promise.withResolvers()
  await page.route("**/stock-preview/*",async route=>{
    await stock.promise
    await route.fulfill({json:[{position:0,stockOnHand:"2",stockReserved:"0",stockAvailable:"2",stockInTransit:"0"}]})
  })
  let price=Promise.withResolvers()
  await page.route("**/unit-price-sources",async route=>{
    const line=route.request().postDataJSON().lines[0]
    await price.promise
    const key=JSON.stringify(["C1","", "CNY",null,"",line.unit,line.taxIncluded])
    await route.fulfill({json:{buckets:{[key]:{productCode:line.productCode,targetPriceDifference:"2.50"}}}})
  })
  await start()
  await page.evaluate(()=>state.view="stock")
  await settle(page)
  const track=()=>page.evaluate(()=>{
    const samples=new Set()
    let frame
    function record(){
      samples.add(JSON.stringify([".form-head-fields",".table-core-frame--entry"].map(s=>document.querySelector(s).getBoundingClientRect().y)))
      frame=requestAnimationFrame(record)
    }
    record()
    window.stopSampling=()=>{cancelAnimationFrame(frame);return [...samples].map(JSON.parse)}
  })
  const before=await positions(page)
  await track()
  await page.evaluate(()=>Object.assign(state,{locked:true,retry:true,code:"A"}))
  const notice=page.locator(".line-stock-notice")
  await notice.waitFor()
  assert.match(await notice.innerText(),/正在更新/)
  assert.deepEqual(await positions(page),before)
  const overlay=await page.locator(".doc-notices").boundingBox()
  for(const s of [".document-head",".form-head-fields",".table-core-header-wrapper"]){
    const b=await page.locator(s).boundingBox()
    assert.ok(overlay.y>=b.y+b.height,s)
  }
  await page.getByTestId("override-document-lock").click()
  await page.getByText("重试加载详情").click()
  stock.resolve()
  await notice.waitFor({state:"hidden"})
  assert.deepEqual(await positions(page),before)
  assert.deepEqual(await page.evaluate(()=>stopSampling()),[before])
  await page.evaluate(()=>state.view="sales")
  await page.evaluate(()=>openDraft("P1"))
  await settle(page)
  const sales=await positions(page)
  await track()
  for(const code of ["P1","P2"]){
    if(code==="P2"){
      price=Promise.withResolvers()
      await page.evaluate(()=>openDraft("P2"))
      await settle(page)
    }
    assert.equal(await page.locator(".fulfillment").count(),0)
    assert.deepEqual(await positions(page),sales)
    price.resolve()
    await page.locator(".fulfillment").getByText(/目标核价.*2.5/).waitFor()
    assert.deepEqual(await positions(page),sales)
  }
  assert.deepEqual(await page.evaluate(()=>stopSampling()),[sales])
  t.diagnostic(JSON.stringify({before,sales}))
})

for(const dpr of [1,2])test("按钮文字上下边界与像素无裁切 "+dpr+"×",async t=>{
  const {page,start}=await mount(t,dpr)
  assert.equal(await page.evaluate(()=>devicePixelRatio),dpr)
  await start()
  async function measure(selector){
    const el=page.locator(selector).first()
    await el.waitFor()
    const data=await el.evaluate(button=>{
      const label=button.querySelector(".app-button__label")||button
      const range=document.createRange()
      range.selectNodeContents(label)
      const text=range.getBoundingClientRect()
      return [label,button].map(box=>{
        const rect=box.getBoundingClientRect()
        return [text.top-rect.top,rect.bottom-text.bottom,box.scrollHeight,box.clientHeight,rect.height]
      })
    })
    for(const [top,bottom,scroll,client] of data)assert.ok(top>=0&&bottom>=0&&scroll<=client,selector+JSON.stringify(data))
    assert.equal(data[1][4],32)
    // Compare the text strip only. Fractional rounded borders rasterize differently between paints.
    const {x,y,width}=await el.boundingBox()
    const pixels=()=>page.screenshot({animations:"disabled",clip:{x:Math.ceil(x)+2,y:y+5,width:Math.floor(width)-5,height:22}})
    const before=await pixels()
    await el.evaluate(b=>{const label=b.querySelector(".app-button__label");if(label)label.style.overflow="visible"})
    await settle(page)
    assert.ok(before.equals(await pixels()),selector+" clipped pixels")
    t.diagnostic(selector+" "+JSON.stringify(data))
  }
  await page.getByTestId("list-empty-state").waitFor()
  assert.match(await page.getByTestId("toggle-review").innerText(),/连审/)
  await measure('[data-testid="toggle-review"]')
  await page.evaluate(()=>state.view="sales")
  await page.evaluate(()=>openDraft("P1"))
  await settle(page)
  for(const s of ['[data-action="save"]','[data-action="audit"]','.doc-output > button'])await measure(s)
  await page.evaluate(()=>state.view="sizes")
  assert.deepEqual(await page.locator(".content-area > button").evaluateAll(nodes=>nodes.map(e=>e.offsetHeight)),[24,28,32,36])
})

test("右侧反馈跨断点、协同栏折叠与重新挂载时避开操作区",async t=>{
  const {page,start}=await mount(t)
  await page.setViewportSize({width:1024,height:768})
  await start()
  await page.evaluate(()=>{notify()})
  const right=page.locator(".app-feedback.right .app-notice")
  await right.waitFor()
  async function check(width,height,expanded){
    await page.setViewportSize({width,height})
    await settle(page)
    const note=await right.boundingBox()
    assert.ok(note.x>=0&&note.x+note.width<=width&&note.y+note.height<=height)
    assert.equal(await page.locator(".compose-trigger").isVisible(),expanded)
    assert.ok(await page.evaluate(()=>{
      const rail=document.querySelector(".co-rail")
      const max=document.querySelector(".app-feedback.right").style.maxWidth
      return rail?.querySelector(".compose-trigger") ? max===rail.clientWidth-8+"px" : max===""
    }))
    for(const s of [".list-toolbar",".compose-trigger"]){
      const box=await page.locator(s).evaluateAll(nodes=>nodes[0]?.getBoundingClientRect().bottom)
      if(box)assert.ok(note.y>=box,s+" "+JSON.stringify({width,note,box}))
    }
  }
  await check(1024,768,false)
  assert.equal(await page.locator(".co-rail").count(),0)
  await check(1200,800,true)
  await check(1440,900,true)
  await page.locator(".co-collapse").click()
  await check(1440,900,false)
  await page.locator(".co-strip").click()
  await check(1440,900,true)
  await page.locator(".co-resizer").press("ArrowLeft")
  await check(1440,900,true)
})
