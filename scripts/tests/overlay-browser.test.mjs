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
import AppConfirmHost from "/src/components/ui/AppConfirmHost.vue"
import AppDialog from "/src/components/ui/AppDialog.vue"
import AppDrawer from "/src/components/ui/AppDrawer.vue"
import { useAppFeedback } from "/src/components/ui/useAppFeedback.ts"
import "/src/styles/tokens.css"
import "/src/styles/base.css"
import "/src/styles/workspace.css"
const feedback = window.feedback = useAppFeedback()
const visible=ref(false), dirty=ref(false), busy=ref(false), drawer=ref(false)
window.openPanel=(edited=false,side=false)=>{
  dirty.value=edited
  drawer.value=side
  visible.value=true
}
window.lock=value=>busy.value=value
const app=createApp({render:()=>[
  h(AppFeedbackHost),h(AppConfirmHost),
  h("button",{id:"origin",onClick:()=>window.openPanel()},"打开"),
  h("p",{id:"anchor"},"固定行"),
  visible.value?h(drawer.value?AppDrawer:AppDialog,{
    size:"sm",title:"测试表单",dirty:dirty.value,busy:busy.value,onClose:()=>visible.value=false
  },()=>h("input",{id:"draft"})):null
]})
for (const [name,component] of Object.entries({AppButton,ControlIcon,DialogFooter,ModalClose})) app.component(name,component)
app.mount("#fixture")
`
let browser, page
before(async()=>{
  const root = fileURLToPath(new URL("../../frontend/",import.meta.url))
  const id = root+"overlay-fixture.js"
  const [{ output }] = await build({root,define:{"process.env.NODE_ENV":JSON.stringify("production")},configFile:false,logLevel:"error",plugins:[
    {name:"fixture",resolveId:name=>name===id?id:null,load:name=>name===id?fixture:null},vue()
  ],build:{write:false,minify:false,lib:{entry:id,formats:["iife"],name:"overlays"}}})
  browser = await chromium.launch()
  page = await browser.newPage()
  page.setDefaultTimeout(2500)
  await page.setContent('<main class="erp-shell"><aside></aside><section class="workbench content-area" id="fixture"></section></main>')
  await page.addStyleTag({content:output.find(item=>item.fileName.endsWith(".css")).source})
  await page.addScriptTag({content:output.find(item=>item.type==="chunk").code})
})
after(async()=>browser?.close())

test("Top Layer 提示高于原生弹窗，页面与弹窗位移均为 0px，Esc 只关闭弹窗并恢复焦点",async()=>{
  await page.click("#origin")
  const positions=()=>page.evaluate(()=>["anchor","draft"].map(id=>document.getElementById(id).getBoundingClientRect().top))
  const before=await positions()
  await page.evaluate(()=>{window.feedback.error("保存失败",{persistent:true})})
  const toast=page.locator(".app-feedback:popover-open .app-notice")
  assert.equal(await toast.evaluate(el=>{
    const r=el.getBoundingClientRect()
    return el.contains(document.elementFromPoint(r.left+10,r.top+10))
  }),true)
  assert.deepEqual((await positions()).map((y,i)=>y-before[i]),[0,0])
  await page.keyboard.press("Escape")
  assert.equal(await page.locator("dialog[open]").count(),0)
  assert.equal(await page.evaluate(()=>document.activeElement.id),"origin")
  await toast.locator("button").click()
  assert.equal(await toast.count(),0)
})

test("已有提示随嵌套弹窗上浮，操作按钮可以点击且只触发一次",async()=>{
  await page.evaluate(()=>{
    window.actions=0
    window.feedback.warn("继续编辑",{persistent:true,action:{label:"查看",run:()=>window.actions++}})
  })
  await page.click("#origin")
  await page.evaluate(()=>{void window.feedback.confirm({title:"提示",message:"继续？"})})
  const action=page.locator(".action-confirm[open] .app-feedback:popover-open").getByText("查看",{exact:true})
  await action.click()
  assert.equal(await page.evaluate(()=>window.actions),1)
  assert.equal(await page.locator(".app-feedback").count(),0)
  await page.keyboard.press("Escape")
  await page.keyboard.press("Escape")
  assert.equal(await page.locator("dialog[open]").count(),0)
})

test("表单和抽屉按 Esc 或点击遮罩先询问，继续编辑保留草稿，写入时不关闭",async()=>{
  for(const side of [false,true]){
    await page.evaluate(side=>window.openPanel(true,side),side)
    const panel=page.locator(".app-dialog[open]")
    assert.equal((await panel.boundingBox()).width,side?420:440)
    await page.fill("#draft","未保存")
    await page.evaluate(()=>window.lock(true))
    await page.keyboard.press("Escape")
    await page.mouse.click(5,5)
    assert.equal(await page.locator("dialog[open]").count(),1)
    await page.evaluate(()=>window.lock(false))
    await page.mouse.click(5,5)
    const confirm=page.locator(".action-confirm[open]")
    assert.deepEqual(await confirm.locator("footer button").allTextContents(),["继续编辑","放弃并关闭"])
    await page.keyboard.press("Escape")
    assert.equal(await page.inputValue("#draft"),"未保存")
    await page.keyboard.press("Escape")
    await confirm.getByText("放弃并关闭",{exact:true}).click()
    assert.equal(await panel.count(),0)
  }
})

test("确认按顺序显示，重复提交不授权，必填、选填和取消分别回传",async()=>{
  await page.evaluate(()=>{
    const ask=window.feedback.confirm
    window.answers=Promise.all([
      ask({title:"确认一",message:"操作"}),ask({title:"确认一",message:"操作"}),
      ask({title:"作废",message:"原因",requireReason:true,reasonPlaceholder:"必填原因"}),
      ask({title:"结案",message:"填写",reasonLabel:"选填"}),
      ask({title:"撤回",message:"填写",requireReason:true})
    ])
  })
  await page.waitForSelector(".action-confirm[open]")
  await page.keyboard.press("Escape")
  await page.locator(".action-confirm footer button").last().click()
  await page.getByPlaceholder("必填原因").fill("  规格错误 ")
  await page.locator(".action-confirm footer button").last().click()
  await page.locator(".action-confirm footer button").last().click()
  await page.keyboard.press("Escape")
  assert.deepEqual(await page.evaluate(()=>window.answers),[false,false,"规格错误","",null])
})
