import { onScopeDispose, ref, watch, type Ref } from "vue";

export const railSize = { min: 260, initial: 300, max: 480, collapsed: 36 };
export function clampWidth(value: number) {
  return Number.isFinite(value)
    ? Math.max(railSize.min, Math.min(railSize.max, Math.round(value)))
    : railSize.initial;
}

export function railPreferences(user: string, account: string) {
  const key = user && account && "bld:collaboration-rail:" + JSON.stringify([user, account]);
  return {
    read() {
      try {
        const data = key && JSON.parse(localStorage.getItem(key) || "null");
        return { width: clampWidth(data?.width), open: data?.open !== false };
      } catch {
        return { width: railSize.initial, open: true };
      }
    },
    write(width: number, open: boolean) {
      try {
        if (key) localStorage.setItem(key, JSON.stringify({ width, open }));
      } catch { /* The in-memory layout remains usable when storage is disabled. */ }
    }
  };
}

// Bell is keyed by collaboration scope, including login and account changes.
export function useCollaborationRail(user: string, account: string, drawer: Ref<boolean>) {
  const storage = railPreferences(user, account);
  const saved = storage.read();
  const width = ref(saved.width);
  const desktop = ref(window.innerWidth >= 1280);
  const drag = ref<{ id: number; x: number; width: number }>();
  drawer.value = desktop.value && saved.open && !!account;
  function breakpoint() {
    const wide = window.innerWidth >= 1280;
    if (wide === desktop.value) return;
    drag.value = undefined;
    desktop.value = wide;
    drawer.value = wide && saved.open && !!account;
  }
  window.addEventListener("resize", breakpoint);
  onScopeDispose(() => window.removeEventListener("resize", breakpoint));

  // Mobile visibility and session resets must never replace the desktop choice.
  function toggle() {
    drawer.value = !drawer.value;
    if (desktop.value) {
      saved.open = drawer.value;
      storage.write(width.value, saved.open);
    }
  }
  function resize(next: number) {
    width.value = clampWidth(next);
    saved.open = true;
    storage.write(width.value, true);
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
  return { desktop, width, drag, toggle, resize, start, move, finish };
}
