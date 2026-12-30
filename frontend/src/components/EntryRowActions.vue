<template>
  <span class="line-controls entry-row-no entry-row-actions" tabindex="-1">
    <span class="entry-row-no__value">{{ lineNo ?? index + 1 }}</span>
    <span v-if="canAdd || canRemove" class="entry-row-no__quick-actions">
      <button v-if="canAdd" data-action="add" :disabled="addDisabled" :data-testid="addTestId" type="button" :title="addLabel ?? '在下方新增行'" :aria-label="addLabel ?? `在第 ${lineNo ?? index + 1} 行下方新增行`"
        @click.stop="emit('add')">+</button>
      <button v-if="canRemove" data-action="remove" :disabled="removeDisabled" :data-testid="removeTestId" type="button" :title="removeLabel ?? '删除本行'" :aria-label="removeLabel ?? `删除第 ${lineNo ?? index + 1} 行`"
        @click.stop="emit('remove')">−</button>
    </span>
  </span>
</template>

<script setup lang="ts">
defineProps<{
  index: number;
  lineNo?: number;
  canAdd?: boolean;
  canRemove?: boolean;
  addDisabled?: boolean;
  removeDisabled?: boolean;
  addTestId?: string;
  removeTestId?: string;
  addLabel?: string;
  removeLabel?: string;
}>();
const emit = defineEmits<{ add: []; remove: [] }>();
</script>
