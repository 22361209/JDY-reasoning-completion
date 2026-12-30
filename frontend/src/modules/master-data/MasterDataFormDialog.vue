<template>
  <div v-if="open" :class="{ 'modal-mask': !embedded }" data-testid="master-create-dialog">
    <div class="dialog master-create-dialog" :class="{ 'product-dialog': product }">
      <ModalClose v-if="!embedded" layer :disabled="busy || saving" @close="dismiss.close" />
      <header class="master-dialog-head">
        <div>
          <h3>{{ editing ? "编辑" : "新增" }}{{ title }}</h3>
        </div>
        <StatusBadge class="master-dialog-availability" domain="master" :status="form.status || 'ENABLED'" />
        <template v-if="product">
          <AppButton variant="secondary" :disabled="saving" @click="emit('close')">取消</AppButton>
          <AppButton variant="primary" :disabled="busy" data-testid="master-create-save" @click="requestSave">保存</AppButton>
          <slot v-if="embedded" name="close" />
        </template>
      </header>
      <FeedbackToast :message="(product && (localError || error)) ? (localError || error) : ''" tone="error" />
      <div class="master-create-sections">
        <section
          v-for="section in fieldSections"
          :key="section.title"
          class="master-create-section"
          :class="sectionClasses(section)"
        >
          <h4>{{ section.title }}</h4>

          <p v-if="section.title === '价格与附件备注'" class="form-message">图纸限 1 份 PDF，图片限 5 张 PNG 或 JPEG，单件最多 10 MB，合计最多 11 MB。</p>
          <div v-for="(fields,index) in fieldRows(section.fields)" :key="index" class="master-create-fields"
            :class="{ 'feature-row': fields[0]?.segmented || fields[0]?.type === 'checkbox' }">
            <template v-for="field in fields" :key="field.name">
              <ProductPresetField v-if="isProductPreset(field)" :field="field" :value="form[field.name]"
                :category-id="form.categoryId" :disabled="isFieldDisabled(field)" @start="beginPresetLookup(field)" @blur="closeLookupLater(field)"
                @input="updateField(field.name, $event)"
                @select="selectLookupOption(field, rowToLookupOption(field, $event))" />
              <label v-else-if="product && field.type === 'file'" class="field-wide">
                <span>{{ field.label }}</span>
                <span class="file-trigger">选择文件
                  <input type="file" :accept="field.accept" :multiple="field.multiple" :disabled="isFieldDisabled(field)"
                    @change="emit('fileInput', field, $event)" />
                </span>
                <small>{{ form[field.name] || field.placeholder }}</small>
              </label>
              <FieldRenderer v-else
                :field="field"
                :value="form[field.name]"
                :disabled="isFieldDisabled(field)"
                :file-text="form[field.name] || field.placeholder || '选择文件'"
                @file-input="(definition, event) => emit('fileInput', definition, event)"
                :lookup-mode="product ? 'menu' : 'datalist'"
                :show-lookup-button="product && !!field.lookup" :lookup-button-title="'选择' + field.label"
                :lookup-open="isLookupOpen(field)" :lookup-loading="Boolean(lookupLoading[field.name])"
                :lookup-options="filteredLookupOptions(field)" :lookup-message="lookupMessage(field)"
                :lookup-highlight-index="lookupHighlightIndex" @lookup-button-click="openPicker"
                @lookup-open="openLookup" @lookup-input="handleLookupInput" @lookup-blur="closeLookupLater"
                @lookup-move="moveLookupHighlight" @lookup-confirm="confirmLookupHighlight"
                @lookup-select="selectLookupOption"
                id-prefix="master-dialog"
                @update-value="manualUpdate"
              />
            </template>
          </div>
        </section>
      </div>
      <MasterLookupDialog v-if="picker" :field="picker" @select="pickRow" @close="picker = undefined" />
      <FeedbackToast :message="(!product && error) ? (error) : ''" tone="error" />
      <DialogFooter v-if="!product">
        <template #cancel><AppButton variant="secondary" @click="emit('close')">取消</AppButton></template>
        <template #confirm><AppButton variant="primary" data-testid="master-create-save" @click="emit('save')">保存</AppButton></template>
      </DialogFooter>
    </div>
  </div>
</template>

<script setup lang="ts">
import StatusBadge from "../../components/ui/StatusBadge.vue"
import FeedbackToast from "../../components/FeedbackToast.vue"
import { computed, watch } from "vue";
import { dialogDismiss } from "../workspace/overlayStack";
import MasterLookupDialog from "./MasterLookupDialog.vue";
import { useMasterLookups } from "./useMasterLookups";
import ProductPresetField from "./product/ProductPresetField.vue";
import { isProductPreset } from "./product/presets";
import { fieldRows } from "./fieldRows";
import FieldRenderer from "../../components/fields/FieldRenderer.vue";
import type { MasterDataField } from "./types";

const props = defineProps<{
  open: boolean;
  embedded?: boolean;
  product?: boolean;
  saving?: boolean;
  busy?: boolean;
  editing: boolean;
  title: string;
  fields: MasterDataField[];
  form: Record<string, string>;
  error: string;
}>();

const emit = defineEmits<{
  close: [];
  save: [];
  fileInput: [field: MasterDataField, event: Event];
  updateField: [name: string, value: string];
}>();

let original = ""
watch(() => props.open, open => { if (open) original = JSON.stringify(props.form) }, { immediate:true })
const dismiss = dialogDismiss(() => emit("close"), () => !props.open || !!props.busy || !!props.saving,
  () => !props.embedded && original !== JSON.stringify(props.form))

function isFieldDisabled(field: MasterDataField) {
  return Boolean(props.busy || field.readonly || (props.editing && field.readonlyWhenEditing));
}

function updateField(field: string, value: string, id = "") {
  emit("updateField", field, value);
  if (props.fields.some(f => f.name === field && f.reference)) emit("updateField", field + "Code", id);
  if (props.product && field === "category") emit("updateField", "categoryId", id);
}

const {
  manualUpdate, localError, picker, openPicker, pickRow, beginPresetLookup, closeLookupLater, rowToLookupOption,
  selectLookupOption, isLookupOpen, lookupLoading, filteredLookupOptions, lookupMessage, lookupHighlightIndex,
  openLookup, handleLookupInput, moveLookupHighlight, confirmLookupHighlight, requestSave, invalidateSave
} = useMasterLookups({
  get open() { return props.open; },
  get form() { return props.form; },
  get fields() { return props.fields; },
  masterType: props.product ? "product" : "",
  originalForm: {}
}, {
  updateField, isFieldDisabled, isFieldVisible: field => !field.hidden,
  isFieldRequired: field => Boolean(field.required), clearInactiveFields() {},
  canSave: () => props.open && !props.busy, save: () => emit("save")
});

const fieldSections = computed(() => {
  const groups: { title: string; fields: MasterDataField[] }[] = [];
  props.fields.forEach((field) => {
    const title = field.section || "基本信息";
    let group = groups.find((item) => item.title === title);
    if (!group) {
      group = { title, fields: [] };
      groups.push(group);
    }
    group.fields.push(field);
  });
  return groups;
});

function sectionClasses(section: { title: string; fields: MasterDataField[] }) {
  return {
    "section-checkboxes": section.fields.length > 0 && section.fields.every((field) => field.type === "checkbox")
  };
}
</script>
