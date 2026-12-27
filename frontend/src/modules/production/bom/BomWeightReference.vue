<script setup lang="ts">
import {ref,computed,watch} from "vue"
import type {BomEntryLine} from "../../../components/BomEntryTable.vue"
import CostDialog from "../../master-data/costing/CostDialog.vue"
import {useProjection} from "../../master-data/costing/costApi"
import {kg,suggested,type Card} from "../../master-data/costing/model"
const props=defineProps<{code:string;lines:BomEntryLine[]}>()
const emit=defineEmits<{apply:[line:BomEntryLine,gross:string]}>()
const referenceOpen=ref(false),kgRow=ref("")
const parentCards=useProjection<Card>("lookup",()=>[props.code])
const parentCard=computed(()=>parentCards.value[props.code])
const kgRows=computed(()=>props.lines.filter(l=>l.materialCode && /^(kg|千克|公斤)$/i.test(l.unit)))
const rawLine=computed(()=>kgRows.value.find(l=>l.localId===kgRow.value))
const proposal=computed(()=>suggested(parentCard.value?.weights?.effectiveGrossWeightKg||"",rawLine.value))
watch(parentCard,()=>{referenceOpen.value=false})
function applyReference(){
  const gross=parentCard.value?.weights?.effectiveGrossWeightKg
  if(!gross || !rawLine.value || !proposal.value)return
  emit("apply",rawLine.value,gross)
  referenceOpen.value=false
}
</script>
<template>
  <button v-if="parentCard?.weights" class="cost-ref" type="button" @click="kgRow=kgRows[0]?.localId || '';referenceOpen=true">引用母件下料毛重</button>
  <CostDialog v-if="referenceOpen && parentCard?.weights" title="引用母件下料毛重" @close="referenceOpen=false">
    <div class="cost-box"><strong>{{code}} · {{parentCard.name}}</strong>
      <p>{{[parentCard.gradeName,parentCard.geometry.lockedKg?'锁定毛重':parentCard.basis==='UPPER'?'上限毛重':'标称毛重',kg(parentCard.weights.effectiveGrossWeightKg)+' kg/件'].filter(Boolean).join(' · ')}}</p>
      <label>原料行<select v-model="kgRow"><option v-for="l in kgRows" :key="l.localId" :value="l.localId">{{l.materialCode}} · {{l.materialName}}</option></select></label>
      <p v-if="proposal">产品产量 {{rawLine?.productQty}}　建议材料用量 <strong>{{proposal}} kg</strong></p>
      <p v-else class="error">{{kgRows.length?'请核对产品产量，并清零固定损耗与损耗率，避免重复计损。':'请先选择以 kg 计量的原料行。'}}</p>
    </div>
    <div class="cost-row"><button type="button" class="uc-btn end" @click="referenceOpen=false">取消</button><button class="uc-btn" data-kind="primary" :disabled="!proposal" @click="applyReference">确认引用</button></div>
  </CostDialog>
</template>
