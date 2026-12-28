<script setup lang="ts">
import { pushOverlay, restoreFocus } from "../modules/workspace/overlayStack";
import { computed, ref, watch } from "vue";
import { useSessionStore } from "../stores/session";
import { printModes, preferenceKey, readMode, type DisplayMode } from "../app/displayMode";
import type { OrderForm } from "../app/documentModel";
import { useTradeOutput } from "../services/tradeOutput";
const props=defineProps<{form:OrderForm; allowed:boolean}>();
const emit=defineEmits<{preview:[]; printed:[count:number]}>();
const session=useSessionStore();
const key=computed(()=>preferenceKey(session.authenticatedUsername.value,session.accountSetId.value,props.form.tradeType!)+":output");
watch([key,()=>props.form.billNo,()=>props.form],()=> {
  props.form.outputMode=readMode(key.value, "BOTH");
},{immediate:true});
function select(event:Event) {
  const mode=(event.target as HTMLSelectElement).value as DisplayMode;
  props.form.outputMode=mode;
  try { localStorage.setItem(key.value,mode); } catch { /* private browsing */ }
}
const open = ref(false);
const menu = ref<HTMLElement>();
const panel = ref<HTMLElement>();
watch([key, () => props.form.billNo, () => props.allowed], () => { open.value = false; });
watch(panel, (node, _, cleanup) => {
  if (!node) return;
  const anchor = menu.value;
  if (!anchor) return;
  const align = () => {
    const rect = anchor.getBoundingClientRect();
    const bounds = anchor.closest(".content-area")?.getBoundingClientRect();
    const left = Math.max(8, bounds?.left ?? 0);
    const right = Math.min(document.documentElement.clientWidth - 8, bounds?.right ?? Infinity);
    node.style.maxWidth = Math.max(0, right - left) + "px";
    node.style.left = Math.max(left - rect.left, Math.min(0, right - rect.left - node.offsetWidth)) + "px";
  };
  const observer = new ResizeObserver(align);
  observer.observe(anchor.closest(".document-head") ?? anchor);
  observer.observe(node);
  window.addEventListener("resize", align);
  align();
  const prior = document.activeElement;
  const pop = pushOverlay(() => { open.value = false; }, node);
  function outside(event: PointerEvent) {
    if (!menu.value?.contains(event.target as Node)) open.value = false;
  }
  document.addEventListener("pointerdown", outside, true);
  cleanup(() => {
    document.removeEventListener("pointerdown", outside, true);
    observer.disconnect();
    window.removeEventListener("resize", align);
    pop();
    restoreFocus(prior);
  });
}, {flush:"post"});
const runOutput=useTradeOutput(()=>props.form,()=>props.allowed);
async function output(path:string) {
  open.value = false;
  const form=props.form;
  const count=await runOutput(path);
  if (props.allowed && form===props.form && count!==undefined) emit("printed",Math.max(form.printCount??0,count));
}
</script>
<template>
  <div ref="menu" v-if="allowed && form.billNo" class="output-menu">
    <button type="button" :aria-expanded="open" @click="open = !open">打印导出</button>
    <div ref="panel" v-if="open" class="command-panel">
      <label>输出口径 <select :value="form.outputMode" @change="select"><option v-for="(title,k) in printModes(form.tradeType ?? '')" :key="k" :value="k">{{ title }}</option></select></label>
      <button type="button" @click="open=false; emit('preview')">打印预览</button>
      <button type="button" v-for="path in ['print.html','print.pdf','export.csv']" :key="path" @click="output(path)">{{ path.split('.')[1].toUpperCase() }}</button>
    </div>
  </div>
</template>
<style scoped>
.output-menu { position: relative; }
.output-menu > button { cursor:pointer; color:var(--uc-ink); background:white; border:1px solid #bccada; }
.output-menu .command-panel { left: 0; right: auto; width: max-content; min-width: min(175px, 90vw); gap: 5px; padding: 9px; }
.output-menu select { min-width: 100px; }
.command-panel label { display: flex; align-items: center; gap: 6px; }
</style>
