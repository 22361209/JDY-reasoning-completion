import test from "node:test"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { checkForms, formInventory } from "../form-contract.mjs"
import { onlyRemovals } from "../search-contract.mjs"
import { accountInstant } from "../../frontend/src/components/ui/accountDateTime.ts"

const cwd=new URL("../../",import.meta.url)
const path="config/form-control-baseline.json"
const git=(...args)=>execFileSync("git",args,{cwd,encoding:"utf8"})
const initial="262115e498516433e707d8b0cd3ac611851116e167a5824ea9d67a5859d3ec7c"

function ratchet(snapshot,parents) {
  if (!parents.length) assert.equal(createHash("sha256").update(snapshot).digest("hex"),initial,"表单存量起点被改写")
  const current=JSON.parse(snapshot)
  for (const parent of parents) assert.ok(parent && onlyRemovals(current,parent),"禁止新增、替换或恢复裸表单控件")
  return current
}

test("全站表单控件只减不增，逐个核验 Git 历史及合并双亲",()=>{
  const {errors,baseline}=formInventory()
  assert.deepEqual(errors,[])
  assert.equal(git("rev-parse","--is-shallow-repository").trim(),"false","请完整检出，fetch-depth: 0")
  const history=git("rev-list","--full-history","--simplify-merges","--reverse","--topo-order","--parents","HEAD","--",path)
  const states=new Map()
  for (const line of history.trim().split("\n").filter(Boolean)) {
    const [id,...parents]=line.split(" ")
    states.set(id,ratchet(git("show",id+":"+path),parents.map(key=>states.get(key))))
  }
  const previous=states.size?[JSON.parse(git("show","HEAD:"+path))]:[]
  assert.deepEqual(baseline,ratchet(readFileSync(new URL(path,cwd),"utf8"),previous))
})

const hits=(text,file="modules/new/Page.vue")=>checkForms(file,text).map(hit=>hit.rule)
test("CSS 只读伪类与 Vue 只读绑定分开检查",()=>{
  assert.deepEqual(hits("<style scoped>.x:readonly{}</style>"),["invalid-readonly-pseudo"])
  assert.deepEqual(hits("input:readonly:hover {}","styles/a.css"),["invalid-readonly-pseudo"])
  assert.deepEqual(hits('<AppInput :readonly="a"/><style>/* :readonly */input:read-only{}</style>'),[])
})
test("禁用原生日期及月份，支持换行、单引号和静态绑定",()=>{
  for (const type of ["date","datetime-local","month","week","time"]) {
    assert.ok(hits("<input\n type = '"+type+"'>").includes("native-date-input"))
    assert.ok(hits('<input :type="\''+type+'\'" />').includes("native-date-input"))
  }
  assert.deepEqual(hits('<AppDateInput mode="datetime"/>'),[])
})
test("引用编码、ID、单号禁止自由手填，已有组件也没有例外",()=>{
  for(const name of ["warehouse","supplier","customer","workshop","department","employee","category","unit",
    "product","material","childBom","sourceBill"]) for(const suffix of ["Code","Id","No"])
    assert.ok(hits('<input :disabled="x > 1" v-model.trim="row.'+name+suffix+'">',"components/X.vue").includes("free-text-reference-field"))
  assert.ok(hits("<input v-model='line.targetWarehouseCode'>").includes("free-text-reference-field"))
  assert.deepEqual(hits('<AppReferenceInput v-model="line.warehouseCode" />'),[])
  assert.deepEqual(hits('<input v-model="line.productName">'),["raw-form-control"])
})
test("模板结构区分可写引用、只读快照、动态日期和客户料号",()=>{
  const rule="free-text-reference-field"
  for(const source of [
    '<input :value="row.supplierCode" @input.stop="update">',
    '<input v-bind:value="row.defaultWorkshop" v-on:change="update">',
    '<input v-model="form.lines[index][field.name]">','<input v-model="draft[dynamicKey]">',
    '<input v-model="row[field.name]">', '<input v-model="row[key]" placeholder="物料编码">',
    '<input v-model="form.lines[i][key]">','<input :value="form.lines[i][key]" @input="write">',
    '<input v-model="row[\'supplierId\']">','<input :readonly="false" v-model="x.productCode">',
    '<input :value="display" @input="row.sourceBillNo = $event.target.value">'
  ]) assert.ok(hits(source).includes(rule),source)
  for(const source of ['<input v-model="row[key]">','<input :value="row[key]" @input="editText">',
    '<input v-model="form.lines[i].remark">','<input :value="row.productCode">','<input disabled v-model="row.customerCode">',
    '<input :value="row.productCode" :readonly="true" @input="edit">',
    '<input :value="!row.productCode ? \'\' : row.qty" @input="changeQty">'])
    assert.ok(!hits(source).includes(rule),source)
  const kit='<input v-model.trim="kit.customerCode">'
  assert.deepEqual(hits(kit,"modules/sales/kit-core/KitRecipe.vue"),["raw-form-control"])
  assert.ok(hits(kit).includes(rule))
  assert.deepEqual(hits('<script>const demo="<input type=date>"</script><template><AppInput/></template>'),[])
  for(const type of ["field.type","condition ? 'week' : 'text'","'time'","typeFor(field)"])
    assert.ok(hits('<input :type="'+type+'">').includes("native-date-input"))
  assert.deepEqual(hits('<input :type="visible ? \'text\' : \'password\'">'),["raw-form-control"])
})
test("原生数字与所有裸控件分别登记，忽略注释",()=>{
  assert.deepEqual(hits('<input type="number">'),["native-number-input","raw-form-control"])
  assert.deepEqual(hits("<textarea/><select/><input>"),Array(3).fill("raw-form-control"))
  assert.deepEqual(hits('<input type="hidden"><input type="checkbox"><input type="radio"><input type="file"><!-- <input> -->'),Array(4).fill('raw-form-control'))
  assert.deepEqual(hits('<AppNumberInput/><AppSelect/><AppTextarea/>'),[])
  const before={a:["x","y"]}, reduced={a:["x"]}
  assert.deepEqual(ratchet(JSON.stringify(reduced),[before]),reduced)
  for(const next of [before,{a:["x","x"]},{b:["x"]},{a:["z"]}])
    assert.throws(()=>ratchet(JSON.stringify(next),[before,reduced]))
  assert.throws(()=>ratchet("{}",[]))
})
test("账套日期时间与浏览器时区独立，歧义、跳时和错日需重选",()=>{
  assert.equal(new Date(accountInstant("2027-01-01T00:30","Asia/Shanghai")).toISOString(),"2026-12-31T16:30:00.000Z")
  for(const value of ["2026-02-29T12:00","2026-11-01T01:30","2026-03-08T02:30","2026-12-31T24:00"])
    assert.ok(Number.isNaN(accountInstant(value,"America/New_York")))
})
