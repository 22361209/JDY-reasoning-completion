<template>
  <span class="line-controls entry-row-no entry-row-actions" tabindex="-1">
    <span class="entry-row-no__value">{{ index + 1 }}</span>
    <span v-if="canAdd || canRemove" class="entry-row-no__quick-actions">
      <button v-if="canAdd" data-action="add" type="button" :title="addLabel ?? '在下方新增行'" :aria-label="addLabel ?? `在第 ${index + 1} 行下方新增行`"
        @click.stop="emit('add')">+</button>
      <button v-if="canRemove" data-action="remove" type="button" :title="removeLabel ?? '删除本行'" :aria-label="removeLabel ?? `删除第 ${index + 1} 行`"
        @click.stop="emit('remove')">−</button>
    </span>
  </span>
</template>

<script setup lang="ts">
defineProps<{ index: number; canAdd?: boolean; canRemove?: boolean; addLabel?: string; removeLabel?: string }>();
const emit = defineEmits<{ add: []; remove: [] }>();
</script>
