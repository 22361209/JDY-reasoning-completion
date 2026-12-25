// Fixed scale across quantity (4) and weight (up to 6 decimal places).
function scaled(value: unknown) {
  const text = String(value ?? "").trim();
  if (!/^-?\d{1,18}(?:\.\d{1,6})?$/.test(text)) return null;
  const [whole, fraction = ""] = text.split(".");
  return BigInt(whole + fraction.padEnd(6, "0"));
}
export function shortage(qty:unknown, available:unknown) {
  const demand = scaled(qty), stock = scaled(available);
  return demand !== null && demand > 0n && stock !== null && demand > stock;
}
export function weightWarning(total:unknown, pieces:unknown, unit:unknown) {
  const weight = scaled(total), count = scaled(pieces), base = scaled(unit);
  if (!weight || !count || !base || weight < 0n || count < 0n || base < 0n) return "";
  const expected = count * base;
  const delta = weight * 1000000n - expected;
  if ((delta < 0n ? -delta : delta) * 20n <= expected) return "";
  const avg = (weight * 10000n + count / 2n) / count;
  return "单件均重 " + avg / 10000n + "." + String(avg % 10000n).padStart(4,"0") + "，偏差超过 5%";
}
export function previousHeat(lines:{heatLotNo?:string}[], index:number) {
  return lines[index-1]?.heatLotNo?.trim() || "";
}

function decimal(n:bigint) {
  const fraction=String(n%1000000n).padStart(6,"0").replace(/0+$/,"");
  return String(n/1000000n)+(fraction ? "."+fraction : "");
}
export function pendingIssue(required:unknown,issued:unknown) {
  const a=scaled(required), b=scaled(issued);
  if (a===null || b===null || a<0n || b<0n) return "";
  return decimal(a>b ? a-b : 0n);
}
type Demand = { productCode:string; warehouseCode:string; qty:unknown };
export function stockKey(line:Demand) {
  return (line.productCode ?? "").trim()+"\0"+(line.warehouseCode ?? "").trim();
}
export function stockWarnings(lines:Demand[],stocks:Map<string,string>) {
  const totals=new Map<string,bigint>();
  for (const line of lines) {
    const key=stockKey(line), qty=scaled(line.qty);
    if (qty && qty>0n) totals.set(key,(totals.get(key) ?? 0n)+qty);
  }
  const warnings=new Map<string,string>();
  for (const [key,total] of totals) {
    const stock=scaled(stocks.get(key));
    if (stock!==null && total>stock) warnings.set(key,"本单同仓合计 "+decimal(total)+"，当前可用量 "+stocks.get(key));
  }
  return warnings;
}
