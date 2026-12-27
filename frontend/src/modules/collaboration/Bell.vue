<script setup lang="ts">
import BillDate from "../../components/BillDate.vue";
import {inject,ref,watch,computed,onBeforeUnmount} from "vue";
import {collaborationKey,stateName,qualityTarget,type Task} from "./collaboration";
import {purchaseRequestId} from "../../services/documentApi";
import {modalLayer} from "../workspace/overlayStack";
const emit=defineEmits<{jump:[task:Task,line?:number]}>();
const c=inject(collaborationKey)!;
const {count,drawer,compose,link,message,candidates,pending}=c;
type Person={userId:string;displayName:string;departmentId:string|null;departmentName:string|null;roleId:string;roleName:string};
const boxes={inbox:"我的待办",notices:"知会",sent:"我发起的"};
const box=ref<keyof typeof boxes>("inbox"), status=ref("OPEN"),page=ref(1), tasks=ref<Task[]>([]);
const selected=ref<string[]>([]),people=ref<Person[]>([]),search=ref(""),dept=ref(""),role=ref(""),p=ref(1);
const departments=ref(new Map<string,string>()),groups=ref(new Map<string,string>());
const busy=ref(false),remark=ref(""),due=ref(""),intent=ref("HANDLE");
let key="", alive=true;
onBeforeUnmount(()=>{alive=false;});
function close(){
  if(busy.value)return;
  if(compose.value)compose.value=false;
  else if(candidates.value.length)candidates.value=[];
  else drawer.value=false;
}
const modal=ref<HTMLElement>(), inbox=ref<HTMLElement>(), picker=ref<HTMLElement>();
const layer=computed(()=>compose.value?"compose":candidates.value.length?"watch":drawer.value?"drawer":"");
watch(layer,(value,_,cleanup)=>{const el=value==="compose"?modal.value:value==="drawer"?inbox.value:picker.value;
  if(value && el)cleanup(modalLayer(el,close));},{flush:"post"});
watch(message,(m,_,cleanup)=>{if(m){const t=setTimeout(()=>message.value="",4200);cleanup(()=>clearTimeout(t));}});
function show(){drawer.value=true;}
watch(drawer,open=>{if(open)c.refresh();});
watch([box,status],()=>{page.value=1;});
watch([drawer,box,status,page,c.revision],async(_,__,cleanup)=>{
  if(!drawer.value)return;
  let stale=false;cleanup(()=>{stale=true;});
  const params=new URLSearchParams({box:box.value,page:String(page.value),size:"30"});
  if(status.value)params.set("status",status.value);
  try{const rows=await c.request<Task[]>("collaboration/tasks?"+params);if(!stale)tasks.value=rows;}
  catch(e){if(!stale){tasks.value=[];c.fail(e);}}
});
watch([box,status,page],()=>{tasks.value=[];},{flush:"sync"});
watch(compose,open=>{
  people.value=[];selected.value=[];dept.value=role.value=search.value=remark.value=due.value="";
  departments.value.clear();groups.value.clear();p.value=1;
  if(open){intent.value=link.value?.draft?"AUDIT":"HANDLE";key=purchaseRequestId();}
},{flush:"sync"});
watch(intent,()=>{selected.value=[];dept.value=role.value="";departments.value.clear();groups.value.clear();});
watch([dept,role,search,intent],()=>{p.value=1;});
watch([compose,dept,role,search,intent,p],(_,__,cleanup)=>{
  people.value=[];
  if(!compose.value)return;
  let stale=false;
  const timer=setTimeout(async()=>{
    const q=new URLSearchParams({q:search.value,page:String(p.value),size:"30",intent:intent.value});
    if(link.value)q.set("docType",link.value.docType);
    if(dept.value)q.set("departmentId",dept.value);
    if(role.value)q.set("roleId",role.value);
    try{
      const rows=await c.request<Person[]>("collaboration/recipients?"+q);
      if(stale)return;
      people.value=rows;
      for(const u of rows){
        if(u.departmentId)departments.value.set(u.departmentId,u.departmentName!);
        groups.value.set(u.roleId,u.roleName);
      }
    }catch(e){if(!stale)c.fail(e);}
  },200);
  cleanup(()=>{stale=true;clearTimeout(timer);});
});
async function run(work:()=>Promise<void>){
  if(busy.value)return;
  busy.value=true;
  try{await work();}catch(e){if(alive)c.fail(e);}finally{busy.value=false;}
}
function send(){
  void run(async()=>{
    await c.request("collaboration/tasks",{requestId:key,taskType:intent.value==="ACK"?"NOTICE":"TODO",intent:intent.value,
      docType:link.value?.docType,docId:link.value?.docId,remark:remark.value,dueDate:due.value||null,recipients:selected.value});
    if(!alive)return;
    compose.value=false;message.value="已发送";c.refresh();
  });
}
function change(t:Task,action:string){
  void run(async()=>{await c.request("collaboration/tasks/"+t.id+"/"+action,{expectedVersion:t.version});if(alive)c.refresh();});
}
function jump(t:Task){
  void run(async()=>{
    const task=await c.request<Task>("collaboration/tasks/"+t.id);
    if(!alive)return;
    if(qualityTarget(task)){ drawer.value=false; emit("jump",task); return; }
    if(!task.docNo || !task.docType || task.status==="CANCELLED")throw Error("单据不可访问或提醒已失效");
    let line:number|undefined;
    if(task.planLineId){
      const rows=await c.request<{planLineId:string;lineNo:number}[]>("collaboration/plan-lines?planId="+task.docId);
      line=rows.find(l=>l.planLineId===task.planLineId)?.lineNo;
      if(!line)throw Error("计划行已变化，请刷新");
    }
    if(!alive)return;
    drawer.value=false;emit("jump",task,line);
  });
}
</script>
<template>
<button type="button" class="collab-bell" data-testid="collab-bell" aria-label="协同待办" @click="show">
  <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M6 10a6 6 0 0 1 12 0c0 5 2 6 2 7H4c0-1 2-2 2-7ZM10 20q2 3 4 0M12 2v2"/></svg>
  <b v-if="count">{{count>99?'99+':count}}</b>
</button>
<Teleport to="body">
<div v-if="layer" class="co-layer" @click.self="close">
  <aside ref="inbox" v-if="drawer" class="co-panel co-drawer" :inert="compose" role="dialog" aria-label="协同待办">
    <header><strong>协同待办</strong><button class="blue" :disabled="busy" @click="c.begin()">发起任务 / 知会</button><button @click="close">关闭</button></header>
    <nav><button v-for="(title,k) in boxes" :key="k" :class="{on:k===box}" @click="box=k">{{title}}</button>
      <select v-model="status" aria-label="任务状态"><option value="OPEN">待处理</option><option value="DONE">已完成</option><option value="CANCELLED">已撤销</option><option value="">全部</option></select>
    </nav>
    <p v-if="!tasks.length" class="quiet">本页暂无事项</p>
    <article v-for="t in tasks" :key="t.id">
      <b :class="{hot:['READY','ARRIVAL'].includes(t.intent)}">{{t.summary}}</b>
      <p>{{box==='sent'?t.assigneeDisplayName:t.issuerDisplayName||'系统提醒'}} · {{t.status==='OPEN'?(t.readAt?'已读':'未读'):t.status==='DONE'?'已完成':'已撤销'}} {{t.dueDate?' · '+t.dueDate+' 到期':''}}</p>
      <p v-if="t.remark && (box==='sent'||!t.docId)">{{t.remark}}</p>
      <small v-if="t.intent==='AUDIT' && t.status==='OPEN'">待审核单据后自动办结</small>
      <footer><button v-if="qualityTarget(t)" class="on" @click="jump(t)">查看检验单 ↗</button><button v-else-if="t.docNo && t.status!=='CANCELLED'" class="on" @click="jump(t)">{{t.docNo}} ↗</button>
        <template v-if="t.status==='OPEN'">
          <button v-if="box==='sent'" @click="change(t,'cancel')">撤销</button>
          <template v-else><button v-if="!t.readAt" @click="change(t,'read')">标已读</button>
            <button v-if="t.intent!=='AUDIT'" @click="change(t,'complete')">{{box==='notices'?'确认收到':'完成'}}</button>
          </template>
        </template>
      </footer>
    </article>
    <footer><button :disabled="page===1" @click="page--">上一页</button>{{page}}<button :disabled="tasks.length<30 || page>=200" @click="page++">下一页</button></footer>
  </aside>
  <form ref="modal" v-if="compose" class="co-panel co-form" role="dialog" aria-label="发起任务" @submit.prevent="send">
    <header><strong>发起任务 / 知会</strong>{{link?.docNo}}<button type="button" @click="close">关闭</button></header>
    <nav><select v-model="intent" aria-label="事项类型"><option value="HANDLE">处理待办</option><option v-if="link?.draft" value="AUDIT">审核待办</option><option value="ACK">知会</option></select>
      <label>到期日 <BillDate v-model="due" placeholder="年-月-日" /></label></nav>
    <nav><input type="search" v-model="search" maxlength="100" placeholder="搜索接收人">
      <select v-model="dept" aria-label="部门"><option value="">全部部门</option><option v-for="[id,name] in departments" :key="id" :value="id">{{name}}</option></select>
      <select v-model="role" aria-label="权限用户组"><option value="">全部权限组</option><option v-for="[id,name] in groups" :key="id" :value="id">{{name}}</option></select></nav>
    <div class="people"><label v-for="u in people" :key="u.userId"><input type="checkbox" v-model="selected" :value="u.userId">{{u.displayName}}<small>{{u.departmentName||'未分配部门'}} · {{u.roleName}}</small></label>
      <p v-if="!people.length" class="quiet">本页暂无符合条件的接收人</p></div>
    <footer>已选 {{selected.length}} 人<button type="button" :disabled="p===1" @click="p--">上一页</button>{{p}}<button type="button" :disabled="people.length<30 || p>=200" @click="p++">下一页</button></footer>
    <textarea v-model.trim="remark" maxlength="1000" :placeholder="link?'个人备注（仅自己可见）':'事项内容'"></textarea>
    <footer><button class="blue" :disabled="busy||!selected.length||selected.length>50||(!link&&!remark)">发送</button></footer>
  </form>
  <div ref="picker" v-if="candidates.length && !compose" class="co-panel co-form" role="dialog" aria-label="选择计划行">
    <header><strong>选择计划产品行</strong><button @click="close">关闭</button></header>
    <article v-for="l in candidates" :key="l.planLineId">{{l.planNo}} · 第 {{l.lineNo}} 行 · {{l.productCode}} {{l.productName}}
      <button :disabled="pending||(!l.eligible&&!l.watching)" @click="c.toggle(l)">{{stateName(l)}}{{l.watching?' · 取消':''}}</button></article>
  </div>
</div>
<div v-if="message" role="status" class="co-toast">{{message}}</div>
</Teleport>
</template>
<style>
.collab-bell{position:relative;width:32px;height:32px;border:0;border-radius:7px;display:grid;place-items:center;color:inherit;background:transparent;cursor:pointer}
.collab-bell:hover{background:#2563eb22}
.collab-bell b{position:absolute;top:-3px;right:-3px;background:#ba281b;color:white;font-size:11px;border-radius:12px;padding:1px 4px}
.co-layer{position:fixed;inset:0;z-index:5100;background:#15294840;display:grid;place-items:center}
.co-panel{box-sizing:border-box;background:white;border-radius:14px;padding:22px;color:#162b49;font:14px/1.5 system-ui;box-shadow:0 18px 70px #0e26452b;overflow:auto;overflow-wrap:anywhere}
.co-panel :is(header,nav,footer),.people label{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.co-panel strong{font-size:18px;margin-right:auto}
.co-panel nav{margin:16px 0}
.co-panel footer{margin-top:10px;justify-content:flex-end}
.co-panel :is(input:not([type=checkbox]),button,select){height:32px;padding:0 10px}
.co-panel :is(input:not([type=checkbox]),button,select,textarea){box-sizing:border-box;border:1px solid #d4dfea;background:white;color:#203653;border-radius:6px;max-width:100%;font:inherit}
.co-panel button{cursor:pointer}
.co-panel .on,.co-panel button:hover:enabled{background:#edf4ff;color:#164abe;border-color:#c3d6ff}
.co-panel button.blue{background:#2563eb;color:white;border-color:#2563eb}
.co-panel button:disabled,.co-panel button.blue:disabled{opacity:1;background:#e2e8f0;color:#334155;border-color:#cbd5e1;cursor:default}
.co-panel textarea{height:76px;width:100%;margin-top:14px;padding:8px}
.co-drawer{position:absolute;right:0;top:0;height:100%;width:min(460px,100%);background:#f3f5f9;border-radius:12px 0 0 12px}
.co-panel article{background:white;border:1px solid #e0e7f2;border-radius:9px;margin:10px 0;padding:14px}
.co-panel .hot,.urgent-flag{color:#a12d12;background:#fff1e8;border-radius:4px;padding:2px 5px;font-size:13px}
.co-panel p,.co-panel small{color:#4c607e;margin:6px 0}
.co-form{position:relative;z-index:2;box-shadow:0 0 0 100vmax #15294855;width:min(575px,96vw);max-height:90vh}
.people{overflow:auto;max-height:235px;border:1px solid #dce4ee;border-radius:8px}
.people label{padding:5px 14px;border-bottom:1px solid #eff3fa;cursor:pointer}
.people label:hover{background:#edf4ff}
.people small{margin-left:auto}
.quiet{padding:24px;text-align:center}
.co-toast{position:fixed;top:76px;left:50%;transform:translateX(-50%);z-index:5200;background:#153251;color:white;padding:10px 18px;border-radius:8px}
[data-slot=doc-collab-action-slot] button,[data-slot=collaboration-banner] button,.watch-chip,.co-card button{background:#eff6ff;color:#1e40af;border:1px solid #bfdbfe;border-radius:5px;cursor:pointer;padding:3px 7px;font-size:12px}
.watch-chip[aria-pressed=true],.urgent-flag{color:#9a3412;background:#ffedd5;border-radius:4px;padding:3px 5px;font-size:12px;font-weight:600}
tr:has(.urgent-flag) td{background:#fff7ed!important}
tr[data-ready-focus=true] td{background:#dbeafe!important}
.co-card{padding:12px;background:#eff6ff;color:#1e40af}
</style>
