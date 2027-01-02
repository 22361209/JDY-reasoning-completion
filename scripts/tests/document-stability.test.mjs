import test, { before, after } from "node:test"
import assert from "node:assert/strict"
import { createRequire, stripTypeScriptTypes } from "node:module"
import { fileURLToPath } from "node:url"
import { readFileSync, readdirSync } from "node:fs"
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
import Count from "/src/modules/inventory/stock-count/StockCountForm.vue"
import Purchase from "/src/modules/purchase/purchase-in/PurchaseInForm.vue"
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

const session=window.session=useSessionStore()
session.permissionCodes.value=Object.values(PERMISSIONS)
session.accountSetId.value="fixture"
session.authenticatedUsername.value="tester"
const state=window.state=reactive({view:"list",key:"sales-order-form-list",locked:false,retry:false,code:""})
const sales=ref()
window.openDraft=(code,id)=>sales.value.applyDetail({
  document:{id,billNo:"SO1",customerCode:"C1",currencyCode:"CNY",status:"DRAFT",billDate:"2026-12-30",version:1},
  lines:[{lineNo:1,productCode:code,unit:"件",qty:"1",unitPrice:"10",taxIncluded:false}]
})
window.applyWarning=(baselineStatus,sourceFrozen)=>sales.value.applyDetail({
  document:{id:"id1",billNo:"D1",supplierCode:"S1",status:"DRAFT",billDate:"2026-12-30",version:1,expectedAccountSetId:"fixture",hasDownstream:!!baselineStatus},
  lines:[{lineNo:1,productCode:"P1",unit:"件",warehouseCode:"W1",qty:"1",unitPrice:"10",baselineStatus,sourceFrozen}]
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
      state.view==="list"?h(List,{listKey:state.key,refreshRevision:state.refreshRevision}):
      ["sales","purchase","count"].includes(state.view)?h({sales:Sales,purchase:Purchase,count:Count}[state.view],{
        ...shared,...(state.view==="count"?{variant:"count"}:{}),locked:state.locked,onOverrideLock:()=>state.locked=false,
        userName:"tester",hasPermission:session.hasPermission,ref:sales}):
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
  await page.getByTestId("collab-bell").click()
  const drawer=page.locator(".co-overlay .co-drawer")
  await drawer.waitFor()
  await settle(page)
  const toast=await right.boundingBox()
  assert.ok(toast.x>=0 && toast.x+toast.width<=(await drawer.boundingBox()).x)
  await drawer.locator(".modal-close").click()
  await check(1200,800,true)
  await check(1440,900,true)
  await page.locator(".co-collapse").click()
  await check(1440,900,false)
  await page.locator(".co-strip").click()
  await check(1440,900,true)
  await page.locator(".co-resizer").press("ArrowLeft")
  await check(1440,900,true)
})

test("首次打开已保存销售订单只读取一次附件且无取消",async t=>{
  const {page,start}=await mount(t)
  const requests=[],failed=[]
  const url="**/api/sales/orders/saved/attachments"
  const isList=r=>r.method()==="GET" && r.url().endsWith("/api/sales/orders/saved/attachments")
  page.on("request",r=>{if(isList(r))requests.push(r)})
  page.on("requestfailed",r=>{if(isList(r))failed.push(r.failure())})
  await page.route(url,route=>route.fulfill({json:[]}))
  await start()
  await page.evaluate(()=>state.view="sales")
  const finished=page.waitForEvent("requestfinished",isList)
  await page.evaluate(()=>openDraft("P1","saved"))
  await finished
  await settle(page)
  assert.equal(requests.length,1)
  assert.deepEqual(failed,[])
})

test("销售草稿锁定时附件末行预览、下载命中原按钮，接管保持独立",async t=>{
  const {page,start}=await mount(t,2)
  await page.route("**/api/sales/orders/id1/attachments",route=>route.fulfill({json:Array.from({length:6},(_,id)=>({
    id:String(id),fileName:"订单"+id+".pdf",fileSize:100,contentType:"application/pdf",uploadedByName:"测试",createdAt:"2026-12-30"
  }))}))
  await start()
  await page.evaluate(()=>Object.assign(state,{view:"sales",locked:true}))
  await page.evaluate(()=>openDraft("P1","id1"))
  const row=page.locator(".attachment-row").last()
  await row.waitFor()
  await page.evaluate(()=>{
    window.hits=[]
    document.querySelector(".attachment-list").addEventListener("click",e=>{
      e.stopPropagation()
      hits.push(e.target.textContent)
    },true)
  })
  for(const width of [1440,1200,1024]){
    await page.setViewportSize({width,height:800})
    await settle(page)
    await page.getByTestId("override-document-lock").waitFor()
    for(const name of ["预览","下载"]){
      const action=row.getByText(name,{exact:true})
      await action.scrollIntoViewIfNeeded()
      const {x,y,width:w,height:h}=await action.boundingBox()
      assert.ok(await action.evaluate((b,[x,y])=>document.elementFromPoint(x,y)===b,[x+w/2,y+h/2]))
      await page.mouse.click(x+w/2,y+h/2)
      assert.equal(await page.evaluate(()=>state.locked),true)
    }
    assert.deepEqual(await page.evaluate(()=>hits.splice(0)),["预览","下载"])
  }
  await page.getByTestId("override-document-lock").click()
  assert.equal(await page.evaluate(()=>state.locked),false)
})

test("盘点基准与入库冻结警告、规则重试不移动表头和分录",async t=>{
  const {page,start}=await mount(t)
  const policy=Promise.withResolvers()
  await page.route("**/api/purchase-ins/policy/direct",async route=>{
    await policy.promise
    await route.fulfill({status:500,json:{}})
  })
  await start()
  await page.setViewportSize({width:1200,height:800})
  for(const view of ["count","purchase"]){
    await page.evaluate(view=>state.view=view,view)
    await page.evaluate(()=>applyWarning(undefined,false))
    await settle(page)
    const before=await positions(page)
    if(view==="count"){
      for(const status of ["CHANGED","UNKNOWN"]){
        await page.evaluate(status=>applyWarning(status,false),status)
        const warning=page.getByTestId("stock-count-baseline-warnings")
        await warning.waitFor()
        assert.match(await warning.innerText(),status==="CHANGED"?/库存已变化/:/缺少历史基准/)
        await page.getByTestId("stock-count-downstream-note").waitFor()
        assert.deepEqual(await positions(page),before)
      }
    }else{
      await page.evaluate(()=>applyWarning(undefined,true))
      await page.getByText(/来源订单或行已冻结/).waitFor()
      assert.deepEqual(await positions(page),before)
      policy.resolve()
      const retry=page.getByText("重新读取入库规则",{exact:true})
      await retry.waitFor()
      assert.ok(await retry.evaluate(b=>b.offsetWidth<b.parentElement.clientWidth/2))
      assert.deepEqual(await positions(page),before)
    }
    await page.evaluate(()=>applyWarning(undefined,false))
    await settle(page)
    assert.deepEqual(await positions(page),before)
    t.diagnostic(JSON.stringify({view,before}))
  }
})

test("空报表静默刷新收到 403 时撤销查询快照、合计和刷新期间发起的引出",async t=>{
  const {page,start}=await mount(t)
  const pending=Promise.withResolvers()
  let status=200
  await page.route("**/api/lists/purchase-summary-report?*",async route=>{
    if(status===403)await pending.promise
    await route.fulfill({status,json:status===200
      ?{rows:[],total:0,page:1,pageSize:200,totals:[{currency:"CNY",filteredMissingFxCount:0,filteredKnownBaseOrderAmount:12}]}
      :{}})
  })
  await start()
  await page.evaluate(()=>state.key="purchase-summary-report")
  const snapshot=page.getByTestId("purchase-summary-filters")
  const totals=page.getByText("全量合计按币种和单位分列")
  const refresh=page.getByTestId("list-refresh")
  const output=page.getByTestId("list-export")
  await page.getByTestId("list-empty-state").waitFor()
  await snapshot.waitFor()
  await totals.waitFor()
  status=500
  await refresh.click()
  await page.locator(".app-notice[data-tone=error]").waitFor()
  assert.ok(await snapshot.isVisible() && await totals.isVisible() && await output.isEnabled())

  // Keep the export pending and observe the real AbortSignal passed by the output pipeline.
  await page.evaluate(()=>{
    const fetch=window.fetch
    window.fetch=(url,init)=>{
      if(!String(url).includes("/purchase-summary-report/export.csv?"))return fetch(url,init)
      const signal=window.exportSignal=init.signal
      return new Promise((_,reject)=>signal.addEventListener("abort",()=>reject(signal.reason),{once:true}))
    }
  })
  status=403
  await refresh.click()
  assert.ok(await refresh.isDisabled() && await output.isEnabled())
  await output.click()
  await page.waitForFunction(()=>window.exportSignal && !window.exportSignal.aborted)
  pending.resolve()
  await page.getByTestId("list-forbidden-state").waitFor()
  await settle(page)
  assert.equal(await snapshot.count(),0)
  assert.equal(await totals.count(),0)
  assert.equal(await page.locator(".list-total-row").count(),0)
  assert.equal(await page.getByText(/筛选后本位币/).count(),0)
  assert.ok(await page.evaluate(()=>exportSignal.aborted))
  assert.ok(await output.isDisabled())
})

test("窄屏库存空报表刷新保留已生效查询，成功、切账与离页清错并丢弃迟到失败",async t=>{
  const {page,start}=await mount(t)
  await page.setViewportSize({width:1024,height:768})
  let status=200
  const pending=Promise.withResolvers(), started=Promise.withResolvers(), done=Promise.withResolvers()
  await page.route("**/api/lists/inventory-query-list?*",async route=>{
    const wait=status===0
    if(wait)started.resolve()
    const code=wait?await pending.promise:status
    await route.fulfill({status:code,json:{rows:[],total:0,page:1,pageSize:200}})
    if(wait)done.resolve()
  })
  await start()
  await page.evaluate(()=>state.key="inventory-query-list")
  const empty=page.getByTestId("list-empty-state")
  const error=page.locator(".app-notice[data-tone=error]")
  const refresh=page.getByTestId("list-refresh")
  const output=page.getByTestId("list-export")
  await output.waitFor()
  await empty.waitFor()
  assert.ok(await output.isEnabled())
  status=500
  await refresh.click()
  await error.waitFor()
  assert.ok(await output.isEnabled())
  assert.ok(await empty.isVisible())
  status=200
  await refresh.click()
  await settle(page)
  await page.waitForFunction(()=>document.querySelector('[data-testid="list-refresh"]:enabled'))
  assert.equal(await error.count(),0)
  status=500
  await refresh.click()
  await error.waitFor()
  status=0
  await refresh.click()
  await started.promise
  status=200
  await page.evaluate(()=>session.accountSetId.value="B")
  await empty.waitFor()
  assert.equal(await error.count(),0)
  pending.resolve(500)
  await done.promise
  await settle(page)
  assert.equal(await error.count(),0)
  assert.ok(await output.isEnabled())
  status=500
  await page.evaluate(()=>session.accountSetId.value="C")
  await error.waitFor()
  status=200
  await refresh.click()
  await empty.waitFor()
  assert.equal(await error.count(),0)
  status=500
  await refresh.click()
  await error.waitFor()
  await page.evaluate(()=>state.view="stock")
  await settle(page)
  assert.equal(await error.count(),0)
})

test("多排主操作均避让，矮屏保留提示下界",async t=>{
  const {page,start}=await mount(t)
  await start()
  await page.evaluate(()=>{
    notify()
    const bar=document.createElement("div")
    bar.className="action-bar desk-commands"
    bar.style.cssText="position:fixed;top:260px;right:0;width:300px;height:40px"
    document.querySelector(".workbench").append(bar)
  })
  await settle(page)
  const host=page.locator(".app-feedback.right")
  assert.equal((await host.boundingBox()).y,300)
  await page.setViewportSize({width:1024,height:340})
  await settle(page)
  assert.equal((await host.boundingBox()).y,220)
  await page.evaluate(()=>document.querySelector(".desk-commands").remove())
  await settle(page)
  assert.ok((await host.boundingBox()).y<220)
})

test("生产代码不再写死演示车间和仓库编码",()=>{
  for(const dir of [root+"src/",root+"../backend/src/main/java/"])
    for(const path of readdirSync(dir,{recursive:true}).filter(s=>/\.(ts|vue|js|java)$/.test(s)))
      assert.doesNotMatch(readFileSync(dir+path,"utf8"),/["'` ](?:CY|CK-00[12])["'`]/,path)
})

test("计量单位列表拦截已审核删除，保留引用冲突行，草稿删除后消失", async t=>{
  const {page,start}=await mount(t)
  const rows=["已审","引用","草稿"].map((code,i)=>({id:"u"+i,code,name:code,status:"启用",auditStatus:i?"草稿":"已审核",version:2}))
  const writes=[]
  await page.route("**/api/lists/unit-master-list?*",async route=>{
    const query=decodeURIComponent(route.request().url())
    const found=rows.filter(row=>query.includes(row.code))
    const result=found.length?found:rows
    await route.fulfill({json:{rows:result,total:result.length,page:1,pageSize:200}})
  })
  await page.route("**/api/master-data/unit/**",async route=>{
    const req=route.request(),url=new URL(req.url())
    writes.push([req.method(),url.search])
    if(url.searchParams.get("expectedId")==="u1")
      return route.fulfill({status:409,json:{message:"该单位已被物料或业务单据引用，不可删除；如需不再使用请点击停用"}})
    await route.fulfill({json:rows.pop()})
  })
  await start()
  await page.evaluate(()=>state.key="unit-master-list")
  const select=page.getByRole("checkbox",{name:"选择列表行"})
  const del=page.getByTestId("batch-delete")
  const reveal=async()=>{if(!await del.isVisible()) await page.getByRole("button",{name:"更多",exact:true}).first().click()}
  await select.first().click()
  await reveal()
  assert.equal(await del.isDisabled(),true)
  await select.first().click()
  for(const index of [2,1]){
    await select.nth(index).click()
    await reveal()
    await del.click()
    await page.getByTestId("batch-confirm-dialog").getByText("确定",{exact:true}).click()
    if(index===2){
      await page.getByText("已删除单位：草稿",{exact:true}).first().waitFor()
      assert.equal(await select.count(),2)
      await page.getByTestId("master-batch-dismiss").click()
    }
  }
  await page.getByText(/该单位已被物料或业务单据引用/).first().waitFor()
  assert.equal(await select.count(),2)
  assert.deepEqual(writes,[["DELETE","?expectedVersion=2&expectedId=u2"],["DELETE","?expectedVersion=2&expectedId=u1"]])
})

test("计量单位列表审核反审按原身份提交，详情删除通知刷新后行消失",async t=>{
  const {page,start}=await mount(t)
  const row={id:"unit-id",code:"卷",name:"卷",status:"启用",auditStatus:"草稿",version:0}
  let rows=[row]
  const writes=[]
  await page.route("**/api/lists/unit-master-list?*",route=>route.fulfill({json:{rows,total:rows.length,page:1,pageSize:200}}))
  await page.route("**/api/master-data/unit/**",async route=>{
    const req=route.request(),url=new URL(req.url())
    writes.push([req.method(),decodeURIComponent(url.pathname)+url.search])
    row.auditStatus=url.pathname.endsWith("/audit")?"已审核":"草稿"
    row.version++
    await route.fulfill({json:row})
  })
  await start()
  await page.evaluate(()=>state.key="unit-master-list")
  const select=page.getByRole("checkbox",{name:"选择列表行"})
  for(const action of ["audit","reverse"]) {
    if(!await select.isChecked()) await select.click()
    const button=page.getByTestId(action==="audit"?"master-audit":"master-reverse-audit")
    if(!await button.isVisible()) await page.getByRole("button",{name:"更多",exact:true}).first().click()
    await button.click()
    await page.getByTestId("master-batch-dismiss").click()
  }
  assert.deepEqual(writes,[["POST","/api/master-data/unit/卷/audit?expectedId=unit-id"],
    ["POST","/api/master-data/unit/卷/reverse?expectedId=unit-id"]])
  rows=[]
  await page.evaluate(()=>state.refreshRevision=1)
  await select.waitFor({state:"detached"})
  assert.equal(await select.count(),0)
})
