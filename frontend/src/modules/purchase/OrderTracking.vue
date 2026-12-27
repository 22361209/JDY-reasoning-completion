<script setup lang="ts">
import FeedbackToast from "../../components/FeedbackToast.vue";
import BillDate from "../../components/BillDate.vue";
import { documentLifecycleStatusLabel } from "../../app/documentLifecyclePolicy";
import { computed, onBeforeUnmount, onMounted, reactive, ref } from "vue";
import { overReceiptLabel } from "../../shared/ui-constitution/numberFormat";
import TableCoreFrame from "../../components/table/TableCoreFrame.vue";
import ColumnSettingsDialog from "../../components/table/ColumnSettingsDialog.vue";
import { preferenceKey, readMode, trackingFieldVisible } from "../../app/displayMode";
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
const columnTitles:Record<string,string>={productCode:"物料编码",productName:"物料名称",partnerMaterialCode:"供应商料号",partnerMaterialName:"供应商品名"};
function defaults() {
  return props.columns.filter(c => !summaryFields.has(c.field)).map(c=>({...c,title:columnTitles[c.field] || c.title,visible:trackingFieldVisible(c.field,"OWN")}));
}
const current=ref(defaults());
try {
  const hidden=JSON.parse(localStorage.getItem(columnsKey) || "null");
  if(Array.isArray(hidden) && !(hidden.includes("productCode") && hidden.includes("partnerMaterialCode"))) {
    current.value=current.value.map(c=>({...c,visible:!hidden.includes(c.field)}));
  }
} catch { /* storage unavailable */ }
const draft=ref(defaults());
const settings=ref(false);
const visible=computed(()=>current.value.filter(c=>c.visible));
function configure(){
  draft.value=current.value.map(c=>({...c}));
  settings.value=true;
}
const details = visible;
const footer = computed(() => [...visible.value, ...props.columns.filter(c => summaryFields.has(c.field))]);
function reset() {
  current.value = defaults();
  settings.value = false;
  try { localStorage.removeItem(columnsKey); } catch { /* session only */ }
}
const expanded = ref(false), applied = ref(0);
const basic = new Set(["supplier","material","billNo","status"]);
const textFields = {supplier:"供应商",material:"物料或供应商料号",billNo:"订单号",sourceBillNo:"请购号",warehouse:"仓库",currency:"币种"};
const dates = {billDateFrom:"下单从",billDateTo:"至",planDeliveryDateFrom:"交期从",planDeliveryDateTo:"至"};
const labels:Row = {OPEN:"开放",CLOSED:"关闭",NORMAL:"正常",FROZEN:"冻结"};
const choices = {
  status:["执行态","作废","草稿","订单关闭","行关闭","冻结","异常","未收","部分收","已收齐"],
  overdue:["逾期","是","否"], closeStatus:["订单关闭","OPEN","CLOSED"], lineCloseStatus:["行关闭","OPEN","CLOSED"],
  frozenStatus:["订单冻结","NORMAL","FROZEN"],lineFrozenStatus:["行冻结","NORMAL","FROZEN"]
};
const filters = reactive<Row>({});
const rows = ref<Row[]>([]), totals = ref<Row[]>([]);
const page = ref(1), total = ref(0), pageSize = ref(20);
const busy = ref(false), message = ref(""), history = ref("");
const reason = ref(""), selected = ref<Row>();
const controller = new AbortController();
const path = "/api/lists/purchase-order-tracking";
let query = {columnFilters:"{}",sortField:"billNo",sortOrder:"asc"};
function remember() {
  current.value=draft.value;
  settings.value=false;
  try { localStorage.setItem(columnsKey,JSON.stringify(current.value.filter(c=>!c.visible).map(c=>c.field))); } catch { /* private browsing */ }
}
function clear() {
  applied.value=0;
  rows.value=[]; totals.value=[]; total.value=0; history.value=""; selected.value=undefined; reason.value="";
  query={columnFilters:"{}",sortField:"billNo",sortOrder:"asc"}; page.value=1;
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
async function load(index:number,next=query) {
  selected.value=undefined; reason.value="";
  const result=await request(path+"?"+new URLSearchParams({...next,page:String(index),pageSize:String(pageSize.value)}));
  const data=await result.json();
  if (controller.signal.aborted) return;
  rows.value=data.rows; totals.value=data.totals; total.value=data.total; page.value=index; query=next;
  applied.value=Object.entries(JSON.parse(next.columnFilters)).filter(([key,value])=>!basic.has(key) && value).length;
}
function search() {
  if (filters.currency) filters.currency=filters.currency.toUpperCase();
  return run(()=>load(1,{...query,columnFilters:JSON.stringify(filters)})); }
function sort(field:string) {
  return run(()=>load(1,{...query,sortField:field,sortOrder:query.sortField===field && query.sortOrder==="asc"?"desc":"asc"}));
}
function download() {
  return run(async()=>{
    const result=await request(path+"/export.csv?"+new URLSearchParams({...query,displayMode:outputMode()}));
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
  return row[field] ?? "—";
}
onMounted(search);
</script>

<template>
  <section class="tracking" data-testid="list-page-purchase-order-tracking">
    <header><h2>采购订单执行跟踪</h2>
      <button :disabled="busy" :title="busy?'正在处理，请稍候':'导出按已查询条件读取最新数据，有变动请刷新核对。'" @click="download">导出全部 CSV</button>
    </header>
    <form @submit.prevent="search">
      <input v-for="(title,key) in textFields" :key v-show="expanded || basic.has(key)" v-model.trim="filters[key]" :placeholder="title" :aria-label="title">
      <select v-for="(items,key) in choices" :key v-show="expanded || key === 'status'" v-model="filters[key]" :aria-label="items[0]">
        <option :value="undefined">{{ items[0] }}</option>
        <option v-for="value in items.slice(1)" :key="value" :value>{{ labels[value] || value }}</option>
      </select>
      <label v-for="(title,key) in dates" :key v-show="expanded">{{ title }} <BillDate v-model="filters[key]" /></label>
      <button class="uc-btn" data-kind="primary" :disabled="busy" :title="busy?'正在处理，请稍候':''">查询</button>
      <button type="button" :disabled="busy" :title="busy?'正在处理，请稍候':''" @click="clear();search()">重置</button>
      <button type="button" :aria-expanded="expanded" @click="expanded=!expanded">{{ expanded ? "收起" : "展开" }}更多筛选（已生效 {{ applied }}）</button>
    </form>
    <FeedbackToast :message="message" />
    <form v-if="selected" @submit.prevent="changeLine(selected)">
      {{ selected.billNo }} 第 {{ selected.lineNo }} 行
      <input v-model="reason" placeholder="操作原因" required>
      <button type="button" @click="selected=undefined">取消</button>
      <button :class="{ 'danger-action': selected.lineCloseStatus !== 'CLOSED' }" :disabled="busy || !reason.trim()" :title="busy?'正在处理，请稍候':!reason.trim()?'请填写操作原因':''">确认{{ selected.lineCloseStatus==='CLOSED'?'重开':'关闭' }}</button>
    </form>
    <TableCoreFrame class="tracking-frame" :settings="configure">
    <div class="grid table-core-inner">
      <table><thead><tr><th>操作</th><th v-for="c in details" :key="c.field" @click="sort(c.field)">{{ c.title }}</th></tr></thead>
        <tbody><tr v-for="r in rows" :key="r.orderLineId">
          <td>
            <button v-if="session.hasPermission('purchase.in.create')" :disabled="!!receiveReason(r)"
              :title="receiveReason(r)" @click="receive(r)">收货</button>
            <button v-if="session.hasPermission('purchase.order.audit') && r.documentStatus==='AUDITED' && !r.sourcePlanNo"
              :disabled="!!lineReason(r)" :title="lineReason(r)"
              @click="selected=r;reason=''">{{ r.lineCloseStatus==='CLOSED'?'行重开':'行关闭' }}</button>
          </td>
          <td v-for="c in details" :key="c.field">
            <button v-if="c.field==='billNo'" @click="emit('order',r)">{{ r.billNo }}</button>
            <button v-else-if="c.field==='sourceBillNo' && r.sourceBillNo" @click="emit('requisition',r.sourceBillNo)">{{ r.sourceBillNo }}</button>
            <button v-else-if="c.field==='sourcePlanNo' && r.sourcePlanNo" @click="history=r.sourcePlanNo">{{ r.sourcePlanNo }}</button>
            <span v-else-if="c.field==='status'" class="status-pill"
              :class="{audited: documentLifecycleStatusLabel(r.status)==='已审核', draft: documentLifecycleStatusLabel(r.status)==='草稿'}">{{ documentLifecycleStatusLabel(r.status) }}</span>
            <mark class="excess" v-else-if="c.field==='overReceivedQty' && Number(r.overReceivedQty)>0">{{ cell(r,c.field) }}</mark>
            <mark v-else-if="(c.field==='pendingReviewQty' && Number(r.pendingReviewQty)>0) || ['CLOSED','FROZEN'].includes(r[c.field])">{{ cell(r,c.field) }}</mark>
            <template v-else>{{ cell(r,c.field) }}</template>
          </td>
        </tr></tbody>
      </table>
      <p v-if="!rows.length">{{ busy?'查询中…':'暂无匹配订单行' }}</p>
    </div>
    </TableCoreFrame>
    <ColumnSettingsDialog :open="settings" :columns="draft" :allow-fixed="false" title="列设置"
      dialog-test-id="tracking-settings" ok-test-id="tracking-confirm" @cancel="settings=false" @confirm="remember" @reset="reset" />
    <footer>
      <div v-for="(group,i) in totals" :key="i">
        <b>{{ group.billNo }} {{ group.currency || group.unit }}</b>
        <template v-for="c in footer" :key="c.field">
          <span v-if="!['billNo','currency','unit'].includes(c.field) && (group[c.field]!=null || (group.billNo!=='单位合计' && ['baseNetAmount','baseAmount'].includes(c.field)))">{{ c.title }} {{ group[c.field] ?? '' }}</span>
        </template>
      </div>
    </footer>
    <header>共 {{ total }} 行
      <select v-model.number="pageSize" :disabled="busy" :title="busy?'正在处理，请稍候':''" @change="search"><option v-for="n in [1,10,20,50,100]" :key="n" :value="n">{{ n }} 行/页</option></select>
      <button :disabled="busy || page<=1" :title="busy?'正在处理，请稍候':page<=1?'已是第一页':''" @click="run(()=>load(page-1))">上一页</button>{{ page }}
      <button :disabled="busy || page*pageSize>=total" :title="busy?'正在处理，请稍候':page*pageSize>=total?'已是最后一页':''" @click="run(()=>load(page+1))">下一页</button>
    </header>
    <PurchasePlanForm v-if="history" :key="history" :bill-no="history" @close="history=''" />
  </section>
</template>

<style scoped>
.tracking{display:flex;flex-direction:column;gap:12px;height:100%;min-height:0;min-width:0;overflow:auto;padding:14px;background:white;font-size:13px}
header,form{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
h2{font-size:18px;margin:0 12px 0 0}
input,select,button{border:1px solid #cdd8e3;border-radius:4px;padding:5px 8px;background:white;color:inherit}
input{width:136px}
button,th{cursor:pointer;color:#1168a6}
button.danger-action{color:#b42318}
button:disabled{opacity:1;cursor:not-allowed;color:#49576a;background:#edf1f5}
.tracking-frame{flex:1;min-height:190px}
.grid{overflow:auto;scroll-padding-left:160px;flex:1;min-height:140px}
table{width:max-content;min-width:100%;table-layout:auto;border-collapse:separate;border-spacing:0;white-space:nowrap}
td,th{height:auto;padding:7px 10px;border-bottom:1px solid #e2e8ef;text-align:left;background:white}
th{position:sticky;top:0;background:#edf5fc;z-index:1}
td:first-child,th:first-child{position:sticky;left:0;box-shadow:2px 0 3px #20304010}
th:first-child{z-index:2}
footer{max-height:126px;overflow:auto;background:#f4f8fc;padding:8px;line-height:24px}
footer span{margin-left:14px;display:inline-block}
strong{color:#ae3411}
mark{background:#ffedd3;padding:3px}
mark.excess { background:#fff0d7; color:#843900; padding:2px 7px; font-weight:700; border-radius:4px; }
</style>
