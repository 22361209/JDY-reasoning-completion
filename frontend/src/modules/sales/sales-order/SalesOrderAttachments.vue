<template>
  <section class="order-files" aria-label="订单附件">
    <div class="attachment-heading">
      <strong>订单附件</strong>
      <span v-if="!billNo">保存草稿后即可上传订单附件（支持 PDF / 图片 / Excel / Word，单文件 ≤ 10MB）</span>
      <template v-else-if="editable">
        <button type="button" :disabled="busy || files.length>=20" @click="upload?.click()">上传附件</button>
        <input ref="upload" type="file" hidden multiple accept=".pdf,.jpg,.jpeg,.png,.webp,.docx,.xlsx,.doc,.xls" @change="add" />
        <span>{{ files.length }} / 20　支持 PDF、图片、Excel、Word，单文件 ≤ 10MB</span>
      </template>
      <span v-else-if="!files.length && !busy">暂无附件</span>
      <span role="status">{{ message }}</span>
    </div>
    <div v-if="files.length" class="attachment-list">
      <div v-for="f in files" :key="f.id" class="attachment-row">
        <span :title="f.fileName">{{ f.fileName }}</span>
        <span>{{ (f.fileSize / 1024).toFixed(1) }} KB</span>
        <span>{{ f.uploadedByName }}</span>
        <time>{{ new Date(f.createdAt).toLocaleString('zh-CN',{hour12:false}) }}</time>
        <div>
          <button v-if="previewable(f)" type="button" @click="open(f,true)">预览</button>
          <button type="button" @click="open(f,false)">下载</button>
          <button v-if="editable" type="button" :disabled="busy" @click="remove(f)">删除</button>
        </div>
      </div>
    </div>
  </section>
</template>
<script setup lang="ts">
import { ref, watch } from "vue";
import { useSessionStore } from "../../../stores/session";

type Attachment={id:string;fileName:string;contentType:string;fileSize:number;uploadedByName:string;createdAt:string};
const props=defineProps<{billNo:string;editable:boolean}>();
const session=useSessionStore();
const upload=ref<HTMLInputElement>(), files=ref<Attachment[]>([]), busy=ref(false), message=ref("");
const previewable=(file:Attachment)=>["application/pdf","image/jpeg","image/png","image/webp"].includes(file.contentType);
let scope:AbortController;
watch([()=>props.billNo,session.accountSetId,session.masterDataSessionKey],(_,__,cleanup)=>{
  scope=new AbortController();
  const active=scope;
  cleanup(()=>active.abort());
  files.value=[];
  message.value="";
  busy.value=false;
  if (props.billNo) void update(async ()=>{ await refresh(); });
},{immediate:true,flush:"sync"});
async function request(path="",init:RequestInit={}) {
  const response=await fetch("/api/sales/orders/"+encodeURIComponent(props.billNo)+"/attachments"+path,{
    ...init,signal:scope.signal,headers:{"X-Account-Set-Id":session.accountSetId.value}
  });
  if (!response.ok) throw new Error(({400:"请核对附件的格式和内容",403:"无权操作附件",409:"订单状态已变更或附件已达上限，请刷新",413:"单文件不能超过 10MB"} as Record<number,string>)[response.status] || "无法读取或修改附件，请重试");
  return response;
}
async function refresh(path="",init?:RequestInit) {
  const active=scope;
  const data=await (await request(path,init)).json();
  if (!active.signal.aborted) files.value=data;
}
async function update(action:(signal:AbortSignal)=>Promise<void>) {
  if (busy.value) return;
  busy.value=true;
  message.value="";
  const {signal}=scope;
  try { await action(signal); }
  catch (e) { if (!signal.aborted) message.value=(e as Error).message; }
  finally { if (!signal.aborted) busy.value=false; }
}
function add() {
  if (!props.editable || !upload.value) return;
  const batch=Array.from(upload.value.files || []);
  upload.value.value="";
  if (batch.length+files.value.length>20) { message.value="每张订单最多 20 个附件"; return; }
  if (batch.some(f=>f.size>10*1024*1024)) { message.value="单文件不能超过 10MB"; return; }
  void update(async signal=>{
    for (const file of batch) {
      if (signal.aborted || !props.editable) return;
      const body=new FormData();
      body.append("file",file);
      await refresh("",{method:"POST",body});
    }
  });
}
function remove(file:Attachment) {
  if (props.editable && window.confirm("删除附件「"+file.fileName+"」？"))
    void update(()=>refresh("/"+file.id,{method:"DELETE"}));
}
async function open(file:Attachment,preview:boolean) {
  const {signal}=scope;
  try {
    const data=await (await request("/"+file.id+(preview?"?inline=1":""))).blob();
    if (signal.aborted) return;
    const link=document.createElement("a");
    link.href=URL.createObjectURL(data);
    if (preview && previewable(file) && data.type===file.contentType) { link.target="_blank"; link.rel="noopener noreferrer"; }
    else link.download=file.fileName;
    link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),60000);
  } catch { if (!signal.aborted) message.value="读取附件失败，请刷新后重试"; }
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
