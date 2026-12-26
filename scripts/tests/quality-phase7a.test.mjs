import test from "node:test"
import assert from "node:assert/strict"
import { appendReading, interval, judge, summarize } from "../../frontend/src/modules/quality/tolerance.ts"
import { drawingGesture, normalizedToViewport, viewportToNormalized, hitTest } from "../../frontend/src/modules/quality/drawingCanvas.ts"
import { draftStore, recoverPhotos } from "../../frontend/src/modules/quality/mobileDraftStore.ts"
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
      assert.equal(hitTest(p.x+2,p.y,[marker],view),marker)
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
