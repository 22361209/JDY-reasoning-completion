import { formatDecimal } from "../../../shared/ui-constitution/numberFormat.ts"
import { scaled, multiplyMoney, sumMoney } from "../../../app/tradeMath.ts"

export type Size = { length: number; width: number; height: number }
export type Measurement = Size & { gross: number }
export type Account = { owner: string; id: string }
export type Bank = Account & { currency: string; name: string; number: string; swift: string }
export type Seller = { id: string; title: string; banks: Bank[] }
export type Branch = { customer: string; title: string; address: string; id: string }
export type Shipment = {
  id: string; code: string; name: string; customerCode: string; customerName: string
  qty: number; pack: number; box: Size; unitNet: string; unitGross: string; price: string
  original: Account; deposit?: Account; customer: string; currency: string
}
export type Deck = Size & { tare: number; limit: number; maxBoxes: number }
export type Source = {
  tenantId?: string; documentId?: string
  lines: Shipment[]; sellers: Seller[]; branches: Branch[]; deck: Deck
}

export const containers = {
  "20GP": { length:589, width:235, height:239, door:228, cbm:28, kg:21500 },
  "40GP": { length:1203, width:235, height:239, door:228, cbm:58, kg:26500 },
  "40HQ": { length:1203, width:235, height:269, door:258, cbm:68, kg:26500 },
  LCL: null
}
export type Container = keyof typeof containers

export function payment(lines: Shipment[], seller?: Seller, bank?: Bank, buyer?: Branch) {
  if (!lines.length || !seller || !buyer || !bank || bank.owner !== seller.id)
    return { error:"请核对卖方、银行账户及客户抬头", changed:false }
  const owner = (l: Shipment) => (l.deposit ?? l.original).owner
  if (lines.some(l => l.original.owner !== lines[0].original.owner || owner(l) !== owner(lines[0])))
    return { error:"不同收款主体禁止拼柜", changed:false }
  if (lines.some(l => l.currency !== bank.currency || l.customer !== buyer.customer))
    return { error:"币种或客户不一致，禁止合并", changed:false }
  const differs = (a: Account) => bank.owner !== a.owner || bank.id !== a.id
  return { error:"", changed:lines.some(l => differs(l.original) || !!l.deposit && differs(l.deposit)) }
}

type Part = { line: Shipment; units: number }
type Carton = Part[]
// Each dimension has up to eight decimal places in cm. The product has 30 in m³.
const volumeScale = 10n ** 30n
function fixed8(value: number) {
  if (!Number.isFinite(value) || value <= 0 || value > 100000000) return 0n
  const literal = value < 1e-6 ? formatDecimal(value, "quantity", 8, false) : String(value)
  if (Number(literal) !== value || !/^\d+(?:\.\d{1,8})?$/.test(literal)
      || literal.replace(".", "").replace(/^0+/, "").length > 15) return 0n
  return scaled(literal,8)
}
const positive = (v: number) => fixed8(v) > 0n
const volumeUnits = (s: Size) => fixed8(s.length) * fixed8(s.width) * fixed8(s.height)
// Convert to display numbers only after exact arithmetic and comparisons.
const display = (units: bigint, scale: number) => Number(String(units) + "e-" + scale)
const percent = (used: bigint, capacity: bigint) =>
  display((used * 10000n + capacity / 2n) / capacity, 2)
const dimensions = (s: Size) => [s.length,s.width,s.height]
const same = (a: Size, b: Size) => dimensions(a).every((v,i) => v === dimensions(b)[i])
const range = (start: number, count: number) => count === 1 ? String(start) : start + "-" + (start+count-1)
const exact = (value: bigint) => display(value,8)
const decimal = (v: string) => /^\d{1,9}(\.\d{1,8})?$/.test(v) && scaled(v,8) > 0n

function pack(lines: Shipment[], mix: boolean) {
  if (!lines.length || lines.length > 500 || new Set(lines.map(l => l.id)).size !== lines.length)
    throw Error("请核对发货明细，最多 500 行且不得重复")
  const boxes: Carton[] = []
  let tail: Carton = [], used = 0n, capacity = 1n
  for (const line of lines) {
    if (!Number.isSafeInteger(line.qty) || line.qty < 1 || line.qty > 2147483647 ||
        !Number.isSafeInteger(line.pack) || line.pack < 1 || line.pack > 2147483647 ||
        !line.box || !dimensions(line.box).every(positive) || !decimal(line.unitNet) ||
        !decimal(line.unitGross) || scaled(line.unitGross,8) < scaled(line.unitNet,8) || !decimal(line.price))
      throw Error("请核对发货数量、箱规、单价及净毛重")
    const full = Math.floor(line.qty / line.pack)
    if (boxes.length + full > 2000) throw Error("超过 2000 箱上限")
    for (let n = 0; n < full; n++) boxes.push([{ line, units:line.pack }])
    const units = line.qty % line.pack
    if (!units) continue
    const q = BigInt(units), size = BigInt(line.pack)
    if (tail.length && (!mix || !same(tail[0].line.box,line.box) || used*size+q*capacity > capacity*size)) {
      boxes.push(tail)
      tail = []
      used = 0n
      capacity = 1n
    }
    tail.push({ line, units })
    used = used*size + q*capacity
    capacity *= size
  }
  if (tail.length) boxes.push(tail)
  if (boxes.length > 2000) throw Error("超过 2000 箱上限")
  return boxes
}

// Optional counts split the continuous carton sequence at actual pallet boundaries.
export function plan(lines: Shipment[], deck: Deck, mix: boolean, actualCounts = "") {
  if (![...dimensions(deck),deck.limit,deck.tare].every(positive) ||
      !Number.isInteger(deck.maxBoxes) || deck.maxBoxes < 1 || deck.maxBoxes > 2000)
    throw Error("请核对托盘尺寸、自重及容量")
  const boxes = pack(lines,mix)
  const counts = actualCounts.trim() ? actualCounts.trim().split(/[,，\s]+/).map(Number) : []
  if (counts.length && (counts.length > 200 || counts.some(n => !Number.isInteger(n) || n <= 0) ||
      counts.reduce((a,b) => a+b,0) !== boxes.length)) throw Error("各托箱数之和必须等于 " + boxes.length + " 箱")
  const pallets = []
  for (let i = 0; i < boxes.length;) {
    const box = boxes[i][0].line.box
    const slots = (fixed8(deck.length) / fixed8(box.length)) * (fixed8(deck.width) / fixed8(box.width))
    const start = i
    if (counts.length) i += counts[pallets.length]
    else {
      if (!slots) throw Error("外箱超出托盘")
      while (i < boxes.length && i-start < deck.maxBoxes && same(box,boxes[i][0].line.box)) i++
    }
    const count = i-start
    const layers = slots ? (BigInt(count) + slots - 1n) / slots : 1n
    const height = exact(fixed8(deck.height) + layers * fixed8(box.height))
    const parts = boxes.slice(start,i).flat()
    const net = parts.reduce((n,p) => n + scaled(p.line.unitNet,8)*BigInt(p.units),0n)
    const gross = parts.reduce((n,p) => n + scaled(p.line.unitGross,8)*BigInt(p.units),fixed8(deck.tare))
    const groups = []
    for (let j = start; j < i;) {
      const first = j, carton = boxes[j++]
      const full = carton.length === 1 && carton[0].line.pack === carton[0].units
      while (full && j < i && boxes[j][0].line === carton[0].line && boxes[j][0].units === carton[0].units) j++
      groups.push({ range:range(first+1,j-first), type:carton.length > 1 ? "混装箱" : full ? "整箱" : "尾箱",
        detail:carton.map(p => p.line.code+" × "+p.units*(j-first)).join(" / ") })
    }
    if (pallets.length >= 200) throw Error("超过 200 托上限")
    pallets.push({ range:range(start+1,count), count, groups, netUnits:net, net:exact(net), qty:parts.reduce((n,p) => n+p.units,0),
      cartons:boxes.slice(start,i).map(carton => carton[0].line.box),
      estimate:{ length:deck.length, width:deck.width, height, gross:exact(gross) } })
  }
  const amounts = lines.map(l => multiplyMoney(l.qty,l.price))
  return { pallets, amounts, amount:sumMoney(amounts), qty:lines.reduce((n,l) => n+l.qty,0), boxes:boxes.length }
}

export function inspect(result: ReturnType<typeof plan>, type: Container, limit: number, measurements?: Measurement[]) {
  const c = containers[type]
  let totalUnits = 0n
  const pallets = result.pallets.map((p,i) => {
    const m = measurements ? measurements[i] : p.estimate
    const red: string[] = []
    const orange = !!m && Math.max(m.length,m.width)>115
    if (!m || ![...dimensions(m),m.gross].every(positive))
      return { ...p, red:["请填实测值"], orange, cbm:0, gross:0, missing:true }
    const units = volumeUnits(m)
    totalUnits += units
    if (fixed8(m.gross) < p.netUnits || fixed8(m.gross) > fixed8(limit)) red.push("毛重异常")
    if (p.cartons.some(b => b.height > m.height || Math.max(b.length,b.width) > Math.max(m.length,m.width)
        || Math.min(b.length,b.width) > Math.min(m.length,m.width))) red.push("外箱超托")
    if (units < p.cartons.reduce((total,b) => total+volumeUnits(b),0n)) red.push("体积不足")
    if (c) {
      if (m.length > c.length || m.width > c.width || m.height > c.height) red.push("超内径")
      if (m.height > c.door) red.push("超门高")
      if (fixed8(m.height)*2n > fixed8(c.height)) red.push("超叠高")
    }
    return { ...p, red, orange, cbm:display(units,30), gross:m.gross, missing:false }
  })
  const missing = pallets.some(p => p.missing)
  const cbm = display(totalUnits,30)
  const grossUnits = pallets.reduce((n,p) => n+fixed8(p.gross),0n)
  const kg = exact(grossUnits)
  const netUnits = pallets.reduce((n,p) => n+p.netUnits,0n)
  const capacity = c ? BigInt(c.cbm) * volumeScale : 0n
  const over = !!c && (totalUnits > capacity || grossUnits > fixed8(c.kg))
  return { pallets, missing, cbm, kg, netUnits, net:exact(netUnits), over, blocked:over || pallets.some(p => p.red.length),
    volume:c && !missing ? percent(totalUnits,capacity) : null, weight:c && !missing ? percent(grossUnits,fixed8(c.kg)) : null }
}
