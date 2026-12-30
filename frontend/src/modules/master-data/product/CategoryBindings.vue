<script setup lang="ts">
import AppLoading from "../../../components/ui/AppLoading.vue"
import { computed, watch } from "vue";
import { useProductCategoryFacet } from "../../../components/useProductCategoryFacet";
import { useSessionStore } from "../../../stores/session";
const props = defineProps<{value: string; disabled: boolean}>();
const emit = defineEmits<{change: [ids: string]}>();
const { categories, loadCategories, categoryMessage, loadingCategories } = useProductCategoryFacet();
const session = useSessionStore();
const selected = computed(() => new Set((props.value || "").split(",").filter(Boolean)));
watch([session.accountSetId,session.masterDataSessionKey], () => { void loadCategories(); }, {immediate:true, flush:"sync"});
function toggle(id: string) {
  if (props.disabled) return;
  const next = new Set(selected.value);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  emit("change",Array.from(next).sort().join(","));
}
</script>
<template>
  <div class="bindings field-wide" role="group" aria-label="适用分类">
    <strong>适用分类（可多选）</strong>
    <AppLoading v-if="loadingCategories" label="正在加载" />
    <span v-else-if="categoryMessage" role="alert">{{ categoryMessage }}</span>
    <span v-else-if="!categories.length">暂无已审核分类</span>
    <div v-else class="choices">
      <label v-for="item in categories" :key="item.id">
        <input type="checkbox" :checked="selected.has(item.id)" :disabled="disabled" @change="toggle(item.id)" />
        {{item.name}} · {{item.code}}
      </label>
    </div>
  </div>
</template>
<style scoped>
.bindings { display:grid; gap:6px; color:#263f59; min-width:0; font-size:13px }
.choices { display:grid; max-height:165px; overflow:auto; gap:6px; padding:8px; border:1px solid #ced7e3; border-radius:5px }
.choices label { display:flex; align-items:center; gap:6px; overflow-wrap:anywhere; color:#263f59 }
.choices input[type=checkbox] { width:16px; height:16px; flex:none; margin:0 }
</style>
