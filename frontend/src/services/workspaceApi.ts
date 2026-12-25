export type WorkspaceRequest = { accountSetId: string; signal?: AbortSignal };
export type PasteRequest = {
  documentType: string;
  codeMode: "OWN" | "PARTNER" | "BOTH";
  partnerId?: string;
  items: { rowIndex: number; rawCode: string; rawWarehouse?: string }[];
};
export type PasteCandidate = {
  productId: string; code: string; name: string; spec: string; unit: string; matchKind: "OWN" | "PARTNER" | "OE";
};
export type PasteRow = {
  rowIndex: number; status: "UNIQUE" | "NOT_FOUND" | "CANDIDATES"; candidates: PasteCandidate[];
  warehouseCode?: string; warehouseStatus?: "WAREHOUSE_UNRESOLVED";
};
export type LineQuery = {
  documentType: string; productCode?: string; productId?: string; warehouseCode?: string; partnerId?: string; partnerCode?: string; billNo?: string;
};
export type LineContext = {
  stocks?: { warehouseCode: string; warehouseName: string; onHand: string; reserved: string; available: string }[];
  recentPrices?: { sourceType: "sales-out" | "purchase-in"; billNo: string; billDate: string; currency: string; taxUnitPrice: string }[];
  documentChain?: { relation: "UPSTREAM" | "DOWNSTREAM"; documentType: string; billNo: string; billDate: string; status: string }[];
};
export type SearchHit = {
  kind: "document" | "product" | "oe"; code: string; displayName: string;
  documentType?: string; billNo?: string; status?: string; matchedOe?: string;
};
type Row = Record<string, unknown>;
type Result<T> = { ok: true; data: T } | { ok: false; status: number; message: string; accountConflict: boolean; aborted?: boolean };
const object = (x: unknown): x is Row => !!x && typeof x === "object" && !Array.isArray(x);
const strings = (x: Row, ...keys: string[]) => keys.every(key => typeof x[key] === "string");
const decimals = (x: Row, ...keys: string[]) => keys.every(key => typeof x[key] === "string" && /^-?\d+(\.\d+)?$/.test(x[key]));
const rows = (x: unknown, limit: number, valid: (row: Row) => boolean) =>
  Array.isArray(x) && x.length <= limit && x.every(row => object(row) && valid(row));

async function request<T>(path: string, options: WorkspaceRequest, valid: (data: Row) => boolean,
    query?: Record<string, string | undefined>, body?: PasteRequest): Promise<Result<T>> {
  const aborted = () => ({ ok: false as const, status: 0, accountConflict: false, aborted: true, message: "" });
  if (options.signal?.aborted) return aborted();
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined && (key === "q" || value.trim())) params.set(key, value.trim());
  }
  const failure = (status: number, accountConflict = false) => ({
    ok: false as const, status, accountConflict, message: accountConflict ? "账套已切换，请刷新后重试" : "查询失败，请核对后重试"
  });
  if (body && body.items.some(item => !Number.isSafeInteger(item?.rowIndex) || item.rowIndex < 0)) return failure(400);
  if (!options.accountSetId.trim()) return failure(409, true);
  try {
    const response = await fetch(path + (params.size ? "?" + params : ""), {
      method: body ? "POST" : "GET", signal: options.signal, cache: "no-store",
      headers: { "X-Account-Set-Id": options.accountSetId.trim(), ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined
    });
    if (options.signal?.aborted) return aborted();
    if (!response.ok) return failure(response.status, response.headers?.get?.("X-Account-Conflict") === "true");
    const data: unknown = await response.json();
    if (options.signal?.aborted) return aborted();
    if (!object(data) || !valid(data)) return failure(response.status);
    return { ok: true, data: data as T };
  } catch (err) {
    if (options.signal?.aborted || (err as { name?: string })?.name === "AbortError") return aborted();
    return failure(0);
  }
}

export function resolvePasteItems(body: PasteRequest, options: WorkspaceRequest) {
  return request<{ items: PasteRow[] }>("/api/workspace/paste-resolve", options, data =>
    Array.isArray(data.items) && data.items.length === body.items.length && rows(data.items, 200, row =>
      Number.isSafeInteger(row.rowIndex) && Number(row.rowIndex) >= 0 && Array.isArray(row.candidates) &&
      row.status === (row.candidates.length === 0 ? "NOT_FOUND" : row.candidates.length === 1 ? "UNIQUE" : "CANDIDATES") &&
      (row.warehouseCode === undefined || typeof row.warehouseCode === "string") &&
      (row.warehouseStatus === undefined || row.warehouseStatus === "WAREHOUSE_UNRESOLVED") &&
      rows(row.candidates, 10, c => strings(c, "productId", "code", "name", "spec", "unit", "matchKind") &&
        ["OWN","PARTNER","OE"].includes(String(c.matchKind)))), undefined, body);
}

export function getWorkspaceLineContext(query: LineQuery, options: WorkspaceRequest) {
  return request<LineContext>("/api/workspace/line-context", options, data =>
    Object.keys(data).every(key => ["stocks","recentPrices","documentChain"].includes(key)) &&
    (data.stocks === undefined || rows(data.stocks, 20, x => strings(x, "warehouseCode", "warehouseName") &&
      decimals(x, "onHand", "reserved", "available"))) &&
    (data.recentPrices === undefined || rows(data.recentPrices, 3, x => strings(x, "billNo", "billDate", "currency") &&
      (x.sourceType === "sales-out" || x.sourceType === "purchase-in") && decimals(x, "taxUnitPrice"))) &&
    (data.documentChain === undefined || rows(data.documentChain, 10, x => strings(x, "documentType", "billNo", "status", "billDate") &&
      (x.relation === "UPSTREAM" || x.relation === "DOWNSTREAM"))), query);
}

export function quickSearchWorkspace(q: string, options: WorkspaceRequest) {
  return request<{ items: SearchHit[]; message?: string }>("/api/workspace/quick-search", options, data =>
    (data.message === undefined || data.message === "检索超时，请缩小范围") &&
    rows(data.items, 20, x => strings(x, "code", "displayName") && (x.kind === "product" ||
      (x.kind === "document" && strings(x, "documentType", "billNo", "status")) ||
      (x.kind === "oe" && strings(x, "matchedOe")))), { q });
}
