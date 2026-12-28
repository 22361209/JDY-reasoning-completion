import { onScopeDispose, ref, watch } from "vue";
import { movePin, type Preferences, type Summary } from "./model";
import { clientUuid } from "../../services/clientUuid";

class AccountConflict extends Error {}
class VersionConflict extends Error {}
class RequestTimeout extends Error {}

function message(error: unknown, fallback: string) {
  if (error instanceof AccountConflict) return "账套已切换，请刷新后重试";
  if (error instanceof VersionConflict) return "工作台偏好已在其他页面更新，请重新加载";
  if (error instanceof RequestTimeout) return "工作台请求超时，请重试";
  return fallback;
}

export function useWorkbench(scope: () => string, account: () => string, home: () => boolean) {
  const preferences = ref<Preferences>();
  const summary = ref<Summary>();
  const saving = ref(false);
  const layoutError = ref("");
  const summaryError = ref("");
  let layoutRequest: AbortController | undefined;
  let summaryRequest: AbortController | undefined;

  let retry: { payload: string; requestId: string } | undefined;

  async function request<T>(resource: string, controller: AbortController, body?: unknown): Promise<T> {
    const { signal } = controller;
    const timer = setTimeout(() => controller.abort(new RequestTimeout()), 15_000);
    const stopped = new Promise<never>((_, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    });
    async function send(): Promise<T> {
      const response = await fetch("/api/workbench/" + resource, {
        method: body ? "PUT" : "GET", signal, cache: "no-store",
        headers: { "X-Account-Set-Id": account(), ...(body ? { "Content-Type": "application/json" } : {}) },
        body: body ? JSON.stringify(body) : undefined
      });
      if (response.status === 409 && response.headers?.get?.("X-Account-Conflict") === "true") throw new AccountConflict();
      if (response.status === 409 && body) throw new VersionConflict();
      if (!response.ok) throw new Error(String(response.status));
      return response.json();
    }
    try {
      return await Promise.race([send(), stopped]);
    } finally {
      clearTimeout(timer);
    }
  }

  async function layout(body?: Preferences | { reset: true }) {
    if (!scope() || saving.value || (body && !preferences.value)) return;
    layoutRequest?.abort();
    const controller = layoutRequest = new AbortController();
    saving.value = Boolean(body);
    layoutError.value = "";
    try {
      let command;
      if (body) {
        const expectedVersion = preferences.value!.version;
        const change = "reset" in body ? { reset: true, expectedVersion }
          : { pinnedEntries: body.pinnedEntries, visibleSections: body.visibleSections, expectedVersion };
        const payload = JSON.stringify(change);
        if (retry?.payload !== payload) retry = { payload, requestId: clientUuid() };
        command = { ...change, requestId: retry.requestId };
      }
      const result = await request<Preferences>("preferences", controller, command);
      if (!controller.signal.aborted) {
        retry = undefined;
        preferences.value = result;
      }
    } catch (error) {
      if (controller === layoutRequest && (!controller.signal.aborted || error instanceof RequestTimeout)) {
        layoutError.value = message(error, body ? "工作台保存失败，请重新加载" : "工作台偏好加载失败");
      }
    } finally {
      if (controller === layoutRequest) saving.value = false;
    }
  }

  async function refresh() {
    summaryRequest?.abort();
    summary.value = undefined;
    summaryError.value = "";
    if (!scope() || !home()) return;
    const controller = summaryRequest = new AbortController();
    try {
      const result = await request<Summary>("summary", controller);
      if (!controller.signal.aborted) summary.value = result;
    } catch (error) {
      if (controller === summaryRequest && (!controller.signal.aborted || error instanceof RequestTimeout)) {
        summaryError.value = message(error, "工作台数据加载失败");
      }
    }
  }

  watch(scope, () => {
    layoutRequest?.abort();
    retry = undefined;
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
      version: prefs.version,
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
