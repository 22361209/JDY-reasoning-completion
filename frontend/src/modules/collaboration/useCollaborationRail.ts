import { computed, getCurrentInstance, onBeforeUnmount, onScopeDispose, ref, shallowRef, watch, type Ref } from "vue";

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
  const drag = shallowRef<{ id: number; x: number; width: number; target: HTMLElement }>();
  drawer.value = desktop.value && saved.open && !!account;
  function breakpoint() {
    const next = railMode(window.innerWidth, touch.matches);
    if (next !== mode.value) {
      cancelDrag();
      mode.value = next;
      drawer.value = desktop.value && saved.open && !!account;
    }
    if (!drag.value) width.value = preferredWidth();
  }
  window.addEventListener("resize", breakpoint);
  window.addEventListener("blur", cancelDrag);
  touch.addEventListener("change", breakpoint);
  function dispose() {
    cancelDrag();
    window.removeEventListener("resize", breakpoint);
    window.removeEventListener("blur", cancelDrag);
    touch.removeEventListener("change", breakpoint);
  }
  if (getCurrentInstance()) onBeforeUnmount(dispose);
  else onScopeDispose(dispose);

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
    if (event.button !== 0 || drag.value || !desktop.value || !drawer.value) return;
    const target = event.currentTarget as HTMLElement | null;
    if (!target) return;
    try {
      target.setPointerCapture(event.pointerId);
    } catch {
      return; // The pointer may already have been cancelled.
    }
    drag.value = { id: event.pointerId, x: event.clientX, width: width.value, target };
  }
  function move(event: PointerEvent) {
    const from = drag.value;
    if (from?.id === event.pointerId) width.value = clampWidth(from.width + from.x - event.clientX);
  }
  function endDrag(commit: boolean) {
    const from = drag.value;
    if (!from) return;
    // Clear first so a release-triggered lostpointercapture cannot finish twice.
    drag.value = undefined;
    try {
      if (from.target.hasPointerCapture?.(from.id) !== false) from.target.releasePointerCapture?.(from.id);
    } catch { /* The element or pointer may already be gone. */ }
    if (commit) resize(width.value);
    else width.value = preferredWidth();
  }
  function cancelDrag() {
    endDrag(false);
  }
  function cancelPointer(event: PointerEvent) {
    if (drag.value?.id === event.pointerId) cancelDrag();
  }
  function finish(event: PointerEvent) {
    if (drag.value?.id === event.pointerId) endDrag(true);
  }
  watch(drawer, open => { if (!open) cancelDrag(); }, { flush: "sync" });
  return { desktop, overlay, showBell, occupiedWidth, width, drag, toggle, resize, start, move, finish, cancelPointer };
}
