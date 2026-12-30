<script setup lang="ts">
import { computed, onDeactivated, ref, watch } from "vue";
import { pushOverlay } from "../modules/workspace/overlayStack";
import { calendarPosition, formatDateValue, monthDays, normalizeDateInput, parseDateInput } from "./billCalendar";

import { backdateMessage, dateAllowed } from "../app/documentHeader";
defineOptions({ inheritAttrs: false });
const props = defineProps<{ invalid?: boolean; disabled?: boolean; readonly?: boolean; placeholder?: string; minimum?: string; original?: string; today?: string }>();
const value = defineModel<string>({ default: "" });
const input = ref<HTMLInputElement>();
const panel = ref<HTMLElement>();
const month = ref(new Date());
const open = ref(false);
const days = computed(() => monthDays(month.value));
const selected = computed(() => normalizeDateInput(value.value));
const backdated = computed(() => !!selected.value && !dateAllowed(selected.value, props.original, props.minimum));
const invalid = computed(() => !!value.value && (!selected.value || backdated.value));
const message = "请输入有效日期，例如 2026-01-01";

watch([input, invalid, backdated], ([element, bad, past]) => {
  element?.setCustomValidity(past ? backdateMessage : bad ? message : "");
  if (past && element === document.activeElement) element?.reportValidity();
});
watch(() => [props.disabled, props.readonly], close);
onDeactivated(close);

function editable() {
  const el = input.value;
  return el && !el.matches(":disabled, [readonly]") && el.getClientRects().length > 0 && !el.closest("[inert]");
}
function show() {
  if (!editable() || open.value) return;
  month.value = parseDateInput(value.value || "") ?? new Date();
  open.value = true;
}
function close() { open.value = false; }
function shift(delta: number) {
  const next = new Date(month.value);
  next.setMonth(next.getMonth() + delta, 1);
  if (next.getFullYear() > 0 && next.getFullYear() <= 9999) month.value = next;
}
function change(text: string) {
  const el = input.value;
  if (!el || !editable()) return;
  // Use the same input path as typing, including existing dirty and validation handlers.
  el.value = text;
  el.dispatchEvent(new Event("input", { bubbles: true }));
}
function pick(text: string) {
  close();
  change(text);
  input.value?.focus({ preventScroll: true });
}
function commit() {
  if (selected.value && selected.value !== value.value) change(selected.value);
}
function enter(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229) return;
  close();
  commit();
  if (invalid.value) {
    event.preventDefault();
    input.value?.reportValidity();
  }
}

watch(panel, (popup, _, cleanup) => {
  const anchor = input.value;
  if (!popup || !anchor) return;
  const doc = anchor.ownerDocument;
  const win = doc.defaultView!;
  const place = () => {
    if (!editable()) return close();
    const { left, top } = calendarPosition(anchor.getBoundingClientRect(), popup.getBoundingClientRect(), win.innerWidth, win.innerHeight);
    popup.style.left = left + "px";
    popup.style.top = top + "px";
  };
  const outside = (event: Event) => {
    if (!anchor.parentElement?.contains(event.target as Node)) close();
  };
  popup.showPopover();
  place();
  const pop = pushOverlay(close, popup);
  const observer = new ResizeObserver(place);
  observer.observe(anchor);
  observer.observe(popup);
  doc.addEventListener("pointerdown", outside, true);
  doc.addEventListener("focusin", outside, true);
  doc.addEventListener("scroll", place, true);
  win.addEventListener("resize", place);
  cleanup(() => {
    pop();
    observer.disconnect();
    doc.removeEventListener("pointerdown", outside, true);
    doc.removeEventListener("focusin", outside, true);
    doc.removeEventListener("scroll", place, true);
    win.removeEventListener("resize", place);
  });
}, { flush: "post" });
</script>

<template>
  <span class="bill-date">
    <input ref="input" type="text" :min="minimum" v-model="value" :disabled="disabled" :readonly="readonly"
      autocomplete="off" :placeholder="placeholder || '请选择日期'" :aria-invalid="invalid || props.invalid"
      :title="backdated ? backdateMessage : invalid ? message : undefined" aria-haspopup="dialog" :aria-expanded="open"
      @click="show" @keydown.alt.down.stop.prevent="show" @keydown.enter="enter" @blur="commit" v-bind="$attrs" />
    <button type="button" tabindex="-1" aria-label="选择日期" class="bill-date-icon" :disabled="disabled || readonly"
      :data-testid="$attrs['data-testid'] ? $attrs['data-testid'] + '-calendar' : undefined"
      @mousedown.prevent @click.stop="input?.focus(); show()">
      <svg width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round">
        <rect x="2.5" y="4" width="15" height="13.5" rx="2"/><path d="M6 2v4m8-4v4M3 8.5h14M6 12h2m3 0h2"/>
      </svg>
    </button>
    <span v-if="open" ref="panel" popover="manual" class="entry-date-popover" data-testid="entry-date-picker"
      role="dialog" aria-label="选择日期" @mousedown.stop.prevent @click.stop.prevent>
      <span class="entry-date-popover__head">
        <button type="button" aria-label="上个月" @click="shift(-1)">‹</button>
        <strong aria-live="polite">{{ month.getFullYear() }}年 {{ month.getMonth()+1 }}月</strong>
        <button type="button" aria-label="下个月" @click="shift(1)">›</button>
      </span>
      <span class="entry-date-popover__week"><span v-for="day in '一二三四五六日'" :key="day">{{ day }}</span></span>
      <span class="entry-date-popover__grid">
        <button v-for="day in days" :key="day.value" type="button" :disabled="day.disabled || !dateAllowed(day.value,original,minimum)" :aria-label="day.value"
          :class="{ muted:!day.inMonth, selected:day.value===selected }" @click="pick(day.value)">{{ day.label }}</button>
      </span>
      <span class="bill-date-actions">
        <button type="button" @click="pick('')">清空</button>
        <button type="button" @click="pick(today || formatDateValue(new Date()))">今天</button>
      </span>
    </span>
  </span>
</template>

<style scoped>
.bill-date { display:inline-block; position:relative; min-width:0; width:128px; max-width:100%; vertical-align:middle; }
.form-head-fields .bill-date, .cash-transfer-grid .bill-date, td .bill-date, .column-bulk-popover .bill-date, .column-filter-popover .bill-date { width:100%; }
.bill-date > input { width:100%; min-width:0; padding-right:24px !important; }
.bill-date > input[aria-invalid=true] { border-bottom-color:#b42318 !important; color:#b42318; }
.bill-date button.bill-date-icon { position:absolute; right:0; top:50%; transform:translateY(-50%); display:grid; place-items:center; width:23px; height:24px; padding:0; color:#51667b; border:0; background:transparent; }
.bill-date-icon:enabled:hover { color:#2563eb; cursor:pointer; }
.bill-date button.bill-date-icon:disabled { opacity: 1; color: var(--erp-color-text-disabled); }
.entry-date-popover { inset:auto; margin:0; border-radius:10px; max-width:calc(100vw - 16px); max-height:calc(100dvh - 16px); overflow:auto; font:13px/1.4 system-ui; color:#223956; }
.entry-date-popover button { white-space:nowrap; display:grid; place-items:center; padding:0; min-width:0; height:28px; font:inherit; cursor:pointer; }
.entry-date-popover__head button { font-size:20px; }
.entry-date-popover__grid button.selected:enabled:hover { color:white; background:var(--erp-color-primary-hover); }
.bill-date-actions { display:flex; justify-content:space-between; border-top:1px solid #e1e7ef; padding-top:6px; margin-top:6px; }
.bill-date-actions button { padding-inline:8px; border:0; border-radius:4px; background:transparent; color:#1853bc; }
.bill-date-actions button:hover { background:#eef5ff; }
</style>
