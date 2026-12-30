<template>
  <nav v-if="nodes" aria-label="物料分类">
    <AppButton size="xs" variant="link" type="button" data-testid="product-category-all" :aria-pressed="!selectedCategory" @click="emit('select','')">全部物料</AppButton>
    <AppButton size="xs" variant="link" v-for="node in nodes" :key="node.id" type="button"
      :style="{ paddingLeft: 8 + node.ancestors.length * 14 + 'px' }"
      :aria-pressed="selectedCategory === node.id" @click="emit('select',node.id)">{{ node.name }}{{ node.disabled ? '（已停用）' : '' }}</AppButton>
  </nav>
  <div v-else class="product-category-sidebar" data-testid="product-category-sidebar">
    <div v-if="controls?.collapsible" class="category-sidebar-actions">
      <button type="button" :aria-expanded="!controls.collapsed" :aria-label="controls.collapsed ? '展开物料分类' : '收起物料分类'"
        @click="emit('toggle')">{{ controls.collapsed ? "分类 ›" : "‹ 收起" }}</button>
      <button v-if="controls.manage && !controls.collapsed" type="button" @click="emit('manage')">管理分类</button>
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
      <span class="product-category-sidebar__title">物料分类</span>
      <AppLoading v-if="loading" class="product-category-sidebar__empty" label="分类加载中" />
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
      <span v-if="!loading && (message || !categories?.length)" class="product-category-sidebar__empty">
        {{ message || "暂无分类" }}
      </span>
    </template>
  </div>
</template>

<script setup lang="ts">
import AppLoading from "./ui/AppLoading.vue"
import type { ProductCategoryFacet } from "./useProductCategoryFacet";

defineProps<{
  pinned?: ProductCategoryFacet;
  controls?: { collapsible: boolean; manage: boolean; collapsed: boolean };
  categories?: ProductCategoryFacet[];
  nodes?: {id:string;name:string;ancestors:string[];disabled?:boolean}[];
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
nav { overflow:auto; flex:1 }
nav button { display:block; text-align:left; width:100%; color:var(--uc-ink) }
nav button[aria-pressed=true] { background:var(--uc-selected); color:var(--uc-primary) }
.category-pinned {
  position: sticky;
  top: 0;
  z-index: 1;
}
</style>
