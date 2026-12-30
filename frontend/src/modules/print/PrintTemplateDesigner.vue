<template>
  <div class="pt-designer" :class="{collapsed}">
    <div v-show="!collapsed" id="pt-settings-panel" class="pt-sidebar erp-settings-fields">
      <div v-if="form.isBuiltin" class="pt-bar erp-settings-toolbar">预置模板只读
        <button type="button" :disabled="busy" @click="emit('copy')">复制为可编辑副本</button>
      </div>
      <details class="erp-settings-section" open><summary>模板信息</summary><slot name="metadata" /></details>
    <fieldset v-if="layout" :disabled="busy || form.isBuiltin || !form.editLayout" @input="edited" @change="edited"
      @input.capture="guardEdit" @change.capture="guardEdit" @click.capture="guardEdit">
      <div v-if="editable()" class="pt-row"><button @click="upgrade">升级为 V2 毫米版式</button></div>
      <details class="erp-settings-section" open>
        <summary>纸张与编码 · 版心 {{ formatDecimal(box?.innerWidth, "quantity", 2) }} × {{ formatDecimal(box?.innerHeight, "quantity", 2) }} mm</summary>
        <div class="pt-grid">
          <label>纸张<select v-model="layout.page.size" data-testid="print-template-paper-size"><option>A4</option><option>A5</option></select></label>
          <label>方向<select v-model="layout.page.orientation" data-testid="print-template-orientation"><option value="PORTRAIT">纵向</option><option value="LANDSCAPE">横向</option></select></label>
          <label>联次<input type="number" min="1" max="5" v-model.number="layout.page.copies" data-testid="print-template-copies" /></label>
          <label>编码<select v-model="layout.codeMode" @change="switchMode" :disabled="!trade"><option v-for="(label,key) in printModes(form.documentType)" :key="key" :value="key">{{ label }}</option></select></label>
          <label v-for="(label,i) in ['上','右','下','左']" :key="label">{{ label }}边距 mm<input v-model.number="layout.page.marginMm[i]" type="number" min="0" max="50" step="0.01" /></label>
        </div>
      </details>
      <details class="erp-settings-section">
        <summary>抬头与页眉</summary>
        <label>公司名称<input v-model="layout.header.companyName" maxlength="200" placeholder="留空时按当前账套真实名称打印" /></label>
        <label>标题覆写<input v-model="layout.header.titleOverride" maxlength="120" /></label>
        <label>页眉备注<textarea v-model="layout.header.headerNote" maxlength="240" /></label>
        <label><input v-model="layout.header.showPrintTime" type="checkbox" />打印时间</label>
        <div v-for="(f,i) in layout.header.fields" :key="f.key" class="pt-row" v-bind="drop(layout.header.fields,i)">
          <button v-bind="handle(layout.header.fields,i)">⋮⋮</button>
          <input v-model="f.visible" type="checkbox" /><input v-model="f.label" maxlength="40" :aria-label="'表头名称 · '+f.label" />
        </div>
      </details>
      <details class="erp-settings-section" open>
        <summary>明细列 · 可见合计 {{ formatDecimal(total, "rate", 2) }}%</summary>
        <div class="pt-row">
          <label><input v-model="layout.table.repeatHead" type="checkbox" />重复表头</label>
          <button @click="balance">按比例配平至 100%</button>
        </div>
        <progress :value="total" max="100"></progress>
        <div v-for="(c,i) in layout.table.columns" :key="c.key" class="pt-row pt-column" v-bind="drop(layout.table.columns,i)">
          <button v-bind="handle(layout.table.columns,i)">⋮⋮</button>
          <input v-model="c.visible" type="checkbox" :aria-label="'显示'+c.label" />
          <input v-model="c.label" maxlength="40" :aria-label="'明细列名称 · '+c.label" />
          <select v-model="c.align" aria-label="明细对齐"><option value="left">左</option><option value="center">中</option><option value="right">右</option></select>
          <input type="number" v-model.number="c.widthPct" step="0.01" max="80" min="0" aria-label="列宽百分比" />%
        </div>
      </details>
      <details class="erp-settings-section">
        <summary>汇总、签章与页脚</summary>
        <label><input type="checkbox" v-model="layout.summary.visible" />总合计</label>
        <small>每页小计 请复制后升级为 V2 毫米版式设置。</small>
        <div v-for="f in layout.summary.fields" :key="f.key" class="pt-row">
          <input type="checkbox" v-model="f.visible" /><input v-model="f.label" maxlength="40" />
        </div>
        <label><input type="checkbox" v-model="layout.signatures.visible" />签字栏</label>
        <label><input type="checkbox" v-model="layout.signatures.showSeal" />印章框</label>
        <div v-for="(slot,i) in layout.signatures.slots" :key="slot.key" class="pt-row" v-bind="drop(layout.signatures.slots,i)">
          <button v-bind="handle(layout.signatures.slots,i)">⋮⋮</button>
          <input type="checkbox" v-model="slot.visible" /><input v-model="slot.label" maxlength="24" />
        </div>
        <button v-if="missingSignatures.length" @click="addSignatures">补齐缺少的签字项</button>
        <label>页脚备注<textarea v-model="layout.footer.footerNote" maxlength="240" /></label>
        <label><input type="checkbox" v-model="layout.footer.showPageNumber" />显示页码</label>
      </details>
    </fieldset>
    <PrintLayoutEditor v-else-if="v2" :layout="v2" :busy="!editable()" :trade="trade" @edit="edited" />
    <AppLoading v-else label="正在加载版式" />
    </div>
    <section class="pt-view">
      <div class="pt-bar erp-settings-toolbar">
        <AppButton variant="secondary" aria-controls="pt-settings-panel" :aria-expanded="!collapsed" @click="collapsed=!collapsed">{{ collapsed?'展开配置':'收起配置' }}</AppButton>
        <input v-model.trim="bill" placeholder="输入单号用真实单据预演" :disabled="!canRead" />
        <AppButton variant="secondary" @click="load(bill)" :disabled="!current || !canRead || !bill" :disabled-reason="!canRead ? readReason || '请先选择支持预演的单据类型' : '请先选择模板并输入单号'">真实预演</AppButton>
        <AppButton variant="secondary" :disabled="!current" @click="bill=''; load('')">脱敏样例</AppButton>
        <select v-model="zoom" aria-label="缩放"><option :value="0">适应宽度</option><option :value=".75">75%</option><option :value="1">100%</option><option :value="1.25">125%</option></select>
        <AppButton variant="secondary" v-if="real && data && form.enabled" @click="large=true">大图预览已发布版</AppButton>
        <span v-if="v2">毫米标尺 · <StatusBadge :status="dirty || form.hasDraft ? 'doc.DRAFT' : 'print.PUBLISHED'" /></span>
      </div>
      <p v-if="!canRead">无单据读权，仅可使用脱敏样例。</p>
      <FeedbackToast :message="error || validation" persistent />
      <DocumentPrintPreviewDialog v-if="large && data && real" :type="form.documentType" :bill-no="data.header.billNo" :initial-code="form.templateCode" @close="large=false" />
      <PrintMillimeterRenderer v-if="data && v2 && view" :layout="view" :data="data" :zoom="zoom" :design="editable()" @resize="resize" data-testid="print-template-preview" />
      <PrintRenderer v-if="preview && layout && (!validation || validation===widthWarning)" :allow-unbalanced-widths="true" :layout="preview.layout" :data="preview" :zoom="zoom"
        :stage-badge="form.isBuiltin?'builtin':dirty || form.hasDraft?'draft':'published'" data-testid="print-template-preview" />
    </section>
    <SettingsDialog v-if="history" class="pt-overlay" size="full" label="修订历史" @close="closeHistory">
      <div class="pt-bar erp-settings-toolbar"><strong>修订历史 · 只读</strong></div>
      <div class="pt-bar erp-settings-toolbar">
        <AppButton variant="secondary" v-for="r in history" :key="r.revisionNo" @click="compare(r.revisionNo)">
          V{{ r.revisionNo }} · {{ r.publishedBy }} · {{ formatDateTime(r.publishedAt!) }} {{ r.changeSummary }}
        </AppButton>
        <AppLoading v-if="historyLoading" label="正在加载修订" />
        <span v-else-if="!history.length && !historyError">尚无发布修订</span>
      </div>
      <p v-if="!data">预演数据不可用，请关闭历史并切回脱敏样例。</p>
      <FeedbackToast :message="historyError" persistent />
      <PrintMillimeterRenderer v-if="historical?.schemaVersion===2 && data" :layout="historical" :data="data" :zoom=".75" />
      <PrintRenderer v-else-if="historical?.schemaVersion===1 && data" :layout="historical" :data="{...data,displayMode:historical.codeMode}" :zoom=".75" />
    </SettingsDialog>
  </div>
</template>

<script setup lang="ts">
import StatusBadge from "../../components/ui/StatusBadge.vue"
import AppLoading from "../../components/ui/AppLoading.vue"
import { formatDateTime } from "../../shared/ui-constitution/dateFormat"
import { formatDecimal } from "../../shared/ui-constitution/numberFormat"
import { readWithin } from "../../services/readWithin";
import FeedbackToast from "../../components/FeedbackToast.vue";
import SettingsDialog from "../../components/SettingsDialog.vue";
import { computed, ref, watch, onBeforeUnmount } from "vue";
import { useSessionStore } from "../../stores/session";
import { printModes } from "../../app/displayMode";
import { getPrintSampleData, getDocumentPrintData, printRevisions, type PrintCapability, type PrintData, type PrintRevision, type PrintTemplateConfig } from "../../services/documentApi";
import { widthWarning, paperBox, normalizeColumnWidths, validateDraftLayoutLocally } from "./printPagination";
import {upgradeV1LayoutToV2,type PrintLayout} from "./printLayout";
import PrintMillimeterRenderer from "./PrintMillimeterRenderer.vue";
import PrintLayoutEditor from "./PrintLayoutEditor.vue";
import DocumentPrintPreviewDialog from "./DocumentPrintPreviewDialog.vue";
import {usePrintReorder} from "./usePrintReorder";
import PrintRenderer from "./PrintRenderer.vue";
import "./printControls.css";

const session = useSessionStore();
const props = defineProps<{form:PrintTemplateConfig; capability?:PrintCapability; busy:boolean; dirty:boolean; canRead:boolean; readReason?:string; trade:boolean}>();
const emit = defineEmits<{edit:[];copy:[]}>();
const editable = () => !props.busy && !props.form.isBuiltin && !!props.form.editLayout;
function guardEdit(event:Event) {
  if (!editable() && (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement ||
      event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLButtonElement)) {
    event.preventDefault();
    event.stopPropagation();
  }
}
function edited() {
  if (!editable()) return;
  emit("edit");
}
const collapsed = ref(false);
const bill = ref("");
const zoom = ref(0);
const data = ref<PrintData>();
const error = ref("");
const current = computed(() => props.form.editLayout ?? data.value?.layout);
const layout = computed(() => current.value?.schemaVersion===1 ? current.value : undefined);
const signatureLabels = { maker:"制单", auditor:"审核", finance:"财务", warehouse:"仓管", receiver:"签收" };
const missingSignatures = computed(() => (Object.keys(signatureLabels) as (keyof typeof signatureLabels)[])
  .filter(key => !layout.value?.signatures.slots.some(slot => slot.key === key)));
function addSignatures() {
  if (!editable() || !layout.value) return;
  for (const key of missingSignatures.value)
    layout.value.signatures.slots.push({ key, label: signatureLabels[key], visible: false });
  edited();
}
const box = computed(() => layout.value && paperBox(layout.value.page));
const validation = computed(() => layout.value && validateDraftLayoutLocally(layout.value,props.capability));
const total = computed(() => layout.value?.table.columns.reduce((s,c) => s+(c.visible ? Number(c.widthPct) : 0),0) ?? 0);
const preview = computed(() => {
  if (!data.value || !layout.value) return;
  const l = layout.value;
  const header = {...l.header,companyName:l.header.companyName || (real.value ? session.tenantName.value : "")};
  return {...data.value,layout:{...l,header},displayMode:l.codeMode};
});
const {handle,drop}=usePrintReorder(editable,edited);
const large=ref(false);
const v2=computed(()=>current.value?.schemaVersion===2?current.value:undefined);
const view=computed(()=>v2.value && ({...v2.value,header:{...v2.value.header,
  companyName:v2.value.header.companyName || (real.value?session.tenantName.value:"")}}));
function resize(key:string,width:number) {
  const column=v2.value?.table.columns.find(c=>c.key===key);
  if(column && editable()) {column.widthMm=width;edited();}
}
function upgrade() {
  if(!editable() || !layout.value) return;
  try {
    props.form.editLayout=upgradeV1LayoutToV2(layout.value,props.form.documentType);
    error.value="";
    edited();
  } catch(e) {error.value=(e as Error).message;}
}
function switchMode() {
  if (!editable()) return;
  const {codeMode,table} = layout.value!;
  for (const c of table.columns) {
    if (c.key.startsWith("partner")) c.visible = codeMode!=="OWN";
    if (c.key.startsWith("own")) c.visible = codeMode!=="PARTNER";
    if (c.visible && !c.widthPct) c.widthPct = 5;
  }
  balance();
}
function balance() {
  if (!editable()) return;
  const table = layout.value!.table;
  if (table.columns.filter(c=>c.visible).length<2) return;
  table.columns = normalizeColumnWidths(table.columns);
  edited();
}
const real = ref(false);
let request: AbortController | undefined;
async function load(no:string) {
  large.value=false;
  request?.abort();
  request = new AbortController();
  const {signal} = request;
  data.value = undefined;
  error.value = "";
  const {documentType:type,templateCode,hasDraft} = props.form;
  const stage = hasDraft ? "draft" : "published";
  const displayMode = props.trade ? "BOTH" : "OWN";
  const result = no && props.canRead
    ? await getDocumentPrintData(type,no,displayMode,signal,{templateCode,stage})
    : await getPrintSampleData(type,{templateCode,stage,displayMode},signal);
  if (signal.aborted) return;
  real.value = !!no && props.canRead;
  if (result.ok && result.data?.layout) data.value = result.data;
  else error.value = result.message || "无法加载预演，请检查权限或单号。";
}
const historyLoading = ref(false);
const history = ref<PrintRevision[]>();
const historical = ref<PrintLayout>();
const historyError = ref("");
let revisionRequest:AbortController | undefined;
function closeHistory() {
  revisionRequest?.abort();
  revisionRequest = undefined;
  historyLoading.value = false;
  history.value = historical.value = undefined;
  historyError.value = "";
}
async function compare(no?:number) {
  revisionRequest?.abort();
  revisionRequest = new AbortController();
  const {signal} = revisionRequest;
  historical.value = undefined;
  historyError.value = "";
  historyLoading.value = true;
  try {
    const result = await readWithin(readSignal =>
      printRevisions(props.form.documentType, props.form.templateCode, no, readSignal), signal);
    if (signal.aborted) return;
    if (!result.ok) historyError.value = result.message;
    else if (no) historical.value = result.data?.find(r => r.revisionNo === no)?.layout;
    else history.value = result.data?.filter(r => r.status === "PUBLISHED");
  } catch (error) {
    if (!signal.aborted) historyError.value = error instanceof Error ? error.message : "修订历史读取失败";
  } finally {
    if (revisionRequest?.signal === signal) historyLoading.value = false;
  }
}
watch(() => [props.form.documentType, props.form.templateCode], closeHistory, {flush:"sync"});
defineExpose({openHistory: () => { history.value=[]; void compare(); }});
watch(() => props.canRead, () => { large.value=false; bill.value=""; closeHistory(); void load(""); }, {immediate:true,flush:"sync"});
onBeforeUnmount(() => { request?.abort(); closeHistory(); });
</script>
