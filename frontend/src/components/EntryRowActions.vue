<template>
  <span class="line-controls">
    <span>{{ index + 1 }}</span>
    <button v-if="canAdd" type="button" title="在下方新增行" :aria-label="`在第 ${index + 1} 行下方新增行`"
      @click.stop="emit('add')">+</button>
    <button v-if="canRemove" type="button" title="删除本行" :aria-label="`删除第 ${index + 1} 行`"
      @click.stop="emit('remove')">−</button>
  </span>
</template>

<script setup lang="ts">
defineProps<{ index: number; canAdd?: boolean; canRemove?: boolean }>();
const emit = defineEmits<{ add: []; remove: [] }>();
</script>

<style scoped>
.line-controls { display: inline-flex; align-items: center; justify-content: center; gap: 3px; white-space: nowrap; font-variant-numeric: tabular-nums; }
.line-controls > button[type="button"] { width: 22px; min-width: 22px; height: 22px; padding: 0; line-height: 1; font-size: 16px; color: var(--erp-color-primary); }
</style>
