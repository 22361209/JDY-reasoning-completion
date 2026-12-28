import { onScopeDispose, ref, watch } from "vue";
import { movePin, type Preferences, type Summary } from "./model";

export function useWorkbench(scope: () => string, account: () => string, home: () => boolean) {
  const preferences = ref<Preferences>();
  const summary = ref<Summary>();
  const saving = ref(false);
  const layoutError = ref("");
  const summaryError = ref("");
  let layoutRequest: AbortController | undefined;
  let summaryRequest: AbortController | undefined;

  async function request<T>(resource: string, signal: AbortSignal, body?: unknown): Promise<T> {
    const response = await fetch("/api/workbench/" + resource, {
      method: body ? "PUT" : "GET", signal, cache: "no-store",
      headers: { "X-Account-Set-Id": account(), ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined
    });
    if (!response.ok) throw new Error(String(response.status));
    return response.json();
  }

  async function layout(body?: Preferences | { reset: true }) {
    if (!scope() || saving.value) return;
    layoutRequest?.abort();
    const { signal } = layoutRequest = new AbortController();
    saving.value = Boolean(body);
    layoutError.value = "";
    try {
      const result = await request<Preferences>("preferences", signal, body);
      if (!signal.aborted) preferences.value = result;
    } catch {
      if (!signal.aborted) layoutError.value = body ? "工作台保存失败，请重新加载" : "工作台偏好加载失败";
    } finally {
      if (!signal.aborted) saving.value = false;
    }
  }

  async function refresh() {
    summaryRequest?.abort();
    summary.value = undefined;
    summaryError.value = "";
    if (!scope() || !home()) return;
    const { signal } = summaryRequest = new AbortController();
    try {
      const result = await request<Summary>("summary", signal);
      if (!signal.aborted) summary.value = result;
    } catch {
      if (!signal.aborted) summaryError.value = "工作台数据加载失败";
    }
  }

  watch(scope, () => {
    layoutRequest?.abort();
    preferences.value = undefined;
    layoutError.value = "";
    saving.value = false;
    void layout();
  }, { immediate: true, flush: "sync" });
  watch([scope, home], refresh, { immediate: true, flush: "sync" });
  onScopeDispose(() => { layoutRequest?.abort(); summaryRequest?.abort(); });

  function toggle(id: string) {
    const prefs = preferences.value;
    if (!prefs) return;
    const pins = prefs.pinnedEntries;
    const adding = !pins.includes(id);
    void layout({
      pinnedEntries: adding ? [...pins, id] : pins.filter(key => key !== id),
      visibleSections: adding ? { ...prefs.visibleSections, pins: true } : prefs.visibleSections
    });
  }

  function reorder(id: string, target: string) {
    const prefs = preferences.value;
    if (!prefs) return;
    const pins = movePin(prefs.pinnedEntries, id, target);
    if (pins !== prefs.pinnedEntries) void layout({ ...prefs, pinnedEntries: pins });
  }

  return { preferences, summary, saving, layoutError, summaryError, layout, refresh, toggle, reorder };
}
