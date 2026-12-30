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
import { createApp, h, ref, inject } from "vue"
import EntryTools from "/src/modules/entry/EntryTools.vue"
import { useEntryGrid } from "/src/modules/entry/useEntryPaste"
import { useTabStore } from "/src/stores/tabs"
import AppField from "/src/components/ui/AppField.vue"
import NumericForm from "./numeric-fixture.vue"
import ProductBatchDialog from "/src/modules/master-data/product/ProductBatchDialog.vue"
import KitDesk from "/src/modules/sales/kit-core/KitDesk.vue"
import ExportDocWorkbench from "/src/modules/sales/export-doc-core/ExportDocWorkbench.vue"
import AppInput from "/src/components/ui/AppInput.vue"
import AppNumberInput from "/src/components/ui/AppNumberInput.vue"
import AppReferenceInput from "/src/components/ui/AppReferenceInput.vue"
import AppDateInput from "/src/components/ui/AppDateInput.vue"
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
const amount=ref("12.30"), saved=ref("历史仓"), dateTime=ref("2027-01-30T13:04")
window.saved=()=>[amount.value,saved.value,dateTime.value]
window.switchAccount=()=>session.accountSetId.value="next"
window.reads=[]
async function suggest(q,signal) {
  window.reads.push({q,signal})
  if(q==="迟到") return new Promise(()=>{})
  return q==="宁" ? [{code:"CK01",name:"宁波仓",snapshot:"CK01"}]:[]
}
window.display=value=>{mode.value=value}
window.batch=()=>{
  session.permissionCodes.value=["master.product.write"]
  window.changes=[]
  window.fetch=async(url,opts)=>{
    if(url.endsWith("batch-attributes")) {
      window.changes.push(JSON.parse(opts.body).changes)
      return Response.json({succeeded:1,skipped:[]})
    }
    return Response.json({rows:[{code:"W01",name:"宁波仓",auditStatus:"已审核",status:"启用"}],total:1})
  }
  mode.value="batch"
}
const fields=[["qw qw-history hand","query-tools"],["sp-page sp-hand sp-mobile","sp-bar"],
  ["export-doc-page","doc-strip"],["organization","row account-search"]]
const GridFixture={setup(){
  const lines=ref([{warehouse:"原始仓"}])
  const capture=useEntryGrid({rows:()=>lines.value,dirty(){},editable:()=>true})
  window.recordBulk=()=>{
    const done=capture()
    lines.value[0].warehouse="批填仓"
    done()
  }
  window.gridValue=()=>lines.value[0].warehouse
  window.validateGrid=inject("entry-validation")
  return ()=>h("table",{class:"entry-table table-core-frame"},h("tbody",h("tr",{"data-entry-kind":"bom"},[
    h("td",h("span",{class:"master-selector in-cell"},[
      h(AppReferenceInput,{kind:"warehouse",label:"发料仓",size:"cell",search:suggest,"data-testid":"warehouse",
        modelValue:lines.value[0].warehouse,"onUpdate:modelValue":v=>lines.value[0].warehouse=v}),
      h("button",{class:"master-selector__open"},"…")
    ])),
    h("td",h("input",{"aria-label":"数量"}))
  ])))
}}
const app = createApp({render:()=>{
  if(mode.value==="grid") return h(EntryTools,{tab:{id:useTabStore().activeTab.value.id,documentType:"bom",dirty:true}},
    {default:()=>h(GridFixture)})
  if(mode.value==="number") return h(NumericForm)
  if(mode.value==="batch") return h(ProductBatchDialog,{rows:[{id:"r",version:1}]})
  if(mode.value==="lookups") {
    const lookup=label=>h("span",{class:"master-selector",style:"width:188px"},[
      h(AppReferenceInput,{kind:"warehouse",label,search:suggest}),
      h("button",{class:"master-selector__open"},"…")])
    return [
      lookup("普通仓库"),
      h("div",{class:"standard-doc"},h("div",{class:"form-head-fields"},lookup("单据仓库"))),
      h(AppReferenceInput,{kind:"employee",label:"无权限员工",modelValue:"原员工"}),
      h("table",{class:"entry-table table-core-frame"},h("tbody",h("tr",h("td",[
        h(AppReferenceInput,{kind:"warehouse",label:"分录错误",size:"cell",invalid:true,search:suggest})
      ]))))
    ]
  }
  if(mode.value==="cell") return [
    h("section",{class:"scroll",[KitDesk.__scopeId]:""},h("div",{class:"kit-bar"},h(AppNumberInput))),
    h("section",{class:"toolbar"},h(AppNumberInput,{[ExportDocWorkbench.__scopeId]:""})),
    h("table",{class:"entry-table",onPaste:e=>{window.pasted=e.clipboardData.getData("text/plain");e.preventDefault()},
      onKeydown:e=>window.gridKey=e.key},h("tbody",h("tr",h("td",{style:"width:120px;height:32px"},[
        h(AppReferenceInput,{kind:"warehouse",size:"cell",label:"分录仓库",search:suggest,modelValue:"CK01"})
      ]))))
  ]
  if(mode.value==="forms") return h("section",[
    h(AppField,{label:"名称",required:true,error:"请填名称"},{default:()=>h(AppInput,{modelValue:"",id:"invalid"})}),
    h("div",{class:"erp-settings-fields"},h("input",{"aria-invalid":"true"})),
    h("div",{class:"form-head-fields"},h("input",{"aria-invalid":"true"})),
    h("table",{class:"entry-table"},h("tbody",h("tr",h("td",h("input",{"aria-invalid":"true"}))))),
    h(AppNumberInput,{type:"number",inputmode:"numeric",onInput:e=>window.lastNumeric=e.target.value,modelValue:amount.value,decimals:2,"onUpdate:modelValue":v=>amount.value=v}),
    h(AppReferenceInput,{label:"仓库",kind:"warehouse",modelValue:saved.value,search:suggest,
      "onUpdate:modelValue":v=>saved.value=v}),
    h(AppReferenceInput,{label:"旧值",kind:"supplier",modelValue:"已停用供应商",readonly:true}),
    h(AppDateInput,{mode:"datetime",modelValue:dateTime.value,"onUpdate:modelValue":v=>dateTime.value=v})
  ])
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
  const numeric = root+"numeric-fixture.vue"
  const numericForm = `<script setup>
    import { ref } from "vue"
    import AppNumberInput from "/src/components/ui/AppNumberInput.vue"
    import AppTextarea from "/src/components/ui/AppTextarea.vue"
    import AppSelect from "/src/components/ui/AppSelect.vue"
    import AppInput from "/src/components/ui/AppInput.vue"
    const n=ref(1),note=ref(""),part=ref("")
    window.partValue=()=>part.value
    const blur=()=>window.didBlur=true
    window.numberState=()=>[typeof n.value,n.value,n.value===""?"":n.value.toFixed(2),note.value]
  </script>
  <template>
    <AppInput v-model.trim="part" placeholder="客户料号"/>
    <AppNumberInput @blur="blur" v-model.number="n" :decimals="8" placeholder="托宽"/>
    <AppTextarea v-model.trim="note"/>
    <AppSelect/>
  </template>`
  const [{ output }] = await build({root,define:{"process.env.NODE_ENV":JSON.stringify("production")},configFile:false,logLevel:"error",plugins:[
    {name:"fixture",resolveId:name=>name===id?id:name==="./numeric-fixture.vue"?numeric:null,load:name=>name===id?fixture:name===numeric?numericForm:null},vue()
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

test("表单红星、注入错误与现有 aria-invalid 红框生效，仍保留键盘焦点",async()=>{
  await page.evaluate(()=>window.display("forms"))
  const invalid=page.locator("#invalid")
  assert.equal(await invalid.getAttribute("aria-invalid"),"true")
  assert.equal(await page.locator(".app-field-label").evaluate(el=>getComputedStyle(el,"::before").content),'"*"')
  await invalid.focus()
  await page.waitForFunction(()=>getComputedStyle(document.querySelector("#invalid")).borderTopColor==="rgb(186, 32, 43)")
  assert.deepEqual(await page.locator('input[aria-invalid=true]').evaluateAll(nodes=>nodes.map(el=>getComputedStyle(el).borderTopColor)),
    Array(4).fill("rgb(186, 32, 43)"))
  // .content-area uses a 2px shadow instead of an outline on focused controls.
  await page.waitForFunction(()=>getComputedStyle(document.querySelector("#invalid")).boxShadow.includes("0px 0px 0px 2px"))
  assert.equal(await page.getByRole("combobox",{name:"旧值"}).inputValue(),"已停用供应商")
  assert.equal(await page.getByRole("combobox",{name:"旧值"}).isEditable(),false)
})

test("十进制控件滚轮不改值、不丢焦点，超出小数位拒绝录入",async()=>{
  const number=page.locator(".app-number")
  await number.focus()
  await number.hover()
  await page.mouse.wheel(0,-120)
  assert.deepEqual(await number.evaluate(el=>[el.type,el.inputMode,el.value,document.activeElement===el,
    getComputedStyle(el).textAlign,getComputedStyle(el).fontVariantNumeric]),["text","decimal","12.30",true,"right","tabular-nums"])
  await number.fill("99.999")
  assert.equal(await number.inputValue(),"12.30")
  assert.equal(await page.evaluate(()=>window.lastNumeric),undefined)
  await number.fill("99.01")
  assert.equal(await page.evaluate(()=>window.lastNumeric),"99.01")
  assert.equal(await page.evaluate(()=>window.saved()[0]),"99.01")
})

test("未选回滚、中文输入、键盘确认、账套切换撤销及显式清空",async()=>{
  const input=page.getByRole("combobox",{name:"仓库"})
  await input.fill("不存在")
  await input.blur()
  assert.equal(await input.inputValue(),"历史仓")
  assert.equal(await page.locator(".reference-hint:popover-open").innerText(),"未选中仓库，已恢复原值")
  await input.focus()
  const before=await page.evaluate(()=>window.reads.length)
  await input.evaluate(el=>{
    el.dispatchEvent(new CompositionEvent("compositionstart"))
    el.value="宁"
    el.dispatchEvent(new InputEvent("input",{isComposing:true,bubbles:true}))
    el.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",isComposing:true}))
  })
  assert.equal(await page.evaluate(()=>window.reads.length),before)
  await input.dispatchEvent("compositionend")
  await page.getByRole("option",{name:/宁波仓/}).waitFor()
  await input.press("ArrowDown")
  await input.press("Enter")
  assert.equal(await page.evaluate(()=>window.saved()[1]),"CK01")
  await input.fill("迟到")
  await page.evaluate(()=>window.switchAccount())
  assert.equal(await page.evaluate(()=>window.reads.at(-1).signal.aborted),true)
  assert.equal(await input.inputValue(),"CK01")
  await input.click()
  await page.getByRole("option",{name:"清空仓库"}).click()
  assert.equal(await page.evaluate(()=>window.saved()[1]),"")
})

test("日期时间复用单据日历并保留分钟，清空日期一并清空时间",async()=>{
  const date=page.locator(".app-datetime .bill-date input")
  const time=page.locator(".app-datetime .app-input")
  await time.fill("17:40")
  assert.equal(await page.evaluate(()=>window.saved()[2]),"2027-01-30T17:40")
  await date.click()
  await page.getByRole("button",{name:"2027-01-16"}).click()
  assert.equal(await page.evaluate(()=>window.saved()[2]),"2027-01-16T17:40")
  await date.fill("")
  assert.equal(await page.evaluate(()=>window.saved()[2]),"")
})

test("分录选择后撤销不会覆盖新仓库，收起时回车进入下一格",async()=>{
  await page.evaluate(()=>window.display("grid"))
  const input=page.getByRole("combobox",{name:"发料仓"})
  await page.evaluate(()=>window.recordBulk())
  await page.keyboard.press("Control+z")
  assert.equal(await page.evaluate(()=>window.gridValue()),"原始仓")
  await page.evaluate(()=>{window.recordBulk();window.validateGrid("请选择仓库")})
  assert.equal(await input.getAttribute("aria-invalid"),"true")
  await input.fill("宁")
  await page.getByRole("option",{name:/宁波仓/}).click()
  assert.equal(await input.getAttribute("aria-invalid"),null)
  await page.keyboard.press("Control+z")
  assert.equal(await page.evaluate(()=>window.gridValue()),"CK01")
  await input.focus()
  await input.press("Enter")
  assert.equal(await page.evaluate(()=>document.activeElement.getAttribute("aria-label")),"数量")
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

test("套装与装柜数字框宽度不变，分录引用保留回车导航和结构化粘贴",async()=>{
  await page.evaluate(()=>window.display("cell"))
  assert.deepEqual(await page.locator(".app-number").evaluateAll(nodes=>nodes.map(el=>getComputedStyle(el).width)),["88px","52px"])
  const cell=page.getByRole("combobox",{name:"分录仓库"})
  await cell.focus()
  await cell.press("Enter")
  assert.equal(await page.evaluate(()=>window.gridKey),"Enter")
  assert.equal(await cell.evaluate(el=>{
    const data=new DataTransfer()
    data.setData("text/plain","CK01\t2\nCK02\t1")
    el.dispatchEvent(new ClipboardEvent("paste",{clipboardData:data,bubbles:true,cancelable:true}))
    return el.offsetWidth<=el.closest("td").clientWidth
  }),true)
  assert.equal(await page.evaluate(()=>window.pasted),"CK01\t2\nCK02\t1")
  assert.equal(await cell.inputValue(),"CK01")
})

test("真实 v-model.number 保留小数输入草稿、清空和零值，标准件默认尺寸及 trim 生效",async()=>{
  await page.evaluate(()=>window.display("number"))
  const number=page.locator(".app-number")
  await number.fill("100")
  await number.press(".")
  assert.equal(await number.inputValue(),"100.")
  await number.press("5")
  assert.deepEqual(await page.evaluate(()=>window.numberState()),["number",100.5,"100.50",""])
  await number.fill("")
  assert.deepEqual(await page.evaluate(()=>window.numberState()),["string","","",""])
  await number.fill("0")
  await page.locator(".app-textarea").fill("  备注  ")
  assert.deepEqual(await page.evaluate(()=>window.numberState()),["number",0,"0.00","备注"])
  assert.equal(await page.locator(".app-undefined").count(),0)
  assert.equal(await page.locator(".app-regular").count(),3)
  assert.deepEqual(await number.evaluate(el=>[getComputedStyle(el).borderTopColor,getComputedStyle(el,"::placeholder").opacity]),
    ["rgb(113, 130, 153)","1"])
})

test("标准文本框和文本域聚焦保留尾空白，失焦归一化，数字外部 blur 不覆盖草稿清理",async()=>{
  await page.evaluate(()=>window.display("number"))
  const input=page.getByPlaceholder("客户料号")
  const note=page.locator(".app-textarea")
  assert.equal(await page.locator("[modelmodifiers]").count(),0)
  await input.fill("  零件   ")
  assert.equal(await page.evaluate(()=>window.partValue()),"零件")
  assert.equal(await input.inputValue(),"  零件   ")
  await note.fill("甲 乙")
  assert.equal(await input.inputValue(),"零件")
  await note.press("End")
  await note.press("Backspace")
  assert.equal(await page.evaluate(()=>window.numberState()[3]),"甲")
  assert.equal(await note.inputValue(),"甲 ")
  assert.equal(await note.evaluate(el=>el.selectionStart),2)
  const number=page.locator(".app-number")
  await number.fill("100.")
  assert.equal(await note.inputValue(),"甲")
  await page.evaluate(()=>window.didBlur=false)
  await number.blur()
  assert.equal(await page.evaluate(()=>window.didBlur),true)
  assert.equal(await number.inputValue(),"100")
})

test("组合控件表头单底线、普通框单层边界、表格透明红框、员工无权限只读",async()=>{
  await page.evaluate(()=>window.display("lookups"))
  const boxes=page.locator(".master-selector")
  assert.deepEqual(await boxes.evaluateAll(nodes=>nodes.map(el=>{
    const input=el.querySelector("input"), css=getComputedStyle(el)
    return [el.offsetHeight,input.offsetHeight,el.clientWidth,input.offsetWidth,css.borderTopWidth,
      css.borderBottomWidth,getComputedStyle(input).borderBottomWidth]
  })),[[28,26,186,186,"1px","1px","0px"],[26,25,188,188,"0px","1px","0px"]])
  assert.equal(await boxes.first().evaluate(el=>getComputedStyle(el).borderColor),"rgb(113, 130, 153)")
  await page.getByRole("combobox",{name:"单据仓库"}).focus()
  assert.equal(await boxes.last().evaluate(el=>getComputedStyle(el).borderBottomWidth),"2px")
  assert.equal(await page.getByRole("combobox",{name:"无权限员工"}).isEditable(),false)
  const error=page.getByRole("combobox",{name:"分录错误"})
  assert.deepEqual(await error.evaluate(el=>{
    const s=getComputedStyle(el)
    return [s.backgroundColor,s.borderWidth,s.borderImageSource,s.boxShadow]
  }),["rgba(0, 0, 0, 0)","0px","none","rgb(186, 32, 43) 0px 0px 0px 1px inset"])
  await error.focus()
  assert.match(await error.evaluate(el=>getComputedStyle(el).boxShadow),/1px inset/)
})

test("物料批改未选失焦不写入，明确选择清空后只清仓库",async()=>{
  await page.evaluate(()=>window.batch())
  const dialog=page.getByRole("dialog")
  await dialog.getByRole("checkbox",{name:"默认仓库"}).check()
  const field=dialog.getByRole("combobox",{name:"默认仓库",exact:true})
  await field.fill("未选词")
  await field.blur()
  const submit=dialog.getByRole("button",{name:/确认修改/})
  await submit.click()
  await dialog.getByText(/请从候选中选择默认仓库/).waitFor()
  assert.deepEqual(await page.evaluate(()=>window.changes),[])
  await dialog.getByRole("combobox",{name:"默认仓库操作"}).selectOption("clear")
  await submit.click()
  await dialog.getByText(/成功 1 条/).waitFor()
  assert.deepEqual(await page.evaluate(()=>window.changes),[{defaultWarehouseCode:null}])
})
