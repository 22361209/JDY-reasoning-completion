import { computed, onScopeDispose, ref, watch, type Ref } from "vue";

export const railSize = { min: 200, compact: 224, initial: 240, max: 460, collapsed: 36 };
export function clampWidth(value: number) {
  return Number.isFinite(value)
    ? Math.max(railSize.min, Math.min(railSize.max, Math.round(value)))
    : railSize.initial;
}

export function railPreferences(user: string, account: string) {
  const key = user && account && "bld:collaboration-rail:v2:" + JSON.stringify([user, account]);
  return {
    read() {
      try {
        const data = key && JSON.parse(localStorage.getItem(key) || "null");
        return { width: Number.isFinite(data?.width) ? clampWidth(data.width) : undefined, open: data?.open !== false };
      } catch {
        return { width: undefined, open: true };
      }
    },
    write(width: number | undefined, open: boolean) {
      try {
        if (key) localStorage.setItem(key, JSON.stringify({ width, open }));
      } catch { /* The in-memory layout remains usable when storage is disabled. */ }
    }
  };
}

function railMode(width: number, touch: boolean) {
  if (width < 768) return "phone";
  if (width < 960 || (touch && width < 1100)) return "tablet";
  return "desktop";
}

// Bell is keyed by collaboration scope, including login and account changes.
export function useCollaborationRail(user: string, account: string, drawer: Ref<boolean>) {
  const storage = railPreferences(user, account);
  const saved = storage.read();
  const touch = window.matchMedia("(pointer: coarse)");
  const mode = ref(railMode(window.innerWidth, touch.matches));
  const desktop = computed(() => mode.value === "desktop");
  const overlay = computed(() => mode.value === "phone");
  const showBell = computed(() => overlay.value || (!desktop.value && !drawer.value));
  const initialWidth = () => window.innerWidth < 1280 ? railSize.compact : railSize.initial;
  const preferredWidth = () => desktop.value ? saved.width ?? initialWidth() : railSize.compact;
  const width = ref(preferredWidth());
  const occupiedWidth = computed(() => showBell.value ? 0 : drawer.value ? width.value : railSize.collapsed);
  const drag = ref<{ id: number; x: number; width: number }>();
  drawer.value = desktop.value && saved.open && !!account;
  function breakpoint() {
    const next = railMode(window.innerWidth, touch.matches);
    if (next !== mode.value) {
      drag.value = undefined;
      mode.value = next;
      drawer.value = desktop.value && saved.open && !!account;
    }
    if (!drag.value) width.value = preferredWidth();
  }
  window.addEventListener("resize", breakpoint);
  touch.addEventListener("change", breakpoint);
  onScopeDispose(() => {
    window.removeEventListener("resize", breakpoint);
    touch.removeEventListener("change", breakpoint);
  });

  // Only explicit desktop actions persist. Toggling alone keeps the responsive width.
  function toggle() {
    drawer.value = !drawer.value;
    if (desktop.value) {
      saved.open = drawer.value;
      storage.write(saved.width, saved.open);
    }
  }
  function resize(next?: number) {
    if (!desktop.value || !drawer.value) return;
    saved.width = next === undefined ? undefined : clampWidth(next);
    width.value = preferredWidth();
    storage.write(saved.width, saved.open);
  }
  function start(event: PointerEvent) {
    if (event.button !== 0 || drag.value || !desktop.value) return;
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    drag.value = { id: event.pointerId, x: event.clientX, width: width.value };
  }
  function move(event: PointerEvent) {
    const from = drag.value;
    if (from?.id === event.pointerId) width.value = clampWidth(from.width + from.x - event.clientX);
  }
  function finish(event: PointerEvent) {
    if (drag.value?.id !== event.pointerId) return;
    drag.value = undefined;
    resize(width.value);
  }
  watch(drawer, open => { if (!open) drag.value = undefined; });
  return { desktop, overlay, showBell, occupiedWidth, width, drag, toggle, resize, start, move, finish };
}
