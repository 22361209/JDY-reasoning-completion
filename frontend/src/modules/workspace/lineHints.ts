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
