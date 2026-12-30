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
import Bell from "/src/modules/collaboration/Bell.vue"
import { collaborationKey } from "/src/modules/collaboration/collaboration"
import StandardDocPage from "/src/components/StandardDocPage.vue"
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
  const close=page.locator("body > .co-toast > button.modal-close")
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
