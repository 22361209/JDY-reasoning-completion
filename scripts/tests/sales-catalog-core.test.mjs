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
const dialog = component("ProspectQuickDialog.vue")
const catalog = component("ProductCatalogView.vue")
const workbench = component("InquiryWorkbench.vue",{ "./ProspectQuickDialog.vue":dialog })
const render = (view, props) => renderToString(createSSRApp(view,props))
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
  const props = { products,saveMaterialPackaging:save }
  const hidden = await render(catalog,props)
  assert.doesNotMatch(hidden,/修改包装|811\.32/)
  assert.match(await render(catalog,{ ...props,canEditMaterial:true }),/修改包装/)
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
  const props = { rows:[matched,conflict],customers:[],prospects:[],canViewHistoryPrice:true }
  const html = await render(workbench,props)
  assert.match(html,/<mark>外链图片/)
  assert.match(html,/请选择候选物料/)
  assert.match(html,/含税单价"[^>]*disabled/)
  assert.doesNotMatch(html,/目标核价|987\.65|543\.21|66\.77|下载图纸包/)
  const authorized = await render(workbench,{ ...props,canViewShouldCost:true,canDownloadDrawing:true })
  assert.equal(authorized.match(/987\.65/g)?.length,1)
  assert.match(authorized,/下载图纸包/)
  assert.doesNotMatch(authorized,/543\.21/)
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
  const html = await render(dialog,{ existing:[],create:async () => ({ id:"P" }) })
  assert.equal(html.match(/<input/g)?.length,4)
  for (const file of readdirSync(root).filter(name => /\.(vue|ts)$/.test(name)))
    assert.doesNotMatch(read(file),/销售订单|sales[-_]?order|crypto\s*(?:\?\.|\.)\s*randomUUID/i)
})
