<script setup lang="ts">
import { computed, ref } from "vue";
import KitGrid from "./KitGrid.vue";
import KitDialog from "./KitDialog.vue";
import KitPackingCard from "./KitPackingCard.vue";
import KitEditor from "./KitEditor.vue";
import { piecesPerKit, summarize, type Kit, type OrderLine, type QuickCreate } from "./kitModel";

const props = defineProps<{ lines: OrderLine[]; standalonePieces?: string; access?: QuickCreate }>();
const emit = defineEmits<{ "update:lines": [lines: OrderLine[]] }>();
const editing = ref(false);
const total = computed(() => summarize(props.lines, props.standalonePieces));
const rows = computed(() => props.lines.map(({ id, boxes, kit }) => ({
  id, code: kit.code, name: kit.name, boxes, pieces: piecesPerKit(kit),
  total: summarize([{ id, boxes, kit }]).totalProductPieces
})));
const selected = ref<string>();
const line = computed(() => props.lines.find(l => l.id === selected.value));
function fill(kit: Kit) {
  if (!line.value) return;
  emit("update:lines", props.lines.map(l => l === line.value ? { ...l, kit } : l));
}
</script>
<template>
  <section class="kit-surface" aria-label="订单套装">
    <KitGrid label="订单套装" scope="order" :rows="rows"
      :columns="[['code','物料编码',140],['name','物料名称',180],['pieces','套装构成',132],['boxes','套数',100],['total','产品只数',120]]">
      <template #cell="{ row, field, value }">
        <AppButton size="xs" variant="link" v-if="field === 'pieces'" type="button" @click="selected = row.id; editing = false">
          <span class="kit-piece-count">{{ value }} 只/套</span>
          <svg width="14" height="14" fill="none" stroke="currentColor" aria-hidden="true"><path d="M4 2l5 5-5 5" /></svg>
        </AppButton>
        <span v-else>{{ value }}</span>
      </template>
    </KitGrid>
    <footer class="kit-bar kit-total">合计　共 {{ total.totalKits }} 套 · 折合产品 {{ total.totalProductPieces }} 只（含零卖 {{ total.standalonePieces }} 只）</footer>
    <KitDialog v-if="line" wide title="套装构成" @close="selected = undefined">
      <div v-if="access" class="kit-bar">
        <AppButton size="xs" variant="link" type="button" @click="editing = !editing">{{ editing ? '返回构成' : '编辑本行配套' }}</AppButton>
      </div>
      <KitEditor v-if="editing && access" :key="line.id" :model-value="line.kit" :access="access" @update:model-value="fill" />
      <KitPackingCard v-else :kit="line.kit" :boxes="line.boxes" preview />
    </KitDialog>
  </section>
</template>
