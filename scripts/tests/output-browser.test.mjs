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
import { appFeedback } from "/src/components/ui/useAppFeedback.ts"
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
  window.setSwitching=value=>session.workspaceSwitching.value=value
  window.addInfo=()=>appFeedback.info("已按当前筛选条件导出")
  window.runPrint=async mode=>{
    const owner=new AbortController()
    const print=()=>triggerBrowserPrint({title:formatOutputFilename(doc),current:()=>true,signal:owner.signal})
    const original=window.setTimeout
    let timeout
    if(mode==="timeout") window.setTimeout=(fn,ms,...args)=>{
      if(ms===120000) {timeout=fn;return 0}
      return original(fn,ms,...args)
    }
    window.print=()=>{
      state.titles.push(document.title)
      if(mode==="throw")throw Error("cancel")
      if(mode==="sync")window.dispatchEvent(new Event("afterprint"))
    }
    const pending=print()
    window.setTimeout=original
    if(mode!=="sync" && mode!=="throw") {
      await new Promise(resolve=>setTimeout(resolve,5))
      state.pendingTitle=document.title
      state.nested=await print()
      if(mode==="abort") owner.abort()
      else if(mode==="timeout") timeout()
      else window.dispatchEvent(new Event(mode))
    }
    const result=await pending
    window.dispatchEvent(new Event("afterprint"))
    return result
  }
  return ()=>[h(Host),h("button",{id:"export",onClick:download},"下载"),h("p",{id:"anchor"},"表格第一行")]
}})
app.mount("#app")
window.unmount=()=>app.unmount()
`

test("Chromium 实际下载、分组定位、切账期拦截、切页与卸载取消、延迟打印和异常还原",{timeout:20000},async t=>{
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
  const position=await toast.boundingBox()
  await page.evaluate(()=>addInfo())
  const center=page.locator(".app-feedback:not(.right):popover-open .app-notice")
  await center.waitFor()
  const box=await center.boundingBox()
  assert.ok(Math.abs(box.x+box.width/2-page.viewportSize().width/2)<2)
  assert.deepEqual(await page.locator(".app-feedback.right .app-notice").boundingBox(),position)
  assert.deepEqual(await anchor(),before)
  const viewport=page.viewportSize()
  await page.setViewportSize({width:375,height:740})
  await page.waitForFunction(()=>{
    const right=document.querySelector(".app-feedback.right").getBoundingClientRect()
    const center=document.querySelector(".app-feedback:not(.right)").getBoundingClientRect()
    return right.bottom<=center.top || center.bottom<=right.top
  })
  await page.evaluate(()=>{
    const shell=document.createElement("section")
    shell.className="erp-shell"
    shell.innerHTML='<aside class="co-rail"><button class="compose-trigger">+ 发起任务</button></aside><div class="action-bar"></div><footer></footer>'
    const css=document.createElement("style")
    css.textContent=".co-rail{position:fixed;right:0;top:0;width:224px;height:100%}.compose-trigger{margin-top:47px;height:32px;width:100%}.action-bar{position:fixed;inset:45px 224px auto 0;height:52px}footer{position:fixed;inset:auto 0 0;height:58px}@media(max-width:1199px){.co-rail{display:none}.action-bar{right:0}}"
    document.body.append(css,shell)
  })
  for (const [width,height] of [[1440,900],[1200,800],[390,844]]) {
    await page.setViewportSize({width,height})
    await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))))
    const notice=await page.locator(".app-feedback.right .app-notice").boundingBox()
    assert.ok(notice.x>=0 && notice.x+notice.width<=width && notice.y+notice.height<=height)
    for (const selector of [".compose-trigger",".action-bar","footer"]) {
      const box=await page.locator(selector).boundingBox()
      if(box)assert.ok(notice.x>=box.x+box.width || notice.x+notice.width<=box.x ||
        notice.y>=box.y+box.height || notice.y+notice.height<=box.y,selector+" @ "+width)
    }
  }
  await page.setViewportSize(viewport)
  const switching=await begin()
  const during=await page.evaluate(()=>{
    setSwitching(true)
    document.querySelector("#export").click()
    return [state.calls,state.aborted]
  })
  assert.deepEqual(during,[2,1])
  switching.ready.resolve(200)
  await page.waitForFunction(()=>!state.busy)
  await page.evaluate(()=>setSwitching(false))
  for(const action of ["switchTab","changeLogin","changeAccount","unmount"]) {
    const next=await begin()
    await page.evaluate(key=>window[key](),action)
    next.ready.resolve(500)
    await page.waitForFunction(()=>!state.busy)
    assert.equal(await page.locator('.app-notice[data-tone="error"]').count(),0)
    if(action==="changeAccount") {
      const modes=["sync","afterprint","abort","pagehide","timeout","throw"]
      const title="销售订单_SO123_20261230.pdf"
      for(const mode of modes) {
        assert.equal(await page.evaluate(m=>runPrint(m),mode),["sync","afterprint"].includes(mode),mode)
        assert.equal(await page.title(),"ERP")
        if (!["sync","throw"].includes(mode))
          assert.deepEqual(await page.evaluate(()=>[state.pendingTitle,state.nested]),[title,false])
      }
      assert.deepEqual(await page.evaluate(()=>state.titles),Array(modes.length).fill(title))
      await page.getByText(/浏览器打印失败/).waitFor()
    }
  }
  assert.equal(await page.evaluate(()=>state.aborted),5)
  assert.equal(requests.length,6)
  assert.deepEqual(files,[name])
  assert.deepEqual(errors,[])
})
