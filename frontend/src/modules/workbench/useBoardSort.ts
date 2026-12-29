import { computed, h, ref, watch, type FunctionalComponent } from "vue";
import { moveItem, type Preferences } from "./model";

type Group = "sections" | "cards";
type Surface = "home" | "panel";
type List = { group: Group; surface: Surface };
type Item = List & { id: string };
type Handle = Item & { label: string };

export function useBoardSort(
  preferences: () => Preferences | undefined,
  locked: () => boolean,
  keys: (list: List & { all?: boolean }) => string[],
  save: (change: Preferences) => void
) {
  const source = ref<Item>();
  const target = ref("");
  function cancel() {
    source.value = undefined;
    target.value = "";
  }
  watch([preferences, locked], cancel, { flush: "sync" });

  function move(item: Item, to: string) {
    const current = preferences();
    if (locked() || !current) return;
    const active = keys(item);
    const moved = moveItem(active, item.id, to);
    if (active === moved) return;
    // Keep hidden positions when moving among visible cards or sections.
    const slots = new Set(active);
    let index = 0;
    const order = keys({ ...item, all: true })
      .map(key => slots.has(key) ? moved[index++] : key);
    save(item.group === "sections" ? { ...current, sectionOrder: order }
      : { ...current, deadlineCardOrder: order });
  }

  let pendingFocus: HTMLButtonElement | undefined;
  watch([preferences, locked], ([current, busy]) => {
    if (busy) return;
    const handle = pendingFocus;
    pendingFocus = undefined;
    if (current && handle?.isConnected && document.activeElement === document.body) handle.focus();
  }, { flush: "post" });

  function keyboard(event: KeyboardEvent, item: Item) {
    const step = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 }[event.key];
    if (!step) return;
    event.preventDefault();
    event.stopPropagation();
    if (locked() || source.value || event.repeat) return;
    const list = keys(item);
    const to = list[list.indexOf(item.id) + step];
    if (!to) return;
    pendingFocus = event.currentTarget as HTMLButtonElement;
    move(item, to);
  }

  const SortHandle: FunctionalComponent<Handle> = ({ id, group, surface, label }) => {
    const item = { id, group, surface };
    const title = "拖动或用方向键调整顺序";
    return h("button", {
      type: "button", class: "wb-grip", draggable: !locked(), title,
      "aria-label": label + "，" + title, "aria-disabled": locked(),
      "aria-keyshortcuts": "ArrowUp ArrowDown ArrowLeft ArrowRight",
      onKeydown: (event: KeyboardEvent) => keyboard(event, item),
      onDragstart(event: DragEvent) {
        if (locked() || !event.dataTransfer) return event.preventDefault();
        event.stopPropagation();
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/plain", label);
        source.value = item;
      },
      onDragend: cancel
    }, h("svg", { width: 16, height: 18, viewBox: "0 0 16 18", "aria-hidden": true },
      [4, 9, 14].flatMap(cy => [5, 11].map(cx =>
        h("circle", { cx, cy, r: 1, stroke: "currentColor", fill: "none" })))));
  };
  SortHandle.props = ["id", "group", "surface", "label"];

  const positions = computed(() => new Map(source.value
    ? keys(source.value).map((key, index) => [key, index]) : []));
  function landing(surface: Surface, group: Group, id: string) {
    const item = source.value;
    if (!item || item.surface !== surface || item.group !== group || item.id === id) return {};
    const from = positions.value.get(item.id), to = positions.value.get(id);
    if (from == null || to == null) return {};
    const after = from < to;
    function highlight(event: DragEvent) {
      event.preventDefault();
      event.stopPropagation();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
      target.value = id;
    }
    return {
      class: target.value === id ? (after ? "wb-after" : "wb-before") : "",
      onDragenter: highlight,
      onDragover: highlight,
      onDragleave(event: DragEvent) {
        if (target.value === id && !(event.currentTarget as Element).contains(event.relatedTarget as Node | null)) {
          target.value = "";
        }
      },
      onDrop(event: DragEvent) {
        event.preventDefault();
        event.stopPropagation();
        if (source.value === item) move(item, id);
        cancel();
      }
    };
  }
  return { SortHandle, landing, cancel };
}
