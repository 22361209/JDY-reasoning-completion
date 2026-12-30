import test from "node:test"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { checkTableDisplay, tableInventory } from "../table-display-contract.mjs"
import { onlyRemovals } from "../search-contract.mjs"

const cwd=new URL("../../",import.meta.url)
const path="config/table-display-baseline.json"
const git=(...args)=>execFileSync("git",args,{cwd,encoding:"utf8"})
const initial="9ebfb252ea5a6a974c7ba553ad9db560fdc95d807b87a726d43bc77f6124fabe"

function ratchet(snapshot,parents) {
  if (!parents.length) assert.equal(createHash("sha256").update(snapshot).digest("hex"),initial,"表格存量起点被改写")
  const current=JSON.parse(snapshot)
  for (const parent of parents) assert.ok(parent && onlyRemovals(current,parent),"禁止新增、替换或恢复表格格式与状态例外")
  return current
}

test("全站表格格式与状态只减不增，逐个核验 Git 历史及合并双亲",()=>{
  const {errors,baseline}=tableInventory()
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

const hits=(source,file="Page.ts")=>checkTableDisplay(file,source).map(hit=>hit.rule)
test("raw-to-fixed 只放行两个打印毫米文件，模板和可选调用也检查",()=>{
  for (const source of ["v.toFixed(2)", "v ?. toFixed ?. (2)", "v['toFixed'](2)", "v./*x*/toFixed(1)", "\x60数量 ${v.toFixed(1)}\x60"])
    assert.deepEqual(hits(source),["raw-to-fixed"],source)
  for (const source of ['<p>{{ v.toFixed(2) }}</p>', '<input :value="v.toFixed(2)">','<script setup>v.toFixed(3)</script>'])
    assert.deepEqual(hits(source,"Test.vue"),["raw-to-fixed"])
  assert.deepEqual(hits("v.toFixed(2)","modules/print/printMillimeters.ts"),[])
  assert.deepEqual(hits("{{ v.toFixed(2) }}","modules/print/PrintLayoutEditor.vue"),[])
  assert.deepEqual(hits("v.toFixed(2)","other/printMillimeters.ts"),["raw-to-fixed"])
  assert.deepEqual(hits('formatDecimal(value,"quantity")'),[])
})

test("raw-locale-date 只保留令牌过期时间 POST 载荷",()=>{
  for (const name of ["toLocaleString","toLocaleDateString","toLocaleTimeString","toISOString"])
    assert.deepEqual(hits("date."+name+"()"),["raw-locale-date"])
  const file="modules/system/api-tokens/ApiTokensPage.vue"
  const payload="<script>const options=post({...f,scopes,expiresAt:f.expiresAt?new Date(ts).toISOString():null})</script>"
  assert.deepEqual(hits(payload,file),[])
  assert.deepEqual(hits(payload,"Copy.vue"),["raw-locale-date"])
  assert.deepEqual(hits(payload+"{{new Date(ts).toISOString()}}",file),["raw-locale-date"])
  assert.deepEqual(hits("formatDateTime(now)"),[])
})

test("numeric-col-no-tabular 区分数值字段、编码、显式类型和对齐",()=>{
  for (const key of ["qty","totalAmount","unitPrice","balance","cost","taxRate","stock","quantity","total"]) {
    const base='{ key:"'+key+'", title:"数值", width:128'
    assert.deepEqual(hits(base+"}"),["numeric-col-no-tabular"])
    assert.deepEqual(hits(base+',valueType:"quantity"}'),[])
    assert.deepEqual(hits(base+',align:"right"}'),[])
    assert.deepEqual(hits(base+',valueType:"text"}'),["numeric-col-no-tabular"])
  }
  assert.deepEqual(hits('{key:"stockCode", title:"仓库编码"}'),[])
})

test("ad-hoc-empty-class 和 raw-loading-text 检查空块与加载文案",()=>{
  for (const tag of ['<div class="new-empty">','<p :class="{\'no-data\':flag}">','<span class="empty">'])
    assert.deepEqual(hits(tag,"Page.vue"),["ad-hoc-empty-class"])
  for (const label of ["加载中...","加载中…","正在加载列表…","正在查询…","查询中","正在查询"])
    assert.deepEqual(hits("<p>"+label+"</p>","Page.vue"),["raw-loading-text"])
  assert.deepEqual(hits('<AppEmpty class="query-empty"/><AppLoading label="正在加载"/><AppButton :loading="busy">查询</AppButton>',"Page.vue"),[])
})

test("忽略注释、静态字符串和纯文字属性，保留模板内调用",()=>{
  assert.deepEqual(hits('// n.toFixed(1)\n/* a.toLocaleString() */ const s="x.toISOString()"'),[])
  assert.deepEqual(hits('<script>const s="加载中…"</script><!-- <div class="empty">正在加载</div> --><span title="x.toFixed(1)"/>',"Page.vue"),[])
  assert.deepEqual(hits('const s=\x60n.toFixed(1)\x60'),[])
  assert.deepEqual(hits('<script setup>/*a.toFixed(3)*/</script><p>{{d.toLocaleString()}}</p>',"Page.vue"),["raw-locale-date"])
})

test("Git 棘轮拒绝换文件、换指纹、复制、重置和合并时恢复",()=>{
  const parent={"A.vue":["one","two"]}, reduced={"A.vue":["two"]}
  assert.deepEqual(ratchet(JSON.stringify(reduced),[parent]),reduced)
  for(const bad of [parent,{"A.vue":["two","two"]},{"A.vue":["three"]},{"B.vue":["two"]}])
    assert.throws(()=>ratchet(JSON.stringify(bad),[parent,reduced]))
  assert.throws(()=>ratchet("{}",[]))
})

test("格式调用、嵌套列和模板文本按节点检查",()=>{
  assert.deepEqual(hits("(v.toFixed)(2)"),["raw-to-fixed"])
  assert.deepEqual(hits("new Intl.DateTimeFormat('zh')"),["raw-locale-date"])
  assert.deepEqual(hits("new Intl.DateTimeFormat('zh')","shared/ui-constitution/dateFormat.ts"),[])
  assert.deepEqual(hits('const text="new Intl.DateTimeFormat()"'),[])
  assert.deepEqual(hits('{key:"qty", options:{align:"right"},title:"数量"}'),["numeric-col-no-tabular"])
  assert.deepEqual(hits('{key:"qty", options:{},title:"数量",valueType:"quantity"}'),[])
  assert.deepEqual(hits('<article class="empty">查询中...</article>',"Page.vue"),["ad-hoc-empty-class","raw-loading-text"])
  assert.deepEqual(hits('<article class="nonempty" title="加载中">已完成</article>',"Page.vue"),[])
})
