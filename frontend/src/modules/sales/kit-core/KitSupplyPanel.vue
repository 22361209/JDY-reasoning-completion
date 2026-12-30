<script setup lang="ts">
import { computed, ref, watch } from "vue";
import KitGrid from "./KitGrid.vue";
import { decimal, kitContent, split, type Gap, type Kit, type Stock } from "./kitModel";

const props = defineProps<{
  kit: Kit; boxes: number; stock: Stock; orderLineKey: string; choices?: ReadonlyMap<string, string>; busy?: boolean; embedded?: boolean; submitting?: boolean;
}>();
const locked = computed(() => props.busy || props.submitting);
const switches = ref(new Map<string, string>());
watch([() => props.orderLineKey, () => props.boxes, () => kitContent(props.kit, "supply", props.stock)],
  () => {
    if (props.choices) emit("change", new Map());
    else switches.value.clear();
  });
const plan = computed(() => split(props.kit, props.boxes, props.stock, props.choices ?? switches.value));
const compare = computed(() => Array.from(plan.value.groups.values()).flat().filter(p=>p.offers.length).map(p=>({
  id:p.id, code:p.code, name:p.name, offers:p.offers, selected:p.selected
})));
const subtotal = computed(() => {
  let sum=0n;
  for(const group of plan.value.groups.values()) for(const row of group)
    if(row.selected?.price) sum+=decimal(row.shortage,true)*decimal(row.selected.price);
  const digits=sum.toString().padStart(17,"0");
  return digits.slice(0,-16)+"." + digits.slice(-16).replace(/0+$/,"").padEnd(2,"0");
});
const emit = defineEmits<{ change: [choices: Map<string, string>] }>();
watch(switches, () => emit("change", new Map(switches.value)), { deep: true });
function selectSupplier(id: string, supplier: string) {
  if (locked.value) return;
  if (props.choices) emit("change", new Map(props.choices).set(id, supplier));
  else switches.value.set(id, supplier);
}
function choose(row: Gap, event: Event) {
  const select = event.target as HTMLSelectElement;
  if (locked.value || !row.offers.some(o => o.id === select.value)) {
    select.value = row.selected?.id ?? "";
    return;
  }
  selectSupplier(row.id, select.value);
}
</script>

<template>
  <section class="kit-surface" aria-label="订单套装拆供">
    <header class="kit-bar">
      <b v-if="!embedded">{{ kit.name }}</b>
      <strong>可齐套 {{ plan.ready }} / {{ boxes }} 套</strong>
      <span v-if="plan.bottlenecks.length" class="uc-urgent">
        限制齐套　{{ plan.bottlenecks.map(p => p.name + "（" + p.code + "）").join("、") }}
      </span>
      <b class="kit-end">已报价合计　¥ {{ subtotal }}</b>
    </header>
    <div class="supply">
      <section>
        <header class="kit-bar"><b>生产计划建议</b>{{ plan.production.length }} 项</header>
        <KitGrid v-if="plan.production.length" label="自制件净缺口" scope="make" :rows="plan.production"
          :columns="[['code','物料编码',90],['name','物料名称',154],['available','可用',73],['shortage','净缺口',80]]" />
        <p v-else class="kit-bar">自制件无缺口</p>
      </section>
      <section>
        <header class="kit-bar"><b>采购申请建议</b>外购件及包材</header>
        <section v-for="[supplier, rows] in plan.groups" :key="supplier ?? ''" aria-label="采购分组">
          <header class="kit-bar">
            <strong v-if="supplier">{{ rows[0].selected?.code }}　{{ rows[0].selected?.name }}</strong>
            <b v-else class="uc-urgent">待选供应商或待补单价</b>
            {{ rows.length }} 项
          </header>
          <KitGrid label="采购净缺口" scope="buy" :rows="rows"
            :columns="[['code','物料编码',86],['name','物料名称',100],['available','可用',60],['shortage','净缺口',68],['offers','供应商 · 含税单价 · 交期',255]]">
            <template #cell="{ row, field, value }">
              <select v-if="field === 'offers'" class="kit-field" :aria-label="row.name + '供应商'"
                :value="row.selected?.id ?? ''" :disabled="locked || !row.offers.length"
                @change="choose(row, $event)">
                <option disabled value="">请选择供应商</option>
                <option v-for="o in row.offers" :key="o.id" :value="o.id">
                  {{ o.code }} {{ o.name }} · {{ o.price || '待报价' }}/{{ o.days == null ? '待定' : o.days + '天' }}{{ o.preferred ? '(首选)' : '' }}
                </option>
              </select>
              <span v-else>{{ value }}</span>
            </template>
          </KitGrid>
        </section>
        <p v-if="!plan.groups.size" class="kit-bar">外购件及包材无缺口</p>
      </section>
    </div>
    <template v-if="compare.length">
      <header class="kit-bar"><b>供应商比价</b>含税单价（元） · 交期（天）</header>
      <KitGrid label="外购件供应商比价" scope="compare" :rows="compare"
        :columns="[['code','物料编码',90],['name','物料名称',99],['0','报价一',122],['1','报价二',122],['2','报价三',122]]">
        <template #cell="{row,field,value}">
          <template v-if="field==='name' || field==='code'">{{ value }}</template>
          <AppButton size="xs" variant="link" v-else-if="row.offers[+field]" :class="{picked:row.selected?.id===row.offers[+field].id}"
            :aria-pressed="row.selected?.id===row.offers[+field].id" :title="row.offers[+field].name"
            :disabled="locked" @click="selectSupplier(row.id,row.offers[+field].id)">
            {{ row.offers[+field].code }} {{ row.offers[+field].price || '待定' }} / {{ row.offers[+field].days ?? '—' }}
          </AppButton>
          <span v-else>—</span>
        </template>
      </KitGrid>
    </template>
  </section>
</template>
<style scoped>
.kit-surface .kit-grid td > button.picked:enabled { text-decoration:underline; font-weight:600; }
.supply { display: grid; grid-template-columns: minmax(0, 38fr) minmax(0, 62fr); gap: 10px; }
.supply > section { min-width: 0; }
@container (max-width: 995px) { .supply { grid-template-columns: minmax(0, 1fr); } }
</style>
