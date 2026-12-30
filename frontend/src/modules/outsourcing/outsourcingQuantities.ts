import { formatDecimal } from "../../shared/ui-constitution/numberFormat.ts"
export function pushAvailability(kind: string, remaining: number) {
  const workOrder = kind === "workOrder";
  const receipt = kind === "receipt";
  const available = remaining > 0;
  return {
    primary: workOrder || (receipt && available),
    secondary: (workOrder || receipt) && available,
    hint: available ? "" : workOrder ? "已足额入库，请查看已有委外产品入库单。"
      : receipt ? "已全部处置，请查看已有委外产品退货单或报废单。" : ""
  };
}

// 委外数量按万分之一计数，避免汇总时累积浮点误差。
export function quantityTotal(rows: readonly { remainingQty: string | number }[]) {
  let total = 0n;
  for (const { remainingQty } of rows) {
    const text = typeof remainingQty === "number" ? formatDecimal(remainingQty, "quantity", 4, false) : remainingQty.trim();
    if (!/^\d+(?:\.\d{1,4})?$/.test(text)) continue;
    const [whole, fraction = ""] = text.split(".");
    total += BigInt(whole) * 10000n + BigInt(fraction.padEnd(4, "0"));
  }
  const tail = String(total % 10000n).padStart(4, "0").replace(/0+$/, "");
  return String(total / 10000n) + (tail ? "." + tail : "");
}
