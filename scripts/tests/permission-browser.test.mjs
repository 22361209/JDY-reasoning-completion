import test, { before, after } from "node:test"
import assert from "node:assert/strict"
import { fileURLToPath } from "node:url"
import { createRequire } from "node:module"
import { contrast } from "../status-contract.mjs"
import { chromium } from "playwright-core"
import { PERMISSIONS as P, PERMISSION_DETAILS } from "../../frontend/src/shared/standards/permissions/permissionCatalog.generated.ts"

const frontend = createRequire(new URL("../../frontend/package.json",import.meta.url))
const { build } = await import(frontend.resolve("vite"))
const { default:vue } = await import(frontend.resolve("@vitejs/plugin-vue"))
const fixture = `
import {createApp,h,ref} from "vue"
import {kitApi} from "/src/modules/sales/kit-core/kitApi"
import {runOutputTransfer} from "/src/services/outputPipeline.ts"
import {useSessionStore} from "/src/stores/session"
import {createCollaboration} from "/src/modules/collaboration/collaboration"
import Notification from "/src/modules/system/notification/NotificationProviderSettingsPage.vue"
import {useShellSession} from "/src/modules/shell/useShellSession"
import {connectNotices} from "/src/components/ui/useAppFeedback"
import AppButton from "/src/components/ui/AppButton.vue"
import Opening from "/src/modules/inventory/opening-stock/OpeningStockPage.vue"
import Templates from "/src/modules/sales/catalog-core/ExportTemplatePage.vue"
import Cost from "/src/modules/master-data/costing/CostCenter.vue"
import Fitment from "/src/modules/master-data/fitment/ProductFitmentPage.vue"
import Customer from "/src/modules/master-data/partner-price/CustomerMaterialPricePage.vue"
import Supplier from "/src/modules/master-data/partner-price/SupplierMaterialPricePage.vue"
import Business from "/src/modules/system/business-params/BusinessParamsPage.vue"
import Accounts from "/src/modules/system/account-set/AccountSetSettingsPage.vue"
import Numbers from "/src/modules/system/numbering/NumberingRuleSettingsPage.vue"
import Security from "/src/modules/system/security/SecuritySettingsPage.vue"
import Users from "/src/modules/system/user/UserManagementPage.vue"
import Kit from "/src/modules/sales/kit-core/KitDesk.vue"
import Weld from "/src/modules/production/welding-sop-core/WeldingDesk.vue"
import Catalog from "/src/modules/sales/catalog-core/CatalogPage.vue"
import Photo from "/src/features/shipment-photo/ShipmentPhotoPage.vue"
import "/src/styles/tokens.css"
import "/src/styles/base.css"
import "/src/shared/ui-constitution/constitution.css"
import "/src/styles/workspace.css"
window.notes=[]
window.refreshEvents=0
window.addEventListener("partner-permission-refresh",()=>window.refreshEvents++)
window.outputDenied=()=>runOutputTransfer({url:"/api/deny",title:"出货清单",ext:"xlsx"})
connectNotices(n=>window.notes.push(n))
createApp({setup(){
  const shell=useShellSession({loginPageRef:ref(null),passwordChangeDialogRef:ref(null)})
  window.session=useSessionStore()
  window.deniedSave=async()=>{
    const scope=new AbortController()
    try {await kitApi("a",scope.signal).write("/save",1,{})}
    catch(error){return error.message}
    finally {scope.abort()}
  }
  window.collab=createCollaboration(()=>true,()=>window.session.workspaceSwitching.value)
  window.dual=ref(false)
  window.revision=ref(0)
  const master={account:"a",manage:true,revision:0}
  const admin={canManage:true,currentAccountSetCode:"A"}
  const panel=(id,type,props={})=>h("div",{id,style:{height:"430px"}},[h(type,{active:true,...props})])
  return ()=>shell.isAuthenticated.value ? [
    h("div",{id:"denied"},[h(Opening),h(Templates,{active:true}),h(Cost,{active:true}),
      h(Fitment,master),h(Customer,master),h(Supplier,master),h(Business,{paused:false}),
      h(Accounts,{...admin,accountSets:[],isAdmin:true,tenantAdmin:true,canMaintain:true}),
      h(Numbers,{canManage:true}),h(Security,{canManage:true}),h(Users,{...admin,initialGroups:false}),h(Notification,{canManage:true})]),
    h(AppButton,{disabled:true,disabledReason:"权限不足",id:"disabled"},()=>"保存"),
    panel("kit",Kit),panel("weld",Weld),panel("catalog",Catalog,{inCatalog:true,account:"a",revision:window.revision.value}),
    panel("photo",Photo,{account:"a",capture:true,view:window.dual.value})] : null
}}).component("AppButton",AppButton).mount("#fixture")
`
const viewer=[P.SALES_KIT_VIEW,P.PRODUCTION_WELDING_SOP_VIEW,P.SALES_CATALOG_READ,P.SALES_SHIPMENT_PHOTO_CAPTURE]
const platformCodes=[P.SYSTEM_SECURITY_MANAGE,P.SYSTEM_ROLE_PERMISSION_MANAGE,P.SYSTEM_NOTIFICATION_PROVIDER_MANAGE]
let grants=[...viewer,...platformCodes,P.SALES_KIT_MANAGE,P.SALES_KIT_PACK,P.PRODUCTION_WELDING_SOP_MANAGE,P.SALES_CATALOG_MANAGE]
const shipment={id:"1",shipmentNo:"SP1",customer:"工厂",orderNo:"O",createdAt:"2026-12-30",status:"PENDING",isNewCustomer:true}
const requests=[],errors=[]
let browser,page,upload,holdAccountSets
before(async()=>{
  const root=fileURLToPath(new URL("../../frontend/",import.meta.url))
  const id=root+"permission-fixture.js"
  const [{output}]=await build({root,configFile:false,logLevel:"error",define:{"process.env.NODE_ENV":JSON.stringify("production")},
    plugins:[{name:"fixture",resolveId:name=>name===id?id:null,load:name=>name===id?fixture:null},vue()],
    build:{write:false,minify:false,lib:{entry:id,formats:["iife"],name:"permissionSamples"}}})
  browser=await chromium.launch()
  page=await browser.newPage({viewport:{width:1440,height:900}})
  page.setDefaultTimeout(5000)
  page.on("pageerror",e=>errors.push(e.message))
  await page.route("**/*",async route=>{
    const path=new URL(route.request().url()).pathname
    requests.push(path)
    const respond=json=>route.fulfill({json})
    switch(path){
      case "/":return route.fulfill({contentType:"text/html",body:'<div id="fixture"></div>'})
      case "/api/system/session":
        if(grants===viewer) await new Promise(resolve=>setTimeout(resolve,80))
        return respond({authenticated:true,platformRoleCode:"MEMBER",user:{username:"x",role:"r",roleCode:grants===viewer?"VIEWER":"EDITOR",name:"x",permissionCodes:grants},tenant:{id:"a",code:"A",name:"工厂"}})
      case "/api/system/account-sets": {
        const pending=holdAccountSets
        await pending
        return respond({accountSets:[{id:"a",code:"A",name:pending?"已刷新":"工厂",status:"READY"}]})
      }
      case "/api/collaboration/test-deny":
      case "/api/sales/kits/save":
      case "/api/deny":return route.fulfill({status:403,json:{message:"无权保存该套装"}})
      case "/api/sales/kits":return respond([{id:"k",name:"套装",code:"K",published:true,piecesWithoutPackaging:"1"}])
      case "/api/production/welding-sops/editor":return respond([{productId:"p",productCode:"P",productName:"物料",status:"PUBLISHED",hasCurrent:true}])
      case "/api/sales/catalog":return respond([{productId:"p",bld:"P",itemNameZh:"件",total:1,enabled:true}])
      case "/api/sales/shipment-photos":return respond([shipment])
      case "/api/sales/shipment-photos/1":return respond({...shipment,version:upload?2:1,required:true,requirements:[],
        slots:[{id:"1",enabled:true,layer:"ITEM",target:"A",label:"照片",status:upload?"PENDING_REVIEW":"MISSING",revision:0}]})
      case "/api/sales/shipment-photos/1/upload":
        upload=route.request().postDataJSON()
        return respond({id:"1",version:2})
      default:return respond([])
    }
  })
  await page.goto("http://localhost/")
  await page.addStyleTag({content:output.find(item=>item.fileName.endsWith(".css")).source})
  await page.addScriptTag({content:output.find(item=>item.type==="chunk").code})
})
after(async()=>{await browser?.close();assert.deepEqual(errors,[])})
const reason=code=>"需要「"+PERMISSION_DETAILS[code].name+"」权限，请联系管理员"

test("六个业务页和六个设置页直达不能仅凭外层授权，拒绝时不请求业务数据",async()=>{
  const cards=page.locator("#denied .erp-no-permission")
  await cards.last().waitFor()
  const missing=[P.INVENTORY_OPENING_STOCK_MANAGE,P.SYSTEM_PRINT_TEMPLATE_MANAGE,P.MASTER_SUPPLIER_MATERIAL_PRICE_READ,
    P.MASTER_FITMENT_READ,P.MASTER_CUSTOMER_MATERIAL_PRICE_READ,P.MASTER_SUPPLIER_MATERIAL_PRICE_READ,
    P.SYSTEM_BUSINESS_PARAMS_READ,P.SYSTEM_ACCOUNT_SET_MANAGE,P.SYSTEM_NUMBERING_RULE_MANAGE,
    P.SYSTEM_SECURITY_MANAGE,P.SYSTEM_ROLE_PERMISSION_MANAGE,P.SYSTEM_NOTIFICATION_PROVIDER_MANAGE]
  assert.deepEqual(await cards.locator("span:not(.app-button__label)").allTextContents(),missing.map(reason))
  assert.deepEqual(requests.filter(path=>/^\/api\/(system|master-data|inventory)\//.test(path)),
    ["/api/system/session","/api/system/account-sets"])
  assert.ok(!requests.some(path=>path.includes("/templates")))
})
test("平台 MEMBER 即使具备三项账套权限也不得读取平台设置",async()=>{
  assert.deepEqual(await page.evaluate(codes=>codes.map(c=>window.session.hasPermission(c)),platformCodes),[true,true,true])
  assert.equal(await page.evaluate(()=>window.session.platformRoleCode.value),"MEMBER")
  assert.deepEqual(await page.locator("#denied .erp-no-permission span:not(.app-button__label)").allTextContents().then(text=>text.slice(-3)),platformCodes.map(reason))
  assert.deepEqual(requests.filter(p=>/^\/api\/system\/(security-settings|managed-users|departments|role-permissions|notification-provider-settings)/.test(p)),[])
})
test("移动端可返回工作台，按钮尺寸、对比度和无障碍说明合规",async()=>{
  const denied=page.locator(".erp-no-permission").first()
  assert.ok((await denied.innerText()).includes(reason(P.INVENTORY_OPENING_STOCK_MANAGE)))
  assert.equal(requests.some(p=>p.includes("opening-stock")),false)
  await page.setViewportSize({width:375,height:800})
  const box=await denied.getByRole("button",{name:"返回工作台"}).boundingBox()
  assert.ok(box.height>=44 && box.width>=44)
  const [text,bg,label,fill]=await denied.evaluate(el=>{
    const card=getComputedStyle(el),button=getComputedStyle(el.querySelector("button"))
    return [card.color,card.backgroundColor,button.color,button.backgroundColor].map(rgb=>
      "#"+rgb.match(/\d+/g).map(n=>Number(n).toString(16).padStart(2,"0")).join(""))
  })
  assert.ok(contrast(text,bg)>=4.5 && contrast(label,fill)>=4.5 && contrast(fill,bg)>=3)
  await page.setViewportSize({width:1440,height:900})
  for(const name of ["title","aria-description"]) assert.equal(await page.locator("#disabled").getAttribute(name),"权限不足")
})
test("角色切换前后并发及错峰的协作 403 每次只派发一次，合并同步和提示，三个工作台实时撤权",async()=>{
  const inline=["#kit","#weld","#catalog"].map((selector,i)=>page.locator(selector).getByText(["比价拆供","升版","目录"][i],{exact:true}))
  for(const item of inline) await item.waitFor()
  const buttons=["#kit","#weld"].map(id=>page.locator(id+' button[data-action="create"]'))
  for(const button of buttons) assert.ok(await button.isEnabled())
  await page.clock.setFixedTime(new Date())
  assert.equal(await page.evaluate(()=>window.session.userRoleCode.value),"EDITOR")
  let release
  holdAccountSets=new Promise(resolve=>{release=resolve})
  const accountRefresh=page.waitForRequest("**/api/system/account-sets")
  grants=viewer
  const responses=await page.evaluate(()=>Promise.all([1,2,3].map(()=>fetch("/api/deny").then(r=>r.json()))))
  assert.ok(responses.every(r=>r.message==="无权保存该套装"))
  await page.waitForFunction(()=>window.notes.some(n=>n.tone==="warn"&&n.message==="权限已变更或无权执行该操作，已同步最新权限"))
  await accountRefresh
  assert.equal(await page.evaluate(()=>window.session.userRoleCode.value),"VIEWER")
  const denied=()=>page.evaluate(()=>window.collab.request("collaboration/test-deny").catch(e=>e.status))
  try {
    assert.equal(await denied(),403)
    assert.equal(await page.evaluate(()=>window.refreshEvents),4)
  } finally {
    release()
    holdAccountSets=undefined
  }
  await page.waitForFunction(()=>window.session.tenantName.value==="已刷新")
  assert.equal(await denied(),403)
  assert.equal(await page.evaluate(()=>window.refreshEvents),5)
  assert.equal(await page.evaluate(()=>window.notes.filter(n=>n.tone==="warn").length),1)
  assert.equal(requests.filter(p=>p==="/api/system/session").length,2)
  for(const [i,button] of buttons.entries()){
    assert.ok(await button.isDisabled())
    assert.equal(await button.getAttribute("title"),reason([P.SALES_KIT_MANAGE,P.PRODUCTION_WELDING_SOP_MANAGE][i]))
  }
  for(const item of inline) assert.equal(await item.count(),0)
})
test("桌面仅拍摄角色可从列表选任务，读取并上传 JPEG 后返回",async()=>{
  const photo=page.locator("#photo")
  await photo.getByText("SP1",{exact:true}).first().click()
  await uploadPhoto(photo)
})
test("桌面查看兼拍摄可独立上传，不能审核、放行或导出",async()=>{
  const photo=page.locator("#photo")
  await page.evaluate(()=>{window.dual.value=true})
  const capture=photo.getByRole("button",{name:"拍照上传"})
  await capture.waitFor()
  await photo.getByText("SP1",{exact:true}).first().click()
  await photo.locator(".sp-desk .sp-review").waitFor()
  assert.equal(await photo.locator('[data-action="releasePhotos"],[data-action="photoZip"],[data-action="photoPdf"]').count(),0)
  assert.equal(await photo.getByRole("button",{name:/通过|驳回/}).count(),0)
  await photo.locator('[data-action="showList"]').click()
  upload=undefined
  await capture.click()
  await uploadPhoto(photo)
})
async function uploadPhoto(photo) {
  const png=await page.evaluate(()=>{
    const canvas=document.createElement("canvas")
    canvas.getContext("2d").fillRect(1,1,30,30)
    return canvas.toDataURL().split(",")[1]
  })
  const chooser=page.waitForEvent("filechooser")
  await photo.getByRole("button",{name:"拍照",exact:true}).click()
  await (await chooser).setFiles({name:"货照.png",mimeType:"image/png",buffer:Buffer.from(png,"base64")})
  await photo.locator('article[data-state="PENDING_REVIEW"]').waitFor()
  assert.equal(upload.slotId,1)
  assert.equal(upload.upload.mime,"image/jpeg")
  assert.ok(upload.upload.data.startsWith("/9j/"))
  await photo.getByRole("button",{name:"返回列表"}).click()
  await photo.getByText("SP1",{exact:true}).first().waitFor()
}

test("目录撤权后外层刷新不能触发读取，重新授权后正常加载",async()=>{
  const count=()=>requests.filter(p=>p==="/api/sales/catalog").length
  const previous=count()
  await page.evaluate(code=>{window.session.permissionCodes.value=window.session.permissionCodes.value.filter(c=>c!==code)},P.SALES_CATALOG_READ)
  await page.locator("#catalog .erp-no-permission").waitFor()
  await page.evaluate(()=>{window.revision.value++})
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
  assert.equal(count(),previous)
  const reload=page.waitForResponse("**/api/sales/catalog?*")
  await page.evaluate(code=>{window.session.permissionCodes.value.push(code)},P.SALES_CATALOG_READ)
  await reload
  assert.equal(count(),previous+1)
})

test("切账套期间的 403 与焦点事件都不刷新，结束后重置冷却",async()=>{
  const sessions=()=>requests.filter(p=>p==="/api/system/session").length
  const previous=sessions()
  const changes=await page.evaluate(async()=>{
    const before=window.refreshEvents
    window.session.workspaceSwitching.value=true
    window.dispatchEvent(new Event("focus"))
    const response=await fetch("/api/deny")
    window.session.workspaceSwitching.value=false
    return [response.status,window.refreshEvents-before]
  })
  assert.deepEqual(changes,[403,0])
  assert.equal(sessions(),previous)
})

test("输出 403 在工作台只派发一次刷新，同时保留输出错误和同步提示",async()=>{
  const before=await page.evaluate(()=>({events:window.refreshEvents,notes:window.notes.length}))
  const sessions=()=>requests.filter(p=>p==="/api/system/session").length
  const initial=sessions()
  const result=await page.evaluate(()=>window.outputDenied())
  assert.equal(result.status,403)
  assert.equal(result.message,"无权执行此打印或导出操作")
  await page.waitForFunction(n=>window.notes.slice(n).some(note=>note.tone==="warn"),before.notes)
  assert.equal(await page.evaluate(()=>window.refreshEvents),before.events+1)
  assert.equal(sessions(),initial+1)
  const notices=await page.evaluate(n=>window.notes.slice(n).map(item=>item.message),before.notes)
  assert.deepEqual(notices,[result.message,"权限已变更或无权执行该操作，已同步最新权限"])
})

test("套装保存 403 读完后释放作用域，浏览器不再中止响应",async()=>{
  const url="**/api/sales/kits/save"
  const response=page.waitForResponse(url)
  const message=await page.evaluate(()=>window.deniedSave())
  assert.equal(message,"权限已变更，请重新打开套装")
  const denied=await response
  assert.equal(denied.status(),403)
  assert.equal(await denied.finished(),null)
  assert.equal(denied.request().failure(),null)
})
