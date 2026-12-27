import { scaled } from "../../../app/tradeMath.ts";

export const sources = { made: "自制", purchased: "外购", packaging: "包材", carton: "包材 · 纸箱" };
export interface Supplier { id: string; name: string; code: string }
export interface Offer extends Supplier {
  price: string; days: number | null; preferred: boolean;
  supplierPartNo?: string; supplierPartName?: string;
}
export interface Part {
  id: string; code: string; name: string; unit: string; source: keyof typeof sources;
  perKit: string; position: string; photo?: string; offers: Offer[];
  enabled: boolean; audited: boolean; isKit: boolean;
}
export interface Kit { id: string; code: string; name: string; parts: Part[] }
export interface OrderLine { id: string; kit: Kit; boxes: number }
export type Stock = ReadonlyMap<string, string>;
export interface ProductDraft {
  code: string; name: string; unit: string; position: string; perKit: string;
}
export interface SupplierDraft { name: string; currency: string; contact: string }
export interface QuickCreate {
  canCreateProduct: boolean; canCreateSupplier: boolean;
  createProduct?: (draft: ProductDraft) => Promise<Pick<Part, "id" | "name" | "code" | "unit">>;
  createKit?: (draft: Omit<Kit, "id">) => Promise<Pick<Kit, "id" | "name" | "code">>;
  createSupplier?: (draft: SupplierDraft) => Promise<Supplier>;
}

export function decimal(value: string, stock = false) {
  if (!(stock ? /^\d{1,18}(\.\d{1,8})?$/ : /^\d{1,12}(\.\d{1,8})?$/).test(value))
    throw new Error("请填写非负数，小数最多八位");
  return scaled(value, 8);
}
function quantity(value: string) {
  if (!/^\d{1,12}(\.\d{1,4})?$/.test(value)) throw new Error("请填写非负数量，小数最多四位");
  return scaled(value, 8);
}
export function leadDays(value: string | number | null) {
  return value === null || value === "" ? null : Number(value);
}
export function display(value: bigint) {
  const digits = value.toString().padStart(9, "0");
  return (digits.slice(0, -8) + "." + digits.slice(-8)).replace(/\.?0+$/, "");
}

// Project only business values, in field order independent of object or Map construction.
// Quotes cannot invalidate a warehouse count. Stock outside this recipe is irrelevant.
export function kitContent(kit: Kit, purpose: "edit" | "supply" | "packing", stock?: Stock) {
  return JSON.stringify([kit.id, kit.code, kit.name, kit.parts.map(p => [
    p.id, p.code, p.name, p.source, p.unit, decimal(p.perKit).toString(), p.position,
    p.enabled, p.audited, p.isKit, purpose === "supply" ? null : p.photo,
    purpose === "packing" ? null : p.offers.map(o => [
      o.id, o.code, o.name, o.preferred, o.price === "" ? null : decimal(o.price).toString(),
      o.days, o.supplierPartNo, o.supplierPartName
    ]),
    stock ? decimal(stock.get(p.id) ?? "0", true).toString() : null
  ])]);
}

function count(boxes: number) {
  if (!Number.isInteger(boxes) || boxes < 1 || boxes > 1_000_000)
    throw new Error("套数须为 1 至 1000000 的整数");
  return BigInt(boxes);
}

export function piecesPerKit(kit: Kit) {
  if (!kit.id.trim() || kit.id.trim() !== kit.id || kit.parts.length < 2 || kit.parts.length > 64)
    throw new Error("每套含纸箱共 2 至 64 行");
  const seen = new Set([kit.id]);
  let pieces = 0n, cartons = 0;
  for (const p of kit.parts) {
    const qty = quantity(p.perKit);
    if (!qty || !p.position.trim() || !p.enabled || p.isKit || !p.id.trim() || p.id.trim() !== p.id || seen.has(p.id))
      throw new Error("请检查子件启用状态、嵌套、重复、安装位置及用量");
    seen.add(p.id);
    if (p.source === "carton") {
      if (qty !== decimal("1")) throw new Error("每套须用一个纸箱");
      cartons++;
    } else if (p.source === "made" || p.source === "purchased") pieces += qty;
    else if (p.source !== "packaging") throw new Error("子件来源无效");
    if (p.offers.length > 3 || new Set(p.offers.map(o => o.id)).size !== p.offers.length
        || p.offers.filter(o => o.preferred).length > 1) throw new Error("供应商重复、超限或首选不唯一");
    for (const o of p.offers) {
      if (o.price !== "") decimal(o.price);
      if (!o.id.trim() || (o.days !== null && (!Number.isSafeInteger(o.days) || o.days < 0 || o.days > 2147483647)))
        throw new Error("供应商或交期无效");
    }
  }
  if (!pieces || cartons !== 1) throw new Error("须含产品子件及唯一纸箱");
  return display(pieces);
}

export function cloneKit(template: Kit, identity: Omit<Kit, "parts">, removed: Set<string>) {
  if (identity.id === template.id || identity.code.trim() === template.code)
    throw new Error("请使用新物料编码");
  const parts = template.parts.filter(p => !removed.has(p.id))
    .map(p => ({ ...p, offers: p.offers.map(o => ({ ...o })) }));
  if (parts.length + removed.size !== template.parts.length) throw new Error("模板已变更");
  const draft = { ...identity, parts };
  piecesPerKit(draft);
  return draft;
}

export function summarize(lines: OrderLine[], standalonePieces = "0") {
  let totalKits = 0n, total = quantity(standalonePieces);
  for (const { kit, boxes } of lines) {
    totalKits += count(boxes);
    total += decimal(piecesPerKit(kit), true) * count(boxes);
  }
  return { totalKits: totalKits.toString(), totalProductPieces: display(total),
    standalonePieces: display(quantity(standalonePieces)) };
}

export function pickRows(kit: Kit, boxes: number) {
  piecesPerKit(kit);
  const n = count(boxes);
  return kit.parts.map(p => ({ ...p, total: display(decimal(p.perKit) * n) }));
}

export function prefer(part: Part, supplier: string) {
  if (!part.offers.some(o => o.id === supplier)) throw new Error("供应商不在清单中");
  return { ...part, offers: part.offers.map(o => ({ ...o, preferred: o.id === supplier })) };
}
export function addSupplier(part: Part, supplier: Supplier) {
  if (part.source === "made" || part.offers.length >= 3 || part.offers.some(o => o.id === supplier.id))
    throw new Error("请检查供应商是否重复或已满三家");
  const offer = { ...supplier, preferred: true, price: "", days: null };
  return prefer({ ...part, offers: [...part.offers, offer] }, supplier.id);
}

export interface Gap extends Part { shortage: string; available: string; selected?: Offer }
export function split(kit: Kit, boxes: number, stock: Stock, switches: ReadonlyMap<string, string>) {
  const production: Gap[] = [], groups = new Map<string | null, Gap[]>();
  const bottlenecks: Part[] = [];
  let ready = count(boxes);
  for (const part of pickRows(kit, boxes)) {
    const available = decimal(stock.get(part.id) ?? "0", true);
    const shortage = decimal(part.total, true) - available;
    if (shortage <= 0n) continue;
    const possible = available / decimal(part.perKit);
    if (possible < ready) {
      ready = possible;
      bottlenecks.length = 0;
    }
    if (possible === ready) bottlenecks.push(part);
    const gap: Gap = { ...part, available: display(available), shortage: display(shortage) };
    if (part.source === "made") production.push(gap);
    else {
      const supplier = switches.get(part.id);
      gap.selected = part.offers.find(o => supplier ? o.id === supplier : o.preferred);
      if (supplier && !gap.selected) throw new Error("所选供应商已失效");
      const key = gap.selected?.price ? gap.selected.id : null;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(gap);
    }
  }
  return { ready: Number(ready), bottlenecks, production, groups };
}
