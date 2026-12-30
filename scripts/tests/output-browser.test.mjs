import test from "node:test"
import assert from "node:assert/strict"
import { fileURLToPath } from "node:url"
import { createRequire } from "node:module"
import { chromium } from "playwright-core"

const frontend = createRequire(new URL("../../frontend/package.json",import.meta.url))
const { build } = await import(frontend.resolve("vite"))
const { default:vue } = await import(frontend.resolve("@vitejs/plugin-vue"))
const fixture = `
import { createApp,h } from "vue"
import { useSessionStore } from "/src/stores/session.ts"
import { useTabStore } from "/src/stores/tabs.ts"
import { useOutputTask } from "/src/composables/useOutputTask.ts"
import { runOutputTransfer,triggerBrowserPrint,formatOutputFilename } from "/src/services/outputPipeline.ts"
import Host from "/src/components/ui/AppFeedbackHost.vue"
import "/src/styles/tokens.css"

const session=useSessionStore(), tabs=useTabStore()
session.accountSetId.value="account-a"
session.authenticatedUsername.value="operator"
const doc={title:"销售订单",billNo:"SO123",ext:"pdf",now:new Date("2026-12-29T17:00:00Z")}
window.state={calls:0,aborted:0,titles:[],busy:false}
const state=window.state
const app=createApp({setup(){
  const task=useOutputTask()
  const download=()=>task.run("csv",signal=>{
    state.calls++
    signal.addEventListener("abort",()=>state.aborted++)
    state.busy=true
    return runOutputTransfer({...doc,ext:"csv",signal,url:"/export"})
  }).finally(()=>state.busy=task.busy.value)
  window.switchTab=()=>tabs.openTab({id:"another",title:"另页",kind:"list"})
  window.changeAccount=()=>session.accountSetId.value="account-b"
  window.changeLogin=()=>session.loginEpoch.value++
  window.runPrint=fail=>{
    const print=()=>triggerBrowserPrint({title:formatOutputFilename(doc),current:()=>true})
    window.print=()=>{
      state.titles.push(document.title)
      if (state.titles.length<3) state.nested=print()
      if(fail)throw Error("cancel")
      window.dispatchEvent(new Event("afterprint"))
    }
    return print()
  }
  return ()=>[h(Host),h("button",{id:"export",onClick:download},"下载"),h("p",{id:"anchor"},"表格第一行")]
}})
app.mount("#app")
window.unmount=()=>app.unmount()
`

test("Chromium 实际下载、右上角无位移、同键防重、切页和卸载取消、打印标题及异常还原",{timeout:20000},async t=>{
  const root=fileURLToPath(new URL("../../frontend/",import.meta.url))
  const id=root+"output-fixture.js"
  const [{output}]=await build({root,configFile:false,logLevel:"error",define:{"process.env.NODE_ENV":JSON.stringify("production")},
    plugins:[{name:"fixture",resolveId:name=>name===id?id:null,load:name=>name===id?fixture:null},vue()],
    build:{write:false,minify:false,lib:{entry:id,formats:["iife"],name:"outputSamples"}}})
  const browser=await chromium.launch()
  t.after(()=>browser.close())
  t.diagnostic("Chromium "+browser.version())
  const page=await browser.newPage({acceptDownloads:true})
  page.setDefaultTimeout(5000)
  const errors=[],files=[],requests=[]
  page.on("pageerror",e=>errors.push(e.message))
  page.on("download",d=>files.push(d.suggestedFilename()))
  let started
  await page.route("https://fixture.invalid/**",async route=>{
    if (!route.request().url().endsWith("/export"))
      return route.fulfill({contentType:"text/html",body:'<title>ERP</title><main id="app"></main>'})
    const ready=Promise.withResolvers()
    requests.push({ready,account:route.request().headers()["x-account-set-id"]})
    started.resolve(requests.at(-1))
    const status=await ready.promise
    await route.fulfill({status,headers:{"Content-Disposition":"attachment; filename=sales-export.csv"},body:"csv"}).catch(()=>{})
  })
  await page.goto("https://fixture.invalid/")
  await page.addStyleTag({content:output.find(a=>a.fileName.endsWith(".css")).source})
  await page.addScriptTag({content:output.find(a=>a.type==="chunk").code})
  const anchor=()=>page.locator("#anchor").boundingBox()
  const before=await anchor()
  async function begin() {
    started=Promise.withResolvers()
    await page.evaluate(()=>{const b=document.querySelector("#export");b.click();b.click()})
    return started.promise
  }
  const first=await begin()
  assert.equal(first.account,"account-a")
  assert.equal(await page.evaluate(()=>state.calls),1)
  const event=page.waitForEvent("download")
  first.ready.resolve(200)
  const name="销售订单_SO123_20261230.csv"
  assert.equal((await event).suggestedFilename(),name)
  const toast=page.locator(".app-feedback:popover-open .app-notice")
  await toast.waitFor()
  assert.equal(await toast.innerText(),"已开始下载："+name)
  assert.deepEqual(await anchor(),before)
  assert.ok((await toast.boundingBox()).x>page.viewportSize().width/2)
  for(const action of ["switchTab","changeLogin","changeAccount","unmount"]) {
    const next=await begin()
    await page.evaluate(key=>window[key](),action)
    next.ready.resolve(500)
    await page.waitForFunction(()=>!state.busy)
    assert.equal(await page.locator('.app-notice[data-tone="error"]').count(),0)
    if(action==="changeAccount") {
      for(const fail of [false,true]) {
        assert.equal(await page.evaluate(f=>runPrint(f),fail),!fail)
        assert.equal(await page.title(),"ERP")
      }
      assert.deepEqual(await page.evaluate(()=>state.titles),Array(2).fill("销售订单_SO123_20261230.pdf"))
      assert.equal(await page.evaluate(()=>state.nested),false)
      await page.getByText(/浏览器打印失败/).waitFor()
    }
  }
  assert.equal(await page.evaluate(()=>state.aborted),4)
  assert.equal(requests.length,5)
  assert.deepEqual(files,[name])
  assert.deepEqual(errors,[])
})
