import test, { before, after } from "node:test"
import assert from "node:assert/strict"
import { fileURLToPath } from "node:url"
import { chromium } from "playwright-core"
import { createRequire } from "node:module"

const frontend = createRequire(new URL("../../frontend/package.json",import.meta.url))
const { build } = await import(frontend.resolve("vite"))
const { default:vue } = await import(frontend.resolve("@vitejs/plugin-vue"))

// Compile the real components and cascade in memory. No dev server or API.
const fixture = `
import { createApp, h, ref } from "vue"
import AppButton from "/src/components/ui/AppButton.vue"
import ControlIcon from "/src/components/ui/ControlIcon.vue"
import DialogFooter from "/src/components/ui/DialogFooter.vue"
import PaginationBar from "/src/components/ui/PaginationBar.vue"
import ModalClose from "/src/components/ui/ModalClose.vue"
import AppFeedbackHost from "/src/components/ui/AppFeedbackHost.vue"
import Bell from "/src/modules/collaboration/Bell.vue"
import { collaborationKey } from "/src/modules/collaboration/collaboration"
import StandardDocPage from "/src/components/StandardDocPage.vue"
import ActionBar from "/src/components/ActionBar.vue"
import { defineAction } from "/src/components/actions/actionRegistry"
import EntryRowActions from "/src/components/EntryRowActions.vue"
import TableCore from "/src/components/table/TableCore.vue"
import ApiTokensPage from "/src/modules/system/api-tokens/ApiTokensPage.vue"
import ActionConfirm from "/src/components/ActionConfirm.vue"
import "/src/styles/tokens.css"
import "/src/styles/base.css"
import "/src/styles/workspace.css"
import "/src/styles/shell.css"
import "/src/modules/production/welding-sop-core/welding.css"
const message = ref(""), sequence = ref({current:1,total:3,busy:false,go:n=>sequence.value.current=n})
window.notify = () => message.value="已发送"
const app = createApp({
  setup() {
    const current = ref(1), dialog = ref()
    const button = (variant, label, props={}) => h(AppButton,{variant,...props},()=>label)
    return () => [
      ...["xs","sm","md","lg","regular","compact"].map(size=>button("ghost","",{size,iconOnly:true,icon:"copy","aria-label":size})),
      button("primary","加载",{loading:true}),
      ...["primary","secondary","danger","tinted","danger-outline","ghost","link"].map(v=>button(v,v,{disabled:true})),
      button("link","移除",{tone:"danger"}),
      h(AppButton,{menuLabel:"更多操作"},{menu:()=>button("secondary","菜单项")}),
      h(DialogFooter,{},{
        confirm:()=>button("primary","确认"),
        auxiliary:()=>button("secondary","辅助"),
        cancel:()=>button("secondary","取消")
      }),
      ...["list","record"].map(mode=>h(PaginationBar,{mode,current:current.value,pages:3,onChange:n=>current.value=n},()=>String(current.value))),
      h(ActionConfirm,{ref:dialog}),
      h(AppFeedbackHost),
      h(Bell,{user:"fixture",account:"fixture",mobile:true}),
      h(StandardDocPage,{title:"测试单据",statusLabel:"草稿",statusClass:"",dirty:false}),
      ...["primary","danger"].map(v=>button("secondary","打开"+v,{onClick:()=>dialog.value.ask("操作",true,v)})),
      h("div",{class:"welding"},[h("section",button("secondary","正文")),h("div",{class:"action-bar doc-toolbar"},[button("primary","保存")])])
    ]
  }
})
app.provide("recordSequence",sequence)
app.provide(collaborationKey,{
  count:ref(0),drawer:ref(false),compose:ref(false),link:ref(),message,candidates:ref([]),
  pending:ref(false),writing:ref(false),revision:ref(0),scope:ref("fixture")
})
for (const [name,component] of Object.entries({AppButton,ControlIcon,DialogFooter,ModalClose,PaginationBar})) app.component(name,component)
window.mountRows = () => {
  app.unmount()
  const key = {id:"demo",version:3,name:"示例",tokenPrefix:"示例",accountName:"测试",accountCode:"demo",
    roleName:"示例组",status:"ACTIVE",scopes:[],rateLimitPerMin:60}
  window.calls=[]
  window.fetch = async (url,options) => {
    window.calls.push([url,options.method || "GET"])
    if (url==="/api/system/api-tokens/revoke") {
      await new Promise(resolve=>window.completeRevoke=resolve)
      options.signal.throwIfAborted()
      key.status="REVOKED"
      return new Response(null,{status:204})
    }
    return Response.json({items:[key],accounts:[],roles:[],labels:{}})
  }
  const rows = createApp({render:()=>h("div",{style:"width:980px;height:650px"},[
    h("div",{id:"commands",style:"width:480px"},h(ActionBar,{desk:true,actions:[
      defineAction("showList"),defineAction("refresh"),defineAction("export",{menuOnly:true})
    ]})),
    h("button",{id:"native"},"普通操作"),
    h("button",{id:"retry",disabled:true},"仅重试确定失败"),
    h("select",{id:"select",disabled:true}),
    ...["app-button","uc-btn"].map(kind=>h("div",{class:"query-page"},h("div",{class:"query-tools"},[
      kind==="uc-btn"?h("button",{class:kind,"data-kind":"create"},"新建"):h(AppButton,{variant:"create"},()=>"新建"),
      h("input"),h("button","刷新")
    ]))),
    h(TableCore,{kind:"entry",frameClass:"entry-table",testId:"lines",columns:[
      {key:"rowNo",title:"序号",width:48},{key:"action",title:"操作",width:140}
    ],rows:[{lineNo:9}],rowKey:r=>r.lineNo},{
      cell:({column,row,rowIndex})=>column.key==="rowNo"?
        h(EntryRowActions,{index:rowIndex,lineNo:row.lineNo,canAdd:true,canRemove:true,removeDisabled:true}):
        h(AppButton,{size:"xs",variant:"link"},()=>"编辑")
    }),
    h(ApiTokensPage,{isPlatformAdmin:true,accountSetId:"demo"})
  ])})
  for (const [name,component] of Object.entries({AppButton,ControlIcon,DialogFooter,ModalClose,PaginationBar})) rows.component(name,component)
  rows.mount("#fixture")
}
app.mount("#fixture")
`
let browser, page
before(async()=>{
  const root = fileURLToPath(new URL("../../frontend/",import.meta.url))
  const id = root+"button-fixture.js"
  const [{ output }] = await build({root,define:{"process.env.NODE_ENV":JSON.stringify("production")},configFile:false,logLevel:"error",plugins:[
    {name:"fixture",resolveId:name=>name===id?id:null,load:name=>name===id?fixture:null},vue()
  ],build:{write:false,minify:false,lib:{entry:id,formats:["iife"],name:"buttons"}}})
  browser = await chromium.launch()
  page = await browser.newPage()
  page.setDefaultTimeout(2500)
  await page.setContent('<main class="erp-shell"><aside></aside><section class="workbench content-area" id="fixture"></section></main>')
  await page.addStyleTag({content:output.find(item=>item.fileName.endsWith(".css")).source})
  await page.addScriptTag({content:output.find(item=>item.type==="chunk").code})
})
after(async()=>browser?.close())

test("AppButton 四档热区、兼容尺寸、禁用、忙碌、危险文字和键盘焦点",async()=>{
  const icons=page.locator("#fixture > .is-icon-only")
  assert.deepEqual(await icons.evaluateAll(nodes=>nodes.map(n=>[n.offsetWidth,n.offsetHeight,n.querySelector("svg").width.baseVal.value])),
    [24,28,32,44,32,28].map(size=>[size,size,14]))
  const states=await page.locator("#fixture > button:disabled").evaluateAll(nodes=>nodes.map(n=>{
    const css=getComputedStyle(n)
    return [css.color,css.backgroundColor,css.borderTopWidth,css.cursor,n.ariaBusy]
  }))
  const gray=["rgb(75, 92, 112)","rgb(239, 242, 246)","1px"]
  const quiet=["rgb(100, 116, 139)","rgba(0, 0, 0, 0)","0px","not-allowed",null]
  assert.deepEqual(states,[[...gray,"progress","true"],...Array(5).fill([...gray,"not-allowed",null]),quiet,quiet])
  assert.equal(await page.getByText("移除").evaluate(n=>getComputedStyle(n).color),"rgb(186, 32, 43)")
  await page.keyboard.press("Tab")
  assert.equal(await icons.first().evaluate(n=>getComputedStyle(n).outlineWidth),"2px")
})

test("AppButton 更多菜单保留焦点和原生弹出层",async()=>{
  const trigger=page.getByRole("button",{name:"更多操作"})
  await trigger.click()
  const option=page.getByText("菜单项")
  await page.waitForFunction(()=>document.activeElement?.textContent==="菜单项")
  await option.click()
  assert.ok(await trigger.evaluate(el=>el===document.activeElement))
  assert.ok(await option.isHidden())
})

test("DialogFooter 固定辅助、取消、确认，ActionConfirm 复用原因校验与危险色",async()=>{
  assert.deepEqual(await page.locator("#fixture footer button").allTextContents(),["辅助","取消","确认"])
  for (const [variant,color] of [["danger","rgb(186, 32, 43)"],["primary","rgb(9, 93, 189)"]]) {
    await page.getByText("打开"+variant).click()
    const panel=page.locator("dialog[open]")
    const confirm=panel.locator("footer button").last()
    assert.equal(await confirm.evaluate(n=>getComputedStyle(n).backgroundColor),color)
    await confirm.click()
    assert.match(await panel.getByRole("alert").textContent(),/1000/)
    await panel.locator("textarea").fill("核实原因")
    await confirm.click()
    await panel.waitFor({state:"hidden"})
  }
})

test("PaginationBar 列表及连续翻页共享边界、页码与跳转事件",async()=>{
  const get = name=>page.locator("#fixture > .pagination-controls").getByRole("button",{name,exact:true})
  for (const name of ["上一页","上一张","首张"]) assert.ok(await get(name).isDisabled())
  await get("下一页").click()
  assert.ok(await get("上一张").isEnabled())
  await get("末张").click()
  for (const name of ["下一页","下一张","末张"]) assert.ok(await get(name).isDisabled())
  await get("首张").click()
  assert.ok(await get("上一页").isDisabled())
})

test("焊接正文仅窄屏使用触屏尺寸，动作条始终 32px",async()=>{
  for (const width of [1440,640]) {
    await page.setViewportSize({width,height:800})
    assert.deepEqual(await page.locator(".welding button").evaluateAll(nodes=>nodes.map(n=>n.offsetHeight)),[width===640?44:32,32])
  }
})

test("手机协同提示 Teleport 到 body 后关闭热区保持 44×44",async()=>{
  await page.setViewportSize({width:390,height:844})
  await page.evaluate(()=>window.notify())
  const close=page.locator("body > .app-feedback .app-notice > button.modal-close")
  assert.deepEqual(await close.evaluate(el=>[el.offsetWidth,el.offsetHeight]),[44,44])
  await close.click()
  await close.waitFor({state:"detached"})
})

test("单据顶栏首末张禁用翻页按钮高 32px、透明无框且保留禁用光标",async()=>{
  await page.setViewportSize({width:1440,height:900})
  const pager=page.locator(".standard-doc .document-command-actions > .uc-pager")
  for (const labels of [["首张","上一张"],["下一张","末张"]]) {
    await pager.evaluate(el=>Promise.all(el.getAnimations({subtree:true}).map(a=>a.finished)))
    const actual=await pager.locator("button:disabled").evaluateAll(nodes=>nodes.map(el=>{
      const style=getComputedStyle(el)
      return [el.ariaLabel,el.offsetHeight,style.backgroundColor,style.borderWidth,style.color,style.cursor]
    }))
    assert.deepEqual(actual,labels.map(label=>[label,32,"rgba(0, 0, 0, 0)","0px","rgb(100, 116, 139)","not-allowed"]))
    await pager.getByRole("button",{name:labels[0]==="首张"?"末张":"首张"}).click()
  }
})

test("动作条返回白底，更多保留键盘焦点，行操作与吊销确认保持行高、对齐和单次写入",async()=>{
  await page.setViewportSize({width:1440,height:900})
  await page.evaluate(()=>window.mountRows())
  const revoke=page.getByRole("button",{name:"吊销",exact:true})
  await revoke.waitFor()
  const box=locator=>locator.evaluate(el=>{
    const css=getComputedStyle(el)
    return [el.offsetHeight,css.backgroundColor,css.borderWidth,css.color,css.borderColor]
  })
  assert.equal((await box(page.locator("#native")))[1],"rgb(255, 255, 255)")
  assert.equal((await box(page.locator("#native")))[4],"rgb(199, 212, 226)")
  assert.deepEqual((await box(page.locator("#retry"))).slice(1),
    ["rgb(239, 242, 246)","1px","rgb(75, 92, 112)","rgb(220, 228, 238)"])
  assert.equal(await page.locator("#retry").evaluate(el=>getComputedStyle(el).cursor),"not-allowed")
  assert.equal((await box(page.locator("#select")))[1],"rgb(255, 255, 255)")
  const bars=await page.locator("#fixture > div > .query-page .query-tools").all()
  assert.equal(bars.length,2)
  for (const bar of bars) {
    assert.ok(await bar.evaluate(el=>el.firstElementChild.getBoundingClientRect().left>=el.lastElementChild.getBoundingClientRect().right))
  }
  const back=page.locator('#commands [data-action="showList"]')
  assert.deepEqual((await box(back)).slice(0,3),[32,"rgb(255, 255, 255)","1px"])
  const more=page.locator("#commands .command-trigger")
  assert.equal((await box(more))[0],32)
  await more.click()
  await page.locator("#commands .command-panel button").press("Escape")
  assert.ok(await more.evaluate(el=>el===document.activeElement))
  for (const id of ["lines","api-token-grid"]) {
    const grid=page.getByTestId(id)
    assert.equal(await grid.locator(".canvas-rows :is(button,.entry-row-no__value)").count(),0)
    assert.equal(await grid.locator("tr[data-grid-index]").count(),1)
    assert.equal(await grid.locator("tr[data-grid-index]").evaluate(row=>row.offsetHeight),31)
    const edges=await grid.evaluate(node=>["thead th","tr[data-grid-index] td"].map(selector=>
      Array.from(node.querySelectorAll(selector),el=>el.getBoundingClientRect().right)))
    assert.deepEqual(edges[0],edges[1])
  }
  assert.equal(await page.locator(".entry-row-no__value").textContent(),"9")
  assert.ok(await page.locator('.entry-row-actions [data-action="remove"]').isDisabled())
  assert.deepEqual((await box(page.getByRole("button",{name:"编辑",exact:true}))).slice(0,4),
    [24,"rgba(0, 0, 0, 0)","0px","rgb(9, 93, 189)"])
  assert.deepEqual((await box(revoke)).slice(0,4),[24,"rgba(0, 0, 0, 0)","0px","rgb(186, 32, 43)"])
  assert.deepEqual(await page.locator(".keys .actions button").allTextContents(),["接入文档与 MCP 配置","+ 新建 API 密钥"])
  await revoke.click()
  const confirm=page.getByRole("button",{name:"确认吊销"})
  await confirm.click()
  await page.keyboard.press("Escape")
  assert.ok(await confirm.isDisabled())
  await page.evaluate(()=>window.completeRevoke())
  await revoke.waitFor({state:"detached"})
  assert.deepEqual(await page.evaluate(()=>window.calls),[
    ["/api/system/api-tokens","GET"],["/api/system/api-tokens/revoke","POST"],["/api/system/api-tokens","GET"]
  ])
})
