type Decimal = string | number | null | undefined;
export const validPrice = (v: Decimal) => /^\d{1,12}(?:\.\d{1,6})?$/.test(String(v));
export const validRate = (v: Decimal) => validPrice(v) && /[1-9]/.test(String(v));
const million = 1000000n;
function round(n: bigint, d: bigint): bigint {
  return n < 0n ? -round(-n, d) : (n + d / 2n) / d;
}
export function scaled(value: Decimal, places: number) {
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(String(value ?? ""));
  if (!match) return 0n;
  const fraction = match[3] ?? "";
  return round(BigInt(match[1] + match[2] + fraction) * 10n ** BigInt(places), 10n ** BigInt(fraction.length));
}
function fixed(n: bigint, places = 2): string {
  const digits = (n < 0n ? -n : n).toString().padStart(places + 1, "0");
  return (n < 0n ? "-" : "") + digits.slice(0,-places) + "." + digits.slice(-places);
}
// Multiply unrounded decimal operands first, then round once to cents (HALF_UP).
export function multiplyMoney(qty: Decimal, price: Decimal) {
  const parts = [qty, price].map(value => /^([+-]?\d+)(?:\.(\d+))?$/.exec(String(value)));
  const [a, b] = parts;
  if (!a || !b) return "";
  const left = a[2] ?? "", right = b[2] ?? "";
  const product = BigInt(a[1] + left) * BigInt(b[1] + right);
  return fixed(round(product * 100n, 10n ** BigInt(left.length + right.length)));
}

export const unitText = (n: Decimal) => n == null || n === "" ? "—" : fixed(scaled(n,6),6);
export const money = (n: Decimal) => fixed(scaled(n,2));
export const sumMoney = (values: Decimal[]) => fixed(values.reduce<bigint>((s,v) => s + scaled(v,2),0n));
function amounts(net: bigint, gross: bigint) {
  return { amount: fixed(net), taxAmount: fixed(gross-net), priceTaxTotal: fixed(gross) };
}
export function tradeAmounts(qty: Decimal, price: Decimal, tax: Decimal, included = false) {
  const factor = million + scaled(tax ?? 13,4);
  const unit = scaled(price,6);
  const entered = round(unit * scaled(qty,6), 10000000000n);
  const net = included && factor > 0n ? round(entered * million, factor) : entered;
  return {
    ...amounts(net, included ? entered : round(net * factor, million)),
    taxInclusiveUnitPrice: fixed(included ? unit : round(unit * factor, million),6)
  };
}
export function allocateFx(rows: {amount: Decimal; priceTaxTotal: Decimal}[], fx: Decimal) {
  if (!validRate(fx)) return;
  const rate = scaled(fx,6);
  const convert = (n: bigint) => round(n * rate, million);
  const source = rows.map(r => [scaled(r.amount,2),scaled(r.priceTaxTotal,2)]);
  const negative=source.some(pair=>pair[1]<0n) && source.every(pair=>pair[1]<=0n);
  if (negative) source.forEach(pair=>{pair[0]=-pair[0]; pair[1]=-pair[1];});
  const signed=(n:bigint,g:bigint)=>negative?amounts(-n,-g):amounts(n,g);
  const lines = source.map(pair => pair.map(convert));
  const sum = (pairs: bigint[][], i: number) => pairs.reduce((s,p) => s+p[i],0n);
  const header = [0,1].map(i => convert(sum(source,i)));
  let dn = header[0]-sum(lines,0), dg = header[1]-sum(lines,1);
  function apply(i: number, n: bigint, g: bigint) {
    if (!source[i][1] || n < 0n || g < n) return;
    dn -= n-lines[i][0];
    dg -= g-lines[i][1];
    lines[i] = [n,g];
  }
  for (let i=lines.length-1; i>=0 && (dn || dg); i--) apply(i, lines[i][0]+dn, lines[i][1]+dg);
  const sign = (n: bigint) => n > 0n ? 1n : n < 0n ? -1n : 0n;
  while (dn || dg) {
    const before = [dn,dg];
    for (let i=lines.length-1; i>=0 && (dn || dg); i--) {
      const [net,gross] = lines[i];
      let n = net+sign(dn), g = gross+sign(dg);
      if (n < 0n) n = 0n;
      if (g < n && n > gross) n = net;
      apply(i,n,g < n ? gross : g);
    }
    if (dn === before[0] && dg === before[1]) return;
  }
  return {header: signed(header[0],header[1]), lines: lines.map(([n,g]) => signed(n,g))};
}

export function adjustedPrice(value: Decimal, factor: string, operator: string) {
  if (!validPrice(value) || !/^-?\d{1,12}(?:\.\d{1,6})?$/.test(factor)) return null;
  const a = scaled(value,6), b = scaled(factor,6);
  if (operator === "/" && b === 0n) return null;
  const result = operator === "+" ? a+b : operator === "-" ? a-b : operator === "*" ? round(a*b,million)
    : operator === "/" ? b < 0n ? 0n : round(a*million,b) : a;
  return fixed(result < 0n ? 0n : result,6);
}

export function sameRate(a:Decimal,b:Decimal) {
  return validRate(a) && validRate(b) && scaled(a,6)===scaled(b,6);
}
export function sumExact(values:Decimal[],places:number) {
  const total=values.reduce<bigint>((sum,v)=>sum+scaled(String(v??0).replace(/,/g,""),places),0n);
  const result=fixed(total,places);
  return places===2?result:result.replace(/0+$/,"").replace(/\.$/,"");
}
