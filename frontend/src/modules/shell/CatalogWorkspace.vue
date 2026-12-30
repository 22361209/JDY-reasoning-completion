<script setup lang="ts">
import { appFeedback } from "../../components/ui/useAppFeedback.ts";
import { ref, watch } from "vue";
import CatalogPage from "../sales/catalog-core/CatalogPage.vue";
import ProductFitmentPage from "../master-data/fitment/ProductFitmentPage.vue";
import VehicleDictionary from "../master-data/fitment/VehicleDictionary.vue";
import "../master-data/masterGrid.css";

type View = "catalog" | "fitment" | "dictionary";
const props = defineProps<{
  account: string; active: boolean; catalog: boolean; fitment: boolean; manage: boolean;
  shortcut: number; revision?: number;
}>();
const emit = defineEmits<{
  dirty: [value: boolean]; writing: [value: boolean]; import: [type: "productVehicle" | "productOe"];
}>();
const view = ref<View>(props.fitment && (!props.catalog || props.shortcut) ? "fitment" : "catalog");
const catalogPage=ref<InstanceType<typeof CatalogPage>>();
const visited = ref(view.value === "catalog");
const dirty = ref(false);
const writing = ref(false);
const revision = ref(0);
function change(value: boolean) {
  dirty.value = value;
  emit("dirty", value);
}
function lock(value: boolean) {
  writing.value = value;
  emit("writing", value);
}
async function select(next: View) {
  if (view.value === next || writing.value) return;
  if (dirty.value && !await appFeedback.confirm({ title: "确认操作", message: "放弃未保存的适配修改？", danger: true })) return;
  catalogPage.value?.cancelChoices();
  change(false);
  if (next === "catalog") visited.value = true;
  view.value = next;
}
watch(() => props.shortcut, value => { if (value && props.fitment) select("fitment"); });
watch(() => props.revision, () => revision.value++);
</script>

<template>
  <section class="master-workspace catalog-workspace" aria-label="产品目录工作区">
    <nav v-if="fitment && (catalog || manage)" class="master-tabs" aria-label="产品目录工具">
      <button v-if="catalog" :disabled="writing" :aria-pressed="view === 'catalog'" @click="select('catalog')">产品列表</button>
      <button :disabled="writing" :aria-pressed="view === 'fitment'" @click="select('fitment')">适配查缺/撞码</button>
      <template v-if="manage">
        <button class="dictionary" :disabled="writing" :aria-pressed="view === 'dictionary'" @click="select('dictionary')">车型字典</button>
        <button :disabled="dirty || writing" @click="emit('import','productVehicle')">批量导入适配车型</button>
        <button :disabled="dirty || writing" @click="emit('import','productOe')">批量导入 OE 互换码</button>
      </template>
    </nav>
    <CatalogPage ref="catalogPage" v-if="catalog && visited" v-show="view === 'catalog'" :revision="revision" :in-catalog="view==='catalog'" :active="active && view==='catalog'" :account="account" :fitment-manage="manage" @dirty="change" @writing="lock" />
    <ProductFitmentPage v-if="fitment && view === 'fitment'" :account="account" :manage="manage" :active="active"
      :revision="revision" @dirty="change" @writing="lock" @saved="revision++" />
    <VehicleDictionary v-if="fitment && manage && view === 'dictionary'" :account="account" :manage="manage" :revision="props.revision"
      @dirty="change" @writing="lock" @saved="revision++" />
  </section>
</template>

<style scoped>
.catalog-workspace > .master-tabs { flex: none; flex-wrap: wrap; gap: 0 12px }
.catalog-workspace > .master-tabs .dictionary { margin-left:auto; color:var(--uc-primary) }
.catalog-workspace > :is(.sales-pane, .fitment-page) { flex: 1; height: auto }
</style>
