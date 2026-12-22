export interface Model {
  id: string;
  nameZh: string;
  nameEn: string;
  aliases: string[];
}

export interface FitmentRow {
  id?: string;
  modelId?: string;
  nameZh?: string;
  nameEn?: string;
  oeNo?: string;
  primary: boolean;
  sortNo: number;
  remark?: string;
  createModel?: boolean;
}

export interface Fitment {
  id: string;
  version: number;
  enabled: boolean;
  vehicles: FitmentRow[];
  oes: FitmentRow[];
}

export function fitmentApi(account: string, id: string, signal: AbortSignal) {
  async function request<T>(path: string, body?: unknown, method = body ? "PUT" : "GET"): Promise<T> {
    const response = await fetch("/api/master-data/fitment/" + path, {
      signal, method,
      headers: { "X-Account-Set-Id": account, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined
    });
    const result = await response.json();
    if (!response.ok) throw result;
    return result;
  }
  const product = "products/" + encodeURIComponent(id);
  return {
    request,
    load: () => request<Fitment>(product),
    suggest: (q: string) => request<Model[]>("models?q=" + encodeURIComponent(q)),
    preview: (data: Fitment) => request<{ sources: { code: string }[]; confirmation?: string }>(
      product + "/preview", { expectedVersion: data.version, oes: data.oes }, "POST"),
    save: (data: Fitment, confirmation?: string) => request<Fitment>(product, {
      expectedVersion: data.version, vehicles: data.vehicles, oes: data.oes, confirmation
    })
  };
}
