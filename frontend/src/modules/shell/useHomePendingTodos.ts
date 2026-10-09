import { onBeforeUnmount, ref, watch } from "vue";
import { fetchListRows } from "../../services/listApi";
import { pendingTodoCountQuery, type HomePendingTodoDefinition } from "./homePendingTodos";

export interface HomePendingTodoState {
  total: number | null;
  loading: boolean;
  forbidden: boolean;
  message: string;
}

export function useHomePendingTodos(options: {
  isActive: () => boolean;
  contextKey: () => string;
  definitions: () => readonly HomePendingTodoDefinition[];
}) {
  const states = ref<Record<string, HomePendingTodoState>>({});
  let revision = 0;
  let unmounted = false;

  watch(() => [options.isActive(), options.contextKey(), options.definitions().map((item) => item.listKey).join("|")], () => {
    const requestRevision = ++revision;
    // Only the visible home visit owns these values. Never reuse business counts
    // after navigation, login, permission changes, or an account-set switch.
    states.value = {};
    if (!options.isActive()) return;
    const context = options.contextKey();
    // Coalesce synchronous session assignments before issuing a fresh request.
    void Promise.resolve().then(async () => {
      if (!isCurrent(requestRevision, context)) return;
      const definitions = options.definitions();
      states.value = Object.fromEntries(definitions.map(({ listKey }) => [listKey, {
        total: null, loading: true, forbidden: false, message: ""
      }]));
      await Promise.all(definitions.map(async ({ listKey }) => {
        const result = await fetchListRows(listKey, pendingTodoCountQuery());
        if (!isCurrent(requestRevision, context) || !options.definitions().some((item) => item.listKey === listKey)) return;
        const total = result.data?.total;
        const valid = result.ok && typeof total === "number" && Number.isSafeInteger(total) && total >= 0;
        states.value[listKey] = {
          total: valid ? total : null,
          loading: false,
          forbidden: result.forbidden,
          message: valid ? "" : result.message || "待办数量加载失败，请打开列表重试。"
        };
      }));
    });
  }, { immediate: true, flush: "sync" });

  function isCurrent(requestRevision: number, context: string) {
    return !unmounted && requestRevision === revision && options.isActive() && context === options.contextKey();
  }

  onBeforeUnmount(() => {
    unmounted = true;
    revision += 1;
    states.value = {};
  });

  return { states };
}
