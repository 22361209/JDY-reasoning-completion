<script setup lang="ts">
defineProps<{
  mode: "list" | "record";
  current: number;
  pages: number;
  busy?: boolean;
  previousId?: string;
  nextId?: string;
}>();
defineEmits<{ change: [page: number] }>();
</script>

<template>
  <nav class="pagination-controls" :aria-label="mode === 'record' ? '连续翻页' : '分页'">
    <AppButton v-if="mode === 'record'" size="sm" variant="ghost" icon-only icon="first" aria-label="首张"
      :disabled="busy || current <= 1" @click="$emit('change', 1)" />
    <AppButton size="sm" :variant="mode === 'record' ? 'ghost' : 'secondary'"
      :icon-only="mode === 'record'" :icon="mode === 'record' ? 'left' : undefined"
      :aria-label="mode === 'record' ? '上一张' : '上一页'" :data-testid="previousId"
      :disabled="busy || current <= 1" @click="$emit('change', current - 1)">上一页</AppButton>
    <slot />
    <AppButton size="sm" :variant="mode === 'record' ? 'ghost' : 'secondary'"
      :icon-only="mode === 'record'" :icon="mode === 'record' ? 'right' : undefined"
      :aria-label="mode === 'record' ? '下一张' : '下一页'" :data-testid="nextId"
      :disabled="busy || current >= pages" @click="$emit('change', current + 1)">下一页</AppButton>
    <AppButton v-if="mode === 'record'" size="sm" variant="ghost" icon-only icon="last" aria-label="末张"
      :disabled="busy || current >= pages" @click="$emit('change', pages)" />
  </nav>
</template>

<style scoped>
.pagination-controls { display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; }
.pagination-controls.uc-pager { gap: 1px; }
</style>
