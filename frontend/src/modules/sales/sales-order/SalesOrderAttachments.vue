<template>
  <section class="order-files" aria-label="订单附件">
    <div class="attachment-heading">
      <strong>订单附件</strong>
      <span v-if="!billNo">保存草稿后即可上传订单附件（支持 PDF / 图片 / Excel / Word，单文件 ≤ 10MB）</span>
      <template v-else-if="editable">
        <button type="button" :disabled="writing || files.length>=20" @click="upload?.click()">上传附件</button>
        <input ref="upload" type="file" hidden multiple accept=".pdf,.jpg,.jpeg,.png,.webp,.docx,.xlsx,.doc,.xls" @change="add" />
        <span>{{ files.length }} / 20　支持 PDF、图片、Excel、Word，单文件 ≤ 10MB</span>
      </template>
      <span v-else-if="!files.length && !reading">暂无附件</span>
      <span role="status">{{ message }}</span>
    </div>
    <div v-if="files.length" class="attachment-list">
      <div v-for="f in files" :key="f.id" class="attachment-row">
        <span :title="f.fileName">{{ f.fileName }}</span>
        <span>{{ Number.isFinite(f.fileSize) ? formatDecimal(f.fileSize / 1024, 'fileSize', 1) + ' KB' : '—' }}</span>
        <span>{{ f.uploadedByName }}</span>
        <time>{{ formatDateTime(f.createdAt) }}</time>
        <div>
          <button v-if="previewable(f)" type="button" @click="open(f,true)">预览</button>
          <button type="button" @click="open(f,false)">下载</button>
          <button v-if="editable" type="button" :disabled="writing" @click="remove(f)">删除</button>
        </div>
      </div>
    </div>
  </section>
</template>
<script setup lang="ts">
import { formatDateTime } from "../../../shared/ui-constitution/dateFormat"
import { formatDecimal } from "../../../shared/ui-constitution/numberFormat"
import { appFeedback } from "../../../components/ui/useAppFeedback.ts";
import { clientUuid } from "../../../services/clientUuid";
import { computed, ref, watch } from "vue";
import { useSessionStore } from "../../../stores/session";

type Attachment={id:string;fileName:string;contentType:string;fileSize:number;uploadedByName:string;createdAt:string};
const props=defineProps<{billNo:string;orderId?:string;expectedVersion?:string;editable:boolean}>();
const editable=computed(()=>props.editable && !!props.orderId && props.expectedVersion!=null);
const session=useSessionStore();
const upload=ref<HTMLInputElement>(), files=ref<Attachment[]>([]), reading=ref(false), writing=ref(false), message=ref("");
const previewable=(file:Attachment)=>["application/pdf","image/jpeg","image/png","image/webp"].includes(file.contentType);
let scope:AbortController;
let listing:AbortController | undefined;
const retries=new Map<string,string>();
const urls=new Set<string>();
const timers=new Set<ReturnType<typeof setTimeout>>();
function releasePreviews() {
  timers.forEach(timer=>clearTimeout(timer));
  timers.clear();
  urls.forEach(url=>URL.revokeObjectURL(url));
  urls.clear();
}
watch([()=>props.billNo,()=>props.orderId,()=>props.expectedVersion,editable,session.accountSetId,session.masterDataSessionKey],(_,__,cleanup)=>{
  scope=new AbortController();
  const active=scope;
  cleanup(()=>{ active.abort(); releasePreviews(); });
  retries.clear();
  files.value=[];
  message.value="";
  writing.value=false;
  reading.value=false;
  if (props.billNo && props.orderId) void list();
},{immediate:true,flush:"sync"});
async function request(path="",init:RequestInit={}) {
  const signal=AbortSignal.any([scope.signal,init.signal ?? AbortSignal.timeout(30000)]);
  const key=init.method ? props.billNo : props.orderId!;
  const response=await fetch("/api/sales/orders/"+encodeURIComponent(key)+"/attachments"+path,{
    ...init,signal,headers:{"X-Account-Set-Id":session.accountSetId.value}
  });
  if (response.status===409 && response.headers?.get?.("X-Account-Conflict")==="true")
    throw new Error("账套已切换，请刷新后重试");
  if (!response.ok) {
    const error=await response.json().catch(()=>null);
    const detail=error?.message;
    if (typeof detail==="string" && detail.trim() && detail.length<=250 &&
        !/[<>\r\n]|exception|java\.|org\.springframework|SQLSTATE|stacktrace/i.test(detail))
      throw new Error(detail);
    throw new Error(({400:"请核对附件的格式和内容",403:"无权操作附件",409:"订单状态已变更或附件已达上限，请刷新",413:"单文件不能超过 10MB"} as Record<number,string>)[response.status] || "无法读取或修改附件，请重试");
  }
  return response;
}
async function list() {
  const active=listing=new AbortController();
  const signal=AbortSignal.any([scope.signal,active.signal]);
  reading.value=true;
  try {
    const response=await request("",{signal:AbortSignal.any([signal,AbortSignal.timeout(15000)])});
    const data=await response.json();
    if (!signal.aborted) files.value=data;
  } catch (e) {
    if (!signal.aborted) message.value=e instanceof Error && e.name==="Error" ? e.message : "附件列表读取失败，请刷新重试";
  } finally {
    if (!signal.aborted) reading.value=false;
  }
}
async function update(action:(signal:AbortSignal,params:URLSearchParams)=>Promise<void>) {
  if (writing.value || !editable.value) return;
  listing?.abort();
  reading.value=false;
  writing.value=true;
  message.value="";
  const {signal}=scope;
  const params=new URLSearchParams({orderId:props.orderId!,expectedVersion:props.expectedVersion!});
  try { await action(signal,params); }
  catch (e) {
    if (!signal.aborted) {
      message.value=e instanceof Error && e.name==="TimeoutError" ? "附件操作超时，请刷新核对"
        : e instanceof Error && e.name==="Error" ? e.message : "附件操作失败，请检查网络后重试";
      void list();
    }
  } finally { if (!signal.aborted) writing.value=false; }
}
function add() {
  if (!editable.value || !upload.value) return;
  const batch=Array.from(upload.value.files || []);
  upload.value.value="";
  if (batch.length+files.value.length>20) { message.value="每张订单最多 20 个附件"; return; }
  if (batch.some(f=>f.size>10*1024*1024)) { message.value="单文件不能超过 10MB"; return; }
  void update(async (signal,params)=>{
    for (const file of batch) {
      if (signal.aborted || !editable.value) return;
      const key=JSON.stringify([file.name,file.size,file.lastModified]);
      const requestId=retries.get(key) ?? clientUuid();
      retries.set(key,requestId);
      params.set("requestId",requestId);
      const body=new FormData();
      body.append("file",file);
      const data=await (await request("?"+params,{method:"POST",body})).json();
      if (signal.aborted) return;
      retries.delete(key);
      files.value=data;
    }
  });
}
async function remove(file:Attachment) {
  const owner = scope;
  if (!editable.value || !await appFeedback.confirm({ title: "确认操作", message: "删除附件「"+file.fileName+"」？", danger: true })) return;
  if (owner !== scope || owner.signal.aborted || !files.value.some(item=>item.id===file.id)) return;
  void update(async (signal,params)=>{
    const data=await (await request("/"+file.id+"?"+params,{method:"DELETE"})).json();
    if (!signal.aborted) files.value=data;
  });
}
async function open(file:Attachment,preview:boolean) {
  const {signal}=scope;
  try {
    const data=await (await request("/"+file.id+(preview?"?inline=1":""))).blob();
    if (signal.aborted) return;
    const link=document.createElement("a");
    const url=URL.createObjectURL(data);
    urls.add(url);
    const timer=setTimeout(()=>{
      timers.delete(timer);
      if (urls.delete(url)) URL.revokeObjectURL(url);
    },60000);
    timers.add(timer);
    link.href=url;
    if (preview && previewable(file) && data.type===file.contentType) { link.target="_blank"; link.rel="noopener noreferrer"; }
    else link.download=file.fileName;
    link.click();
  } catch (e) {
    if (!signal.aborted) message.value=e instanceof Error && e.name==="Error" ? e.message : "读取附件失败，请刷新后重试";
  }
}
</script>
<style scoped>
.order-files { flex:none; padding:5px 12px; background:white; border-top:1px solid #ccd5e1; color:#37465e; font-size:13px; }
.attachment-heading { display:flex; align-items:center; gap:14px; min-height:28px; flex-wrap:wrap; }
.attachment-list { max-height:96px; overflow:auto; }
.attachment-row { display:grid; grid-template-columns:minmax(0,1fr) 96px 120px 175px 150px; gap:8px; min-height:30px; align-items:center; border-top:1px solid #e3e8ef; }
.attachment-row > span { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.order-files button { color:#154fa0; background:white; border:0; height:26px; padding:0 7px; }
.attachment-heading button { border:1px solid #9cb8db; border-radius:4px; }
.order-files button:hover:enabled { background:#edf5ff; }
@media(max-width:800px) { .attachment-row { display:flex; flex-wrap:wrap; } }
</style>
