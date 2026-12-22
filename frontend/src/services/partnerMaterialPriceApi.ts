export type Side = "customer" | "supplier";
export type Choice = { id: string; code: string; name: string };
export type Price = { currency_code: string; unit_price: string; tax_rate: number; tax_included: boolean; version: number };
export type Mapping = {
  id: string; partner_name: string; product_code: string; product_name: string;
  partner_product_code: string; partner_product_name: string; enabled: boolean;
  is_default: boolean; version: number; prices: Price[];
};
export type Audit = {
  cursor: string; operated_at: string; operator_name: string; reason: string; source: string; currency_code: string;
  old_unit_price: string | null; new_unit_price: string; old_tax_rate: number; new_tax_rate: number;
  old_tax_included: boolean; new_tax_included: boolean;
};

export function partnerMaterialPriceApi(side: Side, account: string, signal: AbortSignal) {
  return async function request<T>(path: string, method = "GET", data?: unknown): Promise<T> {
    const response = await fetch("/api/master-data/" + side + "-material-prices/" + path, {
      method, signal, headers: { "Content-Type": "application/json", "X-Account-Set-Id": account },
      body: data ? JSON.stringify(data) : undefined
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.message || result.detail || "操作失败，请刷新后重试");
    return result;
  };
}
