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
import BillDate from "/src/components/BillDate.vue"
import CategoryReferenceField from "/src/modules/master-data/product-category/CategoryReferenceField.vue"
import MasterDataRecordPage from "/src/modules/master-data/MasterDataRecordPage.vue"
import StandardDocPage from "/src/components/StandardDocPage.vue"
import "/src/modules/master-data/costing/cost.css"
import CatalogPage from "/src/modules/sales/catalog-core/CatalogPage.vue"
import WeldingDesk from "/src/modules/production/welding-sop-core/WeldingDesk.vue"
import DualTrackMaterialPicker from "/src/shared/ui-constitution/DualTrackMaterialPicker.vue"
import { useSessionStore } from "/src/stores/session"
import AppSearchTagInput from "/src/components/ui/AppSearchTagInput.vue"
import AppButton from "/src/components/ui/AppButton.vue"
import ModalClose from "/src/components/ui/ModalClose.vue"
import PaginationBar from "/src/components/ui/PaginationBar.vue"
import ListQueryBar from "/src/components/list/ListQueryBar.vue"
import AppSearchEmpty from "/src/components/ui/AppSearchEmpty.vue"
import "/src/styles/tokens.css"
import "/src/styles/base.css"
import "/src/styles/workspace.css"
import "/src/styles/shell.css"
import "/src/shared/ui-constitution/constitution.css"
import "/src/modules/sales/catalog-core/sales.css"
import "/src/modules/production/welding-sop-core/welding.css"
import "/src/modules/quality/workbench.css"
import "/src/features/shipment-photo/photos.css"
import "/src/modules/sales/export-doc-core/exportDocs.css"
import "/src/modules/system/user/UserManagementPage.vue"
const session=useSessionStore()
session.accountSetId.value="fixture"
session.permissionCodes.value=["production.welding_sop.view","sales.catalog.read"]
window.fetch=async url=>Response.json(String(url).includes("/api/lists/product-category-list") ? {rows:[],total:0} : [])
window.calls = []
window.escapes = 0
window.addEventListener("keydown", e=>{ if (e.key==="Escape") window.escapes++ })
const terms = ref([]), bar = ref()
const mode=ref("list")
window.display=value=>{mode.value=value}
const fields=[["qw qw-history hand","query-tools"],["sp-page sp-hand sp-mobile","sp-bar"],
  ["export-doc-page","doc-strip"],["organization","row account-search"]]
const app = createApp({render:()=>{
  if(mode.value==="catalog") return h(CatalogPage,{active:true,inCatalog:true})
  if(mode.value==="welding") return h(WeldingDesk,{active:true})
  if(mode.value==="picker") return h(DualTrackMaterialPicker,{dialogOnly:true,items:[],categories:[],onCancel:()=>mode.value="list"})
  if(mode.value==="doc") return h(StandardDocPage,{title:"测试单据",statusLabel:"草稿",statusClass:"",dirty:false},
    {default:()=>h(AppSearchTagInput,{modelValue:[..."abcdefgh"]})})
  if(mode.value==="salesControls") return h("section",{class:"sales-pane"},
    h("div",{class:"uc-bar sales-filters"},[h("input"),h("textarea")]))
  if(mode.value==="qualityControls") return h("section",{class:"qw"},h("fieldset",{class:"qw-card"},[
    h("button",{type:"button",class:"qw-primary"},"开单"),h("input",{type:"checkbox"})
  ]))
  if(mode.value==="date") return h("section",{class:"query-page"},h("div",{class:"query-tools"},h(BillDate)))
  if(mode.value==="category") return h("section",{class:"master-record-page",[MasterDataRecordPage.__scopeId]:""},
    h("div",{class:"master-record-fields"},h(CategoryReferenceField,{field:{name:"parentCode",label:"上级分类"}})))
  if(mode.value==="fields") return [
    h("section",{class:"standard-doc"},h("div",{class:"form-head-fields"},h("input"))),
    // Apply the real compiled page scope to the nested master field.
    h("section",{class:"master-record-page",[MasterDataRecordPage.__scopeId]:""},
      h("div",{class:"master-record-fields"},h("input")))
  ]
  if(mode.value==="focus") return [["cost","cost-bar"],["sales-pane","sales-filters"]].map(([parent,child])=>
    h("section",{class:parent},h("div",{class:child},h(AppSearchTagInput,{modelValue:["A"]}))))
  if(mode.value==="css") return fields.map(([parent,child])=>h("section",{class:parent,style:"height:90px"},
    h("div",{class:child,style:"display:flex;width:340px"},h(AppSearchTagInput,{modelValue:["A"],disabled:true}))))
  return h("section",{class:"standard-list"},[
  h(ListQueryBar,{ref:bar,terms:terms.value,"onUpdate:terms":v=>terms.value=v,keywordPlaceholder:"输入关键词",
    supportsQuickDateFilter:false,dateFrom:"",dateTo:"",expanded:false,hasExpandedFilters:false,
    onReset:()=>terms.value=[],onQuery:()=>window.calls.push([...terms.value])}),
  h(AppSearchEmpty,{terms:terms.value,onClear:()=>bar.value.clear()})
])}})
for (const [key,value] of Object.entries({AppButton,ModalClose,PaginationBar})) app.component(key,value)
app.mount("#fixture")
`
let browser, page
before(async()=>{
  const root = fileURLToPath(new URL("../../frontend/",import.meta.url))
  const id = root+"search-fixture.js"
  const [{ output }] = await build({root,define:{"process.env.NODE_ENV":JSON.stringify("production")},configFile:false,logLevel:"error",plugins:[
    {name:"fixture",resolveId:name=>name===id?id:null,load:name=>name===id?fixture:null},vue()
  ],build:{write:false,minify:false,lib:{entry:id,formats:["iife"],name:"searchBar"}}})
  browser = await chromium.launch()
  page = await browser.newPage()
  page.setDefaultTimeout(2500)
  await page.route("**/*",route=>route.fulfill({contentType:"text/html",body:"<html></html>"}))
  await page.goto("http://fixture.test")
  await page.setContent('<main class="erp-shell"><aside></aside><section class="workbench content-area" id="fixture"></section></main>')
  await page.addStyleTag({content:output.find(item=>item.fileName.endsWith(".css")).source})
  await page.addScriptTag({content:output.find(item=>item.type==="chunk").code})
})
after(async()=>browser?.close())

test("真实查询条输入法、回车、查询、退格、方框移除、空态放宽和一键清空",async()=>{
  const input = page.locator("[data-testid=list-keyword]")
  const submit = page.locator("[data-testid=list-query]")
  const clear = page.getByRole("button",{name:"一键清空"})
  const last = () => page.evaluate(()=>window.calls.at(-1))
  const enter = async value => { await input.fill(value); await input.press("Enter") }
  assert.equal(await page.locator("[data-testid=list-toggle-filter]").count(),0)
  assert.equal(await input.getAttribute("placeholder"),"输入关键词，回车加条件")
  await input.fill("  TOYOTA CAMRY ")
  await input.dispatchEvent("compositionstart")
  await input.dispatchEvent("keydown",{key:"Enter",isComposing:true})
  await input.press("Enter")
  assert.equal(await last(),undefined)
  await input.press("Escape")
  assert.equal(await page.evaluate(()=>window.escapes),0)
  await input.dispatchEvent("compositionend")
  await input.press("Escape")
  assert.equal(await page.evaluate(()=>window.escapes),1)
  await input.press("Enter")
  assert.deepEqual(await last(),["TOYOTA CAMRY"])
  assert.equal(await input.inputValue(),"")
  assert.equal(await input.getAttribute("placeholder"),"继续输入缩小范围")
  await enter("toyota camry")
  assert.equal(await page.evaluate(()=>window.calls.length),1)
  assert.match(await page.locator(".limit").innerText(),/已添加/)
  await input.press("Escape")
  assert.equal(await page.locator(".limit").count(),0)
  assert.equal(await page.locator("[data-testid=list-reset]").isVisible(),true)
  assert.equal(await page.locator(".phrase").count(),1)
  await input.fill("LOWER ARM")
  await submit.click()
  assert.deepEqual(await last(),["TOYOTA CAMRY","LOWER ARM"])
  assert.ok((await page.locator(".search-empty").innerText()).includes("当前叠加了 2 个搜索条件，可点方框 × 放宽或清空重搜"))
  await page.getByRole("button",{name:"清空搜索条件"}).click()
  assert.deepEqual(await last(),[])
  await enter("物料")
  await enter("球头")
  await input.dispatchEvent("keydown",{key:"Backspace",repeat:true})
  assert.deepEqual(await last(),["物料","球头"])
  await input.press("Backspace")
  assert.deepEqual(await last(),["物料"])
  await input.fill("草稿")
  await page.getByRole("button",{name:"移除搜索条件 物料"}).click()
  assert.equal(await input.inputValue(),"草稿")
  await page.locator("[data-testid=list-reset]").click()
  assert.equal(await input.inputValue(),"")
  assert.deepEqual(await last(),[])
  await input.fill("未提交")
  await clear.click()
  assert.equal(await input.inputValue(),"")
  for (const letter of "abcdefgh") await enter(letter.repeat(100))
  await enter("第九项")
  assert.equal((await last()).length,8)
  assert.match(await page.locator(".limit").innerText(),/最多叠加 8/)
  assert.deepEqual(await page.locator(".search-tags").evaluate(el=>[el.offsetHeight,el.scrollWidth<=el.clientWidth,el.querySelector("input").clientWidth>0]),[28,true,true])
  await clear.click()
  assert.equal(await input.inputValue(),"")
  assert.deepEqual(await last(),[])
  assert.equal(await clear.count(),0)
})

test("质检、货照、外贸和用户页面的禁用态、边框和内部按钮隔离",async()=>{
  await page.evaluate(()=>window.display("css"))
  await page.waitForSelector(".organization .search-tags")
  const boxes=await page.locator(".search-tags").evaluateAll(nodes=>nodes.map(el=>{
    const input=el.querySelector("input")
    const style=getComputedStyle(el)
    return [el.dataset.disabled,style.cursor,style.backgroundColor,style.borderColor,el.offsetHeight,
      getComputedStyle(input).borderWidth,input.offsetHeight,getComputedStyle(input,"::placeholder").opacity,
      ...[...el.querySelectorAll("button")].map(b=>[b.offsetWidth,b.offsetHeight])]
  }))
  assert.equal(boxes.length,4)
  for(const box of boxes) assert.deepEqual(box,["true","not-allowed","rgb(239, 242, 246)","rgb(220, 228, 238)",28,"0px",24,"1",[24,24],[24,24]])
})

for (const [mode,label] of [["catalog","目录"],["welding","焊接"],["picker","F7 选料"]]) {
  test(label+"真实组件滚动工具栏中，重复和上限提示均在顶层可见且不占位",async()=>{
    await page.evaluate(mode=>window.display(mode),mode)
    const box=page.locator(".search-tags").first()
    const input=box.locator("input")
    const enter=async text=>{await input.fill(text);await input.press("Enter")}
    await enter("a")
    const before=await box.boundingBox()
    await enter("A")
    async function visible(pattern){
      const hint=box.locator(".limit")
      assert.match(await hint.innerText(),pattern)
      assert.ok(await hint.evaluate(el=>{
        const rect=el.getBoundingClientRect()
        const owner=el.closest(".uc-bar,.uc-tools").getBoundingClientRect()
        el.style.pointerEvents="auto"
        const top=document.elementFromPoint(rect.left+rect.width/2,rect.top+rect.height/2)
        el.style.removeProperty("pointer-events")
        return el.matches(":popover-open") && rect.top>=0 && rect.bottom<=innerHeight &&
          rect.left>=0 && rect.right<=innerWidth && (rect.bottom>owner.bottom || rect.top<owner.top) && top===el
      }))
    }
    await visible(/已添加/)
    assert.deepEqual(await box.boundingBox(),before)
    for(const term of "bcdefghi") await enter(term)
    // A delayed scroll event from moving the last chip into view must not hide the warning.
    await box.locator(".phrases").dispatchEvent("scroll")
    await visible(/最多叠加 8/)
    assert.equal(await box.locator(".phrase").count(),8)
    await input.focus()
    assert.deepEqual(await input.evaluate(el=>{
      const style=getComputedStyle(el)
      return [el.matches(":focus-visible"),style.borderWidth,style.outlineStyle,style.boxShadow]
    }),[true,"0px","none","none"])
    if (mode==="picker") {
      await input.press("Escape")
      await page.locator("[data-testid=master-selector-source-selector-dialog]").waitFor({state:"detached"})
    }
  })
}

test("搜索框隔离不覆盖单据表头焦点轮廓和主数据字段的底边阴影",async()=>{
  await page.evaluate(()=>window.display("fields"))
  const doc=page.locator(".standard-doc .form-head-fields input")
  await doc.focus()
  const outline=await doc.evaluate(el=>{
    const style=getComputedStyle(el)
    return [el.matches(":focus"),style.outlineWidth,style.outlineStyle]
  })
  const master=page.locator(".master-record-fields input")
  await master.focus()
  const field=await master.evaluate(el=>{
    const style=getComputedStyle(el)
    return {visible:el.matches(":focus-visible"),shadow:style.boxShadow,line:style.borderBottomColor}
  })
  assert.deepEqual([outline,field.visible,field.shadow],[[true,"2px","solid"],true,field.line+" 0px 1px 0px 0px"])
})

test("CostCenter 和 ProspectPoolDrawer 聚焦仅保留外框，不污染内部输入",async()=>{
  await page.evaluate(()=>window.display("focus"))
  for (const parent of [".cost-bar",".sales-filters"]) {
    const input=page.locator(parent+" .search-tags > input")
    await input.focus()
    assert.deepEqual(await input.evaluate(el=>{
      const s=getComputedStyle(el)
      return [s.boxShadow,s.outlineStyle,s.borderBottomWidth,el.offsetHeight,el.parentElement.offsetHeight]
    }),["none","none","0px",24,28])
  }
})

test("销售筛选框保留圆角，询价多行文本框保持完整高度",async()=>{
  await page.evaluate(()=>window.display("salesControls"))
  const filters=page.locator(".sales-pane .sales-filters")
  assert.deepEqual(await filters.evaluate(el=>[
    getComputedStyle(el.querySelector("input")).borderRadius,
    getComputedStyle(el.querySelector("textarea")).height
  ]),["15px","60px"])
})

test("质检卡片保留品牌蓝主按钮和紧凑复选框",async()=>{
  await page.mouse.move(0,0)
  await page.evaluate(()=>window.display("qualityControls"))
  assert.deepEqual(await page.locator(".qw-card").evaluate(el=>[
    getComputedStyle(el.querySelector(".qw-primary")).backgroundColor,
    getComputedStyle(el.querySelector("input[type=checkbox]")).minHeight
  ]),["rgb(9, 93, 189)","0px"])
})

test("查询条日期输入与 116px 日期控件等宽且不溢出",async()=>{
  await page.evaluate(()=>window.display("date"))
  assert.deepEqual(await page.locator(".query-tools .bill-date").evaluate(el=>[
    el.clientWidth,el.querySelector("input").offsetWidth,el.scrollWidth
  ]),[116,116,116])
})

test("CategoryReferenceField 打开后搜索输入保留 2px 聚焦轮廓",async()=>{
  await page.evaluate(()=>window.display("category"))
  await page.getByRole("button",{name:"上级分类"}).click()
  const input=page.getByRole("searchbox",{name:"搜索上级分类"})
  assert.deepEqual(await input.evaluate(el=>{
    const style=getComputedStyle(el)
    return [el.matches(":focus-visible"),style.outlineWidth,style.outlineStyle]
  }),[true,"2px","solid"])
})

test("单据全屏重复触发提示会续时，提示仍在时 Escape 可直接退出",async()=>{
  await page.evaluate(()=>window.display("doc"))
  await page.getByRole("button",{name:"明细全屏"}).click()
  const input=page.locator(".entry-full .search-tags input")
  await page.clock.install()
  await input.fill("i")
  await input.press("Enter")
  await page.clock.fastForward(2000)
  await input.press("Enter")
  await page.clock.fastForward(1600)
  assert.equal(await page.locator(".limit:popover-open").isVisible(),true)
  await input.press("Escape")
  assert.equal(await page.locator(".entry-full").count(),0)
})
