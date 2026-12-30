import { appFeedback } from "../../components/ui/useAppFeedback.ts";

type Layer={close:()=>void;modal?:HTMLElement};
const stack:Layer[]=[];
function escape(event:KeyboardEvent) {
  const top=stack.at(-1);
  if (!top || event.key!=="Escape" || event.defaultPrevented || event.isComposing || event.keyCode===229) return;
  if (top.modal?.classList?.contains("sales-dialog") && event.target instanceof HTMLInputElement && event.target.type==="search" && event.target.value) return;
  if (top.modal?.classList?.contains("mw-drawer") &&
      [...document.querySelectorAll("dialog[open],[role=dialog]:not([hidden]),[aria-modal=true]")]
        .some(el => el!==top.modal && !el.contains(top.modal!) && el.getClientRects().length)) return;
  const other=document.querySelector("dialog[open],[role=dialog]:not([hidden]),[aria-modal=true]");
  if (other && other!==top.modal && (!top.modal || top.modal.contains(other))) return;
  const supportsPopover = typeof CSS === "undefined" || CSS.supports("selector(:popover-open)");
  if (supportsPopover && (top.modal ?? document).querySelector(":popover-open:not([role=\"status\"])")) return;
  if (!top.modal && document.querySelector(".modal-mask, .column-filter-popover, .column-bulk-popover, .entry-date-popover")) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  if (!event.repeat) top.close();
}
export function pushOverlay(close:()=>void,modal?:HTMLElement) {
  const layer={close,modal};
  if (!stack.length) window.addEventListener("keydown",escape,true);
  stack.push(layer);
  return ()=>{
    const index=stack.indexOf(layer);
    if (index>=0) stack.splice(index,1);
    if (!stack.length) window.removeEventListener("keydown",escape,true);
  };
}
export function restoreFocus(previous:Element|null) {
  function focus(target: Element | null) {
    if (!(target instanceof HTMLElement) || !target.isConnected || target === document.body
      || target.closest("[inert]") || target.matches(":disabled")) return false;
    target.focus({preventScroll:true});
    return document.activeElement === target;
  }
  if (focus(previous)) return;
  const fallback = '[data-testid="toggle-review"]:not(:disabled),.work-tab.active .tab-open:not(:disabled),.global-search input:not(:disabled)';
  for (const target of document.querySelectorAll<HTMLElement>(fallback)) {
    if (focus(target)) return;
  }
}
export function modalLayer(element:HTMLElement,close:()=>void) {
  const previous=document.activeElement;
  const pop=pushOverlay(close,element);
  const target = element.querySelector<HTMLElement>("input:not(:disabled),button:not(:disabled):not(.modal-close)")
    ?? element.querySelector<HTMLElement>(".modal-close:not(:disabled)");
  target?.focus({preventScroll:true});
  return ()=>{pop();restoreFocus(previous);};
}

/** Register before showModal changes document.activeElement. */
export function showLayer(dialog: HTMLDialogElement, close: () => void) {
  const release = modalLayer(dialog, close);
  try { dialog.showModal(); }
  catch (error) { release(); throw error; }
  return () => { dialog.close(); release(); };
}

// Native dialog backdrop events target the dialog itself, as do clicks on its padding.
export function dialogDismiss(close: () => void, busy: () => boolean = () => false, dirty?: () => boolean, generation?: () => number) {
  let asking = false
  let pressed: EventTarget | null = null
  function outside(event: MouseEvent) {
    if (!event.currentTarget || event.target !== event.currentTarget || event.button !== 0) return false
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
    return event.clientX < rect.left || event.clientX > rect.right
      || event.clientY < rect.top || event.clientY > rect.bottom
  }
  async function dismiss() {
    pressed = null
    if (busy() || asking) return
    const owner = generation?.()
    if (dirty?.()) {
      asking = true
      try { if (!await appFeedback.discard()) return }
      finally { asking = false }
    }
    if (!busy() && owner === generation?.()) close()
  }
  return {
    close: dismiss,
    pointerdown(event: PointerEvent) {
      pressed = !busy() && outside(event) ? event.currentTarget : null
    },
    pointercancel() { pressed = null },
    click(event: MouseEvent) {
      const startedOutside = pressed && pressed === event.currentTarget
      pressed = null
      if (startedOutside && outside(event)) dismiss()
    }
  }
}

/** Legacy non-native masks need a press and release on the mask itself.
 * Only pass a guarded close function for editable content. */
const maskHandlers = new WeakMap<HTMLElement, () => void>()
export function vBackdrop(element: HTMLElement, binding: { value?: () => void }) {
  if (!maskHandlers.has(element)) {
    let pressed = false
    element.addEventListener("pointerdown", event => {
      pressed = event.button === 0 && event.target === element
    }, true)
    element.addEventListener("pointercancel", () => { pressed = false })
    element.addEventListener("click", event => {
      const outside = pressed && event.target === element && event.button === 0
      pressed = false
      if (outside) maskHandlers.get(element)?.()
    })
  }
  maskHandlers.set(element, binding.value ?? (() => {}))
}
