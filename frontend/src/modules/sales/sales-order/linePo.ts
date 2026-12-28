import type { OrderLineForm } from "../../../app/documentModel";

type PoLine = Pick<OrderLineForm, "productCode" | "customerPoNo">;

export function customerPoFill(lines: PoLine[]) {
  const value = lines.find(line => line.customerPoNo?.trim())?.customerPoNo?.trim();
  const targets = lines.filter(line => line.productCode?.trim() && !line.customerPoNo?.trim());
  if (!value || !targets.length) return;
  return () => {
    for (const line of targets) {
      if (line.productCode?.trim() && !line.customerPoNo?.trim()) line.customerPoNo = value;
    }
  };
}
