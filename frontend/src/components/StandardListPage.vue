<script setup lang="ts">


defineProps<{
  title: string;
  detail: boolean;
  detailHint?: string;
  switchable: boolean;
  busy: boolean;
  page: number;
  pages: number;
  leftTree: boolean;
  pagination?: { total?: number; count?: number; unit?: string; size: number; sizes: number[]; prefix: string };
}>();
defineEmits<{ switchView: []; page: [value: number]; pageSize: [value: number] }>();
</script>

<template>
  <div class="data-list-page standard-list" :class="{ 'with-tree': leftTree }">
    <h2 class="semantic-title">{{ title }}</h2>
    <slot name="before" />
    <div class="list-command-line">
      <slot name="filters" />
      <div v-if="switchable" class="view-pair" :title="detailHint" role="group" aria-label="单据视图">
        <button v-for="item in [false,true]" :key="String(item)" type="button"
          :title="item || detail ? detailHint : undefined" :aria-description="item || detail ? detailHint : undefined"
          :aria-pressed="detail === item" :disabled="busy || detail === item"
          :data-testid="detail !== item ? 'list-detail-view-toggle' : undefined"
          @click="$emit('switchView')">{{ item ? '明细' : '整单' }}</button>
      </div>

    </div>
    <slot />
    <footer v-if="pagination" class="list-pagination" :data-testid="pagination.prefix + '-pagination'">
      <span v-if="pagination.total != null">共 {{ pagination.total }} 条</span>
      <span v-else>本页 {{ pagination.count }} {{ pagination.unit || '条' }}</span>
      <span v-if="!pagination.sizes.length">{{ pagination.size }}{{ pagination.unit || '条' }}/页</span>
      <select v-else :value="pagination.size" :disabled="busy" aria-label="每页条数" :data-testid="pagination.prefix + '-page-size'"
        @change="$emit('pageSize', Number(($event.target as HTMLSelectElement).value))">
        <option v-for="size in pagination.sizes" :key="size" :value="size">{{ size }}条/页</option>
      </select>
      <PaginationBar mode="list" :current="page" :pages="pages" :busy="busy"
        :previous-id="pagination.prefix + '-prev-page'" :next-id="pagination.prefix + '-next-page'" @change="$emit('page', $event)">
        <span v-if="pagination.total != null">第 {{ page }} / {{ pages }} 页</span>
        <span v-else>第 {{ page }} 页</span>
      </PaginationBar>
      <slot name="page-note" />
    </footer>
  </div>
</template>

<style scoped>
/* 标签在框内滚动，列表筛选栏为日期、状态和查询动作保留空间。 */
.list-command-line :deep(.search-tags) { min-inline-size: min(150px, 100%); }
.list-command-line :deep(.search-tags .phrases) { min-inline-size: 0; }
</style>
