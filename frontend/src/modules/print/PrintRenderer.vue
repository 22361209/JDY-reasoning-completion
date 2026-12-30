<template>
  <div ref="host" class="print-renderer">
    <StatusBadge v-if="stageBadge" domain="print" :status="stageBadge" class="print-stage" />
    <p v-if="!model" role="alert">{{ result.error }}</p>
    <div v-else class="print-pages" :style="{ zoom: zoom || Math.min(1, width / (model.box.width*96/25.4+24)) }">
      <article v-for="sheet in model.pages" :key="sheet.copy+'-'+sheet.no" class="erp-paper"
        :class="layout.page.size + '-' + layout.page.orientation"
        :style="{width:model.box.width+'mm',height:model.box.height+'mm',padding:layout.page.marginMm.map(n=>n+'mm').join(' ')}">
        <div class="erp-sheet">
          <div v-if="layout.header.companyName" class="erp-company">{{ layout.header.companyName }}</div>
          <div class="erp-title">{{ model.title }}</div>
          <div class="erp-fields" :style="{gridTemplateColumns:'repeat('+model.grid+',minmax(0,1fr))'}">
            <template v-for="field in layout.header.fields" :key="field.key">
              <span v-if="field.visible && field.key !== 'customerPoNo'" :class="{identifier:['billNo','billDate'].includes(field.key)}">{{ field.label }}：{{ data.header[field.key] }}</span>
            </template>
            <span v-if="layout.header.showPrintTime">打印时间：{{ time }}</span>
          </div>
          <div v-if="layout.header.headerNote">{{ layout.header.headerNote }}</div>
          <table :style="{fontSize:model.font+'mm'}">
            <colgroup><col v-for="c in model.columns" :key="c.key" :style="{width:c.widthPct+'%'}" /></colgroup>
            <thead v-if="sheet.repeat"><tr :style="{height:model.headHeight+'mm'}"><th v-for="(label,i) in model.labels" :key="i">{{ label }}</th></tr></thead>
            <tbody><tr v-for="(row,index) in sheet.rows" :key="index" :style="{height:row.height+'mm'}">
              <td v-for="(value,i) in row.cells" :key="i" :style="model.cellStyle(i,value)"
                :class="{missing:/未维护|历史未留存/.test(value.replaceAll('\n',''))}">{{ value }}</td>
            </tr></tbody>
            <tfoot v-if="sheet.end && model.summary"><tr><td :colspan="model.columns.length">{{ model.summary }}</td></tr></tfoot>
          </table>
          <div v-if="sheet.end" class="erp-end">
            <div v-if="model.signatures" class="erp-sign">{{ model.signatures }}</div>
            <div v-if="layout.signatures.showSeal" class="erp-seal">公司章</div>
          </div>
          <footer>{{ printFooter(data.documentType, data.template.templateCode, layout.footer.footerNote) }}
            <div>第 {{ sheet.copy }} 联 / 共 {{ layout.page.copies }} 联　<span v-if="layout.footer.showPageNumber">第 {{ sheet.no }} 页 / 共 {{ sheet.count }} 页</span></div>
          </footer>
        </div>
      </article>
    </div>
  </div>
</template>

<script setup lang="ts">
import StatusBadge from "../../components/ui/StatusBadge.vue"
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import type { PrintData, PrintLayout } from "../../services/documentApi";
import { printFooter } from "./printLayout";
import { paginate } from "./printPagination";
import "./printRenderer.css";

const props = defineProps<{layout:PrintLayout; data:PrintData; zoom?:number; allowUnbalancedWidths?:boolean; maxRows?:number; stageBadge?:"draft"|"published"|"builtin"}>();
const time = computed(()=>props.data.template.printedAt ?? "");
const host = ref<HTMLElement>();
const width = ref(640);
const observer = new ResizeObserver(entries => { width.value = Math.max(100, entries[0].contentRect.width); });
onMounted(() => observer.observe(host.value!));
onBeforeUnmount(() => observer.disconnect());
const result = computed(() => {
  try { return {model:paginate(props.layout,props.data,props.allowUnbalancedWidths,props.maxRows)}; }
  catch { return {error:"无法分页，请核对打印数据、版心和明细长度。"}; }
});
const model = computed(() => result.value.model);
defineExpose({host,model});
</script>
