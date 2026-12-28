import { scaled } from "../../production/bom/bomDecimal.ts";

export interface Tolerance {
  enabled: boolean;
  percent: string;
  pieces: string;
}

export interface BusinessParams {
  version: number;
  purchase: Tolerance;
  production: Tolerance;
  defaultTimeZone: string;
  directPurchaseIn: boolean;
}

export const DEFAULT_TOLERANCE = Object.freeze({ percent: "5", pieces: "10" });
export const PERMANENT_RULES = Object.freeze([
  "全链永久禁止负库存",
  "委外入库不超在制毛坯池",
  "各类退货/退料永久严格 ≤ 100%"
] as const);

function copyTolerance({ enabled, percent, pieces }: Tolerance): Tolerance {
  return { enabled, percent, pieces };
}

export function copyParams(value: BusinessParams): BusinessParams {
  return {
    version: value.version,
    purchase: copyTolerance(value.purchase),
    production: copyTolerance(value.production),
    defaultTimeZone: value.defaultTimeZone,
    directPurchaseIn: value.directPurchaseIn
  };
}

const scale = 10000n;
const hundredPercent = 100n * scale;

function decimal(value: bigint): string {
  const fraction = String(value % scale).padStart(4, "0").replace(/0+$/, "");
  return String(value / scale) + (fraction ? "." + fraction : "");
}

function percentValue(text: string) {
  const literal = text.trim();
  if (literal.length > 64 || !/^[0-9]+(?:\.[0-9]{1,4})?$/.test(literal)) return null;
  const value = scaled(literal, 64);
  return value !== null && value <= hundredPercent ? value : null;
}

function pieceValue(text: string) {
  return /^[0-9]{1,14}$/.test(text) ? BigInt(text) * scale : null;
}

export function toleranceError(rule: Tolerance): string {
  if (typeof rule.enabled !== "boolean") return "请选择是否允许超量";
  if (percentValue(rule.percent) === null) return "比例须为 0 至 100，最多四位小数";
  if (pieceValue(rule.pieces) === null) return "固定件数须为非负整数，最多 14 位";
  return "";
}

export function validationError(params: BusinessParams): string {
  if (!Number.isSafeInteger(params.version) || params.version < 0) return "版本无效，请重新加载";
  if (typeof params.directPurchaseIn !== "boolean") return "请选择是否允许无订单入库";
  for (const domain of ["purchase", "production"] as const) {
    const error = toleranceError(params[domain]);
    if (error) return (domain === "purchase" ? "采购" : "生产") + error;
  }
  return "";
}

export class ParameterInputError extends Error {}

export function normalizedParams(input: BusinessParams) {
  const error = validationError(input);
  if (error) throw new ParameterInputError(error);
  const result = copyParams(input);
  for (const rule of [result.purchase, result.production]) {
    rule.percent = decimal(percentValue(rule.percent)!);
    rule.pieces = decimal(pieceValue(rule.pieces)!);
  }
  return result;
}

// Only the purchasing caller supplies a material override. Explicit zero also cancels the fixed allowance.
export function previewLimit(original: string, rule: Tolerance, materialPercent?: string | null) {
  const qty = scaled(original);
  const override = materialPercent?.trim();
  const percent = percentValue(override || rule.percent);
  const fixed = pieceValue(rule.pieces);
  if (!qty || toleranceError(rule) || percent === null || fixed === null) return null;
  // A cap must never round up to the next executable quantity (NUMERIC(18,4)).
  const proportional = qty * percent / hundredPercent;
  const extra = !rule.enabled || (override && percent === 0n) ? 0n
    : proportional > fixed ? proportional : fixed;
  return { extra: decimal(extra), maximum: decimal(qty + extra) };
}

export function receiptProgress(ordered: string, received: string) {
  const order = scaled(ordered);
  const actual = scaled(received);
  if (order === null || actual === null) return null;
  return {
    remaining: decimal(order > actual ? order - actual : 0n),
    overLabel: actual > order ? "+" + decimal(actual - order) : ""
  };
}

// A saved snapshot can normalize "5.00" to "5". Preserve distinct invalid draft strings.
function sameNumber(left: string, right: string, parse: typeof percentValue) {
  const value = parse(left);
  return left === right || (value !== null && value === parse(right));
}

export function isDirty(draft: BusinessParams, saved: BusinessParams): boolean {
  return draft.defaultTimeZone !== saved.defaultTimeZone || draft.directPurchaseIn !== saved.directPurchaseIn ||
    (["purchase", "production"] as const).some(domain => {
      const a = draft[domain], b = saved[domain];
      return a.enabled !== b.enabled || !sameNumber(a.percent, b.percent, percentValue) || !sameNumber(a.pieces, b.pieces, pieceValue);
    });
}

export function canEdit(canManage: boolean, busy: boolean, draft: BusinessParams, saved: BusinessParams) {
  return canManage === true && !busy && draft.version === saved.version;
}

export function canSave(canManage: boolean, busy: boolean, draft: BusinessParams, saved: BusinessParams) {
  return canEdit(canManage, busy, draft, saved) && isDirty(draft, saved) && !validationError(draft);
}
