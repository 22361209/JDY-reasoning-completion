<script setup lang="ts">
import RecordPager from "../shared/ui-constitution/RecordPager.vue";

defineProps<{
  title: string;
  detail: boolean;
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
      <div v-if="switchable" class="view-pair" role="group" aria-label="单据视图">
        <button v-for="item in [false,true]" :key="String(item)" type="button"
          :aria-pressed="detail === item" :disabled="busy || detail === item"
          :data-testid="detail !== item ? 'list-detail-view-toggle' : undefined"
          @click="$emit('switchView')">{{ item ? '明细' : '整单' }}</button>
      </div>
      <RecordPager v-if="leftTree" :current="page" :total="pages" :busy="busy" show-count @change="$emit('page',$event)" />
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
      <button type="button" :disabled="busy || page <= 1" :data-testid="pagination.prefix + '-prev-page'" @click="$emit('page',page - 1)">上一页</button>
      <span v-if="pagination.total != null">第 {{ page }} / {{ pages }} 页</span>
      <span v-else>第 {{ page }} 页</span>
      <button type="button" :disabled="busy || page >= pages" :data-testid="pagination.prefix + '-next-page'" @click="$emit('page',page + 1)">下一页</button>
      <slot name="page-note" />
    </footer>
  </div>
</template>
