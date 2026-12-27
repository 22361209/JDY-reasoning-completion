<script setup lang="ts">
import { onBeforeUnmount, reactive, ref, watch } from "vue";
import { showLayer } from "../../workspace/overlayStack";
import { createPreset } from "./presets";

const props = defineProps<{ category: boolean; initial: string; account: string; current: () => boolean }>();
const emit = defineEmits<{ close: []; created: [row: Record<string, unknown>] }>();
const title = props.category ? "新建物料类别" : "新建物料名称";
const form = reactive({ code: "", name: props.initial.trim(), remark: "" });
const dialog = ref<HTMLDialogElement>();
const writing = ref(false);
const locked = ref(false);
const error = ref("");
let active = true;
let release: (() => void) | undefined;
function close() {
  if (!writing.value) emit("close");
}
watch(dialog, element => {
  if (element) release = showLayer(element, close);
}, { flush: "post" });
onBeforeUnmount(() => {
  active = false;
  release?.();
});

async function save() {
  if (!active || writing.value || locked.value) return;
  writing.value = true;
  error.value = "";
  try {
    const result = await createPreset(props.category, props.account, () => active && props.current(), form);
    if (!active) return;
    if (result.row) emit("created", result.row);
    else {
      error.value = result.error;
      locked.value = result.locked;
    }
  } finally {
    writing.value = false;
  }
}
</script>

<template>
  <Teleport to="body">
    <dialog ref="dialog" class="preset-dialog" :aria-label="title" @cancel.prevent>
      <ModalClose :disabled="writing" @close="close" />
      <h3>{{ title }}</h3>
      <form @submit.prevent="save">
        <fieldset :disabled="writing || locked">
          <label v-if="category"><span>类别编码</span><input v-model="form.code" required maxlength="80" autofocus /></label>
          <label><span>{{ category ? "类别名称" : "物料名称" }}</span>
            <input v-model="form.name" required :maxlength="category ? 120 : 200" :autofocus="!category" />
          </label>
          <label>备注<textarea v-model="form.remark" rows="3" placeholder="选填" /></label>
        </fieldset>
        <p v-if="error" role="alert">{{ error }}</p>
        <footer>
          <button class="uc-btn" type="button" :disabled="writing" @click="close">取消</button>
          <button class="uc-btn" data-kind="primary" :disabled="writing || locked || !form.name.trim() || (category && !form.code.trim())">
            {{ writing ? "正在提交…" : "保存并审核" }}
          </button>
        </footer>
      </form>
    </dialog>
  </Teleport>
</template>

<style scoped>
.preset-dialog {
  margin: auto; width: min(420px, 94vw); max-height: 92dvh; overflow: auto; border: 0; border-radius: 8px;
  padding: 0; background: white; color: var(--uc-ink); font-size: 14px; box-shadow: var(--erp-shadow-popover);
}
.preset-dialog::backdrop { background: #13274355 }
h3 { margin: 0; padding: 14px 20px; font-size: 16px; border-bottom: 1px solid var(--uc-border) }
fieldset { margin: 0; padding: 20px; border: 0; display: grid; gap: 16px; min-width: 0 }
label { display: grid; gap: 6px }
label span::before { content: "*"; color: var(--uc-danger); margin-right: 4px }
input,textarea { font: inherit; color: inherit; border: 1px solid #a6b4c5; border-radius: 4px; padding: 7px 9px; min-width: 0; resize: vertical }
:is(input,textarea):focus { outline: 1px solid var(--uc-primary); border-color: var(--uc-primary) }
p { margin: 0 20px 16px; color: var(--uc-danger); overflow-wrap: anywhere }
footer { display: flex; justify-content: flex-end; gap: 10px; padding: 14px 20px; border-top: 1px solid var(--uc-border) }
footer button { min-height: 32px }
</style>
