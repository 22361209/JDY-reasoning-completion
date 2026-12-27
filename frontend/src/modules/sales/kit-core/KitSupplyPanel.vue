<script setup lang="ts">
import { computed, ref, watch } from "vue";
import KitGrid from "./KitGrid.vue";
import { kitContent, split, type Gap, type Kit, type Stock } from "./kitModel";

const props = defineProps<{
  kit: Kit; boxes: number; stock: Stock; orderLineKey: string; busy?: boolean; submitting?: boolean;
}>();
const locked = computed(() => props.busy || props.submitting);
const switches = ref(new Map<string, string>());
watch([() => props.orderLineKey, () => props.boxes, () => kitContent(props.kit, "supply", props.stock)],
  () => switches.value.clear());
const plan = computed(() => split(props.kit, props.boxes, props.stock, switches.value));
const emit = defineEmits<{ change: [choices: Map<string, string>] }>();
watch(switches, () => emit("change", new Map(switches.value)), { deep: true });
function choose(row: Gap, event: Event) {
  const select = event.target as HTMLSelectElement;
  if (locked.value || !row.offers.some(o => o.id === select.value)) {
    select.value = row.selected?.id ?? "";
    return;
  }
  switches.value.set(row.id, select.value);
}
</script>

<template>
  <section class="kit-surface" aria-label="订单套装拆供">
    <header class="kit-bar">
      <b>{{ kit.name }}</b>
      <strong>可齐套 {{ plan.ready }} / {{ boxes }} 套</strong>
      <span v-if="plan.bottlenecks.length" class="uc-urgent">
        限制齐套　{{ plan.bottlenecks.map(p => p.name + "（" + p.code + "）").join("、") }}
      </span>
    </header>
    <div class="supply">
      <section>
        <header class="kit-bar"><b>生产计划建议</b>{{ plan.production.length }} 项</header>
        <KitGrid v-if="plan.production.length" label="自制件净缺口" scope="make" :rows="plan.production"
          :columns="[['code','物料编码',90],['name','物料名称',94],['available','可用',73],['shortage','净缺口',80]]" />
        <p v-else class="kit-bar">自制件无缺口</p>
      </section>
      <section>
        <header class="kit-bar"><b>采购申请建议</b>外购件及包材</header>
        <section v-for="[supplier, rows] in plan.groups" :key="supplier ?? ''" aria-label="采购分组">
          <header class="kit-bar">
            <strong v-if="supplier">{{ rows[0].selected?.name }}</strong>
            <b v-else class="uc-urgent">待选供应商或待补单价</b>
            {{ rows.length }} 项
          </header>
          <KitGrid label="采购净缺口" scope="buy" :rows="rows"
            :columns="[['code','物料编码',92],['name','物料名称',100],['available','可用',72],['shortage','净缺口',78],['offers','供应商 · 单价 · 交期',235]]">
            <template #cell="{ row, field, value }">
              <select v-if="field === 'offers'" class="kit-field" :aria-label="row.name + '供应商'"
                :value="row.selected?.id ?? ''" :disabled="locked || !row.offers.length"
                @change="choose(row, $event)">
                <option disabled value="">请选择供应商</option>
                <option v-for="o in row.offers" :key="o.id" :value="o.id">
                  {{ o.name }} · {{ o.price || '待报价' }} · {{ o.days == null ? '待定' : o.days + ' 天' }}{{ o.preferred ? '（首选）' : '' }}
                </option>
              </select>
              <span v-else>{{ value }}</span>
            </template>
          </KitGrid>
        </section>
        <p v-if="!plan.groups.size" class="kit-bar">外购件及包材无缺口</p>
      </section>
    </div>
  </section>
</template>
<style scoped>
.supply { display: grid; grid-template-columns: minmax(0, 38fr) minmax(0, 62fr); gap: 10px; }
.supply > section { min-width: 0; }
@container (max-width: 995px) { .supply { grid-template-columns: minmax(0, 1fr); } }
</style>
