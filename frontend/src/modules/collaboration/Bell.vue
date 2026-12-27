<script setup lang="ts">
import { readWithin } from "../../services/readWithin";
import ControlIcon from "../../components/ui/ControlIcon.vue";
import BillDate from "../../components/BillDate.vue";
import {inject,ref,watch,computed,onBeforeUnmount} from "vue";
import {collaborationKey,stateName,qualityTarget,type Task} from "./collaboration";
import {sectionPage,taskSections,type TaskSection} from "./taskSections";
import {purchaseRequestId} from "../../services/documentApi";
import {modalLayer} from "../workspace/overlayStack";
import { railSize, useCollaborationRail } from "./useCollaborationRail";
const props=defineProps<{user:string;account:string}>();
const emit=defineEmits<{jump:[task:Task,line?:number];railWidth:[width:number]}>();
const c=inject(collaborationKey)!;
const {count,drawer,compose,link,message,candidates,pending}=c;
const {desktop,overlay,showBell,occupiedWidth,width,drag,toggle,resize,start,move,finish}=useCollaborationRail(props.user,props.account,drawer);
watch(occupiedWidth,value=>emit("railWidth",value),{immediate:true});
type Person={userId:string;displayName:string;departmentId:string|null;departmentName:string|null;roleId:string;roleName:string};
const more=ref(false), loadingList=ref(false);
const box=ref<TaskSection>("inbox"), status=ref("OPEN"),page=ref(1), tasks=ref<Task[]>([]);
const selected=ref<string[]>([]),people=ref<Person[]>([]),search=ref(""),dept=ref(""),role=ref(""),p=ref(1);
const departments=ref(new Map<string,string>()),groups=ref(new Map<string,string>());
const busy=ref(false),remark=ref(""),due=ref(""),intent=ref("HANDLE");
let key="", alive=true;
let jumpRequest:AbortController|undefined;
function cancelJump(){
  jumpRequest?.abort();
  jumpRequest=undefined;
}
watch([drawer,compose,box,status,page,c.scope,()=>props.account],cancelJump,{flush:"sync"});
onBeforeUnmount(()=>{alive=false;cancelJump();});
function close(){
  if(busy.value)return;
  cancelJump();
  if(compose.value)compose.value=false;
  else if(candidates.value.length)candidates.value=[];
  else drawer.value=false;
}
const modal=ref<HTMLElement>(), inbox=ref<HTMLElement>(), picker=ref<HTMLElement>();
const layer=computed(()=>compose.value?"compose":candidates.value.length?"watch":overlay.value && drawer.value?"drawer":"");
watch(layer,(value,_,cleanup)=>{const el=value==="compose"?modal.value:value==="drawer"?inbox.value:picker.value;
  if(value && el)cleanup(modalLayer(el,close));},{flush:"post"});
watch(message,(m,_,cleanup)=>{if(m){const t=setTimeout(()=>message.value="",4200);cleanup(()=>clearTimeout(t));}});
function reply(name:string) {
  c.begin();
  intent.value="ACK";
  search.value=name;
}
watch(drawer,open=>{if(open)c.refresh();});
watch([box,status],()=>{page.value=1;});
let listSequence=0;
watch([drawer,box,status,page,c.revision],async(_,__,cleanup)=>{
  if(!drawer.value || !props.account)return;
  const seq=++listSequence, scope=c.scope.value, controller=new AbortController();
  cleanup(()=>controller.abort());
  const current=()=>seq===listSequence && scope===c.scope.value && !controller.signal.aborted;
  loadingList.value=true;
  try{
    const result=await readWithin(signal=>sectionPage<Task>(box.value,page.value,status.value,
      query=>c.request<Task[]>("collaboration/tasks?"+query,undefined,"GET",signal)),controller.signal);
    if(current()){tasks.value=result.rows;more.value=result.more;}
  }catch(e){if(current()){tasks.value=[];more.value=false;c.fail(e);}}
  finally{if(current())loadingList.value=false;}
},{immediate:true});
watch([box,status,page],()=>{tasks.value=[];more.value=false;},{flush:"sync"});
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
  const request=new AbortController();
  const timer=setTimeout(async()=>{
    const q=new URLSearchParams({q:search.value,page:String(p.value),size:"30",intent:intent.value});
    if(link.value)q.set("docType",link.value.docType);
    if(dept.value)q.set("departmentId",dept.value);
    if(role.value)q.set("roleId",role.value);
    try{
      const rows=await readWithin(signal=>c.request<Person[]>("collaboration/recipients?"+q,undefined,"GET",signal),request.signal);
      if(request.signal.aborted)return;
      people.value=rows;
      for(const u of rows){
        if(u.departmentId)departments.value.set(u.departmentId,u.departmentName!);
        groups.value.set(u.roleId,u.roleName);
      }
    }catch(e){if(!request.signal.aborted)c.fail(e);}
  },200);
  cleanup(()=>{request.abort();clearTimeout(timer);});
});
async function run(work:()=>Promise<void>){
  if(busy.value)return;
  cancelJump();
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
async function jump(t:Task){
  if(busy.value)return;
  cancelJump();
  const current=jumpRequest=new AbortController();
  try {
    const {task,line}=await readWithin(async signal=>{
      const task=await c.request<Task>("collaboration/tasks/"+t.id,undefined,"GET",signal);
      signal.throwIfAborted();
      if(qualityTarget(task))return {task,line:undefined};
      if(!task.docNo || !task.docType || task.status==="CANCELLED")throw Error("单据不可访问或提醒已失效");
      let line:number|undefined;
      if(task.planLineId){
        const rows=await c.request<{planLineId:string;lineNo:number}[]>(
          "collaboration/plan-lines?planId="+task.docId,undefined,"GET",signal);
        line=rows.find(l=>l.planLineId===task.planLineId)?.lineNo;
        if(!line)throw Error("计划行已变化，请刷新");
      }
      return {task,line};
    },current.signal);
    if(!alive || jumpRequest!==current)return;
    if(!desktop.value) drawer.value=false;
    emit("jump",task,line);
  } catch(e) {
    if(alive && jumpRequest===current)c.fail(e);
  } finally {
    if(jumpRequest===current)jumpRequest=undefined;
  }
}
</script>
<template>
<Teleport defer to="#shell-topbar-collab-slot">
  <button v-if="showBell" type="button" class="collab-bell" data-testid="collab-bell" aria-label="协同待办" :aria-expanded="drawer"
    :title="drawer ? '收起协同待办' : '展开协同待办'" :disabled="!account" @click="toggle">
    <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M6 10a6 6 0 0 1 12 0c0 5 2 6 2 7H4c0-1 2-2 2-7ZM10 20q2 3 4 0M12 2v2"/></svg>
    <b v-if="count">{{count>99?'99+':count}}</b>
  </button>
</Teleport>
<div v-if="!showBell || drawer" :class="!overlay ? 'co-rail' : 'co-layer co-overlay'"
  :style="!overlay ? {width:occupiedWidth+'px'} : undefined"
  :data-resizing="!!drag" @click.self="overlay && close()">
  <button v-if="!drawer" type="button" class="co-strip" aria-label="展开协同待办" title="展开协同待办" :disabled="!account" @click="toggle">
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><path d="M4 4h16v13H10l-6 4zM8 10l3 3 5-6"/></svg>
    <b v-if="count">{{count>99?'99+':count}}</b>
    <span>协同待办</span>
    <svg width="16" height="16" viewBox="0 0 16 16" stroke="currentColor" fill="none" stroke-width="1.6"><path d="M10 3 5 8l5 5"/></svg>
  </button>
  <div v-if="desktop && drawer" class="co-resizer" role="separator" tabindex="0" aria-label="调整协同待办宽度"
    aria-orientation="vertical" :aria-valuemin="railSize.min" :aria-valuemax="railSize.max" :aria-valuenow="width"
    title="拖动调宽，双击重置" @pointerdown="start" @pointermove="move" @lostpointercapture="finish"
    @dblclick="resize()" @keydown.left.prevent="resize(width+10)" @keydown.right.prevent="resize(width-10)"></div>
  <aside ref="inbox" v-if="drawer" class="co-panel co-drawer" :inert="compose || !!candidates.length"
    :role="!overlay ? undefined : 'dialog'" :aria-modal="!overlay ? undefined : true" aria-label="协同待办">
    <header>
      <strong>协同待办</strong>
      <b v-if="!overlay && count" class="co-count">{{count>99?'99+':count}}</b>
      <button class="blue" title="发起任务 / 知会" :disabled="busy" @click="c.begin()">+ 发起</button>
      <button aria-label="收起协同待办" title="收起协同待办" @click="toggle">
        <svg width="16" height="16" viewBox="0 0 16 16" stroke="currentColor" stroke-width="1.5" fill="none"><path d="m4 3 5 5-5 5M12 2v12"/></svg>
      </button>
    </header>
    <div class="co-sections" role="group" aria-label="协同分区">
      <button v-for="(title,k) in taskSections" :key="k" :aria-pressed="box===k" @click="box=k">
        {{title}}<ControlIcon :name="box===k?'down':'right'" />
      </button>
    </div>
    <nav><span>任务状态</span>
      <select v-model="status" aria-label="任务状态"><option value="OPEN">待处理</option><option value="DONE">已完成</option><option value="CANCELLED">已撤销</option><option value="">全部</option></select>
    </nav>
    <section :key="box+status+page" class="co-list">
      <p v-if="!tasks.length" class="quiet">{{loadingList?'加载中…':more?'本页无匹配事项，请查看下一页':'本页暂无事项'}}</p>
      <article v-for="t in tasks" :key="t.id" :class="{unread:box!=='sent' && t.status==='OPEN' && !t.readAt}">
        <b :class="{hot:['READY','ARRIVAL'].includes(t.intent)}">{{t.summary}}</b>
        <p>{{box==='sent'?t.assigneeDisplayName:t.issuerDisplayName||'系统提醒'}} · {{t.status==='OPEN'?(t.readAt?'已读':'未读'):t.status==='DONE'?'已完成':'已撤销'}}</p>
        <p v-if="t.dueDate">{{t.dueDate}} 到期</p>
        <p v-if="t.remark && (box==='sent'||!t.docId)">{{t.remark}}</p>
        <small v-if="t.intent==='AUDIT' && t.status==='OPEN'">待审核单据后自动办结</small>
        <footer><button v-if="qualityTarget(t)" class="on" @click="jump(t)">查看检验单 <ControlIcon name="external" /></button><button v-else-if="t.docNo && t.status!=='CANCELLED'" class="on" @click="jump(t)">{{t.docNo}} <ControlIcon name="external" /></button>
          <span v-if="t.status==='OPEN'" class="co-actions">
            <button v-if="box==='sent'" @click="change(t,'cancel')">撤销</button>
            <template v-else>
              <button v-if="t.issuerDisplayName" :disabled="busy" title="知会发起人，请核对接收人" @click="reply(t.issuerDisplayName)">回复</button>
              <button v-if="!t.readAt" @click="change(t,'read')">标已读</button>
              <button v-if="t.intent!=='AUDIT'" @click="change(t,'complete')">{{t.intent==='ACK'?'确认收到':'完成'}}</button>
            </template>
          </span>
        </footer>
      </article>
      <footer><button :disabled="page===1 || loadingList" @click="page--">上一页</button>{{page}}<button :disabled="!more || loadingList" @click="page++">下一页</button></footer>
    </section>
  </aside>
</div>
<Teleport to="body">
<div v-if="compose || candidates.length" class="co-layer" @click.self="close">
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
<div v-if="message" role="status" class="doc-toast co-toast">
  {{ message }} <button type="button" aria-label="关闭提示" @click="message=''">×</button>
</div>
</Teleport>
</template>
<style>
.collab-bell{position:relative;width:32px;height:32px;border:0;border-radius:7px;display:grid;place-items:center;color:inherit;background:transparent;cursor:pointer}
.collab-bell b{position:absolute;top:-3px;right:-3px;background:#ba281b;color:white;font-size:11px;border-radius:12px;padding:1px 4px}
.co-layer{position:fixed;inset:0;z-index:5100;background:#15294840;display:grid;place-items:center}
.co-panel{box-sizing:border-box;background:white;border-radius:14px;padding:22px;color:#162b49;font:14px/1.5 system-ui;box-shadow:0 18px 70px #0e26452b;overflow:auto;overflow-wrap:anywhere}
.co-panel :is(header,nav,footer),.people label{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.co-panel > header strong{font-size:18px;margin-right:auto}
.co-panel nav{margin:16px 0}
.co-panel footer{margin-top:10px;justify-content:flex-end}
.co-panel :is(input:not([type=checkbox]),button:where(:not(.bill-date *)),select){height:32px;padding:0 10px}
.co-panel :is(input:not([type=checkbox]),button:where(:not(.bill-date *)),select,textarea){box-sizing:border-box;border:1px solid #d4dfea;background:white;color:#203653;border-radius:6px;max-width:100%;font:inherit}
.co-panel button{cursor:pointer}
.co-panel .on,.co-panel button:where(:not(.bill-date *)):hover:enabled{background:#edf4ff;color:#164abe;border-color:#c3d6ff}
.co-panel button.blue{background:#2563eb;color:white;border-color:#2563eb}
.co-panel button:disabled,.co-panel button.blue:disabled{opacity:1;background:#e2e8f0;color:#334155;border-color:#cbd5e1;cursor:default}
.co-panel textarea{height:76px;width:100%;margin-top:14px;padding:8px}
.co-panel article{background:white;border:1px solid #e0e7f2;border-radius:9px;margin:10px 0;padding:14px}
.co-panel .hot,.urgent-flag{color:#a12d12;background:#fff1e8;border-radius:4px;padding:2px 5px;font-size:13px}
.co-panel p,.co-panel small{color:#4c607e;margin:6px 0}
.co-form{position:relative;z-index:2;box-shadow:0 0 0 100vmax #15294855;width:min(575px,96vw);max-height:90vh}
.people{overflow:auto;max-height:235px;border:1px solid #dce4ee;border-radius:8px}
.people label{padding:5px 14px;border-bottom:1px solid #eff3fa;cursor:pointer}
.people label:hover{background:#edf4ff}
.people small{margin-left:auto}
.quiet{padding:24px;text-align:center}
.co-toast{z-index:5200}
[data-slot=doc-collab-action-slot] button,[data-slot=collaboration-banner] button,.watch-chip,.co-card button{background:#eff6ff;color:#1e40af;border:1px solid #bfdbfe;border-radius:5px;cursor:pointer;padding:3px 7px;font-size:12px}
.watch-chip[aria-pressed=true],.urgent-flag{color:#9a3412;background:#ffedd5;border-radius:4px;padding:3px 5px;font-size:12px;font-weight:600}
tr:has(.urgent-flag) td{background:#fff7ed!important}
tr[data-ready-focus=true] td{background:#dbeafe!important}
.co-card{padding:12px;background:#eff6ff;color:#1e40af}
.erp-shell .global-bar button.collab-bell:is([aria-expanded=true],:hover){background:#eaf2ff;color:#1853bc}
.co-rail{position:relative;min-width:0;background:var(--nav-bg);border-left:1px solid #cfdae8;box-sizing:border-box}
.co-resizer{position:absolute;top:0;bottom:0;left:-5px;width:10px;cursor:col-resize;touch-action:none;user-select:none;z-index:2}
.co-resizer::after{content:"";position:absolute;left:3px;top:45%;height:42px;width:3px;border-radius:3px;background:#8499b8}
.erp-shell:has(> .co-rail[data-resizing=true]){user-select:none;cursor:col-resize}
.co-resizer:is(:hover,:focus-visible)::after,.co-rail[data-resizing=true] .co-resizer::after{background:#2563eb;top:0;height:100%;width:2px}
.co-strip{width:100%;height:100%;display:flex;flex-direction:column;align-items:center;gap:10px;padding:16px 0;border:0;background:none;color:#405879;cursor:pointer}
.co-strip:hover{background:#e6efff;color:#184fb1}
.co-strip span{writing-mode:vertical-rl;font-size:13px;letter-spacing:2px}
.co-count{margin-right:6px}
.co-count,.co-strip b{background:#ba281b;color:white;border-radius:10px;padding:2px 5px;font-size:11px}
.co-overlay{justify-items:end;overflow:hidden}
.co-panel.co-drawer{width:100%;height:100%;min-height:0;display:flex;flex-direction:column;padding:0;overflow:hidden;border-radius:0;box-shadow:none;background:#f4f7fb;font-size:13px}
.co-rail .co-drawer{min-width:0;position:absolute;inset:0 0 0 auto}
.co-overlay .co-drawer{width:min(344px,calc(100vw - 24px));box-shadow:-6px 0 24px #17355722}
.co-drawer header{height:var(--shell-height);box-sizing:border-box;flex:none;flex-wrap:nowrap;white-space:nowrap;gap:2px;padding:0 6px;background:white;border-bottom:var(--shell-line)}
.co-panel.co-drawer header button{padding:0 3px;min-width:0;font-size:13px;border-color:transparent;font-weight:500;display:grid;place-items:center}
.co-panel.co-drawer header strong{font-size:14px;margin:0 3px}
.co-sections{display:grid;gap:2px;background:white;padding:5px 7px;border-bottom:var(--shell-line)}
.co-panel.co-drawer .co-sections button{display:flex;justify-content:space-between;align-items:center;height:29px;border:0;padding:0 8px;white-space:nowrap}
.co-panel.co-drawer .co-sections button[aria-pressed=true]{color:#164abe;background:#eaf2ff;font-weight:650}
.co-drawer header .blue{margin-left:auto;height:27px}
.co-drawer nav{margin:7px 9px 0;justify-content:space-between;color:#455b77;font-size:12px}
.co-panel.co-drawer :is(nav,footer) :is(select,button){height:26px;padding-inline:6px;font-size:12px}
.co-list{min-height:0;overflow:auto;overscroll-behavior:contain;padding:0 7px 8px}
.co-list article{padding:8px;margin:7px 0}
.co-list article footer{margin-top:6px}
.co-list article p{margin:4px 0;font-size:12px}
.co-list article.unread > b::before{content:"";display:inline-block;margin:0 6px 2px 0;width:6px;height:6px;background:#2563eb;border-radius:50%}
.co-list footer{gap:5px}
.co-actions{display:flex;gap:5px;flex-wrap:wrap}
.co-panel.co-drawer .co-list footer button.on{width:fit-content;align-self:flex-start;margin-right:auto;max-width:100%;height:auto;min-height:26px;overflow-wrap:anywhere}
.co-list > footer{justify-content:center;gap:10px}
@media (prefers-reduced-motion:no-preference){
  .co-rail[data-resizing=false]{transition:width .16s ease}
  .co-overlay .co-drawer{animation:co-slide .18s ease-out}
  @keyframes co-slide{from{transform:translateX(100%)}}
}
</style>
