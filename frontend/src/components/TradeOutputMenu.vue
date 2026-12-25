<script setup lang="ts">
import { computed, watch } from "vue";
import { useSessionStore } from "../stores/session";
import { modes, preferenceKey, readMode, type DisplayMode } from "../app/displayMode";
import type { OrderForm } from "../app/documentModel";
import { tradeOutput } from "../services/tradeOutput";
const props=defineProps<{form:OrderForm; allowed:boolean}>();
const session=useSessionStore();
const legacyKey=computed(()=>preferenceKey(session.authenticatedUsername.value,session.accountSetId.value,props.form.tradeType!));
const key=computed(()=>legacyKey.value+":output");
watch([key,()=>props.form.billNo,()=>props.form],()=> {
  try {
    props.form.outputMode=readMode(localStorage.getItem(key.value) === null ? legacyKey.value : key.value);
  } catch { props.form.outputMode="OWN"; }
},{immediate:true});
function select(event:Event) {
  const mode=(event.target as HTMLSelectElement).value as DisplayMode;
  props.form.outputMode=mode;
  try { localStorage.setItem(key.value,mode); } catch { /* private browsing */ }
}
</script>
<template>
  <details v-if="allowed && form.billNo" class="output-menu">
    <summary>打印导出</summary>
    <div class="command-panel">
      <label>输出口径 <select :value="form.outputMode" @change="select"><option v-for="(title,k) in modes" :key="k" :value="k">{{ title }}</option></select></label>
      <button type="button" v-for="path in ['print.html','print.pdf','export.csv']" :key="path" @click="tradeOutput(form,path,allowed)">{{ path.split('.')[1].toUpperCase() }}</button>
    </div>
  </details>
</template>
<style scoped>
.output-menu { position: relative; }
summary { cursor:pointer; color:#076e63; }
.command-panel { min-width: 155px; }
</style>
