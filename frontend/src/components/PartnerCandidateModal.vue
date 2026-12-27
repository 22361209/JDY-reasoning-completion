<script setup lang="ts">
import { showLayer } from "../modules/workspace/overlayStack";
let releaseDialog: (() => void) | undefined;
import ControlIcon from "./ui/ControlIcon.vue";
import { computed, onBeforeUnmount, ref, toRaw, watch } from "vue";
import type { OrderForm } from "../app/documentModel";
import { answerMapping, pendingChoices } from "../app/partnerCandidates";
import { invalidate } from "../app/trade";
import { partnerLabels } from "../app/displayMode";
const props=defineProps<{form:OrderForm}>();
const title = computed(() => "选择" + partnerLabels(props.form.tradeType).code);
const index=computed(()=>props.form.lines.findIndex(line=>pendingChoices.has(toRaw(line))));
const line=computed(()=>props.form.lines[index.value]);
const choices=computed(()=>pendingChoices.get(toRaw(line.value))??[]);
const modal=ref<HTMLDialogElement>();
watch(choices,()=>{
  if (line.value) {
    if (modal.value && !modal.value.open) releaseDialog = showLayer(modal.value, () => answerMapping(line.value));
    modal.value?.querySelector<HTMLButtonElement>("button:not(.modal-close)")?.focus();
  } else { releaseDialog?.(); releaseDialog=undefined; }
},{flush:"post"});
function move(step:number) {
  const buttons=Array.from(modal.value?.querySelectorAll("button")??[]);
  const active=buttons.findIndex(b=>b===document.activeElement);
  buttons[(active+buttons.length+step)%buttons.length]?.focus();
}
onBeforeUnmount(()=>{ releaseDialog?.(); props.form.lines.forEach(invalidate); });
</script>
<template>
  <dialog ref="modal" :aria-label="title" @cancel.prevent
    @keydown.down.prevent="move(1)" @keydown.up.prevent="move(-1)">
    <template v-if="line">
      <ModalClose @close="answerMapping(line)" />
      <h3>第 {{ index+1 }} 行 · {{ title }}</h3>
      <p>{{ line.productCode }}　{{ line.productName }}　{{ form.currency }}</p>
      <button v-for="c in choices" :key="c.mappingId" type="button" @click="answerMapping(line,c)">
        <b><span v-if="c.isDefault" class="sr-only">默认</span><ControlIcon v-if="c.isDefault" name="star" />{{ c.partnerProductCode }}</b>　{{ c.partnerProductName || '未维护' }}
        <span>{{ c.unitPrice ?? '未取价' }}　{{ c.taxIncluded==null?'—':c.taxIncluded?'含税':'未税' }}　{{ c.taxRate==null?'—':c.taxRate+'%' }}</span>
      </button>
      <button type="button" @click="answerMapping(line)">取消</button>
    </template>
  </dialog>
</template>
<style scoped>
dialog{width:min(600px,86vw);max-height:75vh;border:1px solid #dae1ea;border-radius:10px;padding:18px;color:#173252}
dialog::backdrop{background:#142e494d}
button{display:block;width:100%;padding:12px;text-align:left;background:white;border:1px solid #dae1ea;overflow-wrap:anywhere}
button:hover,button:focus-visible{background:#edf6ff;outline:2px solid #1767ba}
span{float:right}
</style>
