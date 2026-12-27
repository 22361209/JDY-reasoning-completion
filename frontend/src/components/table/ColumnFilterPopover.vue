<template>
  <div v-if="open" ref="panel" class="column-filter-popover" role="dialog"
    :aria-label="`${title || '列'}筛选`" :style="{ left: `${left}px`, top: `${top}px` }"
    :data-testid="testId" @keydown.esc.stop="!$event.isComposing && $event.keyCode !== 229 && emit('close')">
    <header>
      <strong>{{ title || "列筛选" }}</strong>
      <button type="button" aria-label="关闭筛选" @click="emit('close')">×</button>
    </header>
    <select :value="operator" aria-label="筛选条件"
      @change="emit('update:operator', ($event.target as HTMLSelectElement).value)">
      <option v-for="option in operators" :key="option">{{ option }}</option>
    </select>
    <input ref="field" :value="value" :disabled="['为空', '不为空'].includes(operator)"
      aria-label="筛选值" data-testid="column-filter-input" placeholder="输入筛选值"
      @input="emit('update:value', ($event.target as HTMLInputElement).value)"
      @keydown.enter="!$event.isComposing && emit('apply')" />
    <div class="column-filter-actions">
      <button type="button" @click="emit('clear')">清除此列</button>
      <button class="primary-action" type="button" data-testid="column-filter-ok" @click="emit('apply')">确定</button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { pushOverlay } from "../../modules/workspace/overlayStack";
import { ref, watchPostEffect } from "vue";
const props = defineProps<{
  open: boolean;
  title?: string;
  operators: string[];
  operator: string;
  value: string;
  left: number;
  top: number;
  testId?: string;
}>();
const emit = defineEmits<{
  "update:operator": [value: string];
  "update:value": [value: string];
  apply: [];
  close: [];
  clear: [];
}>();
const panel = ref<HTMLElement>();
const field = ref<HTMLInputElement>();
watchPostEffect(cleanup => {
  const element = panel.value;
  if (!props.open || !element) return;
  const doc = element.ownerDocument;
  cleanup(pushOverlay(() => emit("close"), element));
  const outside = (event: Event) => {
    if (!element.contains(event.target as Node)) emit("close");
  };
  doc.addEventListener("pointerdown", outside, true);
  if (field.value?.disabled) element.querySelector("select")?.focus();
  else field.value?.select();
  cleanup(() => doc.removeEventListener("pointerdown", outside, true));
});
</script>
