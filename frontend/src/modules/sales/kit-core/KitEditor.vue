<script setup lang="ts">
import ActionBar from "../../../components/ActionBar.vue"
import { defineAction } from "../../../components/actions/actionRegistry"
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
      <span class="kit-piece-count">{{ piecesPerKit(kit) }} 只/套</span>
      <span>1 套 1 箱</span>
      <ActionBar desk :actions="[
        defineAction('copyKit', { visible: !!(access.canCreateProduct && access.createKit), run: () => mode='kit' }),
        defineAction('quickProduct', { visible: !!(access.canCreateProduct && access.createProduct), enabled: kit.parts.length < 64, run: () => mode='product' })
      ]" />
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
          <AppButton size="xs" variant="link" v-if="row.source !== 'made'" type="button" :aria-label="row.name + '比价'"
            :aria-expanded="target?.id === row.id" @click="selected = target?.id === row.id ? undefined : row.id">
            {{ row.offers.find(o => o.preferred)?.name || '待选' }} · {{ row.offers.length }} 家
          </AppButton>
        </template>
        <span v-else :class="{ 'uc-remaining': field === 'source' && row.source === 'made' }">{{ value }}</span>
      </template>
    </KitGrid>
    <section v-if="target" aria-label="供应商报价">
      <header class="kit-bar">
        <b>{{ target.name }} · 供应商报价</b>
        <ActionBar desk :actions="[
          defineAction('quickSupplier', { visible: !!(access.canCreateSupplier && access.createSupplier), enabled: target.offers.length < 3, run: () => mode='supplier' })
        ]" />
      </header>
      <KitGrid v-if="target.offers.length" label="供应商报价" scope="quotes" :rows="target.offers"
        :columns="[['name','供应商名称',140],['supplierPartNo','供应商料号',124],['supplierPartName','供应商品名',139],
          ['price','单价',100],['days','交期（天）',112],['preferred','首选',108]]">
        <template #cell="{ row, field, value }">
          <AppButton size="xs" variant="link" v-if="field === 'preferred'" type="button" :aria-pressed="row.preferred"
            :disabled="row.preferred" @click="replace(prefer(target!, row.id))">{{ row.preferred ? "已首选" : "设为首选" }}</AppButton>
          <span v-else>{{ value || (field === 'price' ? '待报价' : '—') }}</span>
        </template>
      </KitGrid>
    </section>
    <KitQuickCreate v-if="mode" :mode="mode" :kit="kit" :access="access" :target="target"
      @close="mode = undefined" @saved="saved" />
    <FeedbackToast :message="error" :attempt="attempt" />
  </section>
</template>
