import test from "node:test"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { readFileSync, readdirSync } from "node:fs"
import { root, inputs, obsolete, scan, onlyRemovals } from "../search-contract.mjs"
import { parseTradeListJson } from "../../frontend/src/services/tradeJson.ts"
import { stripTypeScriptTypes } from "node:module"
import { addTerm, presetSearch, searchParams, matchesTerms, searchKey } from "../../frontend/src/components/ui/searchTerms.ts"

test("全站搜索框例外只减不增，禁止空格拆词提示", () => {
  const path = "config/search-inline-baseline.json"
  const cwd = new URL("../../", import.meta.url)
  const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim()
  const { manual, stale } = scan()
  assert.deepEqual(stale, [])
  const baseline = readFileSync(new URL(path, cwd), "utf8").trim()
  assert.deepEqual(manual, JSON.parse(baseline))
  assert.equal(git("rev-parse","--is-shallow-repository"),"false","搜索例外校验需要完整历史")
  const history = git("rev-list","--full-history","--simplify-merges","--reverse","--topo-order","--parents","HEAD","--",path)
  const snapshots = new Map()
  const verify = (text,parents) => {
    if (!parents.length) assert.equal(createHash("sha256").update(text + "\n").digest("hex"),
      "89ed8bcb345de38050a12dc54dabab3660cc8d724e82e26963f5e7faaabf482d")
    const current = JSON.parse(text)
    for (const parent of parents) assert.ok(parent && onlyRemovals(current,parent), "禁止追加、替换、恢复已清理的手写搜索框")
    return current
  }
  for (const line of history.split("\n").filter(Boolean)) {
    const [id,...parents] = line.split(" ")
    snapshots.set(id,verify(git("show",id+":"+path),parents.map(key=>snapshots.get(key))))
  }
  verify(baseline, history ? [JSON.parse(git("show","HEAD:"+path))] : [])
})

test("手写搜索正反例，专用控件不能借同文件豁免", () => {
  for (const tag of [
    '<input v-model="filter">','<AppInput v-model.trim="sourceFilterText">','<input class="ticket-filter">',
    '<AppInput :modelValue="form.keyword"/>','<input @keyup.enter="doSearch()">',
    '<input type="search">','<input v-model.trim="filter.keyword">','<AppInput v-model="q" />',
    '<input :placeholder="搜索提示" />','<input @keydown.enter="query()" />',
    '<input aria-label="查找物料"/>','<app-input v-model="customerSearch" />'
  ]) assert.equal(inputs(tag).length,1,tag)
  for (const tag of ['<input v-model="form.name" placeholder="查询方案名称">','<input aria-label="查询预设名称">',
    '<input v-model="query.operator" placeholder="操作人" @keydown.enter="submitQuery">','<input placeholder="例如仓库查询助手">',
    '<input type="checkbox" v-model="query">','<AppSearchTagInput v-model="keyword" />',
    '<input type="text" name="amount">','<!-- <input type="search"> -->'])
    assert.deepEqual(inputs(tag),[],tag)
  assert.equal(inputs('<input type="search"><input v-model="q">').length,2)
  for (const label of ["空格分隔多条件","多个关键词用空格隔开","空白 分开"]) assert.ok(obsolete.test(label))
  for (const next of [{ b:["x"] },{ a:["x","x"] },{ a:["y"] }]) assert.ok(!onlyRemovals(next,{a:["x"]}))
  assert.ok(onlyRemovals({ a:["x"] },{ a:["y","x"] }))
})

test("列表、报表、目录、选单、F7 与工作台共用标签和空态", () => {
  const files = readdirSync(root,{ recursive:true })
  const source = name => readFileSync(new URL(files.find(f => f.endsWith("/" + name + ".vue")),root),"utf8")
  for (const name of ["ListQueryBar","ReportQueryPage","CatalogPage","SourceSelectorDialog","UnifiedSourcePickerModal",
    "TransitDesk","MobileRouting","DualTrackMaterialPicker","WeldingDesk","KitDesk","CostCenter","ShipmentPhotoPage","ExportDocPage","QualityWorkbench"]) {
    assert.match(source(name), /<AppSearchTagInput\b/,name)
    assert.match(source(name === "ListQueryBar" ? "DataListPage" : name), /<AppSearchEmpty\b/,name)
  }
  assert.match(source("DataListPage"), /parseResponse: .*\? parseTradeListJson : undefined/)
  assert.match(source("DataListPage"), /:has-expanded-filters="isOperationLogList"/)
})

test("完整词组、字面符号、重复参数、跨字段 AND、大小写、输入法与边界", () => {
  const terms = ["TOYOTA CAMRY", "Lower  Arm"]
  assert.deepEqual(addTerm(["TOYOTA CAMRY"]," Lower  Arm ").terms, terms)
  assert.equal(addTerm(terms," toyota camry ").duplicate,true)
  assert.deepEqual(addTerm(terms,"   ").terms,terms)
  assert.ok(addTerm([], "x".repeat(100)).terms)
  assert.ok(addTerm([], "x".repeat(101)).warning)
  const eight = Array.from("abcdefgh")
  assert.ok(addTerm(eight,"i").warning)
  assert.equal(addTerm(eight,"A").duplicate,true)
  assert.deepEqual(addTerm([], "\u00A0LO\u200BWER  A\0R\uFEFFM\u00a0").terms,["LOWER  ARM"])
  assert.deepEqual(addTerm([], "\u200B\0").terms,[])
  const phrases = [...terms, "A,B%_\\&"]
  assert.deepEqual(new URLSearchParams(searchParams(phrases)).getAll("terms"),phrases)
  assert.ok(matchesTerms(terms,["Toyota Camry","LOWER  ARM"]))
  assert.ok(!matchesTerms(terms,["Toyota","Camry","LOWER  ARM"]))
  assert.ok(!matchesTerms(terms,["Toyota Camry"]))
  const enter = {key:"Enter",keyCode:13,isComposing:false}
  assert.equal(searchKey({...enter,key:"Backspace",repeat:true},false,""),undefined)
  assert.equal(searchKey(enter,true,"字"),undefined)
  assert.equal(searchKey({...enter,isComposing:true},false,"字"),undefined)
  assert.equal(searchKey({...enter,keyCode:229},false,"字"),undefined)
  assert.equal(searchKey(enter,false,"字"),"submit")
  assert.equal(searchKey({...enter,key:"Backspace"},false,"字"),undefined)
  assert.equal(searchKey({...enter,key:"Backspace"},false,""),"remove")
})

test("旧日志预设先去重，词数或长度超限保留原串",()=>{
  assert.deepEqual(presetSearch({keyword:"a A b c d e f g h"}),{terms:[..."abcdefgh"],keyword:""})
  for (const keyword of [" 1 2 3 4 5 6 7 8 9 ", "x".repeat(101)]) {
    assert.deepEqual(presetSearch({keyword,terms:"[]"}),{terms:[],keyword})
  }
  assert.deepEqual(presetSearch({terms:'[" A B ","a b","Z"]'}),{terms:["A B","Z"],keyword:""})
})

test("列表、报表及导出、计划选源仅发一份条件，旧单串仍可用",()=>{
  function load(file,name) {
    const text=readFileSync(new URL("services/"+file+".ts",root),"utf8")
    const start=text.indexOf("function "+name+"(")
    const fn=text.slice(start,text.indexOf("\n}",start)+2)
    return Function("requestJson",stripTypeScriptTypes(fn)+";return "+name)(url=>url)
  }
  const list=load("listApi","buildListSearch"), report=load("reportApi","reportUrl")
  const source=load("productionApi","fetchPlanSalesSources")
  const params=url=>new URL(url,"https://erp.test").searchParams
  for (const terms of [Array.from({length:8},(_,n)=>"中".repeat(99)+n),[]]) {
    const keyword=terms.join(" ")||"旧关键词"
    const q={page:1,pageSize:20,terms,keyword}
    for (const p of [list(q),params(report("x",q)),params(report("x",q,true)),params(source(1,keyword,terms))]) {
      assert.deepEqual(p.getAll("terms"),terms)
      assert.equal(p.get("keyword"),terms.length?null:keyword)
      assert.ok(p.toString().length<8000)
    }
  }
})

test("销售和采购列表的空态使用数字总条数，行金额保留精度",()=>{
  const empty=parseTradeListJson('{"total":0,"rows":[]}')
  assert.equal(empty.total,0)
  const page=parseTradeListJson('{"total":1,"rows":[{"total":1234567890123456.78}]}')
  assert.equal(page.total,1)
  assert.equal(page.rows[0].total,"1234567890123456.78")
})
