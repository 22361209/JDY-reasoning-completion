<script setup lang="ts">
import StatusStamp from "../../components/ui/StatusStamp.vue"
import StatusBadge from "../../components/ui/StatusBadge.vue"
import { formatDateTime } from "../../shared/ui-constitution/dateFormat"
import { computed } from "vue"
import type { Inspection } from "./qualityApi"
import { sampleRows, standard, stateLabel, verdict } from "./reportModel"

const props=defineProps<{doc:Inspection;company:string;printed:string;zone:string}>()
const spec=computed(()=>props.doc.snapshot)
const rows=computed(()=>sampleRows(spec.value.items,props.doc.readings))
function date(value?:string){
  return value?formatDateTime(value, {timeZone:props.zone}):"未记录"
}
</script>
<template>
  <article class="erp-paper inspection-paper">
    <header>
      <div class="erp-company">{{ company }}</div>
      <h1 class="erp-title">检验报告</h1>
      <div class="ip-meta">
        <span>报告编号　{{ doc.reportNo }}</span><div><StatusStamp variant="dot" :status="stateLabel(doc.status)" /> <StatusBadge domain="quality" :status="verdict(doc)" /></div>
        <span>物料编码　{{ spec.product?.code }}</span><span>物料名称　{{ spec.product?.name }}</span>
        <span>规格型号　{{ spec.product?.spec || '—' }}</span><span>图版 / 规程　V{{ spec.version }} / V{{ spec.specVersion }}</span>
        <span>检验员　{{ spec.inspector || '未记录' }}</span><span>检验时间　{{ date(spec.openedAt) }}</span>
      </div>
      <p v-if="doc.report?.remark">单据备注　{{ doc.report.remark }}</p>
      <p v-if="doc.status==='VOIDED'">已作废　{{ doc.report?.voidReason }}</p>
    </header>
    <div class="ip-table" role="table" aria-label="实测明细">
      <div class="ip-heading" role="rowgroup"><div role="row">
        <b v-for="title in ['气泡号','检验项目','标准要求与公差','实测读数','单项判定','备注']" :key="title" role="columnheader">{{ title }}</b>
      </div></div>
      <div role="rowgroup">
        <div role="row" v-for="row in rows" :key="row.key">
          <div role="cell">{{ row.item.bubble }}</div><div role="cell">{{ row.item.name }}</div><div role="cell"><div v-for="line in standard(row.item)" :key="line" class="ip-standard" :class="{ short:line.length<=20 }">{{ line }}</div></div>
          <div role="cell"><div v-for="r in row.rounds" :key="r.round">{{ r.round?'复测 '+r.round+' · ':'' }}{{ row.item.kind==='QUALITATIVE'?(r.value==='PASS'?'合格':'不合格'):r.value }}</div></div>
          <div role="cell"><StatusBadge appearance="text" domain="quality" :status="row.value ? (row.passed ? 'PASS' : 'FAIL') : 'PENDING'" /></div>
          <div role="cell">{{ row.item.samples>1?'样件 '+row.sample:'' }}</div>
        </div>
      </div>
    </div>
    <footer class="erp-sign">
      <span>检验员　{{ spec.inspector || '________' }}</span>
      <span>复核 / 审核　{{ doc.report?.auditor || '________' }}</span>
      <span>打印时间　{{ date(printed) }}</span>
    </footer>
  </article>
</template>
