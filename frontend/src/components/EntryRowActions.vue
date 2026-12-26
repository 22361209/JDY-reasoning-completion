<template>
  <span class="line-controls entry-row-no entry-row-actions">
    <span class="entry-row-no__value">{{ index + 1 }}</span>
    <span v-if="canAdd || canRemove" class="entry-row-no__quick-actions">
      <button v-if="canAdd" data-action="add" type="button" title="在下方新增行" :aria-label="`在第 ${index + 1} 行下方新增行`"
        @click.stop="emit('add')">+</button>
      <button v-if="canRemove" data-action="remove" type="button" title="删除本行" :aria-label="`删除第 ${index + 1} 行`"
        @click.stop="emit('remove')">−</button>
    </span>
  </span>
</template>

<script setup lang="ts">
defineProps<{ index: number; canAdd?: boolean; canRemove?: boolean }>();
const emit = defineEmits<{ add: []; remove: [] }>();
</script>
