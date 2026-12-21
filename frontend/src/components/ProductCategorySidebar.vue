<template>
  <div class="product-category-sidebar" data-testid="product-category-sidebar">
    <div v-if="controls?.collapsible" class="category-sidebar-actions">
      <button type="button" :aria-expanded="!controls.collapsed" :aria-label="controls.collapsed ? '展开物料类别' : '收起物料类别'"
        @click="emit('toggle')">{{ controls.collapsed ? "类别 ›" : "‹ 收起" }}</button>
      <button v-if="controls.manage && !controls.collapsed" type="button" @click="emit('manage')">管理类别</button>
    </div>
    <template v-if="!controls?.collapsed">
      <button v-if="pinned && pinned.name === selectedCategory" type="button"
        class="product-category-sidebar__item active category-pinned" @click="emit('select', '')">
        <strong>{{ pinned.name }}</strong>
        <small>{{ pinned.pending ? "待核验" : pinned.code }} · 清除筛选</small>
      </button>
      <button
        type="button"
        class="product-category-sidebar__item"
        :class="{ active: selectedCategory === '' }"
        data-testid="product-category-all"
        @click="emit('select', '')"
      >
        全部物料
      </button>
      <span class="product-category-sidebar__title">物料类别</span>
      <span v-if="loading" class="product-category-sidebar__empty">类别加载中...</span>
      <button
        v-for="category in categories"
        :key="category.code || category.name"
        type="button"
        class="product-category-sidebar__item"
        :class="{ active: selectedCategory === category.name }"
        :data-testid="`product-category-${category.code || category.name}`"
        @click="emit('select', category.name)"
      >
        <strong>{{ category.name }}</strong>
        <small v-if="category.code">{{ category.code }}</small>
      </button>
      <span v-if="!loading && (message || categories.length === 0)" class="product-category-sidebar__empty">
        {{ message || "暂无类别" }}
      </span>
    </template>
  </div>
</template>

<script setup lang="ts">
import type { ProductCategoryFacet } from "./useProductCategoryFacet";

defineProps<{
  pinned?: ProductCategoryFacet;
  controls?: { collapsible: boolean; manage: boolean; collapsed: boolean };
  categories: ProductCategoryFacet[];
  selectedCategory: string;
  loading?: boolean;
  message?: string;
}>();

const emit = defineEmits<{
  toggle: [];
  manage: [];
  select: [category: string];
}>();
</script>

<style scoped>
.category-pinned {
  position: sticky;
  top: 0;
  z-index: 1;
}
</style>
