<script setup lang="ts">
import { onBeforeUnmount, reactive, ref, watch } from "vue";
import { dialogDismiss, showLayer } from "../../workspace/overlayStack";
import CategoryReferenceField from "../product-category/CategoryReferenceField.vue";
import CategoryBindings from "./CategoryBindings.vue";
import { productCategoryFields } from "../product-category/fields";
import { createPreset } from "./presets";

const props = defineProps<{ category: boolean; categoryId?: string; parentCode?: string; initial: string; account: string; current: () => boolean }>();
const emit = defineEmits<{ close: []; created: [row: Record<string, unknown>] }>();
const title = props.category ? "新建物料分类" : "新建物料名称";
const parent = productCategoryFields.find(field => field.name === "parentCode")!;
const defaults = productCategoryFields.filter(field => field.name.startsWith("default"));
const form = reactive({ defaults: {} as Record<string,string>, code: "", name: props.initial.trim(), remark: "", parentCode: props.parentCode ?? "",
  expectedParentId: props.parentCode ? props.categoryId ?? "" : "",
  isUniversal: !props.categoryId, categoryIds: props.categoryId ?? "" });
const dialog = ref<HTMLDialogElement>();
const writing = ref(false);
const locked = ref(false);
const error = ref("");
let active = true;
let release: (() => void) | undefined;
const initialForm = JSON.stringify(form);
const backdrop = dialogDismiss(close, () => !active || writing.value, () => JSON.stringify(form) !== initialForm);
function close() {
  if (!writing.value) emit("close");
}
watch(dialog, element => {
  if (element) release = showLayer(element, backdrop.close);
}, { flush: "post" });
onBeforeUnmount(() => {
  active = false;
  release?.();
});

async function save() {
  if (!active || writing.value || locked.value) return;
  if (!props.category && props.categoryId && !form.isUniversal && !form.categoryIds.split(",").includes(props.categoryId)) {
    error.value = "请保留当前物料分类或选择通用。";
    return;
  }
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
    <dialog ref="dialog" class="preset-dialog" :aria-label="title" @cancel.prevent
      @pointerdown.capture="backdrop.pointerdown" @pointercancel="backdrop.pointercancel" @click="backdrop.click">
      <ModalClose :disabled="writing" @close="backdrop.close" />
      <h3>{{ title }}</h3>
      <form @submit.prevent="save">
        <fieldset :disabled="writing || locked">
          <label v-if="category">分类编码<input v-model="form.code" placeholder="留空自动编号，如 001" inputmode="numeric" maxlength="80" /></label>
          <label><span>{{ category ? "分类名称" : "物料名称" }}</span>
            <input v-model="form.name" required :maxlength="category ? 120 : 200" autofocus />
          </label>
          <CategoryReferenceField v-if="category" :field="parent" :value="form.parentCode"
            :disabled="writing || locked" :selected-id="form.expectedParentId" @change="(code,id) => { form.parentCode=code; form.expectedParentId=id; }" />
          <details v-if="category">
            <summary>新建物料默认项</summary>
            <div class="defaults">
              <template v-for="field in defaults" :key="field.name">
                <CategoryReferenceField v-if="field.lookup" :field="field" :value="form.defaults[field.name]"
                  :disabled="writing || locked" @change="form.defaults[field.name] = $event" />
                <label v-else>{{field.label}}
                <select v-if="field.options" :value="form.defaults[field.name] ?? ''"
                  @change="form.defaults[field.name] = ($event.target as HTMLSelectElement).value">
                  <option v-for="item in field.options" :key="typeof item === 'string' ? item : item.value"
                    :value="typeof item === 'string' ? item : item.value">{{typeof item === 'string' ? item : item.label}}</option>
                </select>
                </label>
              </template>
            </div>
          </details>
          <template v-else>
            <label>适用范围<select v-model="form.isUniversal">
              <option :value="true">通用</option><option :value="false">限定适用分类</option>
            </select></label>
            <CategoryBindings v-if="!form.isUniversal" :disabled="writing || locked" :value="form.categoryIds"
              @change="form.categoryIds = $event" />
          </template>
          <label>备注<textarea v-model="form.remark" rows="3" placeholder="选填" /></label>
        </fieldset>
        <p v-if="error" role="alert">{{ error }}</p>
        <footer>
          <button class="uc-btn" type="button" :disabled="writing" @click="close">取消</button>
          <button class="uc-btn" data-kind="primary" :disabled="writing || locked || !form.name.trim()">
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
label { display: grid; gap: 6px; min-width:0 }
summary { color:#1751a5; cursor:pointer }
.defaults { margin-top:12px; display:grid; grid-template-columns:repeat(auto-fit,minmax(150px,1fr)); gap:10px }
label span::before { content: "*"; color: var(--uc-danger); margin-right: 4px }
input,textarea,select { font: inherit; color: inherit; border: 1px solid #738294; border-radius: 4px; padding: 7px 9px; min-width: 0; resize: vertical }
:is(input,textarea,select):focus-visible { outline: 2px solid #1751a5; border-color: #1751a5 }
:is(input,textarea,select):disabled { opacity:1; border-color:#738294; background:#f4f6f9; color:#475569 }
p { margin: 0 20px 16px; color: var(--uc-danger); overflow-wrap: anywhere }
footer { display: flex; justify-content: flex-end; gap: 10px; padding: 14px 20px; border-top: 1px solid var(--uc-border) }
footer button { min-height: 32px }
</style>
