<template>
  <aside class="product-category-sidebar" aria-label="物料筛选">
    <div class="preset-controls preset-actions">
      <strong v-if="!controls.collapsed">物料筛选</strong>
      <button v-if="controls.manage && !controls.collapsed" type="button"
        @click="emit('manage', active === 'category' ? 'product-category-list' : 'product-name-list')">
        {{ active === "category" ? "管理类别" : "管理名称" }}
      </button>
      <button type="button" :aria-expanded="!controls.collapsed" @click="emit('toggle')">
        {{ controls.collapsed ? "展开" : "收起" }}
      </button>
    </div>
    <template v-if="!controls.collapsed">
      <div class="preset-controls preset-switch" role="group" aria-label="筛选维度">
        <button v-for="tab in tabs" :key="tab.key" type="button" :aria-pressed="active === tab.key"
          @click="emit('update:active', tab.key)">
          {{ tab.label }}<span v-if="active !== tab.key && props[tab.key]" aria-label="已筛选">●</span>
        </button>
      </div>
      <button v-if="category" class="preset-chip" type="button" :title="`类别：${category}`"
        @click="emit('select', 'category', '')">
        <span>类别：{{ category }}</span> ×
      </button>
      <button v-if="name" class="preset-chip" type="button" :title="`名称：${name}`"
        @click="emit('select', 'name', '')">
        <span>名称：{{ name }}</span> ×
      </button>
      <input v-if="active === 'name'" v-model="search" type="search" placeholder="筛选已加载名称" aria-label="筛选已加载名称" />
      <button v-if="pinned && pinned.name === selected" class="product-category-sidebar__item active category-pinned"
        type="button" @click="emit('select', active, '')">
        <strong :title="pinned.name">{{ pinned.name }}</strong>
        <small>{{ pinned.pending ? "待核验" : "已核验" }} · 清除筛选</small>
      </button>
      <button type="button" class="product-category-sidebar__item" :class="{ active: !selected }"
        :data-testid="`product-${active}-all`" @click="emit('select', active, '')">
        {{ active === "category" ? "全部类别" : "全部名称" }}
      </button>
      <span v-if="loading" role="status">加载中…</span>
      <span v-if="message" role="status">{{ message }}</span>
      <div :key="active" class="preset-items">
        <button v-for="item in visible" :key="item.code" type="button" class="product-category-sidebar__item"
          :data-testid="`product-${active}-${item.code}`" :class="{ active: selected === item.name }"
          @click="emit('select', active, item.name)">
          <strong :title="item.name">{{ item.name }}</strong>
          <small v-if="active === 'category'" :title="item.code">{{ item.code }}</small>
        </button>
        <span v-if="!loading && !visible.length && !message">暂无匹配项</span>
      </div>
    </template>
  </aside>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import type { MaterialDictionary, ProductFilters } from "../modules/master-data/materialNavigation";
import type { ProductCategoryFacet } from "./useProductCategoryFacet";

type Facet = ProductFilters["activeFacet"];
const tabs = [{ key: "category", label: "物料类别" }, { key: "name", label: "物料名称" }] as const;
const props = defineProps<{
  active: Facet;
  controls: { manage: boolean; collapsed: boolean };
  category: string;
  name: string;
  categories: ProductCategoryFacet[];
  names: ProductCategoryFacet[];
  pinned?: ProductCategoryFacet;
  loading: boolean;
  message: string;
}>();
const emit = defineEmits<{
  "update:active": [facet: Facet];
  toggle: [];
  manage: [listKey: MaterialDictionary];
  select: [facet: Facet, value: string];
}>();
const search = ref("");
const selected = computed(() => props[props.active]);
const visible = computed(() => props.active === "category" ? props.categories
  : props.names.filter(item => item.name.toLowerCase().includes(search.value.trim().toLowerCase())));
</script>

<style scoped>
aside {
  min-width: 0;
  gap: var(--erp-space-2);
  background: var(--erp-color-surface-subtle);
  border-color: var(--erp-color-border-subtle);
  color: var(--erp-color-text-secondary);
  font-size: var(--erp-font-size-sm);
}
aside > * { flex-shrink: 0; }
.preset-actions {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--erp-space-2);
}
.preset-actions strong { margin-right: auto; font-weight: 600; }
.preset-controls button:focus-visible,
.preset-chip:focus-visible { box-shadow: 0 0 0 4px var(--erp-color-focus-ring); }
.preset-switch {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: var(--erp-space-1);
  padding: var(--erp-space-1);
  border: 1px solid var(--erp-color-border-subtle);
  border-radius: var(--erp-radius-md);
  background: var(--erp-color-workspace);
}
.preset-switch button[aria-pressed="false"] {
  border-color: transparent;
  background: transparent;
  color: var(--erp-color-text-secondary);
}
.preset-switch button[aria-pressed="true"] {
  border-color: var(--erp-color-primary);
  background: var(--erp-color-surface);
  color: var(--erp-color-primary);
  font-weight: 600;
}
.preset-switch span { margin-left: var(--erp-space-1); color: var(--erp-color-primary); }
.preset-chip {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--erp-space-2);
  min-height: var(--erp-control-height-compact);
  padding: 0 var(--erp-space-3);
  border: 1px solid var(--erp-color-border-subtle);
  border-radius: var(--erp-radius-sm);
  background: var(--erp-accent-soft);
  color: var(--erp-color-primary-hover);
}
.preset-chip span,
.product-category-sidebar__item strong,
.product-category-sidebar__item small {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.product-category-sidebar__item:hover { background: var(--erp-accent-soft); }
.preset-items { overflow: auto; flex: 1 1 auto; min-height: 80px; }
.preset-items button { width: 100%; }
input { min-width: 0; width: 100%; }
</style>
