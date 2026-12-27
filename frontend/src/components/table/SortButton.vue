<script setup lang="ts">
import { computed } from "vue";

const props = defineProps<{
  title: string;
  field: string;
  sort: { sortField?: string; sortOrder?: string };
}>();
defineEmits<{ sort: [] }>();
const order = computed(() => props.sort.sortField !== props.field ? "none"
  : props.sort.sortOrder === "asc" ? "asc" : "desc");
const labels = { none: "未排序", asc: "升序", desc: "降序" };
</script>

<template>
  <button type="button" class="report-sort-button" :data-order="order"
    :title="title + '排序'" :aria-label="title + '，当前' + labels[order] + '，点击' + (order === 'asc' ? '降序' : '升序')"
    @mousedown.stop @click.stop="$emit('sort')">
    <svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14" fill="none"
      stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
      <path d="M3.5 5.25 7 1.75l3.5 3.5" :stroke="order === 'asc' ? '#2563eb' : undefined" />
      <path d="M3.5 8.75 7 12.25l3.5-3.5" :stroke="order === 'desc' ? '#2563eb' : undefined" />
    </svg>
  </button>
</template>

<style scoped>
svg { flex: none; color: #cbd5e1; }
[data-order="none"] svg { color: #94a3b8; }
[data-order="none"]:enabled:is(:hover, :focus-visible) svg { color: #526579; }
</style>
