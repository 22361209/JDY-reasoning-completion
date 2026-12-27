export const productReferencePriceFields = ["defaultSalePrice", "purchasePrice", "costPrice", "minSalePrice"] as const;

export function isProductReferencePriceField(name: string): boolean {
  return productReferencePriceFields.some((field) => field === name);
}

/** Keep NUMERIC(18,6) values as decimal text throughout the form and request. */
export function normalizeProductReferencePrice(rawValue: string): string | null {
  const value = rawValue.trim();
  if (!value) return null;
  if (!/^\d+(?:\.\d{1,6})?$/.test(value)) {
    throw new Error("须为非负十进制数，最多保留六位小数。");
  }
  const [whole, fraction = ""] = value.split(".");
  const integer = whole.replace(/^0+(?=\d)/, "");
  if (integer.length > 12) {
    throw new Error("不能超过 999999999999.999999。");
  }
  return `${integer}.${fraction.padEnd(6, "0")}`;
}
