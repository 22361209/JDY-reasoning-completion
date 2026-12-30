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
import ListQueryBar from "/src/components/list/ListQueryBar.vue"
import AppSearchEmpty from "/src/components/ui/AppSearchEmpty.vue"
import "/src/styles/tokens.css"
import "/src/styles/base.css"
import "/src/styles/workspace.css"
import "/src/styles/shell.css"
window.calls = []
const terms = ref([]), bar = ref()
const app = createApp({render:()=>h("section",{class:"standard-list"},[
  h(ListQueryBar,{ref:bar,terms:terms.value,"onUpdate:terms":v=>terms.value=v,keywordPlaceholder:"输入关键词",
    supportsQuickDateFilter:false,dateFrom:"",dateTo:"",expanded:false,hasExpandedFilters:false,
    onQuery:()=>window.calls.push([...terms.value])}),
  h(AppSearchEmpty,{terms:terms.value,onClear:()=>bar.value.clear()})
])})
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
  await input.dispatchEvent("compositionend")
  await input.press("Enter")
  assert.deepEqual(await last(),["TOYOTA CAMRY"])
  assert.equal(await input.inputValue(),"")
  assert.equal(await input.getAttribute("placeholder"),"继续输入缩小范围")
  await enter("toyota camry")
  assert.equal(await page.locator(".phrase").count(),1)
  await input.fill("LOWER ARM")
  await submit.click()
  assert.deepEqual(await last(),["TOYOTA CAMRY","LOWER ARM"])
  assert.ok((await page.locator(".search-empty").innerText()).includes("当前叠加了 2 个搜索条件，可点方框 × 放宽或清空重搜"))
  await page.getByRole("button",{name:"清空搜索条件"}).click()
  assert.deepEqual(await last(),[])
  await enter("物料")
  await enter("球头")
  await input.press("Backspace")
  assert.deepEqual(await last(),["物料"])
  await page.getByRole("button",{name:"移除搜索条件 物料"}).click()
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
