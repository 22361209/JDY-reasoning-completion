<script setup lang="ts">
import { PERMISSIONS } from "../../../shared/standards/permissions/permissionCatalog.generated.ts"
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import FieldRenderer from "../../../components/fields/FieldRenderer.vue";
import { useSessionStore } from "../../../stores/session";
import { candidateLimitMessage } from "../../../services/masterCandidateApi";
import { useReadChannel } from "../useReadChannel";
import type { MasterDataField } from "../types";
import { findPresets } from "./presets";
import ProductPresetDialog from "./ProductPresetDialog.vue";

const props = defineProps<{ field: MasterDataField; categoryId?: string; value: string; disabled: boolean }>();
const emit = defineEmits<{ start: []; input: [text: string]; blur: []; select: [row: Record<string, unknown>] }>();
const session = useSessionStore();
const category = computed(() => props.field.name === "category");
const allowed = computed(() => !props.disabled && session.hasPermission(PERMISSIONS.MASTER_DATA_MANAGE));

const read = useReadChannel(15000);
const open = ref(false);
const creating = ref(false);
const highlight = ref(0);
const message = ref("");
const matches = ref<Awaited<ReturnType<typeof findPresets>>>();
const offer = computed(() => allowed.value && matches.value?.canCreate);
const options = computed(() => (matches.value?.rows ?? []).map(row => ({
  value: String(row.name), label: category.value ? String(row.code) : "",
  secondary: String(row.parentName ?? ""), searchText: "", row
})));
let timer: ReturnType<typeof setTimeout> | undefined;
let restoring = false;

function hide() {
  clearTimeout(timer);
  read.cancel();
  open.value = false;
}
watch([session.accountSetId, session.masterDataSessionKey, allowed], () => {
  hide();
  matches.value = undefined;
  creating.value = false;
}, { flush: "sync" });
onBeforeUnmount(hide);

watch(() => props.categoryId, () => {
  if (!category.value) { hide(); matches.value = undefined; creating.value = false; }
}, { flush: "sync" });

function search(text = props.value) {
  if (props.disabled || creating.value || restoring) return;
  hide();
  emit("start");
  open.value = true;
  matches.value = undefined;
  message.value = "正在查询可选资料…";
  highlight.value = 0;
  timer = setTimeout(() => read.run(signal => findPresets(category.value, text, signal, props.categoryId), result => {
    matches.value = result;
    message.value = result.message || candidateLimitMessage(result.total, result.rows.length);
  }, error => { message.value = error instanceof Error ? error.message : "查询失败，请重试。"; }), 180);
}

function leave(event: FocusEvent) {
  if (!open.value || (event.currentTarget as HTMLElement).contains(event.relatedTarget as Node | null)) return;
  hide();
  emit("blur");
}

function move(offset: number) {
  const count = options.value.length + Number(!!offer.value);
  if (count) highlight.value = (highlight.value + offset + count) % count;
}

function choose(index: number) {
  if (!open.value || props.disabled) return;
  const row = options.value[index]?.row;
  if (row) {
    hide();
    emit("select", row);
  } else if (index === options.value.length && offer.value) {
    hide();
    creating.value = true;
  }
}

function finish(row?: Record<string, unknown>) {
  if (row && allowed.value && creating.value) {
    matches.value = { rows: [row], total: 1, canCreate: false };
    emit("select", row);
  }
  restoring = true;
  creating.value = false;
  nextTick(() => { restoring = false; });
}
</script>

<template>
  <FieldRenderer class="preset-field" :field="field" :value="value" :disabled="disabled" show-lookup-button
    :lookup-button-title="'选择' + field.label" :lookup-open="open" :lookup-options="options"
    :lookup-message="message" :lookup-highlight-index="highlight" @focusout="leave"
    @lookup-open="search()" @lookup-button-click="search()"
    @lookup-input="(_, text) => { emit('input', text); search(text) }"
    @lookup-select="(_, option) => choose(options.findIndex(item => item === option))"
    @lookup-move="(_, offset) => move(offset)" @lookup-confirm="choose(highlight)">
    <template #lookup-footer>
      <button v-if="offer" type="button" class="preset-add" :class="{ active: highlight === options.length && options.length }"
        @mousedown.prevent @click="choose(options.length)">+ 新建{{ field.label }}</button>
    </template>
  </FieldRenderer>
  <ProductPresetDialog v-if="creating" :category-id="categoryId" :category="category" :initial="value" :account="session.accountSetId.value"
    :current="() => creating && allowed" @close="finish()" @created="finish" />
</template>

<style scoped>
.preset-field :deep(.master-lookup-control > input) { padding-right: 30px }
.preset-field :deep(.master-selector__open) {
  width: 26px; padding: 0; background: transparent; border: 0; color: #51667b;
}
.preset-field :deep(.master-lookup-menu :is(em, button small)) { color: var(--uc-muted); }
.preset-field :deep(.master-lookup-menu) { min-width: max(100%, 142px) }
.master-lookup-menu button.preset-add {
  position: sticky; bottom: -4px; background: white; color: var(--uc-primary);
  border-top: 1px solid var(--uc-border); border-radius: 0; font-weight: 600; min-height: 32px;
}
.master-lookup-menu button.preset-add:is(:hover,.active) { background: #edf4ff; color: #084f9e }
</style>
