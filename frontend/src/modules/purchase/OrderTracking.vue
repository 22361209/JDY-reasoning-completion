<script setup lang="ts">
import StatusBadge from "../../components/ui/StatusBadge.vue"
import AppEmpty from "../../components/ui/AppEmpty.vue"
import SortButton from "../../components/table/SortButton.vue";
import FeedbackToast from "../../components/FeedbackToast.vue";
import BillDate from "../../components/BillDate.vue";
import { documentLifecycleStatusLabel } from "../../app/documentLifecyclePolicy";
import { computed, onBeforeUnmount, onMounted, reactive, ref } from "vue";
import { overReceiptLabel } from "../../shared/ui-constitution/numberFormat";
import StandardListPage from "../../components/StandardListPage.vue";
import TableCore, { type TableCoreColumn } from "../../components/table/TableCore.vue";
import AppButton from "../../components/ui/AppButton.vue";
import { displayField } from "../shell/formatters";
import { preferenceKey, readMode } from "../../app/displayMode";
import { useSessionStore } from "../../stores/session";
import type { ListColumn } from "../../components/list/useDataListDefinition";
import PurchasePlanForm from "./purchase-plan/PurchasePlanForm.vue";

type Row = Record<string,string>;
const props = defineProps<{columns: ListColumn[]}>();
const emit = defineEmits<{order:[Row]; requisition:[string]; receive:[Row,(text:string)=>void]}>();
const session = useSessionStore();
const account = session.accountSetId.value;
const preference = preferenceKey(session.authenticatedUsername.value, account, "purchaseOrder");
const outputMode = () => readMode(preference + ":output");
const summaryFields = new Set(["matched","orders","missingFxCount","missingFxOrders"]);
const columnsKey=preference+":tracking-columns-v2";
const priority = ["billNo","productCode","partnerMaterialCode","productName","partnerMaterialName","status","remainingQty","supplier"];
const widths: Record<string, number> = { billNo:134, productCode:110, partnerMaterialCode:122, productName:110, partnerMaterialName:122, status:96, remainingQty:90, lineNo:90 };
const grid = ref<InstanceType<typeof TableCore>>();
const tableColumns = computed<TableCoreColumn[]>(() => {
  const rank = (key:string) => priority.includes(key) ? priority.indexOf(key) : priority.length;
  const details = props.columns.filter(c => !summaryFields.has(c.field)).sort((a,b) => rank(a.field) - rank(b.field));
  const result: TableCoreColumn[] = details.map(({field: key, title, width}) => ({
    key, title, width: widths[key] ?? width, headerMinWidth: title.length * 12 + 54,
    fixed: key === "billNo" ? "left" : "",
    align: /Qty$|Amount$|Price$|Rate$|^(amount|priceTaxTotal|receivableWithTolerance)$/.test(key) ? "right" : "left"
  }));
  if (session.hasPermission("purchase.in.create") || session.hasPermission("purchase.order.audit")) {
    result.push({key:"actions", title:"操作", width:106});
  }
  return result;
});
const footer = computed(() => {
  const visible = new Set(grid.value?.rendered.map(c => c.key));
  return props.columns.filter(c => summaryFields.has(c.field) || visible.has(c.field));
});
const expanded = ref(false), applied = ref(0);
const basic = new Set(["supplier","material","billNo","status"]);
const textFields = {supplier:"供应商",material:"物料或供应商料号",billNo:"订单号",sourceBillNo:"请购号",warehouse:"仓库",currency:"币种"};
const dates = {billDateFrom:"下单从",billDateTo:"至",planDeliveryDateFrom:"交期从",planDeliveryDateTo:"至"};
const labels:Row = {OPEN:"开放",CLOSED:"已关闭",NORMAL:"正常",FROZEN:"已冻结",作废:"已作废",冻结:"已冻结"};
const choices = {
  status:["执行态","作废","草稿","订单关闭","行关闭","冻结","异常","未收","部分收","已收齐"],
  overdue:["逾期","是","否"], closeStatus:["订单关闭","OPEN","CLOSED"], lineCloseStatus:["行关闭","OPEN","CLOSED"],
  frozenStatus:["订单冻结","NORMAL","FROZEN"],lineFrozenStatus:["行冻结","NORMAL","FROZEN"]
};
const shownTextFields = computed(() => Object.entries(textFields).filter(([key]) => expanded.value || basic.has(key)));
const shownChoices = computed(() => Object.entries(choices).filter(([key]) => expanded.value || basic.has(key)));
const filters = reactive<Row>({});
const rows = ref<Row[]>([]), totals = ref<Row[]>([]);
const page = ref(1), total = ref(0), pageSize = ref(20);
const busy = ref(false), message = ref(""), history = ref("");
const reason = ref(""), selected = ref<Row>();
const controller = new AbortController();
const path = "/api/lists/purchase-order-tracking";
const query = ref({columnFilters:"{}",sortField:"billNo",sortOrder:"asc"});
function clear() {
  grid.value?.clearFilters();
  applied.value=0;
  rows.value=[]; totals.value=[]; total.value=0; history.value=""; selected.value=undefined; reason.value="";
  query.value={columnFilters:"{}",sortField:"billNo",sortOrder:"asc"}; page.value=1;
  for (const key in filters) delete filters[key];
}
const downloads = new Map<string, ReturnType<typeof setTimeout>>();
function releaseDownloads() {
  for (const [url,timer] of downloads) {
    clearTimeout(timer);
    URL.revokeObjectURL(url);
  }
  downloads.clear();
}
onBeforeUnmount(()=>{controller.abort(); releaseDownloads(); clear();});
async function conflict(result:Response) {
  const fallback="当前执行条件已变化，请刷新并核对后再操作";
  try {
    if (!result.headers?.get?.("Content-Type")?.includes("application/json")) return fallback;
    const body=await result.json();
    if (body.code==="PURCHASE_VERSION_CONFLICT") return "订单版本已变化，请刷新并核对后再操作";
    const text=body.message;
    if (typeof text==="string" && text.length<=300 && /^[一-龥]/u.test(text)
      && !/[<>\r\n]|https?:|exception|password|token|sql|stack|secret/i.test(text)) return text;
  } catch { /* Never render a proxy error page. */ }
  return fallback;
}
async function request(url:string,body?:object) {
  const result=await fetch(url,{signal:controller.signal,method:body?"POST":"GET",
    headers:{"X-Account-Set-Id":account,"Content-Type":"application/json"},body:body?JSON.stringify(body):undefined});
  if (result.status===401 || result.status===403 || (result.status===409 && result.headers?.get?.("X-Account-Conflict")==="true")) {
    clear(); releaseDownloads(); controller.abort(); message.value=result.status===401?"登录已失效，请重新登录":"账套或权限已变化，请重新打开"; throw Error();
  }
  if (result.status===409) message.value=await conflict(result);
  if (!result.ok) throw Error();
  return result;
}
async function run(action:()=>Promise<void>) {
  if (busy.value || controller.signal.aborted) return;
  busy.value=true; message.value="";
  try { await action(); }
  catch { if (!message.value) message.value="操作未完成，请核对条件并刷新重试"; }
  finally { busy.value=false; }
}
async function load(index:number,next=query.value,size=pageSize.value) {
  selected.value=undefined; reason.value="";
  const result=await request(path+"?"+new URLSearchParams({...next,page:String(index),pageSize:String(size)}));
  const data=await result.json();
  if (controller.signal.aborted) return;
  rows.value=data.rows; totals.value=data.totals; total.value=data.total; page.value=index; pageSize.value=size; query.value=next;
  applied.value=Object.entries(JSON.parse(next.columnFilters)).filter(([key,value])=>!basic.has(key) && value).length;
}
function search() {
  if (filters.currency) filters.currency=filters.currency.toUpperCase();
  return run(()=>load(1,{...query.value,columnFilters:JSON.stringify(filters)}));
}
function sort(field:string) {
  return run(()=>load(1,{...query.value,sortField:field,sortOrder:query.value.sortField===field && query.value.sortOrder==="asc"?"desc":"asc"}));
}
function download() {
  return run(async()=>{
    const result=await request(path+"/export.csv?"+new URLSearchParams({...query.value,displayMode:outputMode()}));
    const blob=await result.blob();
    if (controller.signal.aborted || blob.type.split(";")[0] !== "text/csv") throw Error();
    const link=document.createElement("a");
    const url=URL.createObjectURL(blob);
    try {
      link.href=url; link.download="采购订单执行跟踪.csv"; link.click();
    } finally {
      if (controller.signal.aborted) URL.revokeObjectURL(url);
      else downloads.set(url,setTimeout(()=>{URL.revokeObjectURL(url); downloads.delete(url);},1000));
    }
  });
}
function changeLine(row:Row) {
  return run(async()=>{
    const action=row.lineCloseStatus==="CLOSED"?"unclose":"close";
    await request("/api/document-lifecycle/purchaseOrder/"+encodeURIComponent(row.billNo)+"/lines/"+row.lineNo+"/"+action,
      {documentId:row.orderId,lineId:row.orderLineId,expectedVersion:row.version,reason:reason.value.trim()});
    if (controller.signal.aborted) return;
    await load(page.value);
  });
}
function receiveReason(row:Row) {
  if (busy.value) return "正在处理，请稍候";
  if (["作废","草稿","订单关闭","行关闭","冻结"].includes(row.status)) return row.status+"，不能收货";
  return row.warning || (Number(row.receivableWithTolerance ?? row.remainingQty)>0 ? "" : "无待收数量");
}
function lineReason(row:Row) {
  if (busy.value) return "正在处理，请稍候";
  if (row.closeStatus==="CLOSED") return "订单已关闭";
  if (row.frozenStatus==="FROZEN" || (row.lineFrozenStatus==="FROZEN" && row.lineCloseStatus!=="CLOSED")) return "订单或订单行已冻结";
  return "";
}
function receive(row:Row) {
  message.value="";
  emit("receive",row,text=>{if (!controller.signal.aborted) message.value=text;});
}
function cell(row:Row,field:string) {
  if (field==="overReceivedQty") return overReceiptLabel(row[field]);
  if (["closeStatus","lineCloseStatus","frozenStatus","lineFrozenStatus"].includes(field)) return labels[row[field]];
  if (field==="status") return documentLifecycleStatusLabel(row.status);
  return displayField(field,row[field] ?? "—");
}
onMounted(search);
</script>

<template>
  <StandardListPage class="query-page tracking" title="采购订单执行跟踪" data-testid="list-page-purchase-order-tracking"
    :detail="false" :switchable="false" :left-tree="false" :busy="busy" :page="page" :pages="Math.max(1,Math.ceil(total/pageSize))"
    :pagination="{ total, size:pageSize, sizes:[1,10,20,50,100], prefix:'tracking' }"
    @page="index => run(()=>load(index))" @page-size="size => run(()=>load(1,query,size))">
    <template #filters>
      <form class="query-tools" @submit.prevent="search">
        <input v-for="[key,title] in shownTextFields" :key v-model.trim="filters[key]" :class="{ 'material-search':key === 'material' }" :placeholder="title" :aria-label="title">
        <select v-for="[key,items] in shownChoices" :key v-model="filters[key]" :aria-label="items[0]">
          <option :value="undefined">{{ items[0] }}</option>
          <option v-for="value in items.slice(1)" :key="value" :value>{{ labels[value] || value }}</option>
        </select>
        <template v-if="expanded">
          <label v-for="(title,key) in dates" :key>{{ title }} <BillDate v-model="filters[key]" /></label>
        </template>
        <AppButton size="compact" type="submit" variant="primary" :loading="busy">查询</AppButton>
        <AppButton size="compact" :aria-expanded="expanded" @click="expanded=!expanded">{{ expanded ? "收起" : "展开" }}筛选{{ applied ? ' ('+applied+')' : '' }}</AppButton>
        <AppButton size="compact" :disabled="busy" @click="clear();search()">重置</AppButton>
        <AppButton size="compact" :disabled="busy" title="按已查询条件读取全部最新数据，有变动请刷新核对" @click="download">导出全部 CSV</AppButton>
      </form>
    </template>
    <FeedbackToast :message="message" />
    <form v-if="selected" class="query-tools reason" @submit.prevent="changeLine(selected)">
      {{ selected.billNo }} 第 {{ selected.lineNo }} 行
      <input v-model="reason" placeholder="操作原因" required>
      <AppButton variant="secondary" type="button" @click="selected=undefined">取消</AppButton>
      <AppButton type="submit" :variant="selected.lineCloseStatus === 'CLOSED' ? 'secondary' : 'danger'" :disabled="busy || !reason.trim()" :title="busy?'正在处理，请稍候':!reason.trim()?'请填写操作原因':''">确认{{ selected.lineCloseStatus==='CLOSED'?'重开':'关闭' }}</AppButton>
    </form>
    <TableCore :loading="busy" ref="grid" fill-last test-id="tracking-grid" table-label="采购订单执行跟踪" :legacy-hidden-key="columnsKey"
      :columns="tableColumns" :rows="rows" :row-key="row => row.orderLineId" :cell-title="(row,column) => cell(row,column.key)"
      filter-scope="本页（合计与导出不变）">
      <template #header-extra="{ column }">
        <SortButton v-if="column.key !== 'actions'" :disabled="busy" :title="column.title"
          :field="column.key" :sort="query" @sort="sort(column.key)" />
      </template>
      <template #cell="{ row:r, column:c }">
        <span v-if="c.key === 'actions'" class="line-actions">
          <AppButton size="xs" variant="link" v-if="session.hasPermission('purchase.in.create')" :disabled="!!receiveReason(r)"
            :title="receiveReason(r)" @click="receive(r)">收货</AppButton>
          <AppButton size="xs" variant="link" v-if="session.hasPermission('purchase.order.audit') && r.documentStatus==='AUDITED' && !r.sourcePlanNo"
            :disabled="!!lineReason(r)" :title="lineReason(r)"
            @click="selected=r;reason=''">{{ r.lineCloseStatus==='CLOSED'?'行重开':'行关闭' }}</AppButton>
        </span>
        <AppButton size="xs" variant="link" v-else-if="c.key==='billNo'" @click="emit('order',r)">{{ r.billNo }}</AppButton>
        <AppButton size="xs" variant="link" v-else-if="c.key==='sourceBillNo' && r.sourceBillNo" @click="emit('requisition',r.sourceBillNo)">{{ r.sourceBillNo }}</AppButton>
        <AppButton size="xs" variant="link" v-else-if="c.key==='sourcePlanNo' && r.sourcePlanNo" @click="history=r.sourcePlanNo">{{ r.sourcePlanNo }}</AppButton>
        <StatusBadge v-else-if="c.key==='status'" domain="order" appearance="text" :status="documentLifecycleStatusLabel(r.status)" />
        <StatusBadge v-else-if="['closeStatus','lineCloseStatus','frozenStatus','lineFrozenStatus'].includes(c.key)" domain="order" appearance="text" :status="cell(r,c.key)" />
        <span v-else :class="{warning: (['overReceivedQty','pendingReviewQty'].includes(c.key) && Number(r[c.key])>0) || ['CLOSED','FROZEN'].includes(r[c.key])}">{{ cell(r,c.key) }}</span>
      </template>
      <template #overlay>
        <AppEmpty variant="table" v-if="!rows.length" class="query-empty">暂无匹配订单行</AppEmpty>
      </template>
    </TableCore>
    <div v-if="totals.length" class="tracking-totals" role="region" aria-label="全量分组合计" tabindex="0">
      <div v-for="(group,i) in totals" :key="i">
        <b>{{ group.billNo }} {{ group.currency || group.unit }}</b>
        <template v-for="c in footer" :key="c.field">
          <span v-if="!['billNo','currency','unit'].includes(c.field) && (group[c.field]!=null || (group.billNo!=='单位合计' && ['baseNetAmount','baseAmount'].includes(c.field)))">{{ c.title }} {{ displayField(c.field,group[c.field] ?? '—') }}</span>
        </template>
      </div>
    </div>
    <PurchasePlanForm v-if="history" :key="history" :bill-no="history" @close="history=''" />
  </StandardListPage>
</template>

<style scoped>
.tracking .query-tools select { width: 99px; }
.tracking .query-tools input.material-search { width: 158px; }
.reason { padding: 4px 10px; }
.line-actions { display: flex; justify-content: center; gap: 8px; }
.warning { color: #984700; font-weight: 600; }
.tracking-totals { max-height: 94px; overflow: auto; background: var(--uc-total); padding: 3px 10px; line-height: 22px; }
.tracking-totals span { margin-left: 14px; display: inline-block; font-variant-numeric: tabular-nums; }
@container (max-width: 960px) {
  .tracking .query-tools input { width: 100px; }
}
</style>
