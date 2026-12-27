<script setup lang="ts">
import { computed, ref, watch } from "vue";
import FeedbackToast from "../../../components/FeedbackToast.vue";
import KitGrid from "./KitGrid.vue";
import KitQuickCreate from "./KitQuickCreate.vue";
import KitPhoto from "./KitPhoto.vue";
import { piecesPerKit, prefer, type Kit, type Part, type QuickCreate } from "./kitModel";

const props = defineProps<{ modelValue: Kit; access: QuickCreate }>();
const emit = defineEmits<{ "update:modelValue": [value: Kit] }>();
const mode = ref<"product" | "kit" | "supplier">();
const selected = ref<string>();
const error = ref(""), attempt = ref(0);
const kit = computed(() => props.modelValue);
const target = computed(() => kit.value.parts.find(p => p.id === selected.value && p.source !== "made"));
watch(() => kit.value.id, () => { selected.value = undefined; mode.value = undefined; });
function replace(updated: Part) {
  const next = { ...kit.value, parts: kit.value.parts.map(p => p.id === updated.id ? updated : p) };
  piecesPerKit(next);
  emit("update:modelValue", next);
}
function edit(p: Part, field: "perKit" | "position", event: Event) {
  const input = event.target as HTMLInputElement;
  try {
    replace({ ...p, [field]: input.value.trim() });
  } catch (e) {
    input.value = p[field];
    error.value = (e as Error).message;
    attempt.value++;
  }
}
function saved(value: Kit, focus?: string) {
  mode.value = undefined;
  selected.value = focus;
  emit("update:modelValue", value);
}
</script>
<template>
  <section aria-label="套装清单" class="kit-surface">
    <header class="kit-bar">
      <b>{{ kit.code }}　{{ kit.name }}</b>
      <span class="kit-badge">{{ piecesPerKit(kit) }} 只/套</span>
      <span>1 套 1 箱</span>
      <button v-if="access.canCreateProduct && access.createProduct" type="button" class="kit-link kit-end"
        :disabled="kit.parts.length >= 64" @click="mode = 'product'">
        <svg width="14" height="14" stroke="currentColor" fill="none" aria-hidden="true"><path d="M7 1v12M1 7h12" /></svg>快速新建物料
      </button>
      <button v-if="access.canCreateProduct && access.createKit" type="button" class="uc-btn primary" data-kind="primary"
        @click="mode = 'kit'">复制建套</button>
    </header>
    <KitGrid scope="editor" label="套装清单" :rows="kit.parts"
      :columns="[['photo','实物图',84],['code','物料编码',105],['name','物料名称',128],['source','来源',100],
        ['position','安装位置',124],['perKit','每套数量',96],['unit','单位',74],['offers','供应商比价',172]]">
      <template #cell="{ row, field, value }">
        <KitPhoto v-if="field === 'photo'" :photo="row.photo" :name="row.name" />
        <input v-else-if="field === 'perKit'" class="kit-field uc-num" :aria-label="row.name + '每套数量'"
          inputmode="decimal" :value="value" :readonly="row.source === 'carton'" @change="edit(row, 'perKit', $event)" />
        <input v-else-if="field === 'position'" class="kit-field" :aria-label="row.name + '安装位置'"
          :value="value" maxlength="120" @change="edit(row, 'position', $event)" />
        <template v-else-if="field === 'offers'">
          <button v-if="row.source !== 'made'" type="button" class="kit-link" :aria-label="row.name + '比价'"
            :aria-expanded="target?.id === row.id" @click="selected = target?.id === row.id ? undefined : row.id">
            {{ row.offers.find(o => o.preferred)?.name || '待选' }} · {{ row.offers.length }} 家
          </button>
        </template>
        <span v-else :class="{ 'uc-remaining': field === 'source' && row.source === 'made' }">{{ value }}</span>
      </template>
    </KitGrid>
    <section v-if="target" aria-label="供应商报价">
      <header class="kit-bar">
        <b>{{ target.name }} · 供应商报价</b>
        <button v-if="access.canCreateSupplier && access.createSupplier" type="button" class="kit-link kit-end"
          :disabled="target.offers.length >= 3" @click="mode = 'supplier'">
          <svg width="14" height="14" stroke="currentColor" fill="none" aria-hidden="true"><path d="M7 1v12M1 7h12" /></svg>快速新建供应商
        </button>
      </header>
      <KitGrid v-if="target.offers.length" label="供应商报价" scope="quotes" :rows="target.offers"
        :columns="[['name','供应商名称',140],['supplierPartNo','供应商料号',124],['supplierPartName','供应商品名',139],
          ['price','单价',100],['days','交期（天）',112],['preferred','首选',108]]">
        <template #cell="{ row, field, value }">
          <button v-if="field === 'preferred'" type="button" class="kit-link" :aria-pressed="row.preferred"
            :disabled="row.preferred" @click="replace(prefer(target!, row.id))">{{ row.preferred ? "已首选" : "设为首选" }}</button>
          <span v-else>{{ value || (field === 'price' ? '待报价' : '—') }}</span>
        </template>
      </KitGrid>
    </section>
    <KitQuickCreate v-if="mode" :mode="mode" :kit="kit" :access="access" :target="target"
      @close="mode = undefined" @saved="saved" />
    <FeedbackToast :message="error" :attempt="attempt" />
  </section>
</template>
