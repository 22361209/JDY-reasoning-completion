<template>
  <aside class="line-panel" :class="{expanded:open}">
    <button type="button" data-testid="line-toggle" :aria-expanded="open" @click="open=!open">{{open?'收起':'随行辅助'}}</button>
    <template v-if="open">
      <strong>{{line?.productCode || '请选择物料行'}}</strong>
      <p v-if="note" role="status">{{note}}</p>
      <section v-for="key in sections" :key="key" :data-testid="'line-'+key">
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
            {{n.status==='AUDITED'?'已审核':n.status==='DRAFT'?'草稿':n.status}} · {{n.billDate}}</p>
        </template>
        <p v-if="!context[key]?.length">暂无记录</p>
      </section>
      <slot name="extra-sections" />
    </template>
  </aside>
</template>
<script setup lang="ts">
import {computed,inject,ref,watch} from "vue";
import {getWorkspaceLineContext,type LineContext,type SearchHit} from "../../services/workspaceApi";
import {fetchMasterCandidates} from "../../services/masterCandidateApi";
import {useSessionStore} from "../../stores/session";
import {scheduleContext,visibleSections} from "./assist";

const props=defineProps<{type:string;billNo?:string;line?:{productCode?:string;warehouseCode?:string};party?:{partyCode?:string;partyId?:string}}>();
const direct=inject<(hit:SearchHit)=>void>("workspaceDirect")!;
const session=useSessionStore();
const switching=inject("workspaceSwitching",ref(false));
const open=ref(false), note=ref(""), context=ref<LineContext>({});
const titles={stocks:"各仓库存",recentPrices:"近 3 次已审含税单价",documentChain:"上下游单据"};
const sections=computed(()=>visibleSections(context.value));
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
  if (switching.value || !accountSetId || !productCode || !open.value) return;
  note.value="正在查询…";
  cleanup(scheduleContext(open.value,async signal=>{
    const current=()=>!signal.aborted && generation===id && accountSetId===session.accountSetId.value;
    let partnerId=props.party?.partyId || undefined;
    const code=props.party?.partyCode?.trim();
    if (!partnerId && code && /^(purchase|sales|delivery)/.test(documentType)) {
      const source=documentType.startsWith("purchase")?"supplier-master-selector":"customer-master-list";
      const match=await fetchMasterCandidates(source,{keyword:"",page:1,pageSize:2,columnFilters:{code:{operator:"等于",value:code}}},signal);
      if (!current()) return;
      const row=match.data?.rows[0];
      if (match.data?.total===1 && row?.code===code && row.id) partnerId=String(row.id);
    }
    const result=await getWorkspaceLineContext({documentType,productCode,warehouseCode:props.line?.warehouseCode,partnerId,billNo:props.billNo},{accountSetId,signal});
    if (!current()) return;
    if (result.ok) context.value=result.data;
    note.value=result.ok || result.aborted ? "" : result.message;
  }));
},{flush:"sync"});
</script>
<style scoped>
.line-panel{position:fixed;right:12px;bottom:46px;z-index:12;background:white;border-radius:8px;box-shadow:0 3px 18px #16355026}
.line-panel.expanded{width:min(340px,40vw);padding:12px;max-height:65vh;overflow:auto;overflow-wrap:anywhere}
.line-panel button{height:32px;white-space:nowrap;flex-shrink:0;color:#175693}
.line-panel strong{margin-left:12px}
.line-panel section{margin-top:10px;background:#f4f8fc;padding:10px;border-radius:6px}
.line-panel h4,.line-panel p{margin:4px 0;line-height:1.65}
</style>
