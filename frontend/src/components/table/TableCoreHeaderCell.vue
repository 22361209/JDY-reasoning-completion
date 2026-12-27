<template>
  <div
    class="table-core-header-cell column-header-cell"
    :class="{ dragging, 'drag-over': dragOver, 'has-filter': filterable, 'filter-active': filterActive, 'has-bulk': bulkFillable }"
    :data-testid="testId"
    :data-column-field="columnKey"
    @mousedown.left.stop="emit('dragStart', $event)"
  >
    <span class="column-header-title" :title="title">{{ title }}</span>
    <slot name="extra" />
    <span class="column-header-actions">
      <button
        v-if="bulkFillable"
        class="column-bulk-button"
        type="button"
        :class="{ active: bulkFillActive }"
        :title="bulkFillTitle || `${title}批量填充`"
        :data-testid="bulkFillTestId"
        @mousedown.stop
        @click.stop="emit('bulkFill', $event)"
      >
        <svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor"
          stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
          <path d="M2 2h10 M7 5v7 M3.5 8.5 7 12l3.5-3.5" />
        </svg>
        <span class="sr-only">{{ bulkFillTitle || `${title}批量填充` }}</span>
      </button>
      <button
        v-if="filterable"
        class="column-filter-button"
        type="button"
        :class="{ active: filterActive }"
        :aria-pressed="filterActive"
        :aria-label="filterTitle || `${title}筛选`"
        aria-haspopup="dialog"
        :title="filterTitle || `${title}筛选`"
        :data-testid="filterTestId"
        @mousedown.stop
        @click.stop="emit('filter', $event)"
      >
        <svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor"
          stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
          <path d="M1.5 2h11L8.5 7v4L5.5 12V7Z" />
        </svg>
        <span class="sr-only">{{ filterTitle || `${title}筛选` }}</span>
      </button>
    </span>
    <span
      v-if="resizable"
      class="table-core-column-resizer"
      :title="`拖动调整${title}列宽`"
      :data-testid="resizeTestId"
      @mousedown.stop.prevent="emit('resizeStart', $event)"
    />
  </div>
</template>

<script setup lang="ts">
withDefaults(defineProps<{
  title: string;
  columnKey: string;
  testId?: string;
  filterTestId?: string;
  resizeTestId?: string;
  bulkFillTestId?: string;
  filterTitle?: string;
  bulkFillTitle?: string;
  filterable?: boolean;
  filterActive?: boolean;
  bulkFillable?: boolean;
  bulkFillActive?: boolean;
  resizable?: boolean;
  dragging?: boolean;
  dragOver?: boolean;
}>(), {
  filterable: true,
  filterActive: false,
  bulkFillable: false,
  bulkFillActive: false,
  resizable: false,
  dragging: false,
  dragOver: false
});

const emit = defineEmits<{
  dragStart: [event: MouseEvent];
  filter: [event: MouseEvent];
  bulkFill: [event: MouseEvent];
  resizeStart: [event: MouseEvent];
}>();
</script>
