<script setup lang="ts">
import { pushOverlay, restoreFocus } from "../modules/workspace/overlayStack";
import { computed, ref, watch } from "vue";
import { useSessionStore } from "../stores/session";
import { modes, preferenceKey, readMode, type DisplayMode } from "../app/displayMode";
import type { OrderForm } from "../app/documentModel";
import { tradeOutput } from "../services/tradeOutput";
const props=defineProps<{form:OrderForm; allowed:boolean}>();
const session=useSessionStore();
const key=computed(()=>preferenceKey(session.authenticatedUsername.value,session.accountSetId.value,props.form.tradeType!)+":output");
watch([key,()=>props.form.billNo,()=>props.form],()=> {
  props.form.outputMode=readMode(key.value);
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
  const prior = document.activeElement;
  const pop = pushOverlay(() => { open.value = false; }, node);
  function outside(event: PointerEvent) {
    if (!menu.value?.contains(event.target as Node)) open.value = false;
  }
  document.addEventListener("pointerdown", outside, true);
  cleanup(() => {
    document.removeEventListener("pointerdown", outside, true);
    pop();
    restoreFocus(prior);
  });
}, {flush:"post"});
function output(path:string) {
  open.value = false;
  void tradeOutput(props.form,path,props.allowed);
}
</script>
<template>
  <div ref="menu" v-if="allowed && form.billNo" class="output-menu">
    <button type="button" :aria-expanded="open" @click="open = !open">打印导出</button>
    <div ref="panel" v-if="open" class="command-panel">
      <label>输出口径 <select :value="form.outputMode" @change="select"><option v-for="(title,k) in modes" :key="k" :value="k">{{ title }}</option></select></label>
      <button type="button" v-for="path in ['print.html','print.pdf','export.csv']" :key="path" @click="output(path)">{{ path.split('.')[1].toUpperCase() }}</button>
    </div>
  </div>
</template>
<style scoped>
.output-menu { position: relative; }
.output-menu > button { cursor:pointer; color:var(--uc-ink); background:white; border:1px solid #bccada; }
.command-panel { min-width: 155px; }
</style>
