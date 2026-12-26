<script setup lang="ts">
import { onBeforeUnmount, onMounted, reactive, ref } from "vue";
import ProductMasterForm from "../modules/master-data/product/ProductMasterForm.vue";
import { productMasterFields } from "../modules/master-data/product/fields";
import { createMasterData } from "../services/listApi";
import { useSessionStore } from "../stores/session";
const emit=defineEmits<{close:[]; created:[code:string]}>();
const session=useSessionStore();
const dialog=ref<HTMLDialogElement>();
const form=reactive<Record<string,string>>(Object.fromEntries(productMasterFields.filter(field=>!field.readonly)
  .map(field=>[field.name, field.defaultValue ?? ""])));
const saving=ref(false), error=ref("");
let active=true;
onMounted(()=>dialog.value?.showModal());
onBeforeUnmount(()=>{active=false; dialog.value?.close();});
function close() { if (!saving.value) emit("close"); }
async function save() {
  if (!active || saving.value || !session.hasPermission("master.data.manage")) return;
  for (const field of productMasterFields) {
    if (field.required && !form[field.name]?.trim()) { error.value="请填写"+field.label; return; }
  }
  saving.value=true;
  const result=await createMasterData("product",{...form});
  if (!active) return;
  saving.value=false;
  if (!result.ok) { error.value=result.message; return; }
  emit("created",String(result.data?.rows[0]?.code ?? form.code));
}
</script>
<template>
  <Teleport to="body">
  <dialog ref="dialog" aria-label="新增物料" @keydown.esc.stop.prevent="close" @cancel.prevent="close">
    <ProductMasterForm open :editing="false" title="物料资料" :form="form" :error="error" :inert="saving || undefined"
      @update-field="(name,value)=>form[name]=value" @close="close" @save="save" />
  </dialog>
  </Teleport>
</template>
<style scoped>dialog { border:0; padding:0; overflow:visible } dialog::backdrop { background:#13274355 }</style>
