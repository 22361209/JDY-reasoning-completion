import { useSessionStore } from "../stores/session";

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
  const session = useSessionStore();
  const scope = session.masterDataSessionKey.value;
  function checkScope() {
    if (signal.aborted || !account || session.accountSetId.value !== account || !scope || scope !== session.masterDataSessionKey.value)
      throw new DOMException("适配工作区已关闭或账套已切换", "AbortError");
  }
  async function request<T>(path: string, body?: unknown, method = body ? "PUT" : "GET"): Promise<T> {
    checkScope();
    const response = await fetch("/api/master-data/fitment/" + path, {
      signal, method,
      headers: { "X-Account-Set-Id": account, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined
    });
    checkScope();
    const result = await response.json();
    checkScope();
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
