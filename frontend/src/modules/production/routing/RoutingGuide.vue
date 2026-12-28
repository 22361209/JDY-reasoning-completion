<script setup lang="ts">
import { computed } from "vue"
import WeldingLink from "../welding-sop-core/WeldingLink.vue"
import { useGuidance } from "./routingApi"
import { groupGuidance, currentStep, responsible } from "./routingModel"
const props=withDefaults(defineProps<{ids?:string[];code?:string;place?:string;compact?:boolean;active?:boolean;lookup?:boolean;receipt?:boolean}>(),{active:true})
const emit=defineEmits<{open:[id?:string];conflict:[]}>()
const {read,write,rows,error,loading,locked,revoked}=useGuidance(()=>({ids:props.ids,code:props.code,active:props.active,compact:props.compact}),()=>emit("conflict"))
const groups=computed(()=>groupGuidance(rows.value).map(steps=>({steps,current:currentStep(steps,props.place||"")})))
</script>
<template>
  <aside v-if="read && active!==false && (compact || lookup || groups.length || error || loading || receipt)" class="routing-guide" :class="{compact}">
    <span v-if="loading">正在读取工艺路线…</span>
    <span v-else-if="error" role="alert">{{ error }}</span>
    <span v-else-if="!groups.length">暂无启用的工艺路线</span>
    <div v-for="{steps,current} in groups" :key="steps[0].productId">
      <b><span v-if="receipt" class="receipt-title">收货后下一步去向</span><template v-else>工艺路线 · </template>{{ steps[0].productCode }}　{{ steps[0].routingName }}{{ steps[0].status==='DISABLED'?'（已停用）':'' }}</b>
      <span v-if="compact">　{{ steps.map(s=>s.stepName).join(' → ') }}</span>
      <template v-else>
        <strong v-if="current>=0">本步 · {{ steps[current].stepName }}（{{ responsible(steps[current]) }}）<span class="destination">做完 → {{ steps[current].nextDestination }}</span></strong>
        <small v-else-if="receipt">请按实际收货环节核对下列工序</small>
        <ol>
          <li v-for="(step,i) in steps" :key="step.seq" :class="{current:i===current}">
            <b>{{ i+1 }}. {{ step.stepName }}（{{ responsible(step) }}）</b>
            <span>做完 → {{ step.nextDestination }}</span>
            <small v-if="step.workInstruction">{{ step.workInstruction }}</small>
            <WeldingLink v-if="step.sopCode" :code="step.sopCode" />
          </li>
        </ol>
      </template>
    </div>
    <button v-if="compact" :disabled="locked || revoked" type="button" @click="emit('open',rows[0]?.routingId)">{{ write?'查看/配置工艺路线':'查看工艺路线' }}</button>
  </aside>
</template>
<style scoped>
.routing-guide { box-sizing:border-box; min-width:0; max-width:100%; max-height:200px; overflow:auto; padding:9px 12px; background:#eff6ff; color:#193654; font-size:14px; line-height:1.55; overflow-wrap:anywhere; border-left:3px solid #1556b3; flex:none }
.compact { display:flex; flex-wrap:wrap; align-items:center; gap:12px; padding:5px 12px }
.compact button { background:white; border:1px solid #476689; color:#104796; padding:4px 10px; cursor:pointer }
.receipt-title { display:block }
.destination { margin-left:1em }
strong,small,li span { display:block; font-size:inherit }
strong { color:#104796 }
ol { display:flex; gap:6px; margin:5px 0; padding:0; list-style:none; flex-wrap:wrap }
li { max-width:100%; background:white; padding:5px 10px; border:1px solid #637791; border-radius:4px }
li.current :deep(a) { color:white; text-decoration:underline }
li.current { color:white; background:#124790 }
@media(max-width:768px) {
  .routing-guide { max-height:none; width:100%; font-size:16px }
  .destination { display:block; margin-left:0 }
  .receipt-title { color:#104796; font-size:17px }
  li { padding-block:3px }
  ol { display:grid; grid-template-columns:minmax(0,1fr) }
  li { box-sizing:border-box; min-width:0 }
}
</style>
