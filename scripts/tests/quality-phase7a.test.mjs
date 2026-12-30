import { outputFixture, signIn } from "./output-fixture.mjs"
import { PERMISSIONS } from "../../frontend/src/shared/standards/permissions/permissionCatalog.generated.ts"
import { formatDateTime } from "../../frontend/src/shared/ui-constitution/dateFormat.ts"
import test from "node:test"
import { readFileSync } from "node:fs"
import { createRequire, stripTypeScriptTypes } from "node:module"
import assert from "node:assert/strict"
import { appendReading, interval, judge, summarize } from "../../frontend/src/modules/quality/tolerance.ts"
import { drawingGesture, normalizedToViewport, viewportToNormalized, hitTest } from "../../frontend/src/modules/quality/drawingCanvas.ts"
import { draftStore, recoverPhotos, validateDraftInputs } from "../../frontend/src/modules/quality/mobileDraftStore.ts"
import { dimensions, compressPhoto, byteLimit } from "../../frontend/src/modules/quality/photoCompressor.ts"

const bore = { id: "B", kind: "QUANTITATIVE", nominal: "42.00", upper: "+0.025", lower: "+0.005" }
const surface = { id: "S", kind: "QUALITATIVE" }
const limit = (minVal,maxVal) => ({ kind: "QUANTITATIVE", minVal, maxVal })

test("同号非对称公差含端点，超出末位不可舍入", () => {
  assert.deepEqual(interval(bore), { minVal: "42.005", maxVal: "42.025" })
  for (const value of ["42.005","42.025","42.0100"]) assert.equal(judge(bore,value),"PASS")
  for (const value of ["42.00499999999999999999","42.02500000000000000001"]) assert.equal(judge(bore,value),"FAIL")
  assert.deepEqual(interval({ ...bore, nominal: "9007199254740993" }),
    { minVal: "9007199254740993.005", maxVal: "9007199254740993.025" })
})

test("负偏差、负名义值、对称偏差与错误区间", () => {
  assert.deepEqual(interval({ ...bore, nominal: "-1", upper: "-0.010", lower: "-0.030" }),
    { minVal: "-1.030", maxVal: "-1.010" })
  assert.deepEqual(interval({ ...bore, nominal: "0", lower: "-.05", upper: "+.05" }),
    { minVal: "-0.05", maxVal: "0.05" })
  assert.throws(() => interval({ ...bore, upper: "-1" }))
  assert.throws(() => interval(limit(null,null)))
})

test("单边上下限，空界限与零界限", () => {
  for (const [rule,edge,out] of [
    [limit("0",null),"0","-0.00000000000000001"],
    [limit(null,"0"),"-0","0.0001"],
    [limit("28",null),"28","27.999999999999999999"],
    [limit(null,"0.05"),".05","0.050000000000000001"]
  ]) {
    assert.equal(judge(rule,edge),"PASS")
    assert.equal(judge(rule,out),"FAIL")
  }
})

test("定性定量互斥，待测与跳过", () => {
  for (const rule of [bore,surface]) {
    for (const empty of [null,undefined,"","  "]) assert.equal(judge(rule,empty),"PENDING")
    assert.equal(judge(rule,null,false),"SKIPPED")
  }
  for (const invalid of ["PASS","FAIL","1e2","Infinity","42.0mm","1.2.3","0x2","-"]) assert.throws(() => judge(bore,invalid))
  assert.throws(() => judge(surface,"0"))
  assert.equal(judge(surface,"FAIL"),"FAIL")
})

test("初测不可改，复测按样件单独追加，不能隐藏已测失败", () => {
  const read = (sample,round,value) => ({ id: "B", sample, round, value })
  const first = appendReading([],bore,read(1,0,"42"))
  const sum = history => summarize([bore,surface],["B"],2,history)
  assert.equal(sum(first).status,"FAIL")
  assert.equal(sum(first).incomplete,true)
  assert.throws(() => { first[0].value = "42.01" })
  assert.throws(() => appendReading(first,bore,read(1,0,"42.01")))
  assert.throws(() => appendReading(first,bore,read(1,2,"42.01")))
  assert.throws(() => summarize([bore],[],2,first))
  const retry = appendReading(first,bore,read(1,1,"42.02"))
  assert.equal(sum(retry).status,"INCOMPLETE")
  assert.throws(() => appendReading(retry,bore,read(1,2,"42.01")))
  const all = appendReading(retry,bore,read(2,0,"42.01"))
  assert.equal(sum(all).status,"PASS")
  assert.equal(sum(all).results[1].status,"SKIPPED")
  assert.equal(all[0].value,"42")
  assert.equal(summarize([surface],[],1,[]).status,"INCOMPLETE")
  assert.throws(() => sum([...first,...first]))
})

for (const [rotation,x,y] of [[0,.2,.7],[90,.3,.2],[180,.8,.3],[270,.7,.8]]) {
  test(rotation+"° 非方图单次旋转与反投影", () => {
    const marker = Object.freeze({ id:"1", nx:.2, ny:.7 })
    const close = (a,b) => assert.ok(Math.abs(a-b)<1e-9)
    for (const scale of [.083,1,2.625,17]) {
      const view = { naturalWidth:1937, naturalHeight:811, rotation, scale, offsetX:-27, offsetY:13.6 }
      const p = normalizedToViewport(marker.nx,marker.ny,view)
      close(p.x,-27+x*scale*(rotation%180 ? 811 : 1937))
      close(p.y,13.6+y*scale*(rotation%180 ? 1937 : 811))
      assert.equal(hitTest(p.x+21.99,p.y,[marker],view),marker)
      assert.equal(hitTest(p.x+30,p.y,[marker],view),undefined)
      for (const [nx,ny] of [[0,0],[1,0],[0,1],[1,1],[.2,.7]]) {
        const { x,y } = normalizedToViewport(nx,ny,view)
        const back = viewportToNormalized(x,y,view)
        close(back.nx,nx)
        close(back.ny,ny)
      }
      assert.equal(viewportToNormalized(-28,14,view),null)
      for (const [nx,ny,cx,cy] of [[-1,2,0,1],[2,-1,1,0],[-1,-1,0,0],[2,2,1,1]]) {
        const outside = normalizedToViewport(nx,ny,view)
        assert.deepEqual(viewportToNormalized(outside.x,outside.y,view,true),{nx:cx,ny:cy})
        assert.equal(viewportToNormalized(outside.x,outside.y,view),null)
      }
    }
  })
}

test("草稿隔离、恢复、清理不留业务数据、配额异常可重试", async () => {
  const map = new Map()
  let warning, full = false
  const open = (a,k) => draftStore(a,k,text => warning = text,{
    getItem: key => map.get(key) ?? null,
    setItem(key,value) { if (full) throw Error("quota"); map.set(key,value) },
    removeItem: key => map.delete(key)
  })
  const data = { inputs:{x:"0."}, readings:[{round:0,value:"0"},{round:1,value:"1"}], photos:[{name:"a",bytes:42}] }
  const store = open("a:b","c")
  store.save(data)
  await store.flush()
  assert.deepEqual(open("a:b","c").load(),data)
  assert.equal(open("a","b:c").load(),undefined)
  full = true
  store.save({ ...data, inputs:{} })
  await store.flush()
  assert.match(warning,/保存失败/)
  assert.deepEqual(store.load(),data)
  full = false
  await store.flush()
  assert.equal(warning,"")
  const submitted = await store.flush()
  await store.clear(submitted)
  await new Promise(resolve => setTimeout(resolve,300))
  assert.equal(store.load(),undefined)
  assert.equal(JSON.parse([...map.values()][0]).data,null)
})

test("横竖照片等比缩小，不放大小图", () => {
  assert.deepEqual(dimensions(4000,3000),{width:1600,height:1200})
  assert.deepEqual(dimensions(1080,1920),{width:900,height:1600})
  assert.deepEqual(dimensions(400,300),{width:400,height:300})
  assert.throws(() => dimensions(0,200))
})

test("模拟相机编码超过字节上限后降低质量并释放位图", async () => {
  let closed = false
  const qualities = []
  globalThis.createImageBitmap = async () => ({width:3200,height:2400,close(){closed=true}})
  globalThis.document = { createElement: () => ({
    getContext: () => ({ fillRect(){},drawImage(){} }),
    toBlob(resolve,type,quality) {
      qualities.push(quality)
      resolve({ type, size: qualities.length === 1 ? byteLimit+1 : byteLimit })
    }
  }) }
  try {
    assert.equal((await compressPhoto({type:"image/jpeg"})).size,byteLimit)
    assert.ok(qualities[1]<qualities[0])
    assert.equal(closed,true)
  } finally {
    delete globalThis.document
    delete globalThis.createImageBitmap
  }
})

test("三轮复测仍超差，拒绝第四轮和空读数", () => {
  const reading = (round,value) => ({id:"S",sample:1,round,value})
  let history = []
  assert.throws(() => appendReading(history,surface,reading(0,"")))
  for (let i=0; i<=3; i++) history = appendReading(history,surface,reading(i,"FAIL"))
  assert.equal(summarize([surface],["S"],1,history).status,"FAIL")
  assert.throws(() => appendReading(history,surface,reading(4,"PASS")))
})

test("同版本并发保存仅一方成功，慢提交不能清除重开后的草稿", async t => {
  let queue = Promise.resolve()
  let held = false
  globalThis.window = { navigator: { locks: {
    request(key, work) {
      assert.match(key,/^quality:/)
      queue = queue.then(() => {
        held = true
        try { return work() } finally { held = false }
      })
      return queue
    }
  } } }
  t.after(() => { delete globalThis.window })
  let raw = null
  const messages = []
  const port = { getItem: () => raw, setItem: (_,value) => { assert.ok(held); raw = value } }
  const open = () => draftStore("A","inspection",text => messages.push(text),port)
  const a = open(), b = open()
  assert.equal(a.load(),undefined)
  assert.equal(b.load(),undefined)
  a.save({value:"10"})
  b.save({value:"20"})
  const [old,conflict] = await Promise.all([a.flush(),b.flush()])
  assert.equal(old,1)
  assert.equal(conflict,undefined)
  assert.match(messages.at(-1),/其他页面/)
  assert.deepEqual(open().load(),{value:"10"})
  const reopened = open()
  reopened.load()
  reopened.save({value:"11"})
  const current = await reopened.flush()
  assert.equal(current,2)
  assert.equal(await a.clear(old),undefined)
  assert.match(messages.at(-1),/新版草稿/)
  assert.deepEqual(open().load(),{value:"11"})
  assert.equal(await reopened.clear(current),3)
  const fresh = open()
  assert.equal(fresh.load(),undefined)
  fresh.save({value:"12"})
  assert.equal(await fresh.flush(),4)
  assert.equal(await a.clear(old),undefined)
  assert.deepEqual(open().load(),{value:"12"})
  assert.equal(await b.flush(),undefined)
  assert.equal(JSON.parse(raw).revision,4)
})

test("提交后本页产生新输入也不能误删", async () => {
  let raw = null
  const store = draftStore("A","local",()=>{}, {getItem:()=>raw,setItem:(_,v)=>{raw=v}})
  store.save({value:"old"})
  const submitted = await store.flush()
  store.save({value:"new"})
  assert.equal(await store.clear(submitted),undefined)
  await new Promise(resolve => setTimeout(resolve,300))
  assert.equal(JSON.parse(raw).revision,2)
  assert.equal(await store.clear(submitted),undefined)
  assert.deepEqual(store.load(),{value:"new"})
})

test("旧草稿照片损坏时保留读数和合法照片，迁移后版本递增", async () => {
  const readings = [{ id:"B", sample:1, round:0, value:"42.010" }]
  const good = {name:"part.jpg",bytes:400000}
  for (const photos of [[null],[null,{},good,{name:"x"},{bytes:2},{name:"a",bytes:400001}]]) {
    let raw = JSON.stringify({version:1,data:{readings,photos}})
    const store = draftStore("A","photo",()=>{}, {getItem:()=>raw,setItem:(_,v)=>{raw=v}})
    const data = store.load()
    const recovered = recoverPhotos(data.photos,6,byteLimit)
    assert.equal(recovered.discarded,true)
    assert.deepEqual(recovered.photos,photos.length === 1 ? [] : [good])
    data.photos = recovered.photos
    store.save(data)
    assert.equal(await store.flush(),2)
    assert.deepEqual(store.load().readings,readings)
  }
})

test("矩阵切换取消打点和拖动，双指结束后旧指针不能继续编辑", () => {
  const g = drawingGesture()
  const start = {x:20,y:10}, point = {x:50,y:10}
  const marker = {id:"B",nx:.2,ny:.4}
  g.begin(1,start)
  g.cancel()
  assert.equal(g.end(1),undefined)
  g.begin(2,start,marker)
  assert.deepEqual(g.drag(2,point).target,marker)
  g.cancel()
  assert.equal(g.drag(2,point),undefined)
  assert.equal(g.end(2),undefined)
  g.begin(3,start,marker)
  g.begin(4,point)
  assert.equal(g.drag(3,point),undefined)
  assert.equal(g.end(4),undefined)
  assert.equal(g.drag(3,point),undefined)
  assert.equal(g.end(3),undefined)
  g.begin(5,start)
  assert.deepEqual(g.end(5).start,start)
})

test("明文 HTTP 无 Web Locks 可保存提交，陈旧版本不能覆盖或清除", async t => {
  globalThis.window = { navigator: {} }
  t.after(() => { delete globalThis.window })
  let raw = null
  const port = { getItem:()=>raw, setItem:(_,value)=>{ raw=value } }
  const open = () => draftStore("A","plain",()=>{},port)
  const a=open(), b=open()
  a.save({value:1})
  b.save({value:2})
  assert.deepEqual(await Promise.all([a.flush(),b.flush()]),[1,undefined])
  assert.equal(open().load().value,1)
  const c=open()
  c.load()
  c.save({value:3})
  assert.equal(await c.flush(),2)
  assert.equal(await a.clear(1),undefined)
  assert.equal(await c.clear(2),3)
  assert.equal(open().load(),undefined)
})

test("同单各气泡独立抽样，缺件与越界均不得通过", () => {
  const items=[{...bore,samples:1},{...surface,samples:2}]
  const rows=[{id:"B",sample:1,round:0,value:"42.010"},{id:"S",sample:1,round:0,value:"PASS"}]
  assert.equal(summarize(items,["B","S"],1,rows).incomplete,true)
  assert.throws(()=>summarize(items,["B","S"],1,[...rows,{...rows[0],sample:2}]))
  assert.equal(summarize(items,["B","S"],1,[...rows,{...rows[1],sample:2}]).status,"PASS")
})

test("双向界限相加可进位到 101 位，单边公差经 JSON 往返仍含边界", () => {
  const top = "9".repeat(100)
  const wide = { ...bore, nominal:top, lower:"-1", upper:"1" }
  for (const [rule,pass,fail] of [
    [wide,top,"0"],[limit("2",undefined),"2","1.9999"],[limit(undefined,"-2"),"-2","-1.9999"],
    [limit(null,"0"),"0","0.1"],[limit("0",null),"0","-0.1"],[bore,"42.025","42.026"]
  ]) {
    const parsed = JSON.parse(JSON.stringify(rule))
    assert.deepEqual(interval(parsed),interval(rule))
    assert.equal(judge(parsed,pass),"PASS")
    assert.equal(judge(parsed,fail),"FAIL")
    assert.equal(summarize([{...parsed,id:"b"}],["b"],1,[{id:"b",sample:1,round:0,value:pass}]).status,"PASS")
  }
  assert.equal(interval(wide).maxVal,"1"+"0".repeat(100))
  assert.throws(()=>judge(wide,top+"0"))
  assert.throws(()=>interval(limit()))
})

test("明文 HTTP 同代异页写入事件保留冲突稿并拒绝旧清除", async t => {
  const events = new Set(), map = new Map()
  globalThis.window = { navigator:{}, addEventListener:(_,cb)=>events.add(cb), removeEventListener:(_,cb)=>events.delete(cb) }
  t.after(()=>{delete globalThis.window})
  const port = { getItem:key=>map.get(key)??null, setItem:(key,value)=>map.set(key,value) }
  let warning
  const a = draftStore("A","x",text=>warning=text,port)
  a.save({value:10})
  assert.equal(await a.flush(),1)
  const [key] = map.keys()
  const saved = JSON.parse(map.get(key))
  assert.ok(saved.tabId)
  assert.equal(saved.draftVersion,1)
  const newValue=JSON.stringify({...saved,tabId:"B",data:{value:20}})
  map.set(key,newValue)
  for (const event of events) event({key,newValue})
  assert.equal(a.state,"conflict")
  assert.match(warning,/其他页面/)
  assert.equal(await a.clear(1),undefined)
  assert.equal(map.get(key),newValue)
  assert.equal(JSON.parse([...map.values()][1]).data.value,10)
  a.dispose()
  assert.equal(events.size,0)
})

test("禁存与超额降级为内存，损坏 JSON 仅显式修复且不清新版", async () => {
  for (const name of ["SecurityError","QuotaExceededError"]) {
    const fail=()=>{throw new DOMException("unavailable",name)}
    const store=draftStore("A","x",()=>{},{getItem:name==="SecurityError"?fail:()=>null,setItem:fail})
    store.load()
    store.save({value:1})
    assert.equal(await store.flush(),undefined)
    assert.equal(store.state,"storage_error")
    assert.equal(store.corrupt,false)
  }
  let raw="{"
  const open=()=>draftStore("A","x",()=>{},{getItem:()=>raw,setItem:(_,v)=>{raw=v}})
  const store=open(), stale=open()
  store.load()
  stale.load()
  assert.equal(store.corrupt,true)
  store.save({value:2})
  await store.flush()
  assert.equal(raw,"{")
  assert.equal(await store.repair(),1)
  assert.equal(await stale.repair(),undefined)
  assert.equal(stale.state,"conflict")
  assert.equal(open().load().value,2)
})

test("结构合法但内容损坏的草稿，自动保存、刷盘和清理都必须保留原字节", async () => {
  const original = JSON.stringify({version:2,revision:7,tabId:"previous",data:{inputs:{},requestId:"bad"}})
  let raw = original, writes = 0
  const store = draftStore("A","inspection",()=>{},{
    getItem:()=>raw, setItem:(_,value)=>{ writes++; raw=value }
  })
  const validate = value=>validateDraftInputs(value,[bore],1)
  assert.equal(store.load(validate),undefined)
  assert.equal(store.corrupt,true)
  assert.equal(await store.clear(7),undefined)
  const fresh = {inputs:{},requestId:crypto.randomUUID()}
  store.save(fresh)
  assert.equal(await store.flush(),undefined)
  assert.equal(raw,original)
  assert.equal(writes,0)
  assert.equal(await store.repair(),1)
  assert.equal(store.corrupt,false)
  assert.deepEqual(store.load(validate),fresh)
  store.dispose()
})

test("草稿只接受当前规程和样件范围内的规范输入键及 UUID 请求号", () => {
  const valid = crypto.randomUUID()
  const check = (key,requestId=valid)=>validateDraftInputs({inputs:{[key]:"1"},requestId},
    [{...bore,samples:2},surface],1)
  check('["B",2]')
  check('["S",1]')
  for (const key of ['["X",1]','["B",3]','["S",2]','["B",0]','["B","1"]','["B",1,0]','bad'])
    assert.throws(()=>check(key),/损坏草稿/)
  for (const id of ["", "not-a-request", "z".repeat(36), valid+"x", valid.replaceAll("-","")])
    assert.throws(()=>check('["B",1]',id),/损坏草稿/)
})

test("撤销查看保留录入时立即隔离在途记录和详情，即使旧请求迟到也只能显示重查的本人草稿", async t => {
  // Execute the actual setup watchers in a Vue effect scope without mounting a browser DOM.
  const require = createRequire(new URL("../../frontend/package.json",import.meta.url))
  const {computed,ref,watch,effectScope} = require("vue")
  const file = new URL("../../frontend/src/modules/quality/QualityWorkbench.vue",import.meta.url)
  const script = readFileSync(file,"utf8").split('<script setup lang="ts">')[1].split("</script>")[0]
  const setup = stripTypeScriptTypes(script.replace(/^import .*$/gm,""))
  const tick = ()=>new Promise(resolve=>setImmediate(resolve))
  for (const pending of ["history","detail"]) {
    const view=ref(true),record=ref(false),requests=[],exposed={}
    const scope=effectScope()
    t.after(()=>scope.stop())
    const env={PERMISSIONS,
      computed,ref,watch,onBeforeUnmount:()=>{},
      defineProps:()=>({signal:new AbortController().signal}),defineEmits:()=>()=>{},
      defineExpose:methods=>Object.assign(exposed,methods),
      useSessionStore:()=>({accountSetId:ref("A"),authenticatedUsername:ref("owner"),
        hasPermission:key=>key==="quality.inspection.view"?view.value:key==="quality.inspection.record"&&record.value}),
      qualityApi:(_,signal)=>{
        const get=kind=>new Promise(resolve=>requests.push({kind,signal,resolve}))
        return {history:()=>get("history"),detail:()=>get("detail")}
      }
    }
    const start = new Function(...Object.keys(env),setup+"\nreturn {run,detail,rows,doc,source,photos,photoPreview,busy,mode}")
    const work = scope.run(()=>start(...Object.values(env)))
    assert.equal(exposed.busy,work.busy)
    assert.equal(await exposed.leave(),true)
    record.value=true
    assert.ok(requests[0].signal.aborted)
    await tick()
    const other={id:"other",status:"PASSED",snapshot:{items:[],pages:[]},photos:[]}
    if (pending==="detail") {
      requests.at(-1).resolve([other])
      await tick()
      void work.run(()=>work.detail("other","受限摘要"))
    }
    work.doc.value=other
    work.source.value="旧摘要"
    work.photos.value=["blob:old"]
    work.photoPreview.value="blob:old"
    const stale=requests.at(-1)
    assert.equal(stale.kind,pending)
    assert.equal(work.busy.value,true)
    view.value=false
    assert.equal(stale.signal.aborted,true)
    const current=requests.at(-1)
    assert.equal(current.signal.aborted,false)
    assert.equal(current.kind,"history")
    assert.deepEqual(work.rows.value,[])
    assert.equal(work.doc.value,undefined)
    assert.equal(work.source.value,"")
    assert.deepEqual(work.photos.value,[])
    assert.equal(work.photoPreview.value,"")
    stale.resolve(pending==="detail"?other:[other])
    await tick()
    assert.equal(work.busy.value,true)
    assert.equal(work.doc.value,undefined)
    assert.deepEqual(work.rows.value,[])
    current.resolve([{id:"mine"}])
    await tick()
    assert.equal(work.busy.value,false)
    assert.equal(work.mode.value,"list")
    assert.deepEqual(work.rows.value,[{id:"mine"}])
  }
})

test("明文 HTTP 不读取仅安全上下文可用的锁，提示与草稿写入使用相同能力", async t => {
  globalThis.window = { isSecureContext:false, navigator:{ get locks(){throw Error("不可访问")} } }
  t.after(()=>{delete globalThis.window})
  let raw=null
  const store=draftStore("A","plain-http",text=>assert.equal(text,""),{getItem:()=>raw,setItem:(_,value)=>{raw=value}})
  assert.equal(store.localOnly,true)
  store.save({value:"12.30"})
  assert.equal(await store.flush(),1)
  assert.equal(store.load().value,"12.30")
  store.dispose()
})

import { inspectionTabs, inspectionList } from "../../frontend/src/modules/quality/inspectionTabs.ts"
import { useTabStore } from "../../frontend/src/stores/tabs.ts"
import { reportActions, sampleRows, judgment, collect, standard, stateLabel, verdict } from "../../frontend/src/modules/quality/reportModel.ts"
const source=path=>readFileSync(new URL("../../frontend/src/"+path,import.meta.url),"utf8")

test("检验报告双入口、只读主入口落列表、草稿提升、同单复用和不同单独立保稿",async t=>{
  const app=source("app/App.vue"),catalog=source("modules/catalog.ts")
  assert.match(catalog,/id: "quality-daily", label: "检验报告", queryable: true.*QUALITY_INSPECTION_VIEW.*QUALITY_INSPECTION_RECORD/)
  assert.match(app,/@click="openQueryEntry\(entry\)"/)
  assert.match(app,/function openQueryEntry[^]*?quality-daily[^]*?await inspections.list\(\)/)
  assert.match(app,/InspectionReport v-for="tab in inspections.reports.value"[^]*?v-show="tabs.activeTabId.value===tab.id"/)
  assert.match(app,/const report=await inspections.open\(inspection.toLowerCase\(\),undefined,current\);[^]*?if\(report && task.status==="OPEN"\) report.collaborationContext=\{taskId:task.id,summary:task.summary\}/)
  assert.match(app,/@writing="value=>tab.pendingWrites=Number\(value\)"/)
  const tabs=useTabStore()
  tabs.resetTabsSilently()
  t.after(()=>tabs.resetTabsSilently())
  let grant=false
  const m=inspectionTabs(tabs,()=>true,()=>grant)
  await m.open()
  assert.equal(tabs.activeTab.value.title,"检验报告列表")
  grant=true
  const first=await m.open()
  first.dirty=true
  m.bind(first,{id:"a",reportNo:"JY-1",ownDraft:true,status:"DRAFT"},true)
  first.pendingWrites=1
  const second=await m.open("b")
  assert.notEqual(first.id,second.id)
  assert.equal(first.title,"检验报告 · JY-1")
  assert.equal(second.pendingWrites,undefined)
  assert.equal(m.reserve("a"),false)
  tabs.requestClose(first.id)
  assert.equal(await m.open("a","检验异常"),first)
  assert.equal(first.dirty,true)
  assert.equal(m.reports.value.length,2)
  first.pendingWrites=0
  m.removed("a")
  assert.equal(tabs.activeTabId.value,inspectionList)
  assert.deepEqual(m.reports.value,[second])
  assert.equal(m.revision.value,2)
  for(let i=0;i<4;i++)await m.open()
  assert.equal(m.reports.value.filter(t=>t.draftId).length,3)
  m.reconcile(false)
  assert.ok(!m.reports.value.includes(second))
  tabs.resetTabsSilently()
  assert.equal(m.reports.value.length,0)
})

test("检验报告只显示七项标准动作，按权限和状态约束审核、作废、删除和打印",()=>{
  const doc={id:"a",status:"DRAFT",ownDraft:true,canDelete:true,deleteRequiresReason:false,canManageReport:true}
  const rights={view:true,record:true}
  const actions=()=>reportActions(doc,rights,false,true,true)
  const allowed=key=>actions().find(a=>a.key===key).enabled
  assert.deepEqual(actions().map(a=>a.label),["保存","保存并新增","审核","反审核","作废","删除","打印"])
  assert.ok(allowed("audit") && allowed("delete") && allowed("print") && !allowed("unaudit"))
  rights.view=false
  assert.ok(allowed("print") && !allowed("void"))
  doc.status="FAILED"
  assert.equal(actions().find(a=>a.key==="print").visible,false)
  rights.view=true
  doc.deleteRequiresReason=true
  assert.ok(allowed("unaudit") && !allowed("save") && allowed("delete"))
  doc.status="VOIDED"
  assert.ok(!allowed("audit") && !allowed("unaudit") && !allowed("void") && allowed("print"))
  rights.record=false
  assert.deepEqual(actions().filter(a=>a.enabled).map(a=>a.key),["print"])
  assert.ok(reportActions(doc,rights,true,false,true).every(a=>!a.enabled))
})

test("未测完可以保存、审核必须测完，复测和定性值按样件回填",()=>{
  const rows=sampleRows([{...bore,samples:2},{...surface,samples:1}],[
    {id:"B",sample:1,round:0,value:"43"},{id:"B",sample:1,round:1,value:"42.01"}])
  assert.equal(judgment(rows[0]),"PASS")
  assert.equal(collect(rows,false).length,2)
  assert.throws(()=>collect(rows,true),/气泡/)
  rows[1].value="x"
  assert.equal(judgment(rows[1]),"INVALID")
  rows[1].value="43"
  rows[2].value="FAIL"
  assert.equal(collect(rows,true).length,4)
  assert.equal(judgment(rows[2]),"FAIL")
})

test("A4 检验报告渲染真实模板，危险文本只作字面显示且不输出历史现场字段",async()=>{
  const require=createRequire(new URL("../../frontend/package.json",import.meta.url))
  const vue=require("vue"),{parse}=require("vue/compiler-sfc")
  const template=parse(source("modules/quality/InspectionPaper.vue")).descriptor.template.content
  const payload='<img src=x onerror="bad()"> & 单据'
  const spec={product:{code:"CP-001",name:payload,spec:payload},inspector:payload,heat:"SECRET",items:[{...bore,samples:1,name:payload,bubble:1}]}
  const doc={reportNo:"JY-12",snapshot:spec,status:"PASSED",report:{remark:payload,auditor:payload}}
  const rows=sampleRows(spec.items,[{id:"B",sample:1,round:0,value:"42.01",passed:true}])
  const component={render:vue.compile(template),setup:()=>({doc,spec,rows,standard,stateLabel,verdict,company:payload,date:()=>"今天",printed:"今天"})}
  const html=await require("vue/server-renderer").renderToString(vue.h(component))
  assert.match(html,/&lt;img src=x onerror=&quot;bad\(\)&quot;&gt; &amp;/)
  assert.match(html,/JY-12[^]*?合格[^]*?气泡号[^]*?42.005[^]*?42.01[^]*?复核[^]*?打印时间/)
  assert.doesNotMatch(html,/<img|SECRET|炉批号|机台|模具号|生产任务单|检验类型/)
  const page=source("modules/quality/InspectionReport.vue")
  assert.match(page,/printSheets\(paper.value[^]*width:210,height:297/)
  assert.doesNotMatch(page,/v-html|innerHTML|冻结|解冻|炉批号|机台|模具号|生产任务单|检验类型|开立检验单/)
})

test("两个真实检验报告实例可同时写入，后台保存或删除不覆盖当前报告的实测值",async t=>{
  const require=createRequire(new URL("../../frontend/package.json",import.meta.url))
  const {computed,ref,watch,effectScope,nextTick}=require("vue")
  const setup=stripTypeScriptTypes(source("modules/quality/InspectionReport.vue").split('<script setup lang="ts">')[1]
    .split("</script>")[0].replace(/^import .*$/gm,""))
  const scope=effectScope()
  const tabs=useTabStore()
  tabs.resetTabsSilently()
  const m=inspectionTabs(tabs,()=>true,()=>true)
  t.after(()=>{scope.stop();tabs.resetTabsSilently()})
  const pending=new Map()
  const session={accountSetId:ref("A"),authenticatedUsername:ref("owner"),userRoleCode:ref("ADMIN"),
    platformRoleCode:ref("USER"),isPlatformAdmin:ref(false),hasPermission:()=>true}
  async function mount(id){
    const tab=await m.open(id)
    const doc={id,reportNo:"JY-"+id,revision:1,status:"DRAFT",ownDraft:true,canDelete:true,deleteRequiresReason:false,
      snapshot:{pages:[],items:[{...bore,samples:1}]},readings:[],photos:[]}
    const bind=(data,changed)=>m.bind(tab,data,changed)
    const events={dirty:v=>tab.dirty=v,writing:v=>tab.pendingWrites=Number(v),bound:bind,removed:m.removed}
    const env={PERMISSIONS,formatDateTime,computed,ref,watch,nextTick,onBeforeUnmount:()=>{},sampleRows,collect,judgment,reportActions,verdict,
      clearOperatorDrafts:()=>{},clientUuid:()=>crypto.randomUUID(),useSessionStore:()=>session,
      defineProps:()=>({reportId:id,signal:new AbortController().signal}),
      defineEmits:()=>((event,...args)=>events[event](...args)),
      qualityApi:()=>({detail:async()=>doc,discard:()=>new Promise(resolve=>pending.set(id,()=>resolve({deleted:true}))),
        preparePersist:async(_doc,_spec,_keys,_intent,_req,readings)=>()=>new Promise(resolve=>
          pending.set(id,()=>resolve({...doc,revision:2,readings})))})}
    const start=new Function(...Object.keys(env),setup+"\nreturn {rows,act,changed,confirm}")
    const page=scope.run(()=>start(...Object.values(env)))
    return {tab,...page}
  }
  m.list()
  const a=await mount("a"),b=await mount("b")
  await nextTick()
  a.rows.value[0].value="42.012";a.changed()
  b.rows.value[0].value="43";b.changed()
  const save=b.act("save")
  assert.equal(b.tab.pendingWrites,1)
  assert.equal(await m.open("a"),a.tab)
  assert.equal(a.rows.value[0].value,"42.012")
  a.confirm.value={ask:async()=>true}
  const remove=a.act("delete")
  await nextTick()
  assert.equal(a.tab.pendingWrites,1)
  await m.open("b")
  pending.get("a")();await remove
  assert.equal(tabs.activeTab.value,b.tab)
  assert.equal(b.tab.pendingWrites,1)
  assert.equal(b.rows.value[0].value,"43")
  pending.get("b")();await save
  assert.equal(b.rows.value[0].value,"43")
  assert.equal(b.tab.pendingWrites,0)
  assert.equal(b.tab.dirty,false)
  assert.equal(m.revision.value,2)
})

import { auditLabel } from "../../frontend/src/components/list/displayLabels.ts"
import { qualityApi } from "../../frontend/src/modules/quality/qualityApi.ts"

test("质检日志六种动作和报告对象均有中文标签，禁用保存不显示亮蓝，输入法确认不跳项或查询",()=>{
  const actions=["CREATE","SAVE_DRAFT","AUDIT","REVERSE_AUDIT","VOID","DELETE"]
  assert.deepEqual(actions.map(a=>auditLabel("action",a,"QUALITY")),["创建","保存草稿","审核","反审核","作废","删除"])
  assert.equal(auditLabel("targetType","qualityInspection"),"检验报告")
  assert.doesNotMatch(source("modules/quality/inspectionReport.css"),/\.ir-bar .*(?:button|\.uc-btn)/)
  assert.match(source("styles/shell.css"), /&:disabled \{[^}]*background:var\(--uc-disabled-bg\)/)
  const report=source("modules/quality/InspectionReport.vue")
  assert.match(report,/event.isComposing \|\| event.keyCode===229/)
  assert.match(report,/canvas.value\?\.center\(row.item.id,true\)/)
  assert.match(source("modules/quality/QualityWorkbench.vue"),/<AppSearchTagInput [^>]*v-model="historySearch"/)
  assert.match(source("components/ui/searchTerms.ts"),/event.isComposing \|\| event.keyCode === 229/)
  assert.doesNotMatch(report,/<button (?!type="button")/)
})

const fixtureSpec={productId:"p",specId:"s",drawingId:"d",specVersion:2,pages:[],items:[{...bore,samples:1,bubble:1}]}
const fixtureReport={id:"a",reportNo:"JY-1",status:"DRAFT",revision:1,snapshot:fixtureSpec,readings:[],photos:[],ownDraft:true}
async function reportPage(t,initial,transport){
  const require=createRequire(new URL("../../frontend/package.json",import.meta.url))
  const {computed,ref,reactive,watch,effectScope,nextTick}=require("vue")
  const scope=effectScope(),events=[],prints=[]
  const props=reactive({active:true,paused:false,signal:new AbortController().signal,reportId:initial?.id})
  const session={accountSetId:ref("A"),authenticatedUsername:ref("user"),userRoleCode:ref("ADMIN"),
    platformRoleCode:ref("USER"),isPlatformAdmin:ref(false),hasPermission:()=>true}
  let dispose
  t.after(()=>{dispose();scope.stop()})
  const env={PERMISSIONS,formatDateTime,computed,ref,watch,nextTick,onBeforeUnmount:fn=>{dispose=fn},sampleRows,collect,judgment,reportActions,verdict,
    clientUuid:()=>crypto.randomUUID(),useSessionStore:()=>session,defineProps:()=>props,qualityApi,
    defineEmits:()=>((...event)=>events.push(event)),formatOutputFilename:outputFixture().formatOutputFilename,printSheets:(...args)=>{prints.push(args);return ()=>{}}}
  const setup=stripTypeScriptTypes(source("modules/quality/InspectionReport.vue").split('<script setup lang="ts">')[1]
    .split("</script>")[0].replace(/^import .*$/gm,""))
  const start=new Function(...Object.keys(env),setup+"\nreturn {rows,act,changed,doc,choose,editable,remark,pendingOpen,retryOpening,preview,verifyPrint,closePrint,checkingPrint,paper,message,dirty,stale,actions}")
  let first=!!initial
  t.mock.method(globalThis,"fetch",async(url,init)=>{
    if(first){first=false;return Response.json(initial)}
    return transport(url,init)
  })
  const page=scope.run(()=>start(...Object.values(env)))
  await new Promise(resolve=>setImmediate(resolve))
  return {...page,events,prints,props,session}
}

for(const action of ["save","audit","saveNew"])test(action+" 首次开单回执丢失后不能改稿或另开，必须用原请求核对",async t=>{
  const bodies=[]
  const page=await reportPage(t,null,(url,init)=>{
    if(url.includes("products/"))return Response.json({activeInspection:fixtureSpec})
    assert.equal(url,"/api/quality/inspections")
    bodies.push(init.body)
    if(bodies.length===1)throw TypeError("Failed to fetch")
    if(bodies.length===2)return new Response("broken")
    return Response.json({...fixtureReport,status:action==="audit"?"FAILED":"DRAFT"})
  })
  await page.choose({id:"p"})
  page.rows.value[0].value="43";page.remark.value="首件";page.changed()
  await page.act(action)
  assert.equal(page.pendingOpen.value,true)
  assert.equal(page.editable.value,false)
  assert.ok(page.actions.value.every(a=>!a.enabled))
  await page.act("saveNew");await page.act("audit")
  assert.equal(bodies.length,1)
  page.remark.value="晚到的输入";page.changed()
  await page.retryOpening()
  assert.equal(page.pendingOpen.value,true)
  await page.retryOpening()
  assert.equal(page.pendingOpen.value,false)
  assert.equal(bodies.length,3)
  assert.equal(new Set(bodies).size,1)
  const body=JSON.parse(bodies[0])
  assert.match(body.requestId,/^[a-f0-9-]{36}$/)
  assert.equal(body.remark,"首件")
  assert.equal(body.readings[0].value,"43")
  assert.equal(body.intent,action==="audit"?"submit":"save")
  assert.equal(page.events.filter(([type])=>type==="create").length,action==="saveNew"?1:0)
  assert.equal(page.events.filter(([type])=>type==="bound").length,1)
})

const accountConflict=()=>new Response("",{status:409,headers:{"X-Account-Conflict":"true"}})
for(const [status,notice] of [[403,/权限不足/],[404,/记录不存在/],[409,/版本或状态/],["账套",/账套已切换/]]){
  test("首次开单或核对收到 "+status+" 保留原请求与真实提示",async t=>{
    const bodies=[]
    const page=await reportPage(t,null,(url,init)=>{
      if(url.includes("products/"))return Response.json({activeInspection:fixtureSpec})
      bodies.push(init.body)
      return status==="账套"?accountConflict():new Response("",{status})
    })
    await page.choose({id:"p"})
    await page.act("saveNew")
    assert.equal(page.pendingOpen.value,true)
    assert.match(page.message.value,notice)
    await page.act("saveNew")
    await page.retryOpening()
    assert.match(page.message.value,notice)
    assert.equal(page.editable.value,false)
    assert.equal(bodies.length,2)
    assert.equal(bodies[0],bodies[1])
    assert.ok(!page.events.some(([type])=>type==="create"))
  })
}

test("确认打印遇账套冲突保留原提示并退出预览",async t=>{
  let reads=0
  const page=await reportPage(t,fixtureReport,()=>++reads===1?Response.json(fixtureReport):accountConflict())
  await page.act("print")
  await page.verifyPrint(true)
  assert.equal(page.preview.value,false)
  assert.equal(page.stale.value,false)
  assert.match(page.message.value,/账套已切换/)
  assert.equal(page.prints.length,0)
})

test("关闭预览立即取消二次读取，晚到的响应无法打印，后续打印失败可见",async t=>{
  let reads=0,signal
  const pending=Promise.withResolvers()
  const page=await reportPage(t,fixtureReport,(_,init)=>{
    if(++reads!==2)return Response.json(fixtureReport)
    signal=init.signal
    return pending.promise
  })
  await page.act("print")
  page.paper.value={}
  const checking=page.verifyPrint(true)
  assert.equal(signal.aborted,false)
  page.closePrint()
  assert.equal(signal.aborted,true)
  pending.resolve(Response.json(fixtureReport))
  await checking
  assert.equal(page.checkingPrint.value,false)
  assert.equal(page.preview.value,false)
  assert.equal(page.prints.length,0)
  await page.act("print")
  await page.verifyPrint(true)
  page.prints[0][1](true)
  assert.equal(page.preview.value,false)
  assert.match(page.message.value,/打印未完成/)
})

test("预览前重读，跨端反审、作废、删除、编号或版本变化一律拒打，保留本页草稿",async t=>{
  let response=fixtureReport
  const page=await reportPage(t,fixtureReport,()=>Response.json(response))
  page.rows.value[0].value="42.012";page.changed()
  response={...fixtureReport,revision:2}
  await page.act("print")
  assert.equal(page.preview.value,false)
  assert.equal(page.stale.value,true)
  assert.equal(page.rows.value[0].value,"42.012")
  assert.equal(page.dirty.value,true)
})

for(const change of ["DRAFT","VOIDED","编号","版本","删除","撤权","正常"])test("打印确认重读已审核报告 · "+change,async t=>{
  const audited={...fixtureReport,status:"PASSED",revision:3}
  let reads=0
  const page=await reportPage(t,audited,()=>{
    if(++reads===1)return Response.json(audited)
    if(change==="删除" || change==="撤权")return new Response("",{status:change==="删除"?404:403})
    const patch=change==="正常"?{}:change==="编号"?{reportNo:"JY-9"}:change==="版本"?{revision:4}:{status:change}
    return Response.json({...audited,...patch})
  })
  await page.act("print")
  assert.equal(page.preview.value,true)
  page.paper.value={}
  await page.verifyPrint(true)
  assert.equal(reads,2)
  assert.equal(page.prints.length,change==="正常"?1:0)
  assert.equal(page.preview.value,change==="正常")
})

test("质量请求统一中文网络与解析提示，反审不携作废原因，删除同载重试保留请求号",async t=>{
  const calls=[]
  t.mock.method(globalThis,"fetch",async(_,init)=>{
    calls.push(JSON.parse(init.body))
    if(calls.length===1)throw TypeError("Failed to fetch")
    if(calls.length===2)return new Response("broken")
    return Response.json({deleted:true})
  })
  const api=qualityApi("A",new AbortController().signal)
  await assert.rejects(api.change(fixtureReport,"unaudit","旧原因"),/网络连接中断/)
  assert.ok(!("reason" in calls[0]))
  await assert.rejects(api.discard(fixtureReport),/无法读取服务器回执/)
  await api.discard(fixtureReport)
  assert.deepEqual(calls[1],calls[2])
})
