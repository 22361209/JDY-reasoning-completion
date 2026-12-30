<script setup lang="ts">
import { computed, ref, watch } from "vue";
import KitGrid from "./KitGrid.vue";
import KitPhoto from "./KitPhoto.vue";
import { kitContent, pickRows, piecesPerKit, type Kit } from "./kitModel";

const props = defineProps<{ kit: Kit; boxes: number; preview?: boolean; embedded?: boolean; shipmentKey?: string }>();
const emit = defineEmits<{ checked: [box: number, counted: Map<string, string>]; reset: []; partial: [value:boolean] }>();
const rows = computed(() => pickRows(props.kit, props.boxes));
const checked = ref(new Set<string>());
const completed = ref(0);
watch(() => checked.value.size > 0, value => { if (props.embedded) emit("partial",value); });
const done = computed(() => completed.value === props.boxes);
watch([() => props.shipmentKey, () => props.boxes, () => props.preview, () => kitContent(props.kit, "packing")], () => {
  checked.value.clear();
  completed.value = 0;
  emit("reset");
});
function confirm() {
  if (props.preview || done.value || !rows.value.every(p => checked.value.has(p.id))) return;
  const counted = new Map(rows.value.map(p => [p.id, p.perKit]));
  completed.value++;
  checked.value.clear();
  emit("checked", completed.value, counted);
}
</script>
<template>
  <section class="kit-surface" aria-label="套装构成">
    <header class="kit-bar">
      <b v-if="!embedded">{{ kit.name }}</b><span class="kit-piece-count">{{ piecesPerKit(kit) }} 只/套</span>
      <span>{{ boxes }} 套 · {{ boxes }} 箱</span>
      <template v-if="!preview">
        <strong role="status">{{ done ? "全部核齐" : "第 " + (completed + 1) + " 箱 · 已核 " + checked.size + " / " + rows.length + " 项" }}</strong>
        <button v-if="!done" type="button" class="uc-btn primary kit-end" data-kind="primary" :disabled="checked.size !== rows.length" @click="confirm">确认本箱</button>
      </template>
    </header>
    <KitGrid label="装箱明细" :scope="preview ? 'preview' : 'packing'" :rows="rows"
      :columns="[...(!preview ? [['check','核对',74] as [string,string,number]] : []),
        ['photo','实物图',84],['code','物料编码',115],['name','物料名称',142],['source','来源',106],
        ['position','安装位置',112],['unit','单位',74],['perKit','每套数量',95],['total','总数量',104]]">
      <template #cell="{ row, field, value }">
        <input v-if="field === 'check'" type="checkbox" :aria-label="'核对' + row.name" :disabled="done"
          :checked="done || checked.has(row.id)" @change="checked.has(row.id) ? checked.delete(row.id) : checked.add(row.id)" />
        <KitPhoto v-else-if="field === 'photo'" :photo="row.photo" :name="row.name" />
        <span v-else>{{ value }}</span>
      </template>
    </KitGrid>
  </section>
</template>
