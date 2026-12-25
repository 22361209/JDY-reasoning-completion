type Layer={close:()=>void;modal?:HTMLElement};
const stack:Layer[]=[];
function escape(event:KeyboardEvent) {
  const top=stack.at(-1);
  if (!top || event.key!=="Escape" || event.defaultPrevented || event.isComposing || event.keyCode===229) return;
  const other=document.querySelector("dialog[open],[role=dialog]:not([hidden]),[aria-modal=true]");
  if (other && other!==top.modal && (!top.modal || top.modal.contains(other))) return;
  if (!top.modal && document.querySelector(".modal-mask")) return;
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
  if (previous instanceof HTMLElement && previous.isConnected) previous.focus({preventScroll:true});
  if (!previous || document.activeElement!==previous || previous===document.body)
    document.querySelector<HTMLElement>('[data-testid="toggle-review"],.work-tab.active .tab-open,.global-search input')?.focus({preventScroll:true});
}
export function modalLayer(element:HTMLElement,close:()=>void) {
  const previous=document.activeElement;
  const pop=pushOverlay(close,element);
  element.querySelector<HTMLElement>("input:not(:disabled),button:not(:disabled)")?.focus({preventScroll:true});
  return ()=>{pop();restoreFocus(previous);};
}
