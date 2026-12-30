<script setup lang="ts">
import { PERMISSIONS } from "../shared/standards/permissions/permissionCatalog.generated.ts"
import { dialogDismiss, showLayer } from "../modules/workspace/overlayStack";
let releaseDialog: (() => void) | undefined;
import { onBeforeUnmount, watch, reactive, ref } from "vue";
import type { MasterDataField } from "../modules/master-data/types";
import { productAttachmentGroup, readProductAttachmentFiles, validateProductAttachmentTotal } from "../modules/master-data/product/attachments";
import ProductMasterForm from "../modules/master-data/product/ProductMasterForm.vue";
import { productMasterFields } from "../modules/master-data/product/fields";
import { maySetOverrides, serializeCreateOverrides } from "../modules/master-data/product/overrides";
import { createMasterData } from "../services/listApi";
import { useSessionStore } from "../stores/session";
const emit=defineEmits<{close:[]; created:[code:string]}>();
const session=useSessionStore();
const openedAccount = session.accountSetId.value;
const dialog=ref<HTMLDialogElement>();
const form=reactive<Record<string,string>>(Object.fromEntries(productMasterFields.filter(field=>!field.readonly)
  .map(field=>[field.name, field.defaultValue ?? ""])));
const saving=ref(false), error=ref("");
let active=true;
const reading = ref(false);
async function fileInput(field: MasterDataField, event: Event) {
  const input = event.target as HTMLInputElement;
  const files = Array.from(input.files ?? []);
  if (!active || saving.value || reading.value || !files.length || !field.fileDataName) return;
  reading.value = true;
  error.value = "";
  try {
    const group = productAttachmentGroup(field.name);
    if (!group) return;
    const encoded = await readProductAttachmentFiles(files, group);
    if (group === "drawing") validateProductAttachmentTotal(encoded, JSON.parse(form.imageFileData || "[]"));
    else validateProductAttachmentTotal(JSON.parse(form.drawingFileData || "[]"), encoded);
    const names = encoded.map(file => file.name).join("; ");
    const data = JSON.stringify(encoded);
    if (!active) return;
    form[field.name] = names;
    form[field.fileDataName] = data;
  } catch (reason) {
    if (!active) return;
    input.value = "";
    error.value = reason instanceof Error ? reason.message : field.label + "读取失败，请重新选择文件。";
  } finally {
    reading.value = false;
  }
}
watch(dialog, element => {
  if (element) releaseDialog = showLayer(element, backdrop.close);
}, { flush: "post" });
onBeforeUnmount(()=>{active=false; releaseDialog?.();});
const initialForm = JSON.stringify(form);
const backdrop = dialogDismiss(close, () => !active || saving.value || reading.value, () => JSON.stringify(form) !== initialForm);
function close() { if (!saving.value) emit("close"); }
async function save() {
  if (!active || reading.value || saving.value || !session.hasPermission(PERMISSIONS.MASTER_PRODUCT_WRITE)) return;
  if (!openedAccount || openedAccount !== session.accountSetId.value) { close(); return; }
  for (const field of productMasterFields) {
    if (field.required && !form[field.name]?.trim()) { error.value="请填写"+field.label; return; }
  }
  const payload = { ...form };
  if (!payload.categoryId) delete payload.categoryId;
  try { serializeCreateOverrides(payload, maySetOverrides(session)); }
  catch (reason) { error.value = (reason as Error).message; return; }
  saving.value=true;
  const result=await createMasterData("product",payload,openedAccount);
  if (!active) return;
  saving.value=false;
  if (result.accountConflict || openedAccount !== session.accountSetId.value) { close(); return; }
  if (!result.ok) { error.value=result.message; return; }
  emit("created",String(result.data?.rows[0]?.code ?? form.code));
}
</script>
<template>
  <Teleport to="body">
  <dialog ref="dialog" aria-label="新增物料" @cancel.prevent
      @pointerdown.capture="backdrop.pointerdown" @pointercancel="backdrop.pointercancel" @click="backdrop.click">
    <ProductMasterForm embedded open :editing="false" title="物料资料" :form="form" :error="error" :busy="saving || reading" :saving="saving" @file-input="fileInput"
      @update-field="(name,value)=>form[name]=value" @close="backdrop.close" @save="save">
      <template #close><ModalClose inline :disabled="saving" @close="backdrop.close" /></template>
    </ProductMasterForm>
  </dialog>
  </Teleport>
</template>
<style scoped>dialog { border:0; padding:0; overflow:visible; max-width:96vw; max-height:94dvh } dialog::backdrop { background:#13274355 }</style>
