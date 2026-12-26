import test from "node:test"
import assert from "node:assert/strict"
import { appendReading, interval, judge, summarize } from "../../frontend/src/modules/quality/tolerance.ts"
import { normalizedToViewport, viewportToNormalized, hitTest } from "../../frontend/src/modules/quality/drawingCanvas.ts"
import { draftStore } from "../../frontend/src/modules/quality/mobileDraftStore.ts"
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
      assert.ok(viewportToNormalized(-28,14,view,true))
    }
  })
}

test("草稿隔离、恢复、清理取消延迟写、配额异常可重试", async () => {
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
  store.flush()
  assert.deepEqual(open("a:b","c").load(),data)
  assert.equal(open("a","b:c").load(),undefined)
  full = true
  store.save({ ...data, inputs:{} })
  store.flush()
  assert.match(warning,/保存失败/)
  assert.deepEqual(store.load(),data)
  full = false
  store.flush()
  assert.equal(warning,"")
  store.save(data)
  store.clear()
  await new Promise(resolve => setTimeout(resolve,300))
  assert.equal(map.size,0)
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
