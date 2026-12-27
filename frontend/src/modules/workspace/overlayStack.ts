type Layer={close:()=>void;modal?:HTMLElement};
const stack:Layer[]=[];
function escape(event:KeyboardEvent) {
  const top=stack.at(-1);
  if (!top || event.key!=="Escape" || event.defaultPrevented || event.isComposing || event.keyCode===229) return;
  if (top.modal?.classList?.contains("sales-dialog") && event.target instanceof HTMLInputElement && event.target.type==="search" && event.target.value) return;
  const other=document.querySelector("dialog[open],[role=dialog]:not([hidden]),[aria-modal=true]");
  if (other && other!==top.modal && (!top.modal || top.modal.contains(other))) return;
  if (!top.modal && document.querySelector(".modal-mask, .column-filter-popover, .column-bulk-popover, .entry-date-popover, :popover-open")) return;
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
