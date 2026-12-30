<template>
  <aside class="line-panel" :class="{expanded:open}">
    <button type="button" data-testid="line-toggle" :aria-expanded="open" @click="open=!open">{{open?'收起':'随行辅助'}}</button>
    <template v-if="open">
      <strong>{{line?.productCode || '请选择物料行'}}</strong>
      <section v-if="benchmark?.quote.includedPrice"><h4>目标含税核价</h4><p>¥ {{benchmark.quote.includedPrice}} / 件</p>
        <p v-for="o in offers" :key="o.mappingId" :class="{'over-cost':high(o.difference)}">{{o.partnerName}} · 超标率 {{o.percent}}%</p>
      </section>
      <p v-if="note && !(benchmark?.quote.includedPrice && note==='暂无可显示的记录')" role="status">{{note}}</p>
      <slot name="extra-sections" v-bind="scope" />
      <section v-for="key in builtins" :key="key" :data-testid="'line-'+key">
        <h4>{{titles[key]}}</h4>
        <template v-if="key==='stocks'">
          <p v-for="s in context.stocks" :key="s.warehouseCode">{{s.warehouseName}} · {{s.warehouseCode}}<br>
            现货 {{s.onHand}} · 预留 {{s.reserved}} · 可用 {{s.available}}</p>
        </template>
        <template v-else-if="key==='recentPrices'">
          <p v-for="p in context.recentPrices" :key="p.billNo">{{p.sourceType==='sales-out'?'销售出库':'采购入库'}} · {{p.billNo}}<br>
            {{p.billDate}} · {{p.currency}} {{p.taxUnitPrice}}</p>
        </template>
        <template v-else>
          <p v-for="n in context.documentChain" :key="n.documentType+n.billNo">
            {{n.relation==='UPSTREAM'?'上游':'下游'}}
            <button type="button" @click="direct({kind:'document',documentType:n.documentType,billNo:n.billNo,code:n.billNo,displayName:n.billNo})">{{n.billNo}}</button>
            <StatusBadge :status="n.status" appearance="text" /> · {{n.billDate}}</p>
        </template>
        <p v-if="!context[key]?.length">暂无记录</p>
      </section>
      <component v-for="section in props.sections" :key="section.key" :is="section.component" v-bind="scope" />
    </template>
  </aside>
</template>
<script setup lang="ts">
import StatusBadge from "../../components/ui/StatusBadge.vue"
import {computed,inject,ref,watch} from "vue";
import {getWorkspaceLineContext,type LineContext,type SearchHit} from "../../services/workspaceApi";
import type {Component} from "vue";
import {useSessionStore} from "../../stores/session";
import {scheduleContext,visibleSections} from "./assist";

const props=defineProps<{sections?:ReadonlyArray<{key:string;component:Component}>;type:string;billNo?:string;line?:{productCode?:string;warehouseCode?:string};party?:{partyCode?:string;partyId?:string}}>();
const direct=inject<(hit:SearchHit)=>void>("workspaceDirect")!;
const session=useSessionStore();
const switching=inject("workspaceSwitching",ref(false));
const open=ref(false), note=ref(""), context=ref<LineContext>({});
import {useProjection} from "../master-data/costing/costApi"
import {high,type Benchmark} from "../master-data/costing/model"
const data=useProjection<Benchmark>("benchmarks",()=>open.value && !switching.value && /^purchase/.test(props.type) && props.line?.productCode?.trim()?[props.line.productCode.trim()]:[])
const benchmark=computed(()=>data.value[props.line?.productCode?.trim()||""])
const offers=computed(()=>benchmark.value?.suppliers.filter(o=>o.percent!=null && (props.party?.partyId?o.partnerId===props.party.partyId:o.partnerCode===props.party?.partyCode)))
const scope=computed(()=>({type:props.type,billNo:props.billNo,line:props.line,context:context.value}));
const titles={stocks:"各仓库存",recentPrices:"近 3 次已审含税单价",documentChain:"上下游单据"};
const builtins=computed(()=>visibleSections(context.value));
let generation=0;
watch(()=>[switching.value,open.value,props.line,props.line?.productCode,props.line?.warehouseCode,props.type,props.billNo,
  props.party?.partyId,props.party?.partyCode,session.accountSetId.value,session.masterDataSessionKey.value,
  [...session.permissionCodes.value].sort().join(",")],(_,__,cleanup)=>{
  const id=++generation;
  context.value={};
  note.value="";
  const accountSetId=session.accountSetId.value;
  const documentType=props.type==="outsourcingIn"?"outsourcingReceipt":props.type;
  const productCode=props.line?.productCode?.trim();
  if (switching.value || !accountSetId || !productCode || productCode.length>256 || !open.value) return;
  note.value="正在查询…";
  cleanup(scheduleContext(open.value,async signal=>{
    const current=()=>!signal.aborted && generation===id && accountSetId===session.accountSetId.value;
    const partnerId=props.party?.partyId || undefined;
    const partnerCode=props.party?.partyCode?.trim() || undefined;
    const result=await getWorkspaceLineContext({documentType,productCode,warehouseCode:props.line?.warehouseCode,partnerId,partnerCode,billNo:props.billNo},{accountSetId,signal});
    if (!current()) return;
    if (result.ok) context.value=result.data;
    note.value=result.ok ? (builtins.value.length ? "" : "暂无可显示的记录") : result.aborted ? ""
      : result.accountConflict ? result.message : result.status===403 ? "无权查看该单据"
      : result.status===400 ? "未匹配到物料，请核对编码" : "查询失败，请稍后重试";
  }));
},{flush:"sync"});
</script>
<style scoped>
.line-panel{position:fixed;right:calc(12px + var(--collab-width, 0px));bottom:8px;z-index:12;background:white;border-radius:8px;box-shadow:0 3px 18px #16355026}
.line-panel.expanded{position-anchor:--work-area;left:calc(anchor(left, 0px) + 12px);box-sizing:border-box;padding:10px;max-height:calc(var(--assist-height, 28vh) - 12px);overflow:auto;overflow-wrap:anywhere}
.line-panel button{height:32px;white-space:nowrap;flex-shrink:0;color:#175693}
.line-panel strong{margin-left:12px}
.line-panel section{margin-top:10px;background:#f4f8fc;padding:10px;border-radius:6px}
.line-panel h4,.line-panel p{margin:4px 0;line-height:1.65}
</style>
