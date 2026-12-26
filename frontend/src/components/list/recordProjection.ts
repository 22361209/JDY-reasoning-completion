import type { ListFetchResult, ListQuery, ListResponse } from "../../services/listApi";

// Preserve server ordering. Detail rows can repeat a bill on both sides of a page break.
export async function projectBills(first: ListResponse, request: ListQuery,
  fetchPage: (query: ListQuery) => Promise<ListFetchResult>, current: () => boolean, byId = false) {
  // Trade JSON also preserves the pagination count as decimal text.
  const total = Number(first.total), pageSize = first.pageSize;
  if (!Number.isSafeInteger(total) || total < 0 || !Number.isSafeInteger(pageSize) || pageSize < 1) return;
  const numbers = new Set<string>();
  for (let page = 1; page <= Math.ceil(total / pageSize); page++) {
    if (!current()) return;
    const response = page === first.page ? {ok:true,data:first} : await fetchPage({
      ...request, page, pageSize, snapshotToken: first.snapshotToken ?? request.snapshotToken
    });
    const data = response.data;
    if (!current() || !response.ok || !data || data.page !== page || Number(data.total) !== total || data.pageSize !== pageSize ||
        (first.snapshotToken && first.snapshotToken !== data.snapshotToken) ||
        data.rows.length !== Math.min(pageSize, total - (page - 1) * pageSize)) return;
    for (const row of data.rows) {
      const bill = String((byId ? row.id : row.billNo ?? row.bill_no) ?? "").trim();
      if (!bill) return;
      numbers.add(bill);
    }
  }
  return [...numbers];
}

// A partial page is a navigation fallback only. It never supplies a document count.
export function sequenceForOpen(projected: string[] | undefined, visible: Record<string, unknown>[],
  pageFiltered: boolean, byId: boolean) {
  if (!pageFiltered && projected?.length) return projected;
  return [...new Set(visible.map(row => String((byId ? row.id : row.billNo ?? row.bill_no) ?? "").trim()).filter(Boolean))];
}
