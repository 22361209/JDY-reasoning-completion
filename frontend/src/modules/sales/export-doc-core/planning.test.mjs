import test from "node:test"
import assert from "node:assert/strict"
import { inspect, payment, plan } from "./planning.ts"

const original = { owner:"factory", id:"A" }
const agent = { owner:"agent", id:"B" }
const deck = { length:110, width:100, height:15, maxBoxes:12, tare:12, limit:800 }
const line = (id, qty) => ({
  id, code:id, qty, original, pack:10, box:{ length:40, width:30, height:20 },
  customer:"C", currency:"USD", unitNet:"0.13245678", unitGross:"0.15", price:"2.78"
})
const lines = [line("A",123),line("B",25)]
const draft = plan(lines,deck,true)

test("整箱与混装尾箱共用箱号，托重、单价和金额保持精度", () => {
  assert.equal(draft.qty,148)
  assert.equal(draft.amount,"411.44")
  assert.deepEqual(draft.pallets.map(p => p.range),["1-12","13-15"])
  assert.deepEqual(draft.pallets[1].groups[1],{ range:"15", type:"混装箱", detail:"A × 3 / B × 5" })
  assert.equal(plan(lines,deck,false).boxes,16)
  const fit = inspect(draft,"20GP",800)
  assert.equal(fit.kg,46.2)
  assert.equal(fit.net,19.60360344)
  assert.equal(fit.cbm,0.99)
  assert.equal(fit.blocked,false)
})

test("同箱型三份三分之一可恰好合并，不超装、不混箱型", () => {
  const thirds = ["A","B","C"].map(id => ({ ...line(id,1), pack:3 }))
  assert.equal(plan(thirds,deck,true).boxes,1)
  thirds[2].box.width = 32
  assert.equal(plan(thirds,deck,true).boxes,2)
  assert.equal(plan([line("A",6),line("B",5)],deck,true).boxes,2)
})

test("缺失箱规、零装箱数、重复明细或超量提前拒绝", () => {
  for (const patch of [{ pack:0 },{ box:null },{ qty:0 },{ qty:1.1 },{ qty:20001 },{ unitGross:"0.01" }])
    assert.throws(() => plan([{ ...line("A",1), ...patch }],deck,true))
  assert.throws(() => plan([line("A",1),line("A",1)],deck,true))
  assert.throws(() => plan(lines,{ ...deck,maxBoxes:0 },true))
})

test("实测及柜型边界，实磅不重复加木托，拼箱无整柜比率", () => {
  const read = (patch={},type="20GP") => inspect(draft,type,50000,
    draft.pallets.map(() => ({ length:115,width:115,height:119,gross:100,...patch })))
  assert.equal(read().kg,200)
  assert.equal(read().pallets[0].orange,false)
  assert.equal(read({ width:116 }).pallets[0].orange,true)
  assert.equal(read({ height:120 }).blocked,true)
  assert.equal(read({ height:120 },"40HQ").blocked,false)
  assert.deepEqual(read({ height:229,width:236 }).pallets[0].red,["超内径","超门高","超叠高"])
  assert.equal(read({ gross:11000 }).over,true)
  assert.equal(read({ length:589,width:230,height:115 }).over,true)
  assert.equal(read({ gross:10 }).blocked,true)
  assert.equal(read({ gross:0 }).volume,null)
  assert.equal(read({},"LCL").weight,null)
  assert.equal(inspect(draft,"20GP",20).blocked,true)
})

test("不同订单或定金主体不能拼柜，单单变更需二次确认", () => {
  const check = rows => payment(rows,{ id:original.owner },{ ...original,currency:"USD" },{ customer:"C" })
  assert.deepEqual(check(lines),{ error:"",changed:false })
  assert.equal(check([{ ...lines[0],deposit:agent }]).changed,true)
  assert.equal(check([{ ...lines[0],original:agent }]).changed,true)
  for (const patch of [{ original:agent },{ deposit:agent },{ currency:"CNY" },{ customer:"D" }])
    assert.ok(check([lines[0],{ ...lines[1],...patch }]).error)
  assert.ok(payment(lines,{ id:"other" },original,{ customer:"C" }).error)
})

test("按实装各托箱数重新绑定连续箱号，不漏发、不重复", () => {
  const actual = plan(lines,deck,true,"8，7")
  assert.deepEqual(actual.pallets.map(p => p.range),["1-8","9-15"])
  assert.deepEqual(actual.pallets.map(p => p.qty),[80,68])
  for (const counts of ["8,6","0,15","7.5,7.5","8,8"]) assert.throws(() => plan(lines,deck,true,counts))
  const fit = inspect(actual,"20GP",800,actual.pallets.map(() => ({ length:25,width:200,height:100,gross:50 })))
  assert.ok(fit.pallets[0].red.includes("外箱超托"))
})
