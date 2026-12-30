import test, { before, after } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { createRequire } from "node:module"
import { chromium } from "playwright-core"
import { contrast, statusPalette } from "../status-contract.mjs"

const frontend = createRequire(new URL("../../frontend/package.json",import.meta.url))
const { build } = await import(frontend.resolve("vite"))
const { default:vue } = await import(frontend.resolve("@vitejs/plugin-vue"))
const palette = statusPalette(readFileSync(new URL("../../frontend/src/styles/tokens.css",import.meta.url),"utf8"))
const fixture = `
import { createApp, ref, h } from "vue"
import Badge from "/src/components/ui/StatusBadge.vue"
import Stamp from "/src/components/ui/StatusStamp.vue"
import TableCore from "/src/components/table/TableCore.vue"
import StandardDocPage from "/src/components/StandardDocPage.vue"
import AppButton from "/src/components/ui/AppButton.vue"
import "/src/styles/tokens.css"
import "/src/styles/base.css"
import "/src/shared/ui-constitution/constitution.css"
import "/src/styles/workspace.css"
import "/src/styles/shell.css"
import "/src/modules/production/welding-sop-core/welding.css"
import "/src/features/shipment-photo/photos.css"
import "/src/modules/quality/inspectionReport.css"

const keys=["doc.DRAFT","doc.AUDITED","doc.SUBMITTED","doc.FROZEN","doc.VOIDED","doc.CLOSED"]
const rows=keys.map(status=>({status}))
const selected=ref("已审核 / 已冻结")
window.selectStatus = s=>selected.value=s
createApp({render:()=>[
  h("section",{id:"sample"},keys.flatMap(status=>[
    h(Badge,{status}),h(Badge,{status,appearance:"text"}),h(Stamp,{status}),h(Stamp,{status,variant:"dot"})
  ])),
  h(TableCore,{columns:[{key:"status",title:"状态",width:100}],rows,testId:"grid",style:{height:"300px",width:"210px"}},{
    cell:({row})=>h("div",{class:"vxe-cell"},[h(Badge,{status:row.status,appearance:"text"})])
  }),
  h("div",{class:"welding"},["DRAFT","PUBLISHED","OBSOLETE"].map(status=>h(Badge,{domain:"welding",status}))),
  h("div",{class:"sp-photo"},["MISSING","PENDING_REVIEW","REJECTED","RELEASED","BLOCKED"].map(status=>h(Badge,{domain:"shipment",status}))),
  h(Badge,{class:"layout",status:"doc.AUDITED",label:"已审核 · 3"}),
  h(StandardDocPage,{title:"采购订单",statusLabel:selected.value,statusClass:"audited",dirty:false})
]}).component("AppButton",AppButton).mount("#fixture")
`
let browser, page
before(async()=>{
  const root=fileURLToPath(new URL("../../frontend/",import.meta.url))
  const id=root+"status-fixture.js"
  const [{output}] = await build({root,configFile:false,logLevel:"error",define:{"process.env.NODE_ENV":JSON.stringify("production")},
    plugins:[{name:"fixture",resolveId:name=>name===id?id:null,load:name=>name===id?fixture:null},vue()],
    build:{write:false,minify:false,lib:{entry:id,formats:["iife"],name:"statusSamples"}}})
  browser=await chromium.launch()
  page=await browser.newPage({viewport:{width:1440,height:900}})
  page.setDefaultTimeout(2500)
  await page.setContent('<style>.layout {margin-left:17px;padding-inline:13px}</style><main class="erp-shell"><aside></aside><section id="fixture" class="workbench content-area"></section></main>')
  await page.addStyleTag({content:output.find(item=>item.fileName.endsWith(".css")).source})
  await page.addScriptTag({content:output.find(item=>item.type==="chunk").code})
})
after(async()=>browser?.close())

const samples = selector => page.locator(selector).evaluateAll(nodes=>nodes.map(node=>{
  const css=getComputedStyle(node)
  const hex=value=>value.startsWith("rgb(") ? "#"+value.match(/\d+/g).map(n=>(+n).toString(16).padStart(2,"0")).join("") : value
  return {label:node.textContent,tone:node.dataset.tone,color:hex(css.color),bg:hex(css.backgroundColor),
    border:hex(css.borderTopColor),style:css.borderTopStyle,nowrap:css.whiteSpace,
    width:node.offsetWidth, height:node.offsetHeight, scrollHeight:node.scrollHeight,
    dot:getComputedStyle(node,"::before").width, padding:css.paddingLeft}
}))

test("真实色值覆盖六组胶囊、文字、双线章、圆点章及白底和浅底对比度",async()=>{
  const records=await samples("#sample > *")
  assert.equal(records.length,24)
  for (const [i,r] of records.entries()) {
    const tone=Object.keys(palette)[Math.floor(i/4)]
    assert.equal(r.tone,tone)
    assert.equal(r.color,palette[tone].fg)
    assert.equal(r.nowrap,"nowrap")
    if (i%4===0 || i%4===3) {
      assert.equal(r.bg,palette[tone].bg)
      assert.equal(r.border,palette[tone].border)
      assert.ok(contrast(r.color,r.bg)>=4.5)
    }
    if (i%4===1) assert.equal(r.bg,"rgba(0, 0, 0, 0)")
    if (i%4===2) assert.equal(r.style,"double")
    if (i%4===3) assert.equal(r.dot,"6px")
    assert.ok(contrast(r.color,"#ffffff")>=4.5)
  }
})

test("真实 TableCore 单行同高，较早的单类布局规则仍生效",async()=>{
  const rows=await samples("tbody td .erp-status-badge")
  assert.equal(rows.length,6)
  for (const [i,r] of rows.entries()) {
    assert.equal(r.nowrap,"nowrap")
    assert.equal(r.color,Object.values(palette)[i].fg)
    assert.ok(r.width>0 && r.scrollHeight<=r.height)
    assert.equal(r.height,rows[0].height)
  }
  const [layout]=await samples(".layout")
  assert.equal(layout.label,"已审核 · 3")
  assert.equal(layout.padding,"13px")
})

test("标准详情切换冻结、关闭、反审核保持顶栏高度，焊接货照显示真实枚举",async()=>{
  const heights=[]
  for (const [label,tone] of [["已审核 / 已冻结","warning"],["已审核 / 已关闭","neutral"],["已反审核","warning"]]) {
    await page.evaluate(s=>window.selectStatus(s),label)
    const [stamp]=await samples(".standard-doc [data-testid=document-status]")
    assert.equal(stamp.label,label)
    assert.equal(stamp.color,palette[tone].fg)
    heights.push(await page.locator(".document-head").evaluate(node=>node.offsetHeight))
  }
  assert.ok(heights[0]>0 && new Set(heights).size===1)
  const records=await samples(".welding .erp-status-badge,.sp-photo .erp-status-badge")
  assert.deepEqual(records.map(r=>r.label),["草稿","现行版","已作废","待拍摄","待审核","已驳回","已放行","已拦截"])
  assert.deepEqual(records.map(r=>r.color),["pending","success","danger","pending","pending","danger","success","danger"].map(t=>palette[t].fg))
})
