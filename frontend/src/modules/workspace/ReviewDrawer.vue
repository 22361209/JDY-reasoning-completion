<template>
  <aside ref="drawer" role="dialog" tabindex="-1" class="review" data-testid="review" aria-label="单据速览" @keydown="move">
    <header>
      <button type="button" :disabled="busy || index<=0" title="上一单 (上方向键)" @click="turn(-1)">上一单</button>
      <button type="button" :disabled="busy || index<0 || index>=numbers.length-1" title="下一单 (下方向键)" @click="turn(1)">下一单</button>
      <ModalClose inline :disabled="busy" @close="close" />
    </header>
    <h3 data-testid="review-no">{{no}}</h3>
    <p v-if="error" role="alert">{{error}} <button type="button" @click="revision++">刷新最新单据</button></p>
    <template v-if="detail">
      <p>{{head.billDate || head.createdDate}} · {{status}} <span v-if="version!==undefined"> · 版本 {{version}}</span></p>
      <p>{{head.customerName || head.supplierName || head.customer || head.supplier || head.customerCode || head.supplierCode || head.department}} {{head.remark}}</p>
      <div class="details">
        <TableCore test-id="review-lines" table-label="单据速览明细" fill-last
          :columns="columns" :rows="detail.lines ?? []" :pad-rows="false">
          <template #header-cell="{ column }">{{ column.title }}</template>
          <template #cell="{ row: line, column }">
            <template v-if="column.key === 'productCode'">{{line.productCode ?? line.materialCode}}</template>
            <template v-else-if="column.key === 'productName'">{{line.productName ?? line.materialName}}</template>
            <template v-else-if="column.key === 'warehouse'">{{line.warehouseCode ?? line.sourceWarehouseCode}}<span v-if="line.targetWarehouseCode"> → {{line.targetWarehouseCode}}</span></template>
            <template v-else-if="column.key === 'qty'">{{ formatDecimal(line.scrapQty ?? line.qty ?? line.actualQty ?? line.requiredQty, "quantity") }}</template>
            <template v-else>{{ line[column.key] }}</template>
          </template>
        </TableCore>
      </div>
      <footer v-if="eligible" @keydown.enter.prevent.stop>
        <button type="button" :disabled="busy" @click="approve(false)">审核通过</button>
        <button type="button" data-testid="review-next" :disabled="busy" @click="approve(true)">审核通过并跳下一待审单</button>
      </footer>
    </template>
    <AppLoading v-else-if="!error" variant="table-skeleton" label="正在加载最新单据" />
  </aside>
</template>
<script setup lang="ts">
import { formatDecimal } from "../../shared/ui-constitution/numberFormat"
import AppLoading from "../../components/ui/AppLoading.vue"
import TableCore, { type TableCoreColumn } from "../../components/table/TableCore.vue"
import {computed,ref,watch,onMounted,onBeforeUnmount} from "vue";
import {auditDocument,previewDocument,type DocumentType} from "../../services/documentApi";
import {runListWrite} from "../shell/useShellSession";
import {emitDocumentMutated,onDocumentMutated} from "./workspaceEvents";
import {modalLayer} from "./overlayStack";
import {nextReview} from "./assist";
import type {WorkTab} from "../../stores/tabs";

const props=defineProps<{type:string;no:string;account:string;owner:WorkTab;canAudit:boolean;busy:boolean;
  numbers:string[];drafts:string[]}>();
const emit=defineEmits<{select:[no:string];busy:[value:boolean]}>();
const drawer=ref<HTMLElement>();
const detail=ref<Awaited<ReturnType<typeof previewDocument>>>();
const head=computed(()=>detail.value?.head ?? {});
const status=computed(()=>({DRAFT:"待审核",AUDITED:"已审核",VOID:"已作废"}[String(head.value.status)] ?? String(head.value.status ?? "")));
const index=computed(()=>props.numbers.indexOf(props.no));
const error=ref(""),revision=ref(0),submitting=ref(false);
const version=computed(()=>{
  const v=head.value.version;
  return /^\d+$/.test(String(v)) && Number.isSafeInteger(Number(v)) ? Number(v) : undefined;
});
// Sales returns and other stock in/out accept only a bill number. Keep them preview-only.
const cas=new Set<string>(["purchaseOrder","purchaseIn","purchaseReturn","salesOrder","salesQuote","salesOut","deliveryNotice",
  "stockTransfer","stockCount","stockCountGain","stockCountLoss","materialIssue","materialReturn","productIn","materialScrap"]);
const eligible=computed(()=>!submitting.value && !error.value && props.canAudit && cas.has(props.type) && head.value.status==="DRAFT"
  && version.value!==undefined && head.value.billNo===props.no && typeof head.value.id==="string" && !!head.value.id && detail.value?.lines.length);
let epoch=0;
watch(()=>[props.no,props.type,props.account,revision.value],async (_,__,cleanup)=>{
  const token=++epoch;
  const controller=new AbortController();
  cleanup(()=>controller.abort());
  detail.value=undefined;
  error.value="";
  drawer.value?.focus({preventScroll:true});
  const latest=await previewDocument(props.type,props.no,controller.signal,props.account);
  if (controller.signal.aborted || epoch!==token) return;
  if (latest) detail.value=latest;
  else error.value="未能读取最新单据，请刷新后核对。";
},{immediate:true,flush:"sync"});

const close=()=>{if(!props.busy) emit("select","");};
let release: (() => void) | undefined;
onMounted(()=>{
  if (!drawer.value) return;
  release=modalLayer(drawer.value,close);
  drawer.value.focus({preventScroll:true});
});
const unsubscribe=onDocumentMutated(event=>{
  if (!submitting.value && event.accountSetId===props.account && event.documentType===props.type && event.billNo===props.no)
    revision.value++;
});
onBeforeUnmount(()=>{++epoch;release?.();unsubscribe();});
function turn(delta:number) {
  const target=props.numbers[index.value+delta];
  if(!props.busy && index.value>=0 && target) emit("select",target);
}
function move(event:KeyboardEvent) {
  if (event.isComposing || event.keyCode===229 || (event.target as Element).closest("input,textarea,select,[contenteditable]")) return;
  if (event.repeat && event.key==="Enter") {
    event.preventDefault();
    return;
  }
  if(event.key==="ArrowUp" || event.key==="ArrowDown"){
    event.preventDefault();
    turn(event.key==="ArrowDown"?1:-1);
  }
}
async function approve(advance:boolean){
  if (!eligible.value || props.busy) return;
  const {type,no,account,numbers,drafts}=props;
  const token=epoch, expectedVersion=String(version.value),documentId=String(head.value.id);
  const mutation=type.startsWith("stockCount") ? {documentId,version:expectedVersion,expectedAccountSetId:account}
    : type.startsWith("sales") || type==="deliveryNotice" || type==="stockTransfer" ? {expectedVersion} : {expectedVersion,documentId};
  const pending=numbers.filter(n=>n===no || drafts.includes(n));
  drawer.value?.focus({preventScroll:true});
  submitting.value=true;
  emit("busy",true);
  try {
    const result=await runListWrite(props.owner,()=>auditDocument(type as DocumentType,no,mutation,account),receipt=>{
      if (!receipt.ok) return;
      const payload=receipt.data as {version?:number;document?:{version?:number}}|undefined;
      const raw=payload?.document?.version ?? payload?.version;
      const v=/^\d+$/.test(String(raw)) ? Number(raw) : undefined;
      emitDocumentMutated({accountSetId:account,documentType:type,billNo:no,action:"approved",
        version:Number.isSafeInteger(v)?v:undefined});
    });
    if (epoch!==token) return;
    if (!result.ok) {
      error.value=result.accountConflict?"账套已切换，请刷新后重试":(result.status===409?"审核冲突，请核对最新版本。":"")+result.message;
      return;
    }
    const target=nextReview(no,pending,result.ok,advance);
    if (target===no) revision.value++;
    else emit("select",target);
  } catch {
    if (epoch===token) error.value="审核结果未确认，请刷新核对。";
  } finally { submitting.value=false; emit("busy",false); }
}

const columns: TableCoreColumn[] = [
  { key: "productCode", title: "物料编码", width: 120 },
  { key: "productName", title: "名称", width: 150 },
  { key: "spec", title: "规格", width: 100 },
  { key: "warehouse", title: "仓库", width: 118 },
  { key: "qty", title: "数量", width: 98, valueType: "quantity" },
  { key: "unit", title: "单位", width: 62 }
];
</script>
<style scoped>
.review{position:fixed;right:0;top:var(--shell-height,52px);bottom:0;width:min(720px,65vw);z-index:260;background:white;padding:18px;
  box-shadow:-8px 0 28px #10263e40,0 0 0 100vmax #10263e30;display:flex;flex-direction:column;gap:12px;overflow:auto;outline:none}
.review :is(header,footer){display:flex;gap:8px;flex-wrap:wrap}
.review button{height:32px;white-space:nowrap;flex-shrink:0}
.review :is(header,footer) button:last-child{margin-left:auto}
.review footer button:last-child{background:#185ba0;color:white;border-radius:5px}
.review [role=alert]{background:#fff0ea;padding:10px;color:#982e10}
.review :is(p,h3){margin:0;overflow-wrap:anywhere}
.details{min-height:120px;flex:1}
.details .table-core-frame{height:100%}
.details :deep(td){white-space:normal;overflow-wrap:anywhere}
</style>
