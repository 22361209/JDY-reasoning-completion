// PostgreSQL NUMERIC(18,4) and NUMERIC(9,4). Keep typed digits until validation.
export function scaled(value: string | number, integers = 14): bigint | null {
  const raw = String(value).trim();
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(raw)) return null;
  const [whole, fraction = ""] = raw.split(".");
  if (whole.replace(/^0+/, "").length > integers || fraction.replace(/0+$/, "").length > 4) return null;
  return BigInt(whole || "0") * 10000n + BigInt(fraction.slice(0, 4).padEnd(4, "0"));
}

export function unitQuantity(material: string | number, product: string | number): string {
  const m = scaled(material);
  const p = scaled(product);
  if (!m || !p) return "0";
  const result = (m * 10000n + p / 2n) / p;
  return String(result / 10000n) + "." + String(result % 10000n).padStart(4, "0");
}

export function lossUsage(line: { materialQty: string | number; productQty: string | number; fixedLossQty: string | number; lossRate: string | number }) {
  const unit = scaled(unitQuantity(line.materialQty, line.productQty));
  const rate = scaled(line.lossRate, 5);
  const fixed = scaled(line.fixedLossQty);
  if (!unit || fixed === null || rate === null) return "—";
  const value = unit + fixed + (unit * rate + 500000n) / 1000000n;
  return String(value / 10000n) + "." + String(value % 10000n).padStart(4, "0");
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
