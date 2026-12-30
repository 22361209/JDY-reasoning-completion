import { onBeforeUnmount, ref } from "vue";
import { fitmentApi } from "../../../services/productFitmentApi";

export type Product = { id: string; code: string; enabled: boolean; [key: string]: unknown };
export const issues = { vehicle: "无车型", en: "缺英文", oe: "无 OE", collision: "OE 撞码", model: "未入字典" };

export function useFitment(account: string, canManage: () => boolean) {
  const controller = new AbortController();
  const { request } = fitmentApi(account, "", controller.signal);
  const rows = ref<Product[]>([]);
  const q = ref<string[]>([]);
  const enabled = ref("");
  const missing = ref<string[]>([]);
  const grouped = ref(false);
  const page = ref(1);
  const error = ref("");
  const busy = ref(false);
  const hint = ref("");
  let batch: Promise<Record<string, Record<string,string>>> | undefined;
  let generation = 0;
  let active = "";
  let pinned = false;
  let loadController: AbortController | undefined;
  onBeforeUnmount(() => {
    generation++;
    loadController?.abort();
    controller.abort();
  });

  async function load(next = 1) {
    const current = ++generation;
    loadController?.abort();
    loadController = new AbortController();
    const query = fitmentApi(account, "", loadController.signal);
    batch = undefined;
    rows.value = [];
    hide();
    error.value = "";
    page.value = next;
    busy.value = true;
    const params = new URLSearchParams({ page: String(next) });
    for (const term of q.value) params.append("terms", term);
    if (canManage() && grouped.value) params.set("grouped", "true");
    if (enabled.value) params.set("enabled", enabled.value);
    for (const key of missing.value) {
      if (key !== "collision" || canManage()) params.append("missing", key);
    }
    try {
      const products = await query.request<Product[]>("products?" + params);
      if (generation === current) rows.value = products;
    } catch (cause) {
      if (generation === current && (cause as Error)?.name !== "AbortError") error.value = "查询失败，请刷新后重试。";
    } finally {
      if (generation === current) busy.value = false;
    }
  }
  function reset() {
    q.value = [];
    enabled.value = "";
    grouped.value = false;
    missing.value = [];
    void load();
  }
  async function show(id: string) {
    const current = generation;
    if (active !== id) pinned = false;
    active = id;
    hint.value = "读取中…";
    try {
      batch ??= request("details?ids=" + [...new Set(rows.value.map(row => row.id))].join(","));
      const data = (await batch)[id];
      if (generation === current && active === id)
        hint.value = [data?.vehicleDetails, data?.oeDetails].filter(Boolean).join("\n") || "暂无适配";
    } catch {
      if (generation === current) {
        batch = undefined;
        hint.value = "读取失败，请重试";
      }
    }
  }
  function pin(id: string) { void show(id); pinned = true; }
  function leave() { if (!pinned) hide(); }
  function hide() { pinned = false; active = hint.value = ""; }
  return { rows, q, enabled, missing, grouped, page, error, busy, hint, load, reset, show, pin, leave, hide };
}
