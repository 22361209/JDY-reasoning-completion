import { ref,nextTick,onBeforeUnmount } from "vue";
export function reorder<T>(items:T[],from:number,to:number) {
  if(from===to || Math.min(from,to)<0 || Math.max(from,to)>=items.length) return false;
  items.splice(to,0,...items.splice(from,1));
  return true;
}
export function usePrintReorder(editable:()=>boolean,edited:()=>void) {
  const from=ref(-1),target=ref(-1);
  let source:unknown[]|undefined;
  function reset() { window.removeEventListener("blur",reset); source=undefined; from.value=target.value=-1; }
  onBeforeUnmount(reset);
  function move(items:unknown[],start:number,to:number) {
    if(editable() && reorder(items,start,to)) edited();
    reset();
  }
  function handle(items:unknown[],i:number) {
    return {
      draggable:editable(),title:"拖动排序，或按方向键上下移动",type:"button" as const,
      onDragstart:(e:DragEvent)=>{
        if(!editable()) return e.preventDefault();
        window.addEventListener("blur",reset);
        source=items;from.value=i;
        e.dataTransfer?.setData("text/plain","");
      },
      onDragend:reset,
      onKeydown:(e:KeyboardEvent)=>{
        if(e.key==="Escape") reset();
        if(["ArrowUp","ArrowDown"].includes(e.key)) {
          e.preventDefault();
          const button=e.currentTarget as HTMLButtonElement;
          move(items,i,i+(e.key==="ArrowUp"?-1:1));
          void nextTick(()=>button?.focus());
        }
      }
    };
  }
  function drop(items:unknown[],i:number) {
    return {
      class:target.value===i && source===items?(from.value<i?"pt-after":"pt-before"):"",
      onDragover:(e:DragEvent)=>{ if(source===items) {e.preventDefault();target.value=i;} },
      onDrop:(e:DragEvent)=>{e.preventDefault();if(source===items) move(items,from.value,i);else reset();}
    };
  }
  return {handle,drop};
}
