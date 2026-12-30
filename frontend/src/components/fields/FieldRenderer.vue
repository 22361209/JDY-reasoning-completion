<template>
  <div v-if="field.segmented" :class="labelClasses">
    <span>{{ field.label }}</span>
    <div class="preset-switch" role="group" :aria-label="field.label" :data-testid="field.testId">
      <button v-for="option in field.options" :key="fieldOptionValue(option)" type="button"
        :disabled="controlDisabled" :aria-pressed="(value ?? '') === fieldOptionValue(option)"
        @click="emitValue(fieldOptionValue(option))">{{ field.name === 'status' ? resolveStatus(fieldOptionLabel(option), 'master').label : fieldOptionLabel(option) }}</button>
    </div>
  </div>
  <label v-else :class="labelClasses">
    <span>{{ field.label }}</span>
    <ReferencePicker v-if="field.reference" :kind="field.reference" :label="field.label" :model-value="value ?? ''"
      :disabled="controlDisabled" :test-id="field.testId" @update:model-value="emitValue" />
    <select
      v-else-if="field.options"
      :value="value"
      :disabled="controlDisabled"
      :data-testid="field.testId"
      @change="emitValue(($event.target as HTMLSelectElement).value)"
    >
      <option v-for="option in field.options" :key="fieldOptionValue(option)" :value="fieldOptionValue(option)">{{ field.name === 'status' ? resolveStatus(fieldOptionLabel(option), 'master').label : fieldOptionLabel(option) }}</option>
    </select>

    <template v-else-if="usesLookupMenu">
      <span class="master-lookup-control">
        <input
          :value="value"
          :placeholder="lookupInputDisabled ? undefined : lookupLoading ? '正在加载可选资料…' : field.placeholder"
          :readonly="field.readonly"
          :disabled="lookupInputDisabled"
          :data-testid="field.testId"
          autocomplete="off"
          @focus="emit('lookupOpen', field)"
          @input="emit('lookupInput', field, ($event.target as HTMLInputElement).value)"
          @blur="emit('lookupBlur', field)"
          @keydown="handleLookupKeydown"
        />
        <button
          v-if="showLookupButton"
          class="master-selector__open"
          type="button"
          :data-testid="lookupButtonTestId"
          :disabled="controlDisabled"
          :title="lookupButtonTitle"
          :aria-label="lookupButtonTitle"
          @mousedown.prevent
          @click="($event.currentTarget as HTMLButtonElement).focus(); emit('lookupButtonClick', field)"
        >{{ lookupButtonLabel }}</button>
        <span v-if="lookupOpen" :class="lookupMenuClasses">
          <em v-if="lookupMessage" :data-testid="`${field.testId || field.name}-candidate-message`">{{ lookupMessage }}</em>
          <button
            v-for="(option, optionIndex) in lookupOptions"
            :key="`${field.name}-${option.value}-${option.label}`"
            type="button"
            :class="{ active: optionIndex === lookupHighlightIndex, selected: optionIndex === lookupHighlightIndex }"
            @mousedown.prevent="emit('lookupSelect', field, option)"
          >
            <strong>{{ option.value }}</strong>
            <span v-if="option.label">{{ option.label }}</span>
            <small v-if="option.secondary">{{ option.secondary }}</small>
          </button>
          <em v-if="lookupOptions.length === 0 && !lookupMessage">{{ lookupLoading ? '正在查询可选资料…' : '没有匹配资料' }}</em>
          <slot name="lookup-footer" />
        </span>
      </span>
    </template>

    <template v-else-if="usesSuggestionList">
      <input
        :value="value"
        :list="suggestionListId"
        :placeholder="controlDisabled ? undefined : field.placeholder"
        :readonly="field.readonly"
        :disabled="disabled"
        :data-testid="field.testId"
        @input="emitValue(($event.target as HTMLInputElement).value)"
      />
      <datalist :id="suggestionListId">
        <option v-for="suggestion in field.suggestions" :key="suggestion" :value="suggestion" />
      </datalist>
    </template>

    <span v-else-if="field.type === 'file'" class="master-file-control">
      <input
        type="file"
        :accept="field.accept"
        :multiple="field.multiple || (field.maxFiles ?? 1) > 1"
        :disabled="controlDisabled"
        :data-testid="field.testId"
        @change="emit('fileInput', field, $event)"
      />
      <small>{{ fileText }}</small>
    </span>

    <textarea
      v-else-if="field.type === 'textarea'"
      :value="value"
      :placeholder="controlDisabled ? undefined : field.placeholder"
      :rows="variant === 'document' ? 1 : 3"
      :readonly="field.readonly"
      :disabled="disabled"
      :data-testid="field.testId"
      @input="emitValue(($event.target as HTMLTextAreaElement).value)"
    />

    <span v-else-if="field.type === 'checkbox'" class="master-checkbox-field">
      <input
        type="checkbox"
        :checked="value === 'true'"
        :disabled="controlDisabled"
        :data-testid="field.testId"
        @change="emitValue(($event.target as HTMLInputElement).checked ? 'true' : 'false')"
      />
    </span>

    <BillDate :minimum="minimumDate" :original="originalDate" :today="today" v-else-if="field.type === 'date'" :model-value="value" :placeholder="controlDisabled ? undefined : field.placeholder"
      :readonly="field.readonly" :disabled="disabled" :data-testid="field.testId" @update:model-value="emitValue" />

    <input
      v-else
      :value="value"
      :type="field.type === 'number' ? 'number' : 'text'"
      :inputmode="field.inputmode"
      :min="field.min" :max="field.max"
      :step="field.type === 'number' ? field.step ?? '0.01' : undefined"
      :placeholder="controlDisabled ? undefined : field.placeholder"
      :readonly="field.readonly"
      :disabled="disabled"
      :data-testid="field.testId"
      @input="emitValue(($event.target as HTMLInputElement).value)"
    />
    <slot />
  </label>
</template>

<script setup lang="ts">
import ReferencePicker from "./ReferencePicker.vue";
import BillDate from "../BillDate.vue";
import { computed } from "vue";
import { resolveStatus } from "../../shared/standards/status/statusRegistry";
import { fieldOptionLabel, fieldOptionValue } from "./fieldOptions";
import type { FieldDefinition, FieldLookupOption } from "./types";

const props = withDefaults(defineProps<{
  minimumDate?: string; originalDate?: string; today?: string;
  field: FieldDefinition;
  value: string;
  disabled?: boolean;
  variant?: "master" | "document";
  lookupMode?: "menu" | "datalist";
  lookupKeyboardMode?: "field" | "native";
  lookupOpen?: boolean;
  lookupLoading?: boolean;
  lookupOptions?: FieldLookupOption[];
  lookupMessage?: string;
  lookupHighlightIndex?: number;
  fileText?: string;
  idPrefix?: string;
  showLookupButton?: boolean;
  lookupButtonTestId?: string;
  lookupButtonTitle?: string;
  lookupButtonLabel?: string;
}>(), {
  disabled: false,
  variant: "master",
  lookupMode: "menu",
  lookupKeyboardMode: "field",
  lookupOpen: false,
  lookupLoading: false,
  lookupOptions: () => [],
  lookupMessage: "",
  lookupHighlightIndex: 0,
  fileText: "选择文件",
  idPrefix: "field",
  showLookupButton: false,
  lookupButtonTestId: "",
  lookupButtonTitle: "整列表选择",
  lookupButtonLabel: "…"
});

const emit = defineEmits<{
  updateValue: [name: string, value: string, referenceCode?: string];
  lookupOpen: [field: FieldDefinition];
  lookupInput: [field: FieldDefinition, value: string];
  lookupBlur: [field: FieldDefinition];
  lookupMove: [field: FieldDefinition, offset: number];
  lookupConfirm: [field: FieldDefinition];
  lookupKeydown: [field: FieldDefinition, event: KeyboardEvent];
  lookupButtonClick: [field: FieldDefinition];
  lookupSelect: [field: FieldDefinition, option: FieldLookupOption];
  fileInput: [field: FieldDefinition, event: Event];
}>();

const usesLookupMenu = computed(() => {
  return props.lookupMode === "menu" && Boolean(props.field.lookup || props.field.suggestions?.length);
});

const usesSuggestionList = computed(() => {
  return Boolean(props.field.suggestions?.length);
});

const suggestionListId = computed(() => `${props.idPrefix}-${props.field.name}-options`);

// Candidate loading must not interrupt typing or turn focus into a blur event.
const lookupInputDisabled = computed(() => props.disabled || Boolean(props.field.readonly));
const controlDisabled = computed(() => lookupInputDisabled.value || props.lookupLoading);

const labelClasses = computed(() => ({
  "field-wide": props.variant === "master" && props.field.span === 2,
  "form-head-field-wide": props.variant === "document" && props.field.span === 3,
  "document-field-span-2": props.variant === "document" && props.field.span === 2,
  "document-field": props.variant === "document",
  required: props.field.required,
  "checkbox-field": props.field.type === "checkbox",
  "lookup-field": usesLookupMenu.value
}));

const lookupMenuClasses = computed(() => ({
  "master-lookup-menu": true,
  "master-selector__menu": props.variant === "document"
}));

function emitValue(value: string, referenceCode?: string) {
  if (props.field.readonly) {
    return;
  }
  if (props.field.reference) emit("updateValue", props.field.name, value, referenceCode);
  else emit("updateValue", props.field.name, value);
}

function handleLookupKeydown(event: KeyboardEvent) {
  if(event.isComposing || event.keyCode===229) return;
  if (props.lookupKeyboardMode === "native") {
    emit("lookupKeydown", props.field, event);
    return;
  }
  if (event.key === "ArrowDown") {
    event.preventDefault();
    emit("lookupMove", props.field, 1);
    return;
  }
  if (event.key === "ArrowUp") {
    event.preventDefault();
    emit("lookupMove", props.field, -1);
    return;
  }
  if (event.key === "Enter") {
    event.preventDefault();
    emit("lookupConfirm", props.field);
  }
}
</script>

<style scoped>
.preset-switch { display: flex; min-width: 0; width: 100%; }
.preset-switch button {
  flex: 1; min-width: 0; height: 28px; padding: 0 3px; white-space: nowrap; font: inherit;
  color: #25354d; background: #fff; border: 1px solid #8696ae; cursor: pointer;
}
.preset-switch button + button { margin-left: -1px; }
.preset-switch button:first-child { border-radius: 4px 0 0 4px; }
.preset-switch button:last-child { border-radius: 0 4px 4px 0; }
.preset-switch button[aria-pressed=false]:enabled:hover { background: #eaf2ff; color: #123d74; }
.preset-switch button[aria-pressed=true],
.preset-switch button[aria-pressed=true]:enabled:hover { background: #174d91; color: #fff; border-color: #174d91; z-index: 1; }
.preset-switch button:focus-visible { outline: 2px solid #102d50; outline-offset: 2px; z-index: 2; }
.preset-switch button:disabled { opacity: 1; cursor:not-allowed; }
</style>
