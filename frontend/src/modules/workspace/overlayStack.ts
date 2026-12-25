const stack: (()=>void)[] = [];

function escape(event: KeyboardEvent) {
  if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || event.keyCode === 229 ||
      document.querySelector("dialog[open],.modal-mask,[aria-modal=true]")) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  if (!event.repeat) stack.at(-1)?.();
}

export function pushOverlay(close: ()=>void) {
  if (!stack.length) window.addEventListener("keydown", escape, true);
  stack.push(close);
  return () => {
    const index = stack.lastIndexOf(close);
    if (index >= 0) stack.splice(index,1);
    if (!stack.length) window.removeEventListener("keydown", escape, true);
  };
}
