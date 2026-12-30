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
import { createApp, ref, h } from "vue"
import SalesOrderAttachments from "/src/modules/sales/sales-order/SalesOrderAttachments.vue"
import ProductionPreviewPanel from "/src/modules/production/production-plan/ProductionPreviewPanel.vue"
import ConflictLines from "/src/components/table/ConflictLines.vue"
import AppButton from "/src/components/ui/AppButton.vue"
import SortButton from "/src/components/table/SortButton.vue"
import TableCoreHeaderCell from "/src/components/table/TableCoreHeaderCell.vue"
import TableCore from "/src/components/table/TableCore.vue"
import AppEmpty from "/src/components/ui/AppEmpty.vue"
import AppLoading from "/src/components/ui/AppLoading.vue"
import AppSearchEmpty from "/src/components/ui/AppSearchEmpty.vue"
import { bindAccountZone } from "/src/shared/ui-constitution/dateFormat.ts"
import { useSessionStore } from "/src/stores/session.ts"
import "/src/styles/tokens.css"
import "/src/styles/base.css"
import "/src/shared/ui-constitution/constitution.css"
import "/src/styles/workspace.css"
import "/src/modules/master-data/masterGrid.css"
const mode=ref("data")
window.change = value => mode.value=value
const { accountTimeZone } = useSessionStore()
bindAccountZone(() => accountTimeZone.value)
window.zone = value => accountTimeZone.value=value
const columns=[
  { key:"code",title:"物料编码",width:110,valueType:"code" },
  { key:"x",title:"数量",width:106,valueType:"quantity" },
  { key:"price",title:"加价（元/kg）",width:150,align:"right" },
  { key:"y",title:"金额",width:145,valueType:"amount" },
  { key:"z",title:"税率",width:104,valueType:"percent" },
  { key:"createdAt",title:"时间",width:198,valueType:"datetime" },
  { key:"date",title:"日期",width:150,valueType:"date" }
]
const row={code:"00012",x:"1000.001",price:"99.82",y:"7.0",z:"9.0",createdAt:"2026-12-30T16:15:30Z",date:"2026-12-31"}
const sortable=["数量","单价","金额","含税金额"].map((title,i)=>({
  key:["qty","unitPrice","amount","priceTaxTotal"][i],title,width:134,
  valueType:["quantity","unitPrice","amount","amount"][i]
}))
createApp({render:()=>mode.value==="sort"?
  h(TableCore,{columns:sortable,testId:"sortable",rows:[],style:{height:"200px"}},{
    "header-cell":({column:c})=>h(TableCoreHeaderCell,{title:c.title,columnKey:c.key},
      c.key==="unitPrice"?{}:{extra:()=>h(SortButton,{title:c.title,field:c.key,sort:{}})})
  }):mode.value==="attachments"?
  h(SalesOrderAttachments,{orderId:"1",billNo:"A",editable:false}):mode.value==="preview"?[
  h(ProductionPreviewPanel,{planId:"P",pending:false,canBuy:false,canTasks:true}),
  h(ConflictLines,{lines:[{productCode:"0001",productName:"支架",warehouseCode:"WH",qty:"1200.125",lineRemark:"备注"}]})
]:[
  h(TableCore,{columns,rows:mode.value==="data"?[row]:mode.value==="filter"?[{...row,x:1000},{...row,x:25}]:[],class:"master-grid",style:{height:"240px",width:"840px"},
    testId:"table",loading:mode.value==="loading"},{
    footer:({columns,cellStyle})=>h("tr",columns.map(c=>h("td",{style:cellStyle(c)},row[c.key]))),
    ...(mode.value==="panel"?{empty:()=>h(AppEmpty,{class:"list-state-panel",variant:"table"})}:{}),
    ...(mode.value==="search"?{empty:()=>h(AppEmpty,{class:"query-empty",variant:"table"},
      ()=>h(AppSearchEmpty,{terms:["甲","乙"],onClear:()=>mode.value="empty"}))}:{})
  }),
  h(AppLoading,{variant:"inline",label:"明细加载中...",id:"label"}),
  h(AppEmpty,{class:"custom",title:"暂无",actionLabel:"查询",onAction:()=>mode.value="data"})
]}).component("AppButton",AppButton).mount("#fixture")
`
let browser, page, mount
before(async()=>{
  const root = fileURLToPath(new URL("../../frontend/",import.meta.url))
  const id = root+"table-fixture.js"
  const [{ output }] = await build({root,define:{"process.env.NODE_ENV":JSON.stringify("production")},configFile:false,logLevel:"error",plugins:[
    {name:"fixture",resolveId:name=>name===id?id:null,load:name=>name===id?fixture:null},vue()
  ],build:{write:false,minify:false,lib:{entry:id,formats:["iife"],name:"tables"}}})
  browser = await chromium.launch()
  page = await browser.newPage({ locale:"en-US", timezoneId:"America/Chicago" })
  page.setDefaultTimeout(2500)
  mount=async page=>{
    await page.setContent('<main class="erp-shell"><aside></aside><section class="workbench content-area" id="fixture"></section></main>')
    await page.addStyleTag({content:output.find(item=>item.fileName.endsWith(".css")).source})
    await page.addScriptTag({content:output.find(item=>item.type==="chunk").code})
  }
  await mount(page)
})
after(async()=>browser?.close())


test("数字等宽右对齐，加价列留白，滚动前后表头、行和合计竖线偏差 0px",async()=>{
  await page.locator("tr[data-grid-index]").waitFor()
  for (const scroll of [0,100]) {
    const rows = await page.evaluate(async x=>{
      const root=document.querySelector(".table-core-inner")
      root.scrollLeft=x
      await new Promise(requestAnimationFrame)
      return ["thead tr","tr[data-grid-index]","tfoot tr"].map(selector=>
        [...document.querySelector(selector).cells].map(el=>{
          const css=getComputedStyle(el)
          return {right:el.getBoundingClientRect().right,align:css.textAlign,num:css.fontVariantNumeric,
            padding:parseFloat(getComputedStyle(el.querySelector(".column-header-cell")||el).paddingRight)}
        }))
    },scroll)
    for (const cells of rows) {
      assert.deepEqual(cells.map(c=>c.right),rows[0].map(c=>c.right))
      for (const cell of cells.slice(1,5)) {
        assert.equal(cell.align,"right")
        assert.equal(cell.num,"tabular-nums")
        assert.ok(cell.padding>=6,JSON.stringify(cell))
      }
    }
    assert.equal(rows[1][5].num,"tabular-nums")
    assert.equal(rows[1][6].num,"tabular-nums")
  }
  assert.deepEqual(await page.locator("tr[data-grid-index] td").allTextContents(),
    ["00012","1,000.001","99.82","7.00","9","2026-12-31 00:15:30","2026-12-31"])
  await page.evaluate(()=>window.zone("America/New_York"))
  assert.equal(await page.locator("td.col--date").first().innerText(),"2026-12-30 11:15:30")
})

test("骨架不造行号、不扩宽，空态可清空多词，业务样式可覆盖",async()=>{
  await page.addStyleTag({content:".custom { color: rgb(20, 30, 40); padding: 3px }"})
  const width=()=>page.locator(".table-core-inner").evaluate(el=>el.scrollWidth)
  const before=await width()
  await page.evaluate(()=>window.change("loading"))
  await page.locator(".table-loading").waitFor()
  assert.equal(await page.locator("tbody tr, [data-grid-index], .entry-row-no").count(),0)
  assert.equal(await page.locator(".app-loading-row").count(),6)
  assert.equal(await page.locator("#label").innerText(),"明细加载中…")
  assert.equal(await width(),before)
  assert.ok(await page.locator(".table-loading").evaluate(el=>el.scrollWidth<=el.clientWidth))
  assert.equal(await page.locator(".table-viewport .app-empty").count(),0)
  await page.evaluate(()=>window.change("search"))
  assert.match(await page.locator(".search-empty").innerText(),/当前叠加了 2 个搜索条件/)
  await page.locator(".search-empty button").click()
  assert.equal(await page.locator(".table-viewport .app-empty").innerText(),"暂无数据")
  assert.deepEqual(await page.locator(".custom").evaluate(el=>[getComputedStyle(el).color,getComputedStyle(el).padding]),["rgb(20, 30, 40)","3px"])
  await page.locator(".custom button").click()
  assert.equal(await page.locator("tr[data-grid-index]").count(),1)
})

test("千分位显示保留原始数值供包含和等于筛选",async()=>{
  await page.evaluate(()=>window.change("filter"))
  for (const operator of ["包含","等于"]) {
    await page.locator("th").filter({hasText:"数量"}).hover()
    await page.getByRole("button",{name:"数量筛选",exact:true}).click()
    await page.getByLabel("筛选条件",{exact:true}).selectOption(operator)
    await page.getByTestId("column-filter-input").fill("1000")
    await page.getByTestId("column-filter-ok").click()
    assert.deepEqual(await page.locator("tr[data-grid-index]:visible td:nth-child(2)").allTextContents(),["1,000"])
    await page.getByRole("button",{name:/清除筛选（1）/}).click()
    assert.equal(await page.locator("tr[data-grid-index]:visible").count(),2)
  }
})

test("列表遮罩覆盖整个视口，手机空态操作至少 44px",async()=>{
  await page.evaluate(()=>window.change("panel"))
  assert.ok(await page.locator(".list-state-panel").evaluate(el=>
    el.offsetWidth===el.parentElement.clientWidth && el.offsetLeft===0))
  const size=page.viewportSize()
  try {
    await page.setViewportSize({width:390,height:844})
    const {width,height}=await page.locator(".custom button").boundingBox()
    assert.ok(width>=44 && height>=44)
  } finally { await page.setViewportSize(size) }
})

test("窄屏和宽屏粗指针下多词空态插槽的清空按钮均可触控",async()=>{
  for (const width of [390,1024]) {
    const touch=await browser.newPage({viewport:{width,height:844},hasTouch:width===1024})
    try {
      await mount(touch)
      await touch.evaluate(()=>window.change("search"))
      const button=touch.locator(".app-empty .search-empty .app-button--xs")
      const box=await button.boundingBox()
      assert.ok(box.width>=44 && box.height>=44,JSON.stringify(box))
      await button.click()
      assert.equal(await touch.locator(".search-empty").count(),0)
    } finally { await touch.close() }
  }
})

test("排序图标紧靠数值表头右侧预留区，悬停不遮挡单价或筛选按钮",async()=>{
  await page.evaluate(()=>window.change("sort"))
  for (const index of [0,2,3]) {
    const head=page.locator("th").nth(index)
    for (const hover of [false,true]) {
      if (hover) await head.hover()
      else await page.mouse.move(0,0)
      const result=await head.evaluate(el=>{
        const header=el.querySelector(".table-core-header-cell")
        const sort=el.querySelector(".report-sort-button").getBoundingClientRect()
        const price=document.querySelectorAll("th")[1].querySelector(".column-header-title").getBoundingClientRect()
        const filter=el.querySelector(".column-filter-button").getBoundingClientRect()
        return {title:el.querySelector(".column-header-title").textContent,
          delta:header.getBoundingClientRect().right-parseFloat(getComputedStyle(header).paddingRight)-sort.right,
          gap:Math.max(price.left-sort.right,sort.left-price.right),space:filter.left-sort.right}
      })
      assert.equal(result.title,["数量","单价","金额","含税金额"][index])
      assert.ok(Math.abs(result.delta)<=1 && result.gap>0 && (!hover || result.space>=0),JSON.stringify(result))
    }
  }
})

test("缺少附件大小时不显示 NaN KB",async()=>{
  await page.evaluate(()=>{
    window.fetch=async()=>Response.json([{id:"1",fileName:"资料"}])
    window.change("attachments")
  })
  assert.equal(await page.locator(".attachment-row span").nth(1).innerText(),"—")
})

test("新版冲突对照保留物料，净缺口输入作废旧令牌，恢复后按原字段重新试算",async()=>{
  await page.evaluate(()=>{
    window.requests=[]
    window.fetch=async (path,options)=>{
      if (path!=="/api/production/plans/netting-preview") throw Error("非预期请求")
      window.requests.push(JSON.parse(options.body))
      return Response.json({previewToken:"preview",businessDate:"2026-12-30",blockers:[],anomalies:[],outsourced:[],
        rows:[{path:"p1",productCode:"0001",stock:"0",late:"2",adjustable:true,minReleaseQty:"2.5",projectedSurplus:"0"}]})
    }
    window.change("preview")
  })
  assert.deepEqual((await page.locator(".conflict-lines tbody td").allTextContents()).map(s=>s.trim()),
    ["0001 支架","WH","1,200.125","备注"])
  const padding=await page.locator(".conflict-lines :is(th,td)").evaluateAll(cells=>
    cells.map(el=>[getComputedStyle(el).paddingLeft,getComputedStyle(el).paddingRight]))
  assert.deepEqual(padding.slice(0,4),padding.slice(4))
  const run=page.getByRole("button",{name:"净缺口试算"})
  const generate=page.getByRole("button",{name:"生成任务草稿"})
  await run.click()
  const input=page.getByLabel("凑模释放量",{exact:true})
  assert.equal(await input.inputValue(),"2.5")
  assert.equal(await generate.isEnabled(),true)
  await input.fill("3.75")
  assert.equal(await generate.isEnabled(),false)
  await run.click()
  await page.getByRole("button",{name:"恢复净缺口"}).click()
  assert.equal(await input.inputValue(),"2.5")
  await run.click()
  assert.deepEqual(await page.evaluate(()=>window.requests.map(r=>r.releaseOverrides)),[{}, {p1:"3.75"}, {}])
})
