import { outputFixture, signIn } from "./output-fixture.mjs"
import { permissionModules } from "./permission-fixture.mjs"
import { assertSharedDialog } from "./dialog-contract.mjs"
import assert from "node:assert/strict"
import test from "node:test"
import { createRequire } from "node:module"
import { readFileSync, readdirSync } from "node:fs"

const root = new URL("../../frontend/src/modules/sales/catalog-core/", import.meta.url)
const read = file => readFileSync(new URL(file,root),"utf8")
const frontend = createRequire(new URL("../../frontend/package.json", import.meta.url))
const { transformSync } = createRequire(frontend.resolve("vite"))("esbuild")
const { parse, compileScript } = frontend("vue/compiler-sfc")
const { createSSRApp } = frontend("vue")
const { renderToString } = frontend("vue/server-renderer")

function compile(source, deps = {}) {
  const { code } = transformSync(source, { loader:"ts", format:"cjs", target:"es2022" })
  const module = { exports:{} }
  Function("module","exports","require",code)(module,module.exports,key => deps[key] ?? permissionModules(()=>session)[key] ?? (key.endsWith("/useAppFeedback.ts") ? frontend("./src/components/ui/useAppFeedback.ts") : frontend(key)))
  return module.exports
}
const model = compile(read("catalogModel.ts"), {
  "../../master-data/product/validation": compile(read("../../master-data/product/validation.ts"))
})
function component(file, deps = {}) {
  const { descriptor, errors } = parse(read(file),{ filename:file })
  assert.deepEqual(errors,[])
  const script = compileScript(descriptor,{ id:file, inlineTemplate:true })
  return compile(script.content, { "./catalogModel":model,...deps }).default
}
const { h } = frontend("vue")
const session = {accountSetId:frontend("vue").ref("tenant"),hasPermission:k=>rights.value.includes(k)}
const rights = frontend("vue").ref([])
const outputWindow=new EventTarget()
const pipeline=outputFixture({window:outputWindow,useSessionStore:()=>({...session,masterDataSessionKey:frontend("vue").ref("fixture")}),
  fetch:(...args)=>fetch(...args),setTimeout:(...args)=>setTimeout(...args),
  document:{body:{appendChild(){}},createElement:()=>globalThis.document.createElement("a")}})
const api = compile(read("salesApi.ts"),{
  "../../../services/outputPipeline.ts":pipeline, "../../../composables/useOutputTask.ts":pipeline,
  "../../../services/clientUuid":compile(read("../../../services/clientUuid.ts")),
  "../../../stores/session":{useSessionStore:()=>session},
  "../../../shared/ui-constitution/numberFormat":await import("../../frontend/src/shared/ui-constitution/numberFormat.ts")
})
const inquiry = compile(read("inquiryModel.ts"),{"./salesApi":api})
const registry = compile(read("../../../components/actions/actionRegistry.ts"))
const searchDeps = {
  "./AppButton.vue":component("../../../components/ui/AppButton.vue"),
  "./searchTerms":await import("../../frontend/src/components/ui/searchTerms.ts")
}
const dependencies = {
  "../../../components/ui/StatusBadge.vue":component("../../../components/ui/StatusBadge.vue", {
    "../../shared/standards/status/statusRegistry":await import("../../frontend/src/shared/standards/status/statusRegistry.ts")
  }),
  "../../../components/ui/AppEmpty.vue":component("../../../components/ui/AppEmpty.vue",searchDeps),
  "../../../shared/ui-constitution/dateFormat":await import("../../frontend/src/shared/ui-constitution/dateFormat.ts"),
  "../../../components/ui/AppInput.vue":component("../../../components/ui/AppInput.vue",{
    "./fieldState":compile(read("../../../components/ui/fieldState.ts")),
    "./AppButton.vue":searchDeps["./AppButton.vue"]
  }),
  "../../../components/ui/AppNumberInput.vue":component("../../../components/ui/AppNumberInput.vue",{
    "./fieldState":compile(read("../../../components/ui/fieldState.ts"))
  }),
  "../../../components/ui/AppSearchTagInput.vue":component("../../../components/ui/AppSearchTagInput.vue",searchDeps),
  "../../../components/ui/AppSearchEmpty.vue":component("../../../components/ui/AppSearchEmpty.vue",searchDeps),
  "../../../components/ui/searchTerms.ts":searchDeps["./searchTerms"],
  "../../../components/actions/actionRegistry": registry,
  "../../../components/ActionBar.vue": component("../../../components/ActionBar.vue",{
    "./actions/actionRegistry": registry, "../modules/collaboration/collaboration":{collaborationKey:Symbol()},
    "./ui/ControlIcon.vue":component("../../../components/ui/ControlIcon.vue"),
    "./ui/AppButton.vue":component("../../../components/ui/AppButton.vue")
  }),
  "../../master-data/MasterDialog.vue":{}, "../../master-data/fitment/FitmentEditor.vue":{},
  "../../master-data/useReadChannel":compile(read("../../master-data/useReadChannel.ts")),
  "../../../components/ui/ControlIcon.vue":component("../../../components/ui/ControlIcon.vue"),
  "../../../components/FeedbackToast.vue":{props:["message"],setup:props=>()=>h("div",props.message)},
  "./salesApi":api,"./inquiryModel":inquiry,"../../../services/clientUuid":{clientUuid:()=>"request"},
  "../../../components/table/TableCore.vue":{props:["columns"],setup:props=>()=>h("div",props.columns.map(c=>c.title).join("|"))},
  "./SalesDialog.vue":component("SalesDialog.vue",{
    "../../../components/ui/AppDialog.vue":component("../../../components/ui/AppDialog.vue",{
      "../../modules/workspace/overlayStack":compile(read("../../workspace/overlayStack.ts"))}),
    "../../../components/FeedbackToast.vue":{render:()=>null}
  })
}
const pool = component("ProspectPoolDrawer.vue",dependencies)
const catalog = component("CatalogPage.vue",dependencies)
const workbench = component("InquiryWorkbenchPage.vue",{...dependencies,"./ProspectPoolDrawer.vue":pool})
const ui = Object.fromEntries(["AppButton","ControlIcon","PaginationBar","ModalClose"].map(name=>
  [name,component("../../../components/ui/"+name+".vue",{"../../modules/workspace/overlayStack":compile(read("../../workspace/overlayStack.ts"))})]))
async function render(view,...permissions) {
  rights.value=permissions
  try {
    const app=createSSRApp(view)
    for(const [name,component] of Object.entries(ui)) app.component(name,component)
    return await renderToString(app)
  } finally { rights.value=[] }
}
const packaging = { netKg:"1.2", grossKg:"1.5", unitsPerBox:"12", carton:"30×40×50", bag:"10×15", volume:"0.01" }
test("only material maintainers can submit packaging and every write carries the original version", async () => {
  assert.doesNotMatch(await render(catalog,"sales.catalog.read"),/目录价|维护/)
  assert.doesNotMatch(await render(catalog,"sales.catalog.read","master.data.manage"),/维护/)
  assert.match(await render(catalog,"sales.catalog.read","master.product.write"),/维护/)
  assert.match(await render(catalog,"sales.catalog.read","sales.catalogPrice.read"),/目录价/)
  assert.doesNotMatch(await render(catalog,"sales.catalog.read","sales.catalogPrice.manage"),/目录价/)
  assert.match(read("CatalogPage.vue"),/language\.value==="en"\?"Catalog":"产品目录"/)
  assert.match(read("CatalogPage.vue"),/expectedVersion:row.version/)
  assert.equal(read("CatalogPage.vue").match(/expectedVersion:row.profileVersion/g).length,2)
})

test("packaging compares all eight fractional digits even at the maximum integer width", () => {
  const {productMasterFields}=compile(read("../../master-data/product/fields.ts"),{
    "../fieldContract":compile(read("../../master-data/fieldContract.ts"))
  })
  for (const name of ["netWeight","grossWeight"])
    assert.equal(productMasterFields.find(field=>field.name===name).step,"0.00000001")
  const netKg = "9999999999.00000002"
  const grossKg = "9999999999.00000001"
  assert.match(model.packagingError({ ...packaging,netKg,grossKg }),/毛重/)
  assert.equal(model.packagingError({ ...packaging,netKg:grossKg,grossKg:netKg }),"")
  assert.equal(model.packagingError({ ...packaging,netKg:"01.20",grossKg:"1.2" }),"")
  assert.match(model.packagingError({ ...packaging,netKg:"1.000000001" }),/非负数/)
})

test("no guessed candidate or price, external images are warnings only, no cost or customer price leaks", async () => {
  const matched = { id:"1",status:"MATCHED",input:"OE",bld:"K81LA",shouldCost:"987.65",historyPrice:"543.21",
    available:"17",formalCustomerId:"F" }
  const conflict = { ...matched,id:"2",status:"CONFLICT",includedPrice:"66.77",
    warnings:["EXTERNAL_IMAGE_LINK"],candidates:[{ productId:"A",bld:"K81LA",name:"球头" }] }
  const html = await render(workbench,"sales.inquiry.use","master.customerMaterialPrice.read")
  assert.doesNotMatch(html,/目标核价|客户合同价|历史单价|下载图纸包/)
  const authorized = await render(workbench,"sales.inquiry.use","master.supplierMaterialPrice.read","quality.drawing.view")
  assert.match(authorized,/目标核价/)
  assert.match(authorized,/下载图纸包/)
  assert.doesNotMatch(authorized,/历史单价/)
  assert.match(inquiry.warning(["2:EXTERNAL_IMAGE_LINK"]),/外链图片/)
  assert.match(read("InquiryWorkbenchPage.vue"),/请选择候选物料/)
  assert.match(read("InquiryWorkbenchPage.vue"),/含税单价"[^>]*disabled/)
  assert.equal(inquiry.reference(conflict,{A:matched}),undefined)
})

test("prospect page gates owner and contact fields, no unsafe UUID calls", async () => {
  assert.doesNotMatch(await render(pool,"sales.inquiry.use"),/联系方式|快速建档|负责人/)
  const html=await render(pool,"sales.prospect.manage")
  assert.match(html,/联系方式/)
  assert.match(html,/快速建档/)
  assert.match(html,/负责人/)
  for (const file of readdirSync(root).filter(name => /\.(vue|ts)$/.test(name)))
    assert.doesNotMatch(read(file),/销售订单|sales[-_]?order|crypto\s*(?:\?\.|\.)\s*randomUUID/i)
})

test("exact decimal transport preserves strings, versions and monetary boundaries",()=>{
  const obj=api.parseSales('{"price":999999999999.123456,"v":42,"n":"1.500 kg","a":0.001200}')
  assert.deepEqual(obj,{price:"999999999999.123456",v:42,n:"1.500 kg",a:"0.001200"})
  assert.equal(api.decimal(obj.a),"0.0012")
  assert.equal(api.decimal("0.00000000"),"0")
  assert.equal(api.decimal("9999999999.00000002"),"9999999999.00000002")
  assert.doesNotThrow(()=>api.checkPrice(obj.price))
  for (const v of ["1e5","-1","1.1234567","1000000000000"]) assert.throws(()=>api.checkPrice(v))
})

test("UTF-8 request, 9.5 MiB combined multipart cutoff, raw header and hard ceiling",async()=>{
  const data={tempCustomerNote:"临时客户 · Málaga",mode:"USD",exchangeRate:"7.1"}
  const small=new File([new Uint8Array(9*1024*1024)],"book.xlsx")
  const form=api.requestBody(data,small).body
  assert.equal(form.get("file").size,small.size)
  assert.deepEqual(JSON.parse(await form.get("request").text()),data)
  const large=new File([small,new Uint8Array(512*1024)],"book.xlsx")
  const raw=api.requestBody(data,large)
  assert.equal(raw.body,large)
  assert.equal(raw.headers["Content-Type"],"application/octet-stream")
  const header=raw.headers["X-Inquiry-Request"]
  assert.match(header,/^[a-zA-Z0-9_-]+$/)
  assert.deepEqual(JSON.parse(Buffer.from(header,"base64url").toString()),data)
  assert.throws(()=>api.requestBody(data,{name:"a.xlsx",size:256*1024*1024+1}))
  assert.throws(()=>api.requestBody(data,{name:"a.xls",size:30}))
})

test("quote mode and customer changes remove stale tax notes, identity and rate",()=>{
  const party={customerType:"TEMP",id:"p",note:"临时",name:"x"}
  assert.deepEqual(api.terms(party,"TAX_EXCLUDED","7","内部"),{customerType:"TEMP",tempCustomerNote:"临时",mode:"TAX_EXCLUDED"})
  assert.throws(()=>api.terms(party,"USD","0.0000",""))
  assert.equal(api.terms(party,"USD","7.01","内部").publicTaxNote,undefined)
  assert.deepEqual(api.terms({...party,customerType:"PROSPECT"},"TAX_INCLUDED","7","备注"),
    {customerType:"PROSPECT",prospectId:"p",mode:"TAX_INCLUDED",publicTaxNote:"备注"})
  assert.throws(()=>api.terms({...party,customerType:"CUSTOMER",id:""},"UNPRICED","",""))
})

test("references are resolved by product id, selected rows only, gated by exact permissions",()=>{
  const refs={a:{code:"A"},b:{code:"B",customerContracts:[{price:"11.20"}]}}
  const line={status:"MATCHED",productId:"b",candidates:[{productId:"a"},{productId:"b"}]}
  assert.equal(inquiry.reference(line,refs),refs.b)
  assert.equal(inquiry.reference({...line,status:"DISABLED_BLOCKED"},refs),undefined)
  const keys=(p,formal=true)=>inquiry.inquiryColumns(k=>k===p,formal,"USD").map(c=>c.key)
  assert.ok(keys("master.customerMaterialPrice.read").includes("contract"))
  assert.ok(!keys("master.customerMaterialPrice.read",false).includes("history"))
  assert.ok(keys("master.supplierMaterialPrice.manage").includes("target"))
  assert.ok(!keys("sales.catalogPrice.read").includes("target"))
  assert.ok(!keys("sales.catalogPrice.manage").includes("catalog"))
})

test("receipt verification requires snapshot and explicit different-price confirmation",()=>{
  const p={rows:[{status:"MATCHED"}],previewToken:"token",differentPrices:true}
  assert.throws(()=>inquiry.verification(p,false))
  assert.deepEqual(inquiry.verification(p,true),{previewToken:"token",confirmDifferentPrices:true})
  for (const status of ["CONFLICT","DISABLED_BLOCKED"]) assert.throws(()=>inquiry.verification({...p,rows:[{status}]},true))
  assert.deepEqual(inquiry.overrides({3:{value:"0",productId:"A"},5:{value:"1.250001",productId:"B"}}),
    {includedPrices:{3:"0",5:"1.250001"},priceProducts:{3:"A",5:"B"}})
  const source=read("InquiryWorkbenchPage.vue")
  assert.ok(source.indexOf('"/check_preview"')>0 && source.indexOf('"/check_preview"')<source.indexOf('"/export-receipt"'))
})

test("V6 permissions group by sales object and stay individually assignable",async()=>{
  const {matrix,selectPermissions}=await import("../../frontend/src/shared/ui-constitution/permissionMatrixModel.ts")
  const permissions=["catalog.read","catalog.manage","catalogPrice.read","catalogPrice.manage","prospect.manage","inquiry.use"].map(k=>"sales."+k)
  const catalog=permissions.map(permissionCode=>({permissionCode,moduleName:"销售管理",permissionName:permissionCode}))
  assert.deepEqual(matrix(catalog,permissions)[0].rows.map(r=>r.label),["产品目录","标准目录价","潜在客户","询价处理"])
  for(const code of permissions)
    assert.deepEqual(selectPermissions(catalog,permissions,[],"toggle",{code}),[code])
  assert.deepEqual(selectPermissions(catalog,permissions.slice(0,2),[],"all"),permissions.slice(0,2))
})

test("production surfaces use TableCore and pass UI constitution including insecure HTTP",async()=>{
  const {checkConstitution}=await import("../ui-constitution-check.mjs")
  for(const file of readdirSync(root).filter(f=>/\.(vue|ts|css)$/.test(f))) {
    assert.deepEqual(checkConstitution("modules/sales/catalog-core/"+file,read(file)),[])
    if (/(Page|Drawer)\.vue$/.test(file)) assert.match(read(file),/<TableCore /)
  }
  assert.match(read("ProspectPoolDrawer.vue"),/return emit\("choose","CUSTOMER",result.customerId/)
  assert.match(read("InquiryWorkbenchPage.vue"),/requestId=clientUuid\(\)/)
  assert.match(read("salesApi.ts"),/X-Account-Set-Id/)
})

// Run the compiled script setup inside Vue's lifecycle with a minimal host.
const {createRenderer,ref,nextTick}=frontend("vue")
function mountSetup(file,deps,props={},emit=()=>{}) {
  const script=compileScript(parse(read(file),{filename:file}).descriptor,{id:file})
  const view=compile(script.content,{"./catalogModel":model,...deps}).default
  const renderer=createRenderer({createElement:()=>({}),insert(){},remove(){},parentNode(){},nextSibling(){}})
  let state
  const switching=ref(false)
  const app=renderer.createApp({setup(){
    state=view.setup(props,{expose(){},emit})
    return ()=>h("div")
  }})
  app.provide("workspaceSwitching",switching)
  app.mount({})
  return {state,switching,dispose:()=>app.unmount()}
}
test("transport checks account conflict first and rejects stale bodies, proxy HTML and disconnects",async t=>{
  const previous=session.accountSetId.value;session.accountSetId.value="T";t.after(()=>session.accountSetId.value=previous)
  let account="T",paused=false
  const abort=new AbortController()
  const x=api.transport("T",()=>account,abort.signal,()=>paused)
  const fetch=t.mock.method(globalThis,"fetch",async()=>new Response("conflict",{status:409,headers:{"X-Account-Conflict":"true"}}))
  await assert.rejects(x.api("sales/prospects"),/账套已切换/)
  fetch.mock.mockImplementation(async()=>Response.json({message:"自定义限流"},{status:429}))
  assert.match((await x.download("sales/catalog/export","产品目录","xlsx")).message,/导出或打印任务繁忙/)
  for (const body of ["<html>proxy</html>",""]) {
    fetch.mock.mockImplementation(async()=>new Response(body,{status:429}))
    assert.match((await x.download("sales/catalog/export","产品目录","xlsx")).message,/导出或打印任务繁忙，请稍后再试/)
  }
  fetch.mock.mockImplementation(async()=>Response.json({message:"限流"},{status:409,headers:{"X-Account-Conflict":"true"}}))
  assert.match((await x.download("sales/catalog/export","产品目录","xlsx")).message,/当前账套或单据状态已变更/)
  for(const [status,pattern] of [[413,/过大/],[403,/权限/]]) {
    fetch.mock.mockImplementation(async()=>new Response("<html/>",{status}))
    await assert.rejects(x.api("sales/prospects"),pattern)
  }
  let refreshed=0
  outputWindow.addEventListener("partner-permission-refresh",()=>refreshed++,{once:true})
  await assert.rejects(x.api("sales/inquiries/check_preview",{}),/权限/)
  assert.equal(refreshed,1)
  fetch.mock.mockImplementation(async()=>{throw new TypeError("offline")})
  await assert.rejects(x.api("path"),/网络/)
  paused=true
  await assert.rejects(x.api("path"),/正在切换/)
  paused=false
  fetch.mock.mockImplementation(async()=>({ok:true,text:async()=>{account="B";return "{}"}}))
  await assert.rejects(x.api("path"),/账套/)
  account="T"
  fetch.mock.mockImplementation(async()=>({ok:true,blob:async()=>{abort.abort();return new Blob()}}))
  assert.equal((await x.download("path","产品目录","xlsx")).message,"")
})

test("downloads keep URLs for 60 seconds across tenant switch and unmount",async t=>{
  t.mock.timers.enable({apis:["setTimeout"]})
  const revoked=[]
  t.mock.method(URL,"revokeObjectURL",url=>revoked.push(url))
  t.mock.method(globalThis,"fetch",async()=>new Response("file"))
  const links=[]
  const renderer=createRenderer({createElement:()=>({}),insert(){},remove(){},parentNode(){},nextSibling(){}})
  let sales
  const app=renderer.createApp({setup(){sales=api.useSales(); return ()=>h("div")}})
  const original=globalThis.document
  globalThis.document={createElement:()=>({remove(){},click(){links.push(this.href)}})}
  const tenant=session.accountSetId.value
  try {
    app.mount({})
    await sales.download("path","test","xlsx")
    await sales.requestsFor(new AbortController().signal).download("path","test2","xlsx")
    session.accountSetId.value="other"
    assert.equal(links.length,2)
    assert.deepEqual(revoked,[])
    session.accountSetId.value=tenant
    await sales.download("path","test3","xlsx")
  } finally {
    app.unmount()
    session.accountSetId.value=tenant
    if (original===undefined) delete globalThis.document
    else globalThis.document=original
  }
  assert.equal(links.length,3)
  assert.equal(revoked.length,0)
  t.mock.timers.tick(60000)
  assert.deepEqual(revoked,links)
})

test("export switches remove hidden columns and restore the group on explicit opt-in",async t=>{
  t.mock.method(globalThis,"fetch",async()=>Response.json([]))
  const changes=[]
  const view=mountSetup("ExportTemplatePage.vue",dependencies,{active:true},(...event)=>changes.push(event))
  try {
    const s=view.state
    s.edit({columns:["price","name","box","packQty"],name:"Test",language:"zh",heading:"BLD",logo:"",
      enabled:true,includePrice:false,includePackaging:false})
    assert.deepEqual([...s.draft.value.columns],["name"])
    for (const group of ["includePrice","includePackaging"]) {
      s.draft.value[group]=true
      s.toggle(group)
      assert.ok(s.selected.value.length>1)
      s.draft.value[group]=false
      assert.deepEqual(s.selected.value,["name"])
      s.toggle(group)
      assert.deepEqual([...s.draft.value.columns],["name"])
    }
    assert.ok(changes.some(([key,value])=>key==="dirty"&&value))
    s.draft.value=undefined
    assert.deepEqual(changes.at(-1),["dirty",false])
    s.edit()
    s.draft.value.primary=true
    assert.equal(s.savedDefault.value,false)
  } finally {view.dispose()}
  assert.deepEqual(changes.slice(-2),[["dirty",false],["writing",false]])
})

test("SalesDialog defers Escape while busy and releases its modal layer after close",async()=>{
  assertSharedDialog(read("SalesDialog.vue"))
  const page=read("InquiryWorkbenchPage.vue")
  assert.match(page,/:busy="busy \|\| poolBusy"/)
  assert.ok(page.includes(':disabled="busy || poolBusy" @click="dismiss">关闭'))
  const parent=mountSetup("InquiryWorkbenchPage.vue",{...dependencies,"./ProspectPoolDrawer.vue":pool})
  parent.state.dialog.value="潜在客户池"
  parent.state.poolBusy.value=true
  parent.state.choose("PROSPECT","one","客户")
  assert.equal(parent.state.dialog.value,undefined)
  parent.dispose()
})

test("button color pairs remain AA for enabled, hover, focus and disabled",()=>{
  const css=read("sales.css"),vars=read("../../../shared/ui-constitution/constitution.css")
  const color=name=>vars.match(new RegExp("--uc-"+name+": (#[0-9a-f]{6});"))[1]
  function luminance(hex) {
    const [r,g,b]=hex.slice(1).match(/../g).map(x=>parseInt(x,16)/255).map(x=>x<=0.04045?x/12.92:((x+.055)/1.055)**2.4)
    return .2126*r+.7152*g+.0722*b
  }
  for (const kind of ["primary","create"]) {
    const rule=vars.split('.uc-btn[data-kind="'+kind+'"]:enabled {')[1].split("}")[0]
    assert.ok(rule.includes("background: var(--uc-"+kind+")"))
    assert.ok(rule.includes(kind==="primary"?"color: white":"color: var(--uc-create-text)"))
    if (kind==="create") {
      assert.ok(vars.includes("--uc-create: var(--uc-primary);"))
      assert.ok(vars.includes("--uc-create-text: #fff;"))
    }
    const [a,b]=[luminance(color("primary")),luminance("#ffffff")].sort((a,b)=>a-b)
    assert.ok((b+.05)/(a+.05)>=4.5)
  }
  assert.doesNotMatch(css,/border-style:\s*dashed|:is\([^)]*:disabled\)/)
  const disabled=css.split("button.uc-btn:disabled {")[1].split("}")[0]
  assert.equal(color("disabled-bg"),"#eff2f6")
  assert.equal(color("disabled-text"),"#4b5c70")
  assert.equal(color("disabled-border"),"#dce4ee")
  for(const rule of ["background:var(--uc-disabled-bg)","color:var(--uc-disabled-text)","border:1px solid var(--uc-disabled-border)","cursor:not-allowed"])
    assert.ok(disabled.includes(rule),rule)
  assert.ok((luminance(color("disabled-bg"))+.05)/(luminance(color("disabled-text"))+.05)>=4.5)
  assert.match(read("../../../styles/workspace.css"),/button:not\([^\n]*\[data-kind="primary"\], \[data-kind="create"\]\):hover/)
})

test("workbench lists sheets before parsing a cover and binds manual prices to the selected product",async t=>{
  const replies=[]
  t.mock.method(globalThis,"fetch",async(url,init)=>{
    const meta=JSON.parse(await init.body.get("request").text())
    if (url.endsWith("/preview?sheetsOnly=true")) return Response.json({sheets:["封面","数据"]})
    if (meta.sheet!=="数据") throw new Error("封面 A1 过长")
    replies.push(meta)
    return Response.json({sheets:["封面","数据"],sheet:meta.sheet||"封面",rows:meta.sheet?[{input:{row:1,warnings:[]},productId:"A",status:"MATCHED"}]:[],column:1})
  })
  const view=mountSetup("InquiryWorkbenchPage.vue",{...dependencies,"./ProspectPoolDrawer.vue":pool})
  const w=view.state
  w.source.value="file"
  await w.selectFile(new File(["book"],"test.xlsx"))
  assert.deepEqual(w.sheets.value,["封面","数据"])
  assert.equal(w.sheet.value,"封面")
  assert.equal(replies.length,0)
  w.sheet.value="数据"
  await w.preview()
  w.revise(w.rows.value[0],"0.00125")
  await w.preview()
  assert.deepEqual(replies.at(-1).priceProducts,{"1":"A"})
  assert.deepEqual(replies.at(-1).includedPrices,{"1":"0.00125"})
  w.match(w.rows.value[0],"B")
  assert.deepEqual(w.prices.value,{})
  view.dispose()
})

test("assessment marks actual edited number and lets remaining numbers be selected",async t=>{
  let body
  t.mock.method(globalThis,"fetch",async(_,init)=>{body=JSON.parse(init.body);return Response.json({})})
  const view=mountSetup("InquiryWorkbenchPage.vue",{...dependencies,"./ProspectPoolDrawer.vue":pool})
  const w=view.state
  w.current.value={input:{number:"matched / A / B；C"},unmatchedNumbers:["A","B","C"]}
  w.number.value="B"
  w.dialog.value="新品评估"
  w.choices.value=[{id:"one",name:"工程"}]
  w.selected.value="one"
  await w.confirmChoice()
  assert.deepEqual(model.numbers("123.0/1230/123/123.00/BRAND：1230"),["123.0","1230"])
  assert.deepEqual(model.numbers("3520.00/3520/А-12/A12"),["3520.00","3520","А-12"])
  assert.equal(model.numberKey("PSA：3520 ． 00"),"3520.00")
  assert.equal(model.numberKey("3520.a1"),"3520.A1")
  assert.deepEqual(model.numbers("3520.00/352000/3520.A1/3520A1/3521．A1/3521A1/3521.A1"),
    ["3520.00","352000","3520.A1","3520A1","3521．A1","3521A1"])
  assert.equal(body.number,"B")
  assert.deepEqual(w.pendingNumbers(w.current.value).filter(n=>!w.issued.has(model.numberKey(n))),["A","C"])
  w.choose("CUSTOMER","one","甲")
  assert.equal(w.issued.size,0)
  w.issued.add("B")
  w.choose("CUSTOMER","two","乙")
  assert.equal(w.issued.size,0)
  w.text.value="B"
  w.issued.add("B")
  w.text.value=""
  assert.equal(w.issued.size,0)
  w.source.value="file"
  w.file.value=new File(["first"],"book.xlsx")
  w.issued.add("B")
  w.file.value=new File(["next"],"book.xlsx")
  assert.equal(w.issued.size,0)
  w.sheet.value="表一"
  w.column.value=1
  w.issued.add("B")
  w.sheet.value="表二"
  assert.equal(w.issued.size,0)
  w.issued.add("B")
  w.column.value=2
  assert.equal(w.issued.size,0)
  view.dispose()
})

test("workbench draft survives cancelled switching and tab close requests confirmation",async()=>{
  const tabs=compile(read("../../../stores/tabs.ts")).useTabStore()
  tabs.openTab({id:"sales-inquiries",kind:"panel",title:"询价"})
  const view=mountSetup("InquiryWorkbenchPage.vue",{...dependencies,"./ProspectPoolDrawer.vue":pool},{},
    (event,value)=>{if(event==="dirty")tabs.activeTab.value.dirty=value})
  const w=view.state
  w.source.value="file"
  const original=new File(["file"],"book.xlsx")
  w.file.value=original
  w.selections.value[3]="A"
  w.revise({input:{row:3},productId:"A"},"3.2")
  view.switching.value=true
  assert.equal(w.busy.value,true)
  view.switching.value=false
  assert.equal(w.file.value,original)
  assert.equal(w.selections.value[3],"A")
  assert.equal(w.prices.value[3].value,"3.2")
  tabs.requestClose("sales-inquiries")
  assert.equal(tabs.pendingCloseTab.value.id,"sales-inquiries")
  tabs.cancelClose()
  assert.match(read("../../../app/App.vue"),/entry.id==='sales-inquiries' \|\| !accountSetSwitching/)
  view.dispose()
})

test("catalog template lookup cannot replace an editor or reopen a departed tab",async t=>{
  rights.value=["sales.catalog.read","sales.catalog.manage"]
  const props=frontend("vue").reactive({active:true,inCatalog:true,account:"tenant"})
  let finish,signal
  t.mock.method(globalThis,"fetch",async (url,options)=>{
    if (!url.includes("/templates")) return Response.json([])
    signal=options.signal
    return new Promise(resolve=>{finish=()=>resolve(Response.json([{id:"test",language:"zh",primary:true}]))})
  })
  const view=mountSetup("CatalogPage.vue",dependencies,props)
  const w=view.state
  try {
    await new Promise(resolve=>setImmediate(resolve))
    let pending=w.chooseTemplate()
    w.open("profile",{productId:"a"})
    w.draft.value.itemNameEn="Unsent"
    assert.ok(signal.aborted)
    finish()
    await pending
    assert.equal(w.edit.value,"profile")
    assert.equal(w.draft.value.itemNameEn,"Unsent")
    w.closeDialog()
    pending=w.chooseTemplate()
    props.active=false
    assert.ok(signal.aborted)
    finish()
    await pending
    assert.equal(w.edit.value,undefined)
    props.active=true
    pending=w.chooseTemplate()
    w.openFitment({productId:"a"})
    assert.ok(signal.aborted)
    finish()
    await pending
    assert.equal(w.fitment.value.productId,"a")
    assert.equal(w.edit.value,undefined)
    w.fitment.value=undefined
    pending=w.chooseTemplate()
    rights.value=[]
    finish()
    await pending
    assert.equal(w.edit.value,undefined)
  } finally {view.dispose();rights.value=[]}
})

test("catalog writes retain uncertain request ids, and English layouts suppress untranslated data",()=>{
  const request=api.writeRequest()
  const id=request.body({version:1}).requestId
  assert.equal(request.body({version:1}).requestId,id)
  assert.notEqual(request.body({version:2}).requestId,id)
  request.done()
  const next=request.body({version:1}).requestId
  request.done()
  assert.notEqual(request.body({version:1}).requestId,next)
  for(const value of ["BLD 中文目录","外箱 30×40","黑色",null]) assert.equal(api.englishText(value),"")
  assert.equal(api.englishText("300×400 mm"),"300×400 mm")
})

test("目录和询价按快照判定编辑，撤销输入恢复未修改，关闭动作使用共用守卫",async t=>{
  t.mock.method(globalThis,"fetch",async()=>Response.json([]))
  const page=mountSetup("CatalogPage.vue",dependencies,{active:true,inCatalog:true,account:"tenant"})
  const inquiry=mountSetup("InquiryWorkbenchPage.vue",{...dependencies,"./ProspectPoolDrawer.vue":pool})
  t.after(()=>{page.dispose();inquiry.dispose()})
  const s=page.state
  for(const [kind,field,name] of [["profile",s.draft,"itemNameEn"],["packaging",s.pack,"carton"],["price",s.amount]]){
    s.open(kind,{productId:"a"})
    assert.equal(s.editDirty.value,false)
    const original=name?field.value[name]:field.value
    const set=value=>name?field.value[name]=value:field.value=value
    set("42")
    assert.equal(s.editDirty.value,true)
    set(original)
    assert.equal(s.editDirty.value,false)
  }
  const w=inquiry.state
  w.pick("新品评估",{unmatchedNumbers:["123"]})
  assert.equal(w.choiceDirty.value,false)
  w.remark.value="需核对"
  assert.equal(w.choiceDirty.value,true)
  w.remark.value=""
  assert.equal(w.choiceDirty.value,false)
  assert.match(read("SalesDialog.vue"),/#actions="\{ close \}"><slot name="actions" :close="close"/)
  assert.match(read("CatalogPage.vue"),/:dirty="editDirty"[^]*#actions="\{ close \}"[^]*@click="close"/)
  assert.match(read("InquiryWorkbenchPage.vue"),/:dirty="choiceDirty"[^]*#actions="\{ close: dismiss \}"[^]*@click="dismiss"/)
})

test("产品目录保留启用物料自由文本，仅停用行用系统标签",t=>{
  t.mock.method(globalThis,"fetch",async()=>Response.json([]))
  const page=mountSetup("CatalogPage.vue",dependencies,{active:true,inCatalog:true,account:"tenant"})
  t.after(()=>page.dispose())
  const s=page.state
  const values=["OEM","A/B","DRAFT","2026","自".repeat(80)]
  s.items.value=[...values.map(productState=>({enabled:true,productState})),{enabled:false,productState:"OEM"}]
  assert.deepEqual([...s.rows.value.map(r=>r.state)],[...values,"已停用"])
  assert.match(read("CatalogPage.vue"),/<StatusBadge v-else-if="key==='state' && !english && !row.enabled"[^>]+status="DISABLED"/)
  assert.match(read("CatalogPage.vue"),/<span v-else>{{ row\[key\] \|\| '—' }}<\/span>/)
})
