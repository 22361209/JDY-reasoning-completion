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
import MasterDialog from "/src/modules/master-data/MasterDialog.vue"
import ExportSource from "/src/modules/sales/export-doc-core/ExportSource.vue"
import SettingsDialog from "/src/components/SettingsDialog.vue"
import FeedbackToast from "/src/components/FeedbackToast.vue"
import {useSessionStore} from "/src/stores/session"
import "/src/modules/print/printControls.css"
import "/src/features/shipment-photo/photos.css"
window.session=useSessionStore()
const example=ref(""),attempt=ref(0)
window.example=value=>example.value=value
window.submit=()=>attempt.value++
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
  example.value.startsWith("master")?h(MasterDialog,{
    title:"批量调价",...(example.value==="master-parent"?{dirty:false}:{}),
    onClose:async()=>{if(example.value!=="master-parent" || await feedback.discard())example.value=""}
  },()=>h("form",[h("input",{id:"adjustment"})])):null,
  example.value==="raw"?h("dialog",{ref:el=>{if(el&&!el.open)el.showModal()}}):null,
  example.value==="export"?h(ExportSource,{active:true,reading:false,writing:false,error:"",save:async()=>{},options:{lines:[],branches:[]}}):null,
  example.value==="settings"||example.value==="clean"?h(SettingsDialog,{label:"设置",class:example.value==="clean"?"pt-overlay clean":"settings-modal",size:example.value==="clean"?"full":"md"}):null,
  example.value==="retry"?h(FeedbackToast,{message:"库存上限不能低于最低安全量。",attempt:attempt.value}):null,
  h("button",{id:"origin",onClick:()=>window.openPanel()},"打开"),
  h("p",{id:"anchor"},"固定行"),
  visible.value?h(drawer.value?AppDrawer:AppDialog,{
    size:"sm",title:"测试表单",dirty:dirty.value,busy:busy.value,onClose:()=>visible.value=false
  },()=>h("input",{id:"draft"})):null
]})
for (const [name,component] of Object.entries({AppButton,ControlIcon,DialogFooter,ModalClose,PaginationBar})) app.component(name,component)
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

test("原生 close 结算当前确认，串行队列继续，表单强关保护草稿",async()=>{
  await page.evaluate(()=>{
    const ask=window.feedback.confirm
    window.answers=Promise.all([ask({title:"第一",message:"A"}),ask({title:"第二",message:"B",requireReason:true})])
  })
  await page.locator(".action-confirm[open]").evaluate(el=>el.close())
  await page.waitForSelector('.action-confirm[open][aria-label="第二"]')
  await page.keyboard.press("Escape")
  assert.deepEqual(await page.evaluate(()=>window.answers),[false,null])
  await page.click("#origin")
  await page.locator(".app-dialog[open]").evaluate(el=>el.close())
  await page.waitForSelector(".app-dialog",{state:"detached"})
  await page.evaluate(()=>window.openPanel(true))
  await page.fill("#draft","仍在")
  await page.locator(".app-dialog[open]").evaluate(el=>el.close())
  await page.getByText("继续编辑",{exact:true}).click()
  assert.equal(await page.inputValue("#draft"),"仍在")
  await page.keyboard.press("Escape")
  await page.getByText("放弃并关闭",{exact:true}).click()
})
test("账套和登录代次变化均取消活动确认与排队请求",async()=>{
  for(const field of ["accountSetId","loginEpoch"]){
    await page.evaluate(()=>{
      const ask=window.feedback.confirm
      window.answers=Promise.all([ask({title:"当前",message:"A"}),ask({title:"排队",message:"B",requireReason:true})])
    })
    await page.waitForSelector(".action-confirm[open]")
    await page.evaluate(key=>{window.session[key].value=key==="loginEpoch"?1:"另一个账套"},field)
    assert.deepEqual(await page.evaluate(()=>window.answers),[false,null])
    assert.equal(await page.locator("dialog[open]").count(),0)
  }
})
test("v-if 卸载未 close 的原生窗口后，既有和新消息可见，同文案合并且最多五条",async()=>{
  await page.evaluate(()=>window.example("raw"))
  await page.waitForSelector("dialog[open]")
  await page.evaluate(()=>{window.feedback.info("保留",{persistent:true})})
  await page.waitForSelector("dialog .app-feedback:popover-open")
  await page.evaluate(()=>window.example(""))
  const visible=page.locator("body > .app-feedback:popover-open .app-notice")
  await visible.first().waitFor()
  await page.evaluate(()=>{for(let i=0;i<10;i++)window.feedback.error("同一错误")})
  assert.equal(await visible.count(),2)
  await page.evaluate(()=>{for(let i=0;i<9;i++)window.feedback.info("新消息"+i)})
  assert.equal(await visible.count(),5)
  assert.match(await visible.last().textContent(),/新消息8/)
  while(await visible.count())await visible.first().locator("button").click()
})
test("导出来源、系统设置和全屏预览保留页面尺寸",async()=>{
  await page.setViewportSize({width:1440,height:900})
  for (const [key,width] of [["export",1120],["settings",460],["clean",1440]]) {
    await page.evaluate(k=>window.example(k),key)
    const panel=page.locator(".app-dialog[open]")
    const rect=await panel.boundingBox()
    assert.equal(rect.width,width,key)
    if(key==="clean")assert.equal(rect.height,900)
    if(key==="settings")assert.equal(await panel.evaluate(el=>getComputedStyle(el).paddingLeft),"16px")
    await page.evaluate(()=>window.example(""))
    await panel.waitFor({state:"detached"})
  }
})
test("390×844 确认与反馈所有操作的触控热区至少 44×44",async()=>{
  await page.setViewportSize({width:390,height:844})
  await page.evaluate(()=>{void window.feedback.confirm({title:"手机", message:"确认操作？"})})
  await page.waitForSelector(".action-confirm[open]")
  await page.evaluate(()=>{window.feedback.info("操作",{persistent:true,action:{label:"再试",run(){}}})})
  await page.waitForSelector(".app-feedback:popover-open")
  const boxes=await page.locator(".action-confirm[open] button").evaluateAll(list=>list.map(el=>[el.offsetWidth,el.offsetHeight]))
  assert.equal(boxes.length,5)
  assert.ok(boxes.every(([w,h])=>w>=44&&h>=44),JSON.stringify(boxes))
  await page.getByText("再试",{exact:true}).click()
  await page.keyboard.press("Escape")
})
test("MasterDialog 原生强关后壳或父级取消弃稿，编辑器仍为可用模态窗口",async()=>{
  for(const mode of ["master","master-parent"]){
    await page.evaluate(k=>window.example(k),mode)
    const editor=page.locator(".master-panel")
    await editor.locator("input").fill("待核价格")
    await editor.evaluate(el=>el.close())
    await page.getByText("继续编辑",{exact:true}).click()
    assert.equal(await editor.evaluate(el=>el.open && el.matches(":modal")),true)
    assert.equal(await page.inputValue("#adjustment"),"待核价格")
    await page.fill("#adjustment","继续修改")
    await page.keyboard.press("Escape")
    await page.getByText("放弃并关闭",{exact:true}).click()
    await editor.waitFor({state:"detached"})
    await page.click("#origin")
    await page.keyboard.press("Escape")
  }
})

test("3.8 秒后相同库存错误随再次提交重新显示",async()=>{
  await page.clock.install()
  await page.evaluate(()=>window.example("retry"))
  const toast=page.locator(".app-feedback:popover-open")
  await toast.waitFor()
  await page.clock.fastForward(3900)
  await toast.waitFor({state:"detached"})
  await page.evaluate(()=>window.submit())
  await toast.waitFor()
  await page.evaluate(()=>window.example(""))
})
