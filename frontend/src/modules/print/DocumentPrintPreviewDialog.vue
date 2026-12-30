<template>
  <SettingsDialog size="full" class="pt-overlay" :class="{clean}" label="单据打印预览" :busy="printing" @close="close">
      <AppButton variant="secondary" class="pt-exit" v-if="clean" @click="clean=false">退出全屏</AppButton>
      <div v-show="!clean" class="pt-bar erp-settings-toolbar">
        <strong>打印预览 · {{ billNo }}</strong>
        <select v-model="code" aria-label="打印模板" :disabled="printing || downloading" @change="load(null)">
          <option v-for="row in templates" :key="row.templateCode" :value="row.templateCode">
            {{ row.isBuiltin ? "系统内置" : row.templateName }}{{ row.effective ? " · 当前默认" : "" }}
          </option>
        </select>
        <template v-if="openSettings && session.hasPermission(PERMISSIONS.SYSTEM_PRINT_TEMPLATE_MANAGE) && !initialCode">
          <AppButton variant="secondary" type="button" :disabled="!data || printing || downloading" @click="manage(true)">
            {{ currentTemplate?.isBuiltin ? '查看预置模板' : '修改模板' }}
          </AppButton>
          <AppButton variant="secondary" type="button" :disabled="!data || printing || downloading" @click="manage(false)">模板管理</AppButton>
        </template>
        <label>每张打印分录数
          <input type="number" v-model.number="rowsPerSheet" min="0" max="50" step="1" style="width:66px"
            :disabled="printing || !data" title="0 自动分页，1 至 50 仅本次生效" :aria-invalid="!validRows">
        </label>
        <select v-if="trade" v-model="mode" aria-label="编码口径" :disabled="printing || downloading" @change="load(mode)">
          <option v-for="(label,key) in printModes(type)" :key="key" :value="key">{{ label }}</option>
        </select>
        <select v-model="zoom" aria-label="缩放"><option :value="0">适应宽度</option><option :value=".75">75%</option><option :value="1">100%</option><option :value="1.25">125%</option></select>
        <AppButton variant="secondary" @click="clean=true">全屏白底</AppButton>
        <template v-if="layout?.page.copyMode==='PLAIN_MULTI'">
          <AppButton variant="secondary" :disabled="printing" @click="selected=layout.page.copyLabels.map((_,i)=>i)">全选连打</AppButton>
          <label class="pt-chip" v-for="(label,i) in layout.page.copyLabels" :key="i"><input type="checkbox" v-model="selected" :value="i" :disabled="printing" />{{ label }}</label>
        </template>
        <span v-else-if="layout">针式复写 · 仅打印 1 份</span>
        <div class="pt-preview-actions">
          <AppButton variant="secondary" :disabled="printing" @click="close">关闭</AppButton>
          <AppButton variant="secondary" v-if="data?.layout.schemaVersion===1" :disabled="printing || downloading" @click="pdf">下载传统 PDF</AppButton>
          <AppButton variant="secondary" type="button" :disabled="!validRows || !active?.model || printing || downloading" @click="print">确定并打印</AppButton>
        </div>
      </div>
      <FeedbackToast :message="!validRows ? '请输入 0 至 50 的整数' : error" persistent />
      <FeedbackToast v-if="missing" :message="'部分物料的'+partnerLabels(type).code+'未维护，请核对后打印。'" persistent />
      <PrintMillimeterRenderer v-if="data && layout" ref="modern" :layout="layout" :data="data" :zoom="zoom" :selected="selected" />
      <PrintRenderer v-else-if="data?.layout.schemaVersion===1" ref="renderer" :max-rows="validRows ? rowsPerSheet : 0" :layout="data.layout" :data="data" :zoom="zoom" />
  </SettingsDialog>
</template>

<script setup lang="ts">
import { runOutputTransfer, formatOutputFilename, refreshOutputPermissions } from "../../services/outputPipeline.ts"
import { useOutputTask } from "../../composables/useOutputTask.ts"
import { PERMISSIONS } from "../../shared/standards/permissions/permissionCatalog.generated.ts"
import FeedbackToast from "../../components/FeedbackToast.vue";
import SettingsDialog from "../../components/SettingsDialog.vue";
import { ref, computed, inject, watch, onBeforeUnmount, onDeactivated } from "vue";
import { useSessionStore } from "../../stores/session";
import { getPrintCapabilities, getDocumentPrintData, fetchPrintTemplates, type PrintData, type PrintTemplateConfig } from "../../services/documentApi";
import { printModes, partnerLabels, type DisplayMode } from "../../app/displayMode";
import {modeColumns,widths} from "./printMillimeters";
import PrintMillimeterRenderer from "./PrintMillimeterRenderer.vue";
import PrintRenderer from "./PrintRenderer.vue";
import { clientUuid } from "../../services/clientUuid";
import { printSheets } from "./printBridge";
import "./printControls.css";

const props = defineProps<{type:string;billNo:string;version?:string;initialMode?:DisplayMode;initialCode?:string}>();
const emit = defineEmits<{close:[];printed:[count:number]}>();
const session = useSessionStore();
const templates = ref<PrintTemplateConfig[]>([]);
const code = ref(props.initialCode||"");
const trade = ref(false);
const mode = ref<DisplayMode>("OWN");
const zoom = ref(0);
const error = ref("");
const data = ref<PrintData>();
const renderer = ref<InstanceType<typeof PrintRenderer>>();
const modern=ref<InstanceType<typeof PrintMillimeterRenderer>>();
const active=computed(()=>modern.value??renderer.value);
const clean=ref(false);
const selected=ref<number[]>([]);
const rowsPerSheet = ref(0);
let loadedTemplate = "";
const validRows = computed(() => Number.isInteger(rowsPerSheet.value) && rowsPerSheet.value >= 0 && rowsPerSheet.value <= 50);
const openSettings = inject<(target: { type:string; code:string; design:boolean }) => string>("openPrintSettings");
const currentTemplate = computed(() => templates.value.find(t => t.templateCode === code.value));
function manage(design: boolean) {
  if (!data.value || !openSettings || printing.value || downloading.value || !session.hasPermission(PERMISSIONS.SYSTEM_PRINT_TEMPLATE_MANAGE)) return;
  error.value = openSettings({ type:props.type, code:code.value, design });
  if (!error.value) close();
}
const layout=computed(()=>{
  const l=data.value?.layout;
  if(l?.schemaVersion!==2) return;
  return {...l,header:{...l.header,fields:l.header.fields.filter(field=>field.key!=="customerPoNo")},codeMode:mode.value,table:{...l.table,fixedRowsPerPage:validRows.value ? rowsPerSheet.value : 0,columns:mode.value===l.codeMode?l.table.columns:modeColumns(l.table.columns,mode.value,widths(l).available,props.type)}};
});
const missing = computed(() => mode.value!=="OWN" && data.value?.lines.some(line => line.partnerCode==="未维护"));
const output = useOutputTask();
const printing = ref(false);
const downloading = ref(false);
let dispose: (() => void) | undefined;
let request: AbortController | undefined;
function reset() {
  request?.abort();
  output.cancel();
  dispose?.();
  data.value = undefined;
  downloading.value = false;
  error.value = "";
}
function close() { reset(); emit("close"); }
watch(() => JSON.stringify([props.billNo,props.type,props.version,session.masterDataSessionKey.value,
  session.accountSetId.value,session.accountSetCode.value,session.userRoleCode.value,
  [...new Set(session.permissionCodes.value)].sort()]),close,{flush:"sync"});
onDeactivated(close);
onBeforeUnmount(reset);
async function load(requested: DisplayMode | null) {
  reset();
  request = new AbortController();
  const {signal} = request;
  if (!templates.value.length) {
    const [list, capabilities] = await Promise.all([fetchPrintTemplates(signal,props.type),getPrintCapabilities(signal)]);
    if (signal.aborted) return;
    const capability = capabilities?.find(item => item.documentType===props.type);
    if (!capability?.canRead) { error.value = "无法读取单据打印能力，请核对权限后重试。"; return; }
    trade.value = capability.supportsDisplayMode?.includes("PARTNER") === true;
    templates.value = list.data.filter(t => t.documentType===props.type && t.enabled &&
      (!t.roleCode || t.roleCode===session.userRoleCode.value)).map(t => ({
        ...t,editLayout:undefined,hasDraft:undefined,draftRevisionNo:undefined
      }));
    if (!templates.value.length) { error.value = list.message || "暂无可用模板"; return; }
  }
  if (!trade.value) requested="OWN";
  const result = await getDocumentPrintData(props.type,props.billNo,requested,signal,
    {stage:"published",templateCode:code.value || undefined});
  if (signal.aborted) return;
  if (!result.ok || !result.data?.layout || !Array.isArray(result.data.lines)) {
    error.value = result.message || "无法读取打印数据。";
    return;
  }
  mode.value = result.data.displayMode;
  selected.value=Array.from({length:result.data.layout.page.copies},(_,i)=>i);
  if (loadedTemplate !== result.data.template.templateCode) {
    loadedTemplate = result.data.template.templateCode;
    rowsPerSheet.value = result.data.layout.schemaVersion === 2 ? result.data.layout.table.fixedRowsPerPage : 0;
  }
  data.value = result.data;
  code.value = result.data.template.templateCode;
}
function print() {
  const r=active.value,d=data.value;
  if (!validRows.value || !r?.host || !r.model || printing.value || downloading.value || !d?.documentId) return;
  const box=renderer.value?.model?.box;
  const width=layout.value?.page.widthMm??box?.width;
  const height=layout.value?.page.heightMm??box?.height;
  if(!width||!height) return;
  const title=formatOutputFilename({title:d.template.documentTitle,billNo:props.billNo,ext:"pdf"});
  error.value = "";
  printing.value = true;
  const account=session.accountSetId.value, bill=props.billNo, type=props.type, requestId=clientUuid();
  const owner=request!.signal;
  const onPrint=async()=>{
    try {
      const response=await fetch("/api/documents/"+type+"/"+encodeURIComponent(bill)+"/print-record",{
        method:"POST",headers:{"Content-Type":"application/json","X-Account-Set-Id":account},body:JSON.stringify({requestId,documentId:d.documentId,displayMode:d.displayMode,templateCode:d.template.templateCode})
      });
      if (!owner.aborted && !session.workspaceSwitching.value) refreshOutputPermissions(response.status);
      if (!response.ok) throw new Error();
      const result=await response.json();
      if (!owner.aborted && session.accountSetId.value===account && bill===props.billNo && type===props.type && data.value?.documentId===d.documentId) emit("printed",result.printCount);
    } catch { if (!owner.aborted) error.value="打印次数登记失败，请刷新单据核对。"; }
  };
  dispose = printSheets(r.host, (failed,reason) => {
    printing.value = false;
    if (failed) error.value = reason || "打印准备失败，请重试。";
  },{width,height,title,onPrint});
}
async function pdf() {
  if (printing.value || downloading.value || !data.value) return;
  const owner = request!.signal;
  const title = data.value.template.documentTitle;
  downloading.value = true;
  try {
    const result = await output.run("pdf", signal => runOutputTransfer({
      url:"/api/documents/"+props.type+"/"+encodeURIComponent(props.billNo)+"/print.pdf?displayMode="+mode.value,
      title, billNo:props.billNo, ext:"pdf", requestId:true, systemName:props.type+"-"+props.billNo,
      signal:AbortSignal.any([signal,AbortSignal.timeout(15000)])
    }), owner);
    if (!owner.aborted && result?.printCount !== undefined) emit("printed",result.printCount);
  } finally {
    if (!owner.aborted) downloading.value = false;
  }
}
void load(props.initialMode ?? null);
</script>
