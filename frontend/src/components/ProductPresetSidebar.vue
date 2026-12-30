<script setup lang="ts">
import AppLoading from "./ui/AppLoading.vue"
import { computed, ref } from "vue";
import { categoryTree } from "../modules/master-data/product/categoryTree";
import type { MaterialDictionary, ProductFilters } from "../modules/master-data/materialNavigation";
import type { ProductCategoryFacet } from "./useProductCategoryFacet";

type Facet = ProductFilters["activeFacet"];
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
  create: [facet: Facet];
  select: [facet: Facet, value: string];
}>();
const search = ref("");
const nameSearch = ref("");
const closed = ref(new Set<string>());
const tree = computed(() => categoryTree(props.categories, closed.value, search.value));
const filtered = computed(() => props.names.filter(row=>row.name.toLowerCase().includes(nameSearch.value.trim().toLowerCase())));
function fold(code: string) {
  if (!closed.value.delete(code)) closed.value.add(code);
}
function pick(key: Facet, value: string) {
  emit("update:active", key);
  emit("select", key, value);
}
</script>

<template>
  <aside class="product-category-sidebar presets" aria-label="物料筛选">
    <button v-if="controls.collapsed" type="button" aria-expanded="false" @click="emit('toggle')">展开</button>
    <template v-else>
      <header>
        <strong>物料分类</strong>
        <template v-if="controls.manage">
          <button aria-label="新增物料分类" @click="emit('create','category')">＋ 新增</button>
          <button aria-label="管理分类" @click="emit('manage','product-category-list')">管理</button>
        </template>
        <button aria-label="收起物料筛选" aria-expanded="true" @click="emit('toggle')">
          <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6"><path d="m7 3-5 5 5 5m6-10-5 5 5 5"/></svg>
        </button>
      </header>
      <input v-model="search" type="search" placeholder="搜索分类名称或编码" aria-label="搜索分类" />
      <button v-if="category" class="chip" @click="pick('category','')">分类：{{category}} ×</button>
      <button v-if="name" class="chip" @click="pick('name','')">名称：{{name}} ×</button>
      <small v-if="pinned?.pending">{{ pinned.name }} · 待核验</small>
      <small v-if="message" role="alert">{{message}}</small>
      <AppLoading v-else-if="loading" label="正在加载" />
      <nav aria-label="物料分类树">
        <button :aria-pressed="!category" @click="pick('category','')">全部分类</button>
        <div v-for="{row,depth,branch,expanded} in tree" :key="row.id" class="node"
          :style="{paddingLeft:Math.min(depth,5)*12+'px'}">
          <button v-if="branch" :aria-expanded="expanded" :aria-label="(expanded?'收起':'展开')+row.name"
            class="fold" :disabled="!!search.trim()" @click="fold(row.code)">
            <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6"
              :style="{transform:expanded?'rotate(90deg)':''}"><path d="m6 3 5 5-5 5"/></svg>
          </button>
          <span v-else class="fold" />
          <button :aria-pressed="category===row.name" :title="row.name+' · '+row.code" @click="pick('category',row.name)">
            <span>{{row.name}}</span><small>{{row.code}}</small>
          </button>
        </div>
        <small v-if="!loading && !tree.length">暂无匹配分类</small>
      </nav>
      <header>
        <strong>物料名称</strong>
        <template v-if="controls.manage">
          <button aria-label="新增物料名称" @click="emit('create','name')">＋ 新增</button>
          <button aria-label="管理名称" @click="emit('manage','product-name-list')">管理</button>
        </template>
      </header>
      <input v-model="nameSearch" aria-label="搜索标准名称" placeholder="搜索标准名称" type="search" />
      <nav aria-label="适用物料名称">
        <button :aria-pressed="!name" @click="pick('name','')">全部名称</button>
        <button v-for="item in filtered" :key="item.id" :aria-pressed="name===item.name" @click="pick('name',item.name)">{{item.name}}</button>
        <small v-if="!loading && !filtered.length">暂无匹配名称</small>
      </nav>
    </template>
  </aside>
</template>

<style scoped>
.presets { min-width:0; gap:6px; font-size:13px; color:#243b56; background:#f8fafc; padding:8px }
.presets header,.node,.presets button { display:flex; gap:4px; align-items:center; min-width:0 }
.presets header { border-bottom:1px solid #d5deeb; padding-block:3px; flex:none }
.presets strong { margin-right:auto; font-size:14px }
.presets button { border:0; background:transparent; color:#263c55; font:inherit; border-radius:5px; text-align:left; padding:5px 7px; min-height:28px; overflow-wrap:anywhere }
.presets header button { padding:3px; font-size:12px; color:#124e9a }
.presets input { min-width:0; width:100%; padding:6px 8px; border:1px solid #738294; color:#203957; border-radius:5px }
.presets input::placeholder,.presets small { color:#465e76; opacity:1; font-size:12px }
.presets small { overflow-wrap:anywhere }
.presets nav { flex:1 1 0; min-height:96px; overflow:auto; padding-bottom:20px; border-bottom:1px solid #c9d6e4; scroll-padding-bottom:20px }
.presets nav:first-of-type { flex-grow:1.3 }
.presets nav>button { width:100% }
.node .fold { flex:0 0 18px; padding:2px }
.node button:last-child { flex:1; justify-content:space-between }
.node span,.node small { overflow:hidden; text-overflow:ellipsis; white-space:nowrap }
.node small { max-width:44% }
.presets button:hover { background:#e5edf7 }
.presets button[aria-pressed=true],.presets .chip { background:#deebfc; color:#114e95; font-weight:600 }
.presets button[aria-pressed=true] small { color:#244b75 }
</style>
