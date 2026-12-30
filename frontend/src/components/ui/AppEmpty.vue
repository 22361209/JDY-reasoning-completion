<script setup lang="ts">
import AppButton from "./AppButton.vue"

withDefaults(defineProps<{
  variant?: "page" | "table" | "inline"
  kind?: "empty" | "filter-empty" | "no-permission" | "error"
  title?: string
  description?: string
  actionLabel?: string
}>(), { variant: "page", kind: "empty", title: "暂无数据" })
defineEmits<{ action: [] }>()
</script>

<template>
  <span class="app-empty" :data-variant="variant" :data-kind="kind" role="status">
    <slot>
      <strong>{{ title }}</strong>
      <span v-if="description">{{ description }}</span>
    </slot>
    <AppButton v-if="actionLabel" size="sm" variant="secondary" @click="$emit('action')">{{ actionLabel }}</AppButton>
  </span>
</template>

<style>
:where(.app-empty) {
  display: grid;
  justify-items: center;
  align-content: center;
  gap: 8px;
  min-width: 0;
  padding: 16px;
  white-space: normal;
  overflow-wrap: anywhere;
  text-align: center;
  color: #40546a;
}
:where(.app-empty[data-variant="inline"]) { display: inline-flex; align-items: center; padding: 4px; flex-wrap: wrap; }
:where(.app-empty[data-kind="error"]) { color: var(--uc-danger, rgb(154 46 34)); }
:where(.app-empty button) { pointer-events: auto; }
@media (max-width: 768px), (pointer: coarse) {
  .app-empty .app-button.app-button--sm, :where(.app-empty button) { min-height: 44px; min-width: 44px; }
}
</style>
