<template>
  <AppButton variant="secondary" type="button" @click="open">历史采购清理</AppButton>
  <SettingsDialog v-if="panel" class="cleanup" label="历史采购清理" :busy="writing" @close="dispose">
    <header class="erp-settings-toolbar erp-settings-fields">
      <h2>历史采购清理 · {{ account }}</h2>
      <AppButton variant="secondary" type="button" popovertarget="LegacyPurchaseCleanup-help">说明</AppButton>
      <div popover id="LegacyPurchaseCleanup-help" class="inline-help">先处理没有收货记录的旧订单，再退役无活动订单的计划。作废后保留来源记录。</div>
      <AppButton variant="secondary" type="button" :disabled="busy" @click="load(page)">刷新预览</AppButton>
    </header>
    <p v-if="message" role="status">{{ message }}</p>
    <template v-if="!target">
      <div ref="overlays" />
      <TableCore v-if="overlays" :overlay-target="overlays" test-id="legacy-purchase-grid" table-label="历史采购"
        layout-key="settings:legacy-purchase" fill-width :columns="columns" :rows="rows"
        :row-key="row=>row.kind+row.id" :filter-value="cell" :cell-title="cell">
        <template #cell="{row,column}">
          <AppButton size="xs" variant="link" tone="danger" v-if="column.key==='actions'" type="button"
            :disabled="busy || !!row.downstream || !['ORDER','PLAN'].includes(row.kind)" @click="target=row">
            {{ row.kind === "PLAN" ? "预览退役" : row.kind === "ORDER" ? "预览作废" : "未知类型待核对" }}
          </AppButton>
          <template v-else>{{ cell(row,column) }}</template>
        </template>
      </TableCore>
      <footer class="list-pagination">
        <AppButton variant="secondary" type="button" :disabled="busy || page === 1" @click="load(page-1)">上一页</AppButton>
        第 {{ page }} 页
        <AppButton variant="secondary" type="button" :disabled="busy || rows.length < 30" @click="load(page+1)">下一页</AppButton>
      </footer>
    </template>
    <form class="erp-settings-fields" v-else @submit.prevent="submit">
      <h3>{{ target.billNo }} · 版本 {{ target.version }}</h3>
      <p>{{ target.issue }}，未结数量 {{ target.remaining }}。{{ target.kind === "PLAN" ? "将退役计划并重算请购占用。" : "将作废此订单，保留原始关联。" }}</p>
      <label>处理原因<input required maxlength="500" v-model.trim="reason"></label>
      <label>当前密码<input required type="password" autocomplete="current-password" v-model="password"></label>
      <AppButton variant="secondary" type="button" :disabled="busy" @click="reset">取消</AppButton>
      <AppButton variant="danger" type="submit" :disabled="busy || !reason || !password">确认处理该单</AppButton>
    </form>
  </SettingsDialog>
</template>
<script setup lang="ts">
import { readWithin } from "../../services/readWithin";
import SettingsDialog from "../../components/SettingsDialog.vue";
import TableCore, { type TableCoreColumn } from "../../components/table/TableCore.vue";
import { clientUuid } from "../../services/clientUuid.ts";
import { ref, onBeforeUnmount, watch } from "vue";
const props=defineProps<{account:string}>();
type Item = {kind:"ORDER"|"PLAN";id:string;billNo:string;status:string;version:number;issue:string;
  remaining:number;downstream?:string;digest:string};
const panel=ref(false);
const overlays=ref<HTMLElement>();
const writing=ref(false);
const columns:TableCoreColumn[]=[
  {key:"billNo", title:"单据", width:140, visibilityLocked:true},
  {key:"status", title:"原状态", width:100},
  {key:"issue", title:"来源核查", width:200},
  {key:"remaining", title:"未结数量", width:100, align:"right"},
  {key:"downstream", title:"下游单据", width:130},
  {key:"actions", title:"操作", width:100, filterable:false, visibilityLocked:true}
];
function cell(row:Item,column:TableCoreColumn) {
  switch(column.key) {
    case "status": return row.status==="AUDITED" ? "已审核" : row.status==="DRAFT" ? "草稿" : row.status==="REVERSED" ? "已反审核" : "未知状态待核对";
    case "downstream": return row.downstream || "无";
    case "actions": return "";
    default: return String(row[column.key as keyof Item] ?? "");
  }
}
const rows=ref<Item[]>([]);
const target=ref<Item>();
const reason=ref("");
const password=ref("");
const page=ref(1);
const message=ref("");
const busy=ref(false);
let serial=0;
let controller: AbortController | undefined;
let requestId="";
let stale=false;
function reset() {
  target.value=undefined;
  password.value="";
  reason.value="";
  requestId="";
  if (stale) void load(page.value);
}
function dispose() {
  panel.value=writing.value=false;
  serial++;
  controller?.abort();
  stale=false;
  reset();
  rows.value=[];
  busy.value=false;
  message.value="";
}
onBeforeUnmount(dispose);
watch(() => props.account, dispose);
function open() {
  panel.value=true;
  void load(1);
}
async function load(index:number) {
  const current=++serial;
  controller?.abort();
  controller=new AbortController();
  stale=false;
  reset();
  busy.value=true;
  rows.value=[];
  message.value="";
  try {
    const {response,raw}=await readWithin(async signal=>{
      const response=await fetch("/api/purchase-legacy?page="+index,{signal});
      return {response,raw:await response.text()};
    },controller.signal);
    if (current!==serial) return;
    if (!response.ok) { message.value="无法读取历史采购，请核对权限。"; return; }
    const data=JSON.parse(raw);
    if (!Array.isArray(data)) throw new Error();
    rows.value=data;
    page.value=index;
    if (!rows.value.length) message.value="本页没有待处理单据。";
  } catch { if (current===serial) message.value="读取失败或超时，请重试。"; }
  finally { if (current===serial) { controller=undefined; busy.value=false; } }
}
async function submit() {
  if (busy.value || !target.value) return;
  const {id,version,kind,digest,billNo}=target.value;
  const current=serial;
  busy.value=true;
  writing.value=true;
  try {
    requestId ||= clientUuid();
    const response=await fetch("/api/purchase-legacy/cleanup",{method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({requestId,id,kind,digest,expectedVersion:version,reason:reason.value,password:password.value})});
    const raw=await response.text();
    if (current!==serial) return;
    if (!response.ok) {
      stale=response.status===409;
      let error="";
      try { error=JSON.parse(raw)?.message; } catch { /* Proxy returned a non-JSON error. */ }
      message.value=error || "处理失败，请刷新预览。";
      return;
    }
    writing.value=false;
    await load(page.value);
    if (current+1===serial) message.value=billNo+" 已处理。";
  } catch { if (current===serial) message.value="请求结果未知，请重新盘点。"; }
  finally { if (current===serial) { password.value=""; writing.value=busy.value=false; } }
}
</script>
<style scoped>
:global(.erp-settings-dialog.cleanup) { width:min(1080px,94vw); height:80vh; padding:12px; gap:8px; }
.table-core-frame { flex:1; }
h2 { margin:0 auto 0 0; font-size:13px; }
label { margin:12px 0; }
footer { justify-content:flex-start; }
</style>
