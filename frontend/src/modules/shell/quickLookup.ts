import type { SearchHit } from "../../services/workspaceApi";

export function searchGroups(items: SearchHit[]) {
  return (["document", "product", "oe"] as const).map((kind, index) => ({
    title: ["业务单据", "物料档案", "OE 号码"][index],
    rows: items.filter(item => item.kind === kind)
  })).filter(group => group.rows.length);
}

export function createQuickLookup() {
  let generation = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let controller: AbortController | undefined;
  function cancel() {
    generation++;
    clearTimeout(timer);
    controller?.abort();
  }
  function schedule<T>(query: string, load: (q: string, signal: AbortSignal) => Promise<T>, apply: (result: T) => void) {
    cancel();
    const id = generation;
    const q = query.trim();
    if (q.length < 3) return;
    timer = setTimeout(async () => {
      controller = new AbortController();
      const result = await load(q, controller.signal);
      if (id === generation) apply(result);
    }, 200);
  }
  return { schedule, cancel };
}
