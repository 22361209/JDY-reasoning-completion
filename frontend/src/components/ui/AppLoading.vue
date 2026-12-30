<script setup lang="ts">
import { computed } from "vue"

const props = withDefaults(defineProps<{
  variant?: "table-skeleton" | "form-skeleton" | "spinner" | "inline"
  rows?: number
  label?: string
}>(), { variant: "inline", rows: 6, label: "加载中" })
const text = computed(() => props.label.trim().replace(/[.…]+$/, "") + "…")
const count = computed(() => Math.min(100, Math.max(1, Math.floor(props.rows) || 1)))
</script>

<template>
  <span class="app-loading" :data-variant="variant" role="status" aria-live="polite" aria-busy="true">
    <span v-if="variant === 'spinner'" class="app-loading-wheel" aria-hidden="true" />
    <span>{{ text }}</span>
    <template v-if="variant.endsWith('-skeleton')">
      <span v-for="n in count" :key="n" class="app-loading-row" aria-hidden="true" />
    </template>
  </span>
</template>

<style>
:where(.app-loading) { display: inline-flex; align-items: center; gap: 8px; color: #40546a; }
:where(.app-loading[data-variant$="-skeleton"]) {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-content: start;
  box-sizing: border-box;
  min-width: 0;
  max-width: 100%;
  padding: 12px;
  overflow: hidden;
  background: white;
}
:where(.app-loading-row) {
  height: calc(var(--erp-table-row-list, 32px) - 8px);
  border-radius: 4px;
  background: repeating-linear-gradient(90deg, #e8eef4 0 18%, transparent 18% 20%);
  animation: app-loading-fade 1.2s ease-in-out infinite alternate;
}
:where(.app-loading[data-variant="form-skeleton"] .app-loading-row) {
  background: linear-gradient(90deg, #e8eef4 15%, transparent 15% 20%, #e8eef4 20% 85%, transparent 85%);
}
:where(.app-loading-wheel) {
  width: 1em;
  height: 1em;
  border: 2px solid currentColor;
  border-right-color: transparent;
  border-radius: 50%;
  animation: app-loading-spin .9s linear infinite;
}
@keyframes app-loading-spin { to { transform: rotate(360deg); } }
@keyframes app-loading-fade { to { opacity: .5; } }
@media (prefers-reduced-motion: reduce) {
  :where(.app-loading-row, .app-loading-wheel) { animation: none; }
}
</style>
