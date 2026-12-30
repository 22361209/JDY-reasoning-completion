import { onScopeDispose, ref, watch } from "vue";
import { movePin, type Preferences, type Summary } from "./model";
import { clientUuid } from "../../services/clientUuid";

class AccountConflict extends Error {}
class VersionConflict extends Error {}
class RequestTimeout extends Error {}
class PermissionCheck extends Error {
  readonly denied: boolean;
  constructor(denied: boolean) { super(); this.denied = denied; }
}

function verifyPermissions() {
  window.dispatchEvent(new Event("partner-permission-refresh"));
}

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
      if (response.status === 400 || response.status === 403) throw new PermissionCheck(response.status === 403);
      if (!response.ok) throw new Error(String(response.status));
      return response.json();
    }
    try {
      return await Promise.race([send(), stopped]);
    } finally {
      clearTimeout(timer);
    }
  }

  function invalidateLayout(reason?: PermissionCheck) {
    layoutRequest?.abort();
    summaryRequest?.abort();
    preferences.value = undefined;
    summary.value = undefined;
    layoutError.value = "工作台权限或设置已变化，请重新加载";
    if (!reason || (reason.denied && !window.__bldFetchWrapped)) verifyPermissions();
  }

  // Preferences and the summary can finish in either order, even across a role edit.
  function reconcile() {
    const data = summary.value;
    if (!preferences.value || !data?.deadlines) return;
    const production = Boolean(data.productionTaskDeadlines || data.deadlines.productionTask
      || data.approvals?.some(group => group.type === "productionTask"));
    if (production !== preferences.value.productionReadable) invalidateLayout();
  }

  async function loadLayout(body?: Preferences | { reset: true }) {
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
          : { pinnedEntries: body.pinnedEntries, visibleSections: body.visibleSections,
              sectionOrder: body.sectionOrder, deadlineCardOrder: body.deadlineCardOrder, expectedVersion };
        const payload = JSON.stringify(change);
        if (retry?.payload !== payload) retry = { payload, requestId: clientUuid() };
        command = { ...change, requestId: retry.requestId };
      }
      const result = await request<Preferences>("preferences", controller, command);
      if (!controller.signal.aborted) {
        retry = undefined;
        const previous = preferences.value;
        preferences.value = result;
        if (previous && previous.productionReadable !== result.productionReadable) {
          void refresh();
          verifyPermissions();
        } else reconcile();
      }
    } catch (error) {
      if (controller === layoutRequest && (!controller.signal.aborted || error instanceof RequestTimeout)) {
        if (error instanceof PermissionCheck) return invalidateLayout(error);
        layoutError.value = message(error, body ? "工作台保存失败，请重新加载" : "工作台偏好加载失败");
      }
    } finally {
      if (controller === layoutRequest) saving.value = false;
    }
  }

  function layout(body?: Preferences | { reset: true }) {
    if (!body && scope() && !saving.value) {
      preferences.value = undefined;
      void refresh();
      verifyPermissions();
    }
    return loadLayout(body);
  }

  async function refresh() {
    summaryRequest?.abort();
    summary.value = undefined;
    summaryError.value = "";
    if (!scope() || !home()) return;
    const controller = summaryRequest = new AbortController();
    try {
      const result = await request<Summary>("summary", controller);
      if (!controller.signal.aborted) {
        summary.value = result;
        reconcile();
      }
    } catch (error) {
      if (controller === summaryRequest && (!controller.signal.aborted || error instanceof RequestTimeout)) {
        if (error instanceof PermissionCheck) return invalidateLayout(error);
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
    void loadLayout();
  }, { immediate: true, flush: "sync" });
  watch([scope, home], refresh, { immediate: true, flush: "sync" });
  onScopeDispose(() => { layoutRequest?.abort(); summaryRequest?.abort(); });

  function toggle(id: string) {
    const prefs = preferences.value;
    if (!prefs) return;
    const pins = prefs.pinnedEntries;
    const adding = !pins.includes(id);
    void layout({
      ...prefs,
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
