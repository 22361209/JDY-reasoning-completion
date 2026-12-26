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
  Function("module","exports","require",code)(module,module.exports,key => deps[key] ?? frontend(key))
  return module.exports
}
const model = compile(read("catalogModel.ts"))
function component(file, deps = {}) {
  const { descriptor, errors } = parse(read(file),{ filename:file })
  assert.deepEqual(errors,[])
  const script = compileScript(descriptor,{ id:file, inlineTemplate:true })
  return compile(script.content, { "./catalogModel":model,...deps }).default
}
const { h } = frontend("vue")
const session = {accountSetId:{value:"tenant"},hasPermission:k=>rights.includes(k)}
let rights = []
const api = compile(read("salesApi.ts"),{
  "../../../stores/session":{useSessionStore:()=>session},
  "../../../shared/ui-constitution/numberFormat":await import("../../frontend/src/shared/ui-constitution/numberFormat.ts")
})
const inquiry = compile(read("inquiryModel.ts"),{"./salesApi":api})
const dependencies = {
  "./salesApi":api,"./inquiryModel":inquiry,"../../../services/clientUuid":{clientUuid:()=>"request"},
  "../../../components/table/TableCore.vue":{props:["columns"],setup:props=>()=>h("div",props.columns.map(c=>c.title).join("|"))},
  "./SalesDialog.vue":component("SalesDialog.vue")
}
const pool = component("ProspectPoolDrawer.vue",dependencies)
const catalog = component("CatalogPage.vue",dependencies)
const workbench = component("InquiryWorkbenchPage.vue",{...dependencies,"./ProspectPoolDrawer.vue":pool})
async function render(view,...permissions) {
  rights=permissions
  try { return await renderToString(createSSRApp(view)) } finally { rights=[] }
}
const packaging = { netKg:"1.2", grossKg:"1.5", unitsPerBox:"12", carton:"30×40×50", bag:"10×15", volume:"0.01" }
const pair = (zh,en=zh) => ({ zh,en })
function product(bld,brand,name,status) {
  return { bld,productId:"id-"+bld,version:3,brand:pair(brand),name:pair(name),status:pair(status),
    oeNo1:"ABC 045",oeNo2:"RK44",models:pair("轿车","Sedan"),packaging,includedPrice:"811.32" }
}
const products = [product("K81LA","甲","球头","新品"),product("K81LB","乙","球头","新品"),
  product("K81RA","甲","拉杆","新品"),product("K92","甲","球头","在产")]

test("each facet omits only its own selection, search terms intersect and languages share identity", () => {
  const selected = { brand:["甲"],name:["球头"],status:["新品"] }
  const result = model.filterCatalog(products,"","",selected,"zh")
  assert.deepEqual(result.rows,[products[0]])
  assert.equal(result.counts.brand.get("乙"),1)
  assert.equal(result.counts.name.get("拉杆"),1)
  assert.equal(result.counts.status.get("在产"),1)
  selected.brand.push("乙")
  assert.equal(model.filterCatalog(products,"ABC-045","sedan",selected,"en").rows.length,2)
  assert.equal(model.filterCatalog(products,"K81LB","拉杆",selected,"zh").rows.length,0)
  assert.equal(model.filterCatalog([{ ...products[0],visible:{en:false} }],"","",selected,"en").rows.length,0)
  assert.deepEqual(model.related(products,"K81LA"),{ opposite:[products[2]],variants:[products[1]] })
  assert.deepEqual(model.numbers("AB 123;AB-123/007\n007"),["AB 123","007"])
})

test("only material maintainers can submit packaging and every write carries the original version", async () => {
  const calls = []
  const save = async (...args) => calls.push(args)
  assert.doesNotMatch(await render(catalog,"sales.catalog.read"),/目录价|维护/)
  assert.match(await render(catalog,"sales.catalog.read","master.data.manage"),/维护/)
  assert.match(await render(catalog,"sales.catalog.read","sales.catalogPrice.read"),/目录价/)
  assert.doesNotMatch(await render(catalog,"sales.catalog.read","sales.catalogPrice.manage"),/目录价/)
  assert.match(read("CatalogPage.vue"),/expectedVersion:row.version/)
  assert.equal(read("CatalogPage.vue").match(/expectedVersion:row.profileVersion/g).length,2)
  await assert.rejects(model.savePackaging(false,save,products[0],packaging),/权限/)
  await assert.rejects(model.savePackaging(true,save,products[0],{ ...packaging,grossKg:"1" }),/毛重/)
  assert.deepEqual(calls,[])
  await model.savePackaging(true,save,products[0],packaging)
  assert.deepEqual(calls,[["id-K81LA",3,packaging]])
  assert.notEqual(calls[0][2],packaging)
})

test("packaging compares all eight fractional digits even at the maximum integer width", () => {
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
  for (const status of ["UNMATCHED","CONFLICT","DISABLED_BLOCKED"])
    assert.equal(model.priceChange({ ...matched,status },"11.22"),null)
  assert.equal(model.priceChange(matched,"1.123"),null)
  assert.deepEqual(model.priceChange(matched,"11.22"),{ rowId:"1",includedPrice:"11.22" })
})

test("prospect validates four trimmed fields and duplicate names, no coupled actions or unsafe UUID calls", async () => {
  const fields = { name:"ABC",region:"CN",contact:"sales",owner:"Lin" }
  assert.equal(model.prospectError(fields,[]),"")
  assert.match(model.prospectError(fields,[{ name:" Ａbc " }]),/已存在/)
  for (const key of Object.keys(fields)) assert.ok(model.prospectError({ ...fields,[key]:" " },[]))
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

test("UTF-8 request, 10 MiB multipart cutoff, raw header and hard ceiling",async()=>{
  const data={tempCustomerNote:"临时客户 · Málaga",mode:"USD",exchangeRate:"7.1"}
  const small=new File([new Uint8Array(10*1024*1024)],"book.xlsx")
  const form=api.requestBody(data,small).body
  assert.equal(form.get("file").size,small.size)
  assert.deepEqual(JSON.parse(await form.get("request").text()),data)
  const large=new File([small,"x"],"book.xlsx")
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
  assert.deepEqual(inquiry.overrides({1:"",3:"0",5:"1.250001"}),{3:"0",5:"1.250001"})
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
    assert.deepEqual(checkConstitution(file,read(file)),[])
    if (/(Page|Drawer)\.vue$/.test(file)) assert.match(read(file),/<TableCore /)
  }
  assert.match(read("ProspectPoolDrawer.vue"),/return emit\("choose","CUSTOMER",result.customerId/)
  assert.match(read("InquiryWorkbenchPage.vue"),/requestId=clientUuid\(\)/)
  assert.match(read("salesApi.ts"),/X-Account-Set-Id/)
})
