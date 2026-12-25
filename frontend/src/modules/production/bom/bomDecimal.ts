// PostgreSQL NUMERIC(18,4) and NUMERIC(9,4). Keep typed digits until validation.
export function scaled(value: string | number, integers = 14): bigint | null {
  const raw = String(value).trim();
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(raw)) return null;
  const [whole, fraction = ""] = raw.split(".");
  if (whole.replace(/^0+/, "").length > integers || fraction.replace(/0+$/, "").length > 4) return null;
  return BigInt(whole || "0") * 10000n + BigInt(fraction.slice(0, 4).padEnd(4, "0"));
}

// Display boundary only. Never feed this rounded text back into demand or loss calculations.
function display(numerator: bigint, denominator: bigint): string {
  const result = (numerator * 10000n + denominator / 2n) / denominator;
  return String(result / 10000n) + "." + String(result % 10000n).padStart(4, "0");
}

export function unitQuantity(material: string | number, product: string | number): string {
  const m = scaled(material);
  const p = scaled(product);
  if (!m || !p) return "0";
  return display(m, p);
}

export function lossUsage(line: { materialQty: string | number; productQty: string | number; fixedLossQty: string | number; lossRate: string | number }) {
  const m = scaled(line.materialQty);
  const p = scaled(line.productQty);
  const rate = scaled(line.lossRate, 5);
  const fixed = scaled(line.fixedLossQty);
  if (!m || !p || fixed === null || rate === null) return "—";
  // Rates are percentages scaled by 10^4, fixed quantities are scaled by 10^4.
  return display(m * (1000000n + rate) + fixed * p * 100n, p * 1000000n);
}

export function duplicateCodes(lines: { materialCode: string }[]) {
  const codes = new Set<string>();
  const repeated = new Set<string>();
  for (const line of lines) {
    const code = line.materialCode.trim();
    if (code && codes.has(code)) repeated.add(code);
    codes.add(code);
  }
  return [...repeated].join("、");
}

export function bomPasteError(code:string,parent:string,qty:string) {
  return code===parent.trim() ? "母件不能作为自身子件" : !scaled(qty) || (qty.split(".")[1]?.length??0)>4 ? "用量必须大于零且最多四位小数" : "";
}
