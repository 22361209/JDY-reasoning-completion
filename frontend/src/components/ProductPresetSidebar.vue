<template>
  <aside class="product-category-sidebar" aria-label="物料筛选">
    <div class="category-sidebar-actions">
      <button type="button" :aria-expanded="!controls.collapsed" @click="emit('toggle')">
        {{ controls.collapsed ? "筛选 ›" : "‹ 收起" }}
      </button>
      <button v-if="controls.manage && !controls.collapsed" type="button"
        @click="emit('manage', active === 'category' ? 'product-category-list' : 'product-name-list')">
        {{ active === "category" ? "管理类别" : "管理名称" }}
      </button>
    </div>
    <template v-if="!controls.collapsed">
      <div class="preset-switch" role="group" aria-label="筛选维度">
        <button v-for="tab in tabs" :key="tab.key" type="button" :aria-pressed="active === tab.key"
          @click="emit('update:active', tab.key)">
          {{ tab.label }}<span v-if="active !== tab.key && props[tab.key]" aria-label="已筛选">●</span>
        </button>
      </div>
      <button v-if="category" class="preset-chip" type="button" @click="emit('select', 'category', '')">类别：{{ category }} ×</button>
      <button v-if="name" class="preset-chip" type="button" @click="emit('select', 'name', '')">名称：{{ name }} ×</button>
      <input v-if="active === 'name'" v-model="search" type="search" placeholder="筛选已加载名称" aria-label="筛选已加载名称" />
      <button v-if="pinned && pinned.name === selected" class="product-category-sidebar__item active category-pinned"
        type="button" @click="emit('select', active, '')">
        <strong>{{ pinned.name }}</strong>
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
          <strong>{{ item.name }}</strong>
          <small v-if="active === 'category'">{{ item.code }}</small>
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
aside > * { flex-shrink: 0; }
.preset-switch { display: grid; grid-template-columns: 1fr 1fr; gap: 2px; }
.preset-switch button { padding: 0 3px; font-size: 12px; min-width: 0; }
.preset-switch button[aria-pressed="true"] { background: #175cb3; color: white; }
.preset-switch span { color: #175cb3; margin-left: 2px; font-size: 9px; }
.preset-chip { white-space: normal; height: auto; text-align: left; overflow-wrap: anywhere; color: #154f90; }
.preset-items { overflow: auto; flex: 1 1 auto; min-height: 80px; }
.preset-items button { width: 100%; }
input { min-width: 0; width: 100%; }
</style>
