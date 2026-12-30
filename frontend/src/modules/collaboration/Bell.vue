<script setup lang="ts">
import { readWithin } from "../../services/readWithin";
import ControlIcon from "../../components/ui/ControlIcon.vue";
import BillDate from "../../components/BillDate.vue";
import {inject,reactive,ref,watch,computed,onBeforeUnmount} from "vue";
import {collaborationKey,stateName,qualityTarget,type Task} from "./collaboration";
import {sectionPage,taskSections,type TaskSection,type TaskPage} from "./taskSections";
import {useTabStore} from "../../stores/tabs";
import {purchaseRequestId} from "../../services/documentApi";
import {modalLayer} from "../workspace/overlayStack";
import { railSize, useCollaborationRail } from "./useCollaborationRail";
const props=defineProps<{user:string;account:string;mobile?:boolean}>();
const emit=defineEmits<{jump:[task:Task,line?:number];railWidth:[width:number]}>();
const c=inject(collaborationKey)!;
const {activeTabId}=useTabStore();
const {count,drawer,compose,link,message,candidates,pending}=c;
const {desktop,overlay,showBell,occupiedWidth,width,drag,toggle,resize,start,move,finish,cancelPointer}=useCollaborationRail(props.user,props.account,drawer,props.mobile);
watch(occupiedWidth,value=>emit("railWidth",value),{immediate:true});
type Person={userId:string;displayName:string;departmentId:string|null;departmentName:string|null;roleId:string;roleName:string};
function panel(){
  return {page:1,total:0,rows:[] as Task[],more:false,loading:false,failed:false};
}
const panels=reactive({inbox:panel(),sent:panel(),notices:panel()});
const sections=Object.keys(taskSections) as TaskSection[];
// Desktop shows all sections. Mobile shares the same independently paged lists.
const box=ref<TaskSection>("inbox"), status=ref("OPEN");
const page=computed(()=>panels[box.value].page);
const selected=ref<string[]>([]),people=ref<Person[]>([]),search=ref(""),dept=ref(""),role=ref(""),p=ref(1);
const departments=ref(new Map<string,string>()),groups=ref(new Map<string,string>());
const busy=c.writing,remark=ref(""),due=ref(""),intent=ref("HANDLE");
let key="", alive=true;
onBeforeUnmount(()=>{
  alive=false;
  cancelJump();
  stopRecipients();
});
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
watch(message,(m,_,cleanup)=>{
  if(m){const t=setTimeout(()=>message.value="",4200);cleanup(()=>clearTimeout(t));}
},{immediate:true});
const responding=ref<Task>();
const unavailable="原发起人已停用或不可接收，无法直接回复";
const canSend=computed(()=>!busy.value && selected.value.length>0 && selected.value.length<=50
  && (!responding.value || responding.value.issuerEnabled) && (!!link.value || !!remark.value.trim()));
const mobileSections={inbox:"待我处理",notices:"我关注的",sent:"我发起的"};
const expanded=reactive(new Set<string>());
function toggleRemark(id:string){
  if(!expanded.delete(id))expanded.add(id);
}
async function reply(t:Task) {
  if(busy.value || compose.value)return;
  cancelJump();
  const controller=jumpRequest=new AbortController();
  try {
    const original=await readWithin(signal=>c.read<Task>("collaboration/tasks/"+t.id,signal),controller.signal);
    if(controller.signal.aborted || !alive)return;
    if(!original.issuerEnabled || !original.issuerUserId || original.issuerUserId!==t.issuerUserId) {
      message.value=unavailable;
      return;
    }
    c.begin();
    intent.value="ACK";
    responding.value=original;
    selected.value=[original.issuerUserId];
  } catch(e) {
    if(!controller.signal.aborted && alive) {
      if((e as {status?:number}).status===404)message.value=unavailable;
      else c.fail(e);
    }
  } finally {if(jumpRequest===controller)jumpRequest=undefined;}
}
watch(drawer,open=>{if(open)c.refresh();});
watch([status,c.scope,()=>props.account],()=>{
  for(const key of sections)Object.assign(panels[key],panel());
},{flush:"sync"});
for(const key of sections){
  const list=panels[key];
  watch([drawer,status,c.revision,c.scope,()=>props.account,()=>list.page],(_,__,cleanup)=>{
    if(!drawer.value || !props.account)return;
    const controller=new AbortController();
    cleanup(()=>controller.abort());
    function read(query:URLSearchParams){
      const path="collaboration/tasks?"+query;
      return readWithin(signal=>c.read<TaskPage<Task>>(path,signal),controller.signal);
    }
    list.loading=true;
    list.failed=false;
    sectionPage<Task>(key,list.page,status.value,read).then(result=>{
      if(controller.signal.aborted)return;
      if(list.page>1 && !result.rows.length)list.page=Math.max(1,Math.ceil(result.total/30));
      else Object.assign(list,result);
      // A refresh can revoke the reply target while the draft is open.
      const target=responding.value;
      if(compose.value && target && !busy.value){
        const current=result.rows.find(row=>row.id===target.id && row.issuerUserId===target.issuerUserId);
        if(current){
          if(target.issuerEnabled && !current.issuerEnabled)message.value=unavailable;
          target.issuerEnabled=current.issuerEnabled;
          target.issuerDisplayName=current.issuerDisplayName;
        }
      }
    }).catch(e=>{
      if(controller.signal.aborted)return;
      list.failed=true;
      list.total=0;
      list.rows=[];
      list.more=false;
      c.fail(e);
    }).finally(()=>{if(!controller.signal.aborted)list.loading=false;});
  },{immediate:true});
}
function turn(section:TaskSection,delta:number){
  box.value=section;
  const list=panels[section];
  list.page+=delta;
  list.rows=[];
  list.more=false;
}
watch(compose,open=>{
  responding.value=undefined;
  people.value=[];selected.value=[];dept.value=role.value=search.value=remark.value=due.value="";
  departments.value.clear();groups.value.clear();p.value=1;
  if(open){intent.value=link.value?.draft?"AUDIT":"HANDLE";key=purchaseRequestId();}
},{flush:"sync"});
watch(intent,()=>{selected.value=[];dept.value=role.value="";departments.value.clear();groups.value.clear();},{flush:"sync"});
watch([dept,role,search,intent],()=>{p.value=1;});
let recipientSequence=0;
const stopRecipients=watch([compose,responding,dept,role,search,intent,p,link,c.scope,activeTabId],(_,__,cleanup)=>{
  people.value=[];
  if(!compose.value || responding.value)return;
  const seq=++recipientSequence, controller=new AbortController();
  const scope=c.scope.value, tab=activeTabId.value;
  const current=()=>alive && compose.value && seq===recipientSequence && !controller.signal.aborted
    && scope===c.scope.value && tab===activeTabId.value;
  const timer=setTimeout(async()=>{
    const q=new URLSearchParams({q:search.value,page:String(p.value),size:"30",intent:intent.value});
    if(link.value)q.set("docType",link.value.docType);
    if(dept.value)q.set("departmentId",dept.value);
    if(role.value)q.set("roleId",role.value);
    try{
      const rows=await readWithin(signal=>c.read<Person[]>("collaboration/recipients?"+q,signal),controller.signal);
      if(!current())return;
      people.value=rows;
      for(const u of rows){
        if(u.departmentId)departments.value.set(u.departmentId,u.departmentName!);
        groups.value.set(u.roleId,u.roleName);
      }
    }catch(e){if(current())c.fail(e);}
  },200);
  cleanup(()=>{clearTimeout(timer);controller.abort();});
},{flush:"sync"});
async function runWrite(work:()=>Promise<void>){
  if(busy.value)return;
  cancelJump();
  const owner=c.scope.value;
  busy.value=true;
  try{await work();}catch(e){
    if(alive && owner===c.scope.value){
      if(responding.value && (e as Error)?.message===unavailable)responding.value.issuerEnabled=false;
      c.fail(e);
      if([404,409].includes((e as {status:number}).status))c.refresh();
    }
  }finally{if(owner===c.scope.value)busy.value=false;}
}
function send(){
  if(!canSend.value)return;
  void runWrite(async()=>{
    const recipients=[...selected.value];
    const receipt=await c.request<{ids?:unknown}>("collaboration/tasks",{requestId:key,replyToTaskId:responding.value?.id,taskType:intent.value==="ACK"?"NOTICE":"TODO",intent:intent.value,
      docType:link.value?.docType,docId:link.value?.docId,remark:remark.value,dueDate:due.value||null,recipients});
    const ids=receipt?.ids;
    if(!Array.isArray(ids) || ids.length!==recipients.length ||
       !ids.every(id=>typeof id==="string" && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id)) ||
       new Set(ids.map(id=>id.toLowerCase())).size!==ids.length)
      throw Error("发送结果未确认，请保留内容并重试。");
    if(!alive)return;
    compose.value=false;message.value="已发送";c.refresh();
  });
}
function change(t:Task,action:string){
  void runWrite(async()=>{await c.request("collaboration/tasks/"+t.id+"/"+action,{expectedVersion:t.version});if(alive)c.refresh();});
}
let jumpRequest:AbortController|undefined, jumpSequence=0;
function cancelJump(){
  jumpRequest?.abort();
  jumpRequest=undefined;
}
watch([drawer,compose,box,status,page,c.scope,()=>props.account,candidates,activeTabId],cancelJump,{flush:"sync"});

async function jump(t:Task,origin:TaskSection=box.value){
  if(!drawer.value || compose.value || candidates.value.length || busy.value)return;
  cancelJump();
  if(props.mobile && !qualityTarget(t)){
    message.value="请在电脑端处理该单据";
    return;
  }
  box.value=origin;
  const seq=++jumpSequence, controller=new AbortController();
  jumpRequest=controller;
  const section=box.value, scope=c.scope.value, tab=activeTabId.value;
  const current=()=>alive && jumpRequest===controller && seq===jumpSequence && !controller.signal.aborted && drawer.value
    && section===box.value && scope===c.scope.value && tab===activeTabId.value;
  try{
    // One deadline for the entire jump, including an optional plan line lookup.
    const result=await readWithin(async signal=>{
      const task=await c.read<Task>("collaboration/tasks/"+t.id,signal);
      signal.throwIfAborted();
      if(!current())return;
      if(qualityTarget(task))return {task,line:undefined};
      if(!task.docNo || !task.docType || task.status==="CANCELLED")throw Error("单据不可访问或提醒已失效");
      let line:number|undefined;
      if(task.planLineId){
        const rows=await c.read<{planLineId:string;lineNo:number}[]>("collaboration/plan-lines?planId="+task.docId,signal);
        signal.throwIfAborted();
        if(!current())return;
        line=rows.find(l=>l.planLineId===task.planLineId)?.lineNo;
        if(!line)throw Error("计划行已变化，请刷新");
      }
      return {task,line};
    },controller.signal);
    if(!result || !current())return;
    const {task,line}=result;
    if(!desktop.value) drawer.value=false;
    emit("jump",task,line);
  }catch(e){if(current())c.fail(e);}
  finally{if(jumpRequest===controller)jumpRequest=undefined;}
}
</script>
<template>
<Teleport v-if="!mobile" defer to="#shell-topbar-collab-slot">
  <button v-if="showBell" type="button" class="collab-bell" data-testid="collab-bell" aria-label="协同待办" :aria-expanded="drawer"
    :title="drawer ? '收起协同待办' : '展开协同待办'" :disabled="!account" @click="toggle">
    <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M6 10a6 6 0 0 1 12 0c0 5 2 6 2 7H4c0-1 2-2 2-7ZM10 20q2 3 4 0M12 2v2"/></svg>
    <b v-if="count">{{count>99?'99+':count}}</b>
  </button>
</Teleport>
<div v-if="!showBell || drawer" :class="!overlay ? 'co-rail' : 'co-layer co-overlay'"
  :style="!overlay ? {width:occupiedWidth+'px'} : undefined"
  :data-mobile="mobile" :data-resizing="!!drag" @click.self="overlay && close()">
  <button v-if="!drawer" type="button" class="co-strip" aria-label="展开协同待办" title="展开协同待办" :disabled="!account" @click="toggle">
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><path d="M4 4h16v13H10l-6 4zM8 10l3 3 5-6"/></svg>
    <b v-if="count">{{count>99?'99+':count}}</b>
    <span>协同待办</span>
    <svg width="16" height="16" viewBox="0 0 16 16" stroke="currentColor" fill="none" stroke-width="1.6"><path d="M10 3 5 8l5 5"/></svg>
  </button>
  <div v-if="desktop && drawer" class="co-resizer" role="separator" tabindex="0" aria-label="调整协同待办宽度"
    aria-orientation="vertical" :aria-valuemin="railSize.min" :aria-valuemax="railSize.max" :aria-valuenow="width"
    title="拖动调宽，双击重置" @pointerdown="start" @pointermove="move" @pointerup="finish"
    @pointercancel="cancelPointer" @lostpointercapture="cancelPointer"
    @dblclick="resize()" @keydown.left.prevent="resize(width+10)" @keydown.right.prevent="resize(width-10)"></div>
  <aside ref="inbox" v-if="drawer" class="co-panel co-drawer" :inert="compose || !!candidates.length"
    :role="!overlay ? undefined : 'dialog'" :aria-modal="!overlay ? undefined : true" aria-label="协同待办">
    <header>
      <strong>协同待办</strong>
      <b v-if="count" class="co-count">{{count>99?'99+':count}}</b>
      <ModalClose v-if="overlay" inline :disabled="busy" @close="close" />
      <button v-else type="button" class="co-collapse" aria-label="收起协同待办" title="收起协同待办" @click="toggle">
        <svg width="16" height="16" viewBox="0 0 16 16" stroke="currentColor" stroke-width="1.5" fill="none"><path d="m4 3 5 5-5 5M12 2v12"/></svg>
      </button>
    </header>
    <div class="co-compose">
      <button type="button" class="uc-btn compose-trigger" data-kind="default" title="发起任务 / 知会"
        :disabled="busy" @click="c.begin()">+ 发起任务</button>
    </div>
    <nav v-if="mobile" class="co-tabs" aria-label="协同分区">
      <button v-for="(title,key) in mobileSections" :key="key" type="button" :aria-pressed="key===box" @click="box=key">
        {{title}}<span v-if="panels[key].total"> {{panels[key].total}}</span>
      </button>
    </nav>
    <div class="co-sections">
      <section v-for="(list,section) in panels" v-show="!mobile || section===box" :key="section" class="co-section" :aria-label="taskSections[section]"
        @pointerdown.capture="box=section" @focusin.capture="box=section">
        <h3>{{taskSections[section]}}<span title="总条数">{{list.failed?'—':list.loading && !list.rows.length?'…':list.total}}</span></h3>
        <div :key="status+list.page" class="co-list" :aria-busy="list.loading">
          <p v-if="!list.rows.length" class="quiet">{{list.loading?'加载中…':list.failed?'读取失败':list.more||list.page>1?'本页暂无事项':section==='notices'?'暂无关注动态':'暂无任务'}}</p>
          <article v-for="t in list.rows" :key="t.id" :class="{unread:section!=='sent' && t.status==='OPEN' && !t.readAt}">
            <b :class="{hot:['READY','ARRIVAL'].includes(t.intent)}">{{t.summary}}</b>
            <p>{{section==='sent'?t.assigneeDisplayName:t.issuerDisplayName||'系统提醒'}} · {{t.status==='OPEN'?(t.readAt?'已读':'未读'):t.status==='DONE'?'已完成':'已撤销'}}</p>
            <p v-if="t.dueDate">{{t.dueDate}} 到期</p>
            <small v-if="section==='sent' && t.status==='OPEN' && t.assigneeEnabled===false" class="hot">接收人已停用/权限变更（可撤销）</small>
            <small v-if="(t.intent==='AUDIT' || t.summaryCode==='OPEN_SALES_REVIEW') && t.status==='OPEN'">待审核单据后自动办结</small>
            <footer><button v-if="qualityTarget(t)" class="on" @click="jump(t,section)">查看检验单 <ControlIcon name="external" /></button><button v-else-if="t.docNo && t.status!=='CANCELLED'" class="on" @click="jump(t,section)">{{t.docNo}} <ControlIcon name="external" /></button>
              <span v-if="t.status==='OPEN'" class="co-actions">
                <button v-if="section==='sent'" :disabled="busy" @click="change(t,'cancel')">撤销</button>
                <template v-else>
                  <button v-if="t.issuerUserId" :disabled="busy" title="知会发起人" @click="reply(t)">回复</button>
                  <button v-if="!t.readAt" :disabled="busy" @click="change(t,'read')">标已读</button>
                  <button v-if="t.intent!=='AUDIT' && t.summaryCode!=='OPEN_SALES_REVIEW'" :disabled="busy" @click="change(t,'complete')">{{t.intent==='ACK'?'确认收到':'完成'}}</button>
                </template>
              </span>
            </footer>
            <template v-if="t.remark && (section==='sent'||!t.docId)">
              <p class="remark" :class="{expanded:expanded.has(t.id)}">{{t.remark}}</p>
              <button v-if="t.remark.length>30 || t.remark.includes('\n')" class="co-expand" :aria-expanded="expanded.has(t.id)"
                @click="toggleRemark(t.id)">{{expanded.has(t.id)?'收起':'展开'}}</button>
            </template>
          </article>
          <footer v-if="list.page>1 || list.more">
            <button :disabled="list.page===1 || list.loading" @click="turn(section,-1)">上一页</button>{{list.page}}
            <button :disabled="!list.more || list.loading" @click="turn(section,1)">下一页</button>
          </footer>
        </div>
      </section>
    </div>
    <nav class="co-status"><span>任务状态</span>
      <select v-model="status" aria-label="任务状态"><option value="OPEN">待处理</option><option value="DONE">已完成</option><option value="CANCELLED">已撤销</option><option value="">全部</option></select>
    </nav>
  </aside>
</div>
<Teleport to="body">
<div v-if="compose || candidates.length" class="co-layer" @click.self="!compose && close()">
  <form ref="modal" v-if="compose" class="co-panel co-form" :data-mobile="mobile" role="dialog" aria-modal="true" aria-label="发起任务" @submit.prevent="send">
    <header><strong>发起任务 / 知会</strong>{{link?.docNo}}<ModalClose inline :disabled="busy" @close="close" /></header>
    <nav><span class="co-select"><select :disabled="!!responding || busy" v-model="intent" aria-label="事项类型"><option value="HANDLE">处理待办</option><option v-if="link?.draft" value="AUDIT">审核待办</option><option value="ACK">知会</option></select><ControlIcon v-if="mobile" name="down" /></span>
      <label>到期日 <BillDate v-model="due" :disabled="busy" placeholder="年-月-日" /></label></nav>
    <p v-if="responding">回复给 <strong>{{responding.issuerDisplayName}}</strong><span v-if="!responding.issuerEnabled" class="hot"> 暂不可接收</span></p>
    <template v-else>
    <nav><input type="search" v-model="search" :disabled="busy" maxlength="100" placeholder="搜索接收人">
      <span class="co-select"><select v-model="dept" :disabled="busy" aria-label="部门"><option value="">全部部门</option><option v-for="[id,name] in departments" :key="id" :value="id">{{name}}</option></select><ControlIcon v-if="mobile" name="down" /></span>
      <span class="co-select"><select v-model="role" :disabled="busy" aria-label="权限用户组"><option value="">全部权限组</option><option v-for="[id,name] in groups" :key="id" :value="id">{{name}}</option></select><ControlIcon v-if="mobile" name="down" /></span></nav>
    <div class="people"><label v-for="u in people" :key="u.userId"><input type="checkbox" v-model="selected" :disabled="busy" :value="u.userId">{{u.displayName}}<small>{{u.departmentName||'未分配部门'}} · {{u.roleName}}</small></label>
      <p v-if="!people.length" class="quiet">本页暂无符合条件的接收人</p></div>
    <footer>已选 {{selected.length}} 人<button type="button" :disabled="busy || p===1" @click="p--">上一页</button>{{p}}<button type="button" :disabled="busy || people.length<30 || p>=200" @click="p++">下一页</button></footer>
    </template>
    <textarea :disabled="busy" v-model.trim="remark" maxlength="1000" :placeholder="link?'个人备注（仅自己可见）':'事项内容'"></textarea>
    <footer><button class="blue" :disabled="!canSend">发送</button></footer>
  </form>
  <div ref="picker" v-if="candidates.length && !compose" class="co-panel co-form" role="dialog" aria-label="选择计划行">
    <header><strong>选择计划产品行</strong><ModalClose inline :disabled="busy" @close="close" /></header>
    <article v-for="l in candidates" :key="l.planLineId">{{l.planNo}} · 第 {{l.lineNo}} 行 · {{l.productCode}} {{l.productName}}
      <button :disabled="pending||(!l.eligible&&!l.watching)" @click="c.toggle(l)">{{stateName(l)}}{{l.watching?' · 取消':''}}</button></article>
  </div>
</div>
<div v-if="message" role="status" class="doc-toast co-toast" :data-mobile="mobile" @click.stop>
  {{ message }} <ModalClose inline aria-label="关闭提示" @close="message=''" />
</div>
</Teleport>
</template>
<style>
.collab-bell{position:relative;width:32px;height:32px;border:0;border-radius:7px;display:grid;place-items:center;color:inherit;background:transparent;cursor:pointer}
.collab-bell b{position:absolute;top:-3px;right:-3px;background:#ba281b;color:white;font-size:11px;border-radius:12px;padding:1px 4px}
.co-layer{position:fixed;inset:0;z-index:5100;background:#15294840;display:grid;place-items:center}
.co-panel,.co-rail{--co-blue:var(--uc-primary)}
.co-panel{box-sizing:border-box;background:white;border-radius:14px;padding:22px;color:#162b49;font:14px/1.5 system-ui;box-shadow:0 18px 70px #0e26452b;overflow:auto;overflow-wrap:anywhere}
.co-panel :is(header,nav,footer),.people label{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.co-panel > header strong{font-size:18px;margin-right:auto}
.co-panel nav{margin:16px 0}
.co-panel footer{margin-top:10px;justify-content:flex-end}
.co-panel :is(input:not([type=checkbox]),button:where(:not(.bill-date *)),select){height:32px;padding:0 10px}
.co-panel :is(input:not([type=checkbox]),button:where(:not(.bill-date *)),select,textarea){box-sizing:border-box;border:1px solid #d4dfea;background:white;color:#203653;border-radius:6px;max-width:100%;font:inherit}
.co-panel button{cursor:pointer}
.co-panel .on,.co-panel button:where(:not(.bill-date *,.co-tabs *,.compose-trigger,.co-expand,.blue)):hover:enabled{background:#edf4ff;color:#164abe;border-color:#c3d6ff}
.co-panel button:disabled{opacity:1;background:var(--uc-disabled-bg);color:var(--uc-disabled-text);border-color:var(--uc-disabled-border);cursor:not-allowed}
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
.doc-toast.co-toast{z-index:5200;pointer-events:auto;box-sizing:border-box;left:50%;transform:translateX(-50%)}
.doc-toast.co-toast[data-mobile=true] > button.modal-close{min-width:44px;min-height:44px;width:44px;height:44px}
.co-list article .remark{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:3;overflow:hidden;overflow-wrap:anywhere;white-space:pre-wrap}
.co-list article .remark.expanded{display:block;max-height:10em;overflow:auto;overscroll-behavior:contain}
.co-list article button.co-expand{
  height:26px;padding:0 4px;margin-bottom:4px;border:0;background:transparent;color:var(--co-blue);font-size:12px;line-height:1.4}
.co-list article button.co-expand:hover{text-decoration:underline}
.co-actions,.co-list article,.co-panel footer>*{min-width:0;max-width:100%}
.co-panel.co-form[data-mobile=true]{padding:16px;max-height:92dvh}
.co-overlay[data-mobile=true] .co-drawer{width:min(100vw,480px);padding:env(safe-area-inset-top) 0 env(safe-area-inset-bottom);font-size:15px}
.co-overlay[data-mobile=true] .co-drawer header{height:52px;padding-inline:14px;justify-content:flex-start}
.co-overlay[data-mobile=true] .co-drawer header strong{font-size:18px}
.co-overlay[data-mobile=true] .co-sections{display:flex;flex-direction:column}
.co-overlay[data-mobile=true] .co-section{flex:1}
.co-overlay[data-mobile=true] h3{display:none}
.co-overlay[data-mobile=true] .co-list article{padding:14px;margin:14px 4px}
.co-overlay[data-mobile=true] .co-list article p{font-size:14px}
.mw .mw-tasks{position:relative;border-color:#60748c}
.mw .mw-tasks .co-count{position:absolute;top:8px;left:36px;white-space:nowrap;border:2px solid white;font-size:12px;padding:0 5px}
.co-overlay[data-mobile=true] .co-tabs button span{margin-left:5px;font-variant-numeric:tabular-nums;white-space:nowrap}
.co-overlay[data-mobile=true] .co-tabs{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px}
.co-overlay[data-mobile=true] .co-panel.co-drawer :is(button,select),.co-form[data-mobile=true] :is(button,input:not([type=checkbox]),select,textarea){
  min-height:44px;height:auto;padding:6px 8px;font-size:14px;border-color:#60748c;overflow-wrap:anywhere}
.co-overlay[data-mobile=true] .co-drawer .co-tabs button[aria-pressed=true]{
  background:var(--co-blue);border-color:var(--co-blue);color:white;font-weight:600}
.co-overlay[data-mobile=true] .co-drawer .co-tabs button[aria-pressed=false]{
  background:white;border-color:#74859b;color:#334155}
.co-overlay[data-mobile=true] .co-drawer .co-status{
  position:relative;border-top:1px solid #e2e8f0;box-shadow:0 -2px 8px rgba(15,23,42,.05)}
.co-overlay[data-mobile=true] .co-drawer .co-list{padding-bottom:32px;scroll-padding-bottom:32px}
.co-overlay[data-mobile=true] .co-drawer button.co-expand{padding-inline:4px;margin-bottom:0}
.co-form[data-mobile=true] :is(input,textarea)::placeholder{color:#455b77;opacity:1}
.co-form[data-mobile=true] .people label{min-height:44px;box-sizing:border-box}
.co-form[data-mobile=true] .people input{width:20px;height:20px;accent-color:var(--co-blue)}
.co-form[data-mobile=true] nav{gap:8px}
.co-form[data-mobile=true] nav input[type=search]{width:100%}
.co-form[data-mobile=true] .co-select{position:relative;min-width:0;flex:1}
.co-form[data-mobile=true] .co-select select{appearance:none;width:100%;padding-right:32px}
.co-form[data-mobile=true] .co-select svg{
  position:absolute;right:10px;top:50%;transform:translateY(-50%);pointer-events:none;color:#49576a}
.co-form[data-mobile=true] .bill-date > input{padding-right:36px !important}
.co-form[data-mobile=true] .bill-date button.bill-date-icon{width:36px;padding:0}
.co-form[data-mobile=true] .blue{width:100%}
.co-panel.co-form button.blue:enabled{background:var(--co-blue);color:white;border-color:var(--co-blue)}
.co-panel.co-form button.blue:disabled{background:var(--uc-disabled-bg);color:var(--uc-disabled-text);border-color:var(--uc-disabled-border)}
.co-form[data-mobile=true] .people{border-color:#60748c}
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
.co-resizer:is(:hover,:focus-visible)::after,.co-rail[data-resizing=true] .co-resizer::after{background:var(--co-blue);top:0;height:100%;width:2px}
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
.co-drawer header .co-collapse{margin-left:auto;padding:0;width:30px;border-color:transparent;display:grid;place-items:center}
.co-panel.co-drawer header strong{font-size:14px;margin:0 3px}
.co-compose{flex:none;padding:7px 9px;background:white}
.co-drawer .compose-trigger{width:100%;white-space:nowrap}
.co-panel.co-drawer .co-compose button.compose-trigger:enabled{background:white;color:var(--co-blue);border:1px solid currentColor}
.co-drawer .compose-trigger:enabled:is(:hover,:focus-visible){box-shadow:inset 0 0 0 1px currentColor}
.co-sections{flex:1;min-height:0;display:grid;grid-template-rows:repeat(3,minmax(0,1fr))}
.co-section{min-height:0;min-width:0;display:flex;flex-direction:column;border-top:1px solid #cfdae8}
.co-section h3{display:flex;align-items:center;justify-content:space-between;margin:0;padding:6px 10px;color:#203653;font-size:13px;background:white;border-bottom:var(--shell-line)}
.co-section h3 span{background:#eaf2ff;color:#164abe;border-radius:10px;font-size:12px;min-width:12px;padding:0 5px;text-align:center}
.co-list .quiet{padding:12px 4px;font-size:12px}
.co-drawer nav{flex:none;margin:0;padding:7px 9px;border-top:var(--shell-line);background:white;justify-content:space-between;color:#455b77;font-size:12px}
.co-panel.co-drawer :is(nav,footer) :is(select,button){height:26px;padding-inline:6px;font-size:12px}
.co-list{flex:1;min-height:0;overflow:auto;overscroll-behavior:contain;padding:0 7px 8px}
.co-list article{padding:8px;margin:7px 0}
.co-list article footer{margin-top:4px}
@media (max-height:800px){
  :is(.co-rail,.co-overlay):not([data-mobile=true]) .co-list article .remark{line-height:16px}
}
.co-list article p{margin:4px 0;font-size:12px}
.co-list article.unread > b::before{content:"";display:inline-block;margin:0 6px 2px 0;width:6px;height:6px;background:var(--co-blue);border-radius:50%}
.co-list footer{gap:5px}
.co-actions{display:flex;gap:5px;flex-wrap:wrap}
.co-panel.co-drawer .co-list footer button.on{width:fit-content;align-self:flex-start;margin-right:auto;max-width:100%;height:auto;min-height:26px;overflow-wrap:anywhere}
.co-list > footer{justify-content:center;gap:10px}
@media (prefers-reduced-motion:no-preference){
  .co-rail[data-resizing=false]{transition:width .16s ease}
  .co-overlay .co-drawer{animation:co-slide .18s ease-out}
  @keyframes co-slide{from{transform:translateX(100%)}}
}
.co-overlay[data-mobile=true] .co-panel.co-drawer button.modal-close.modal-close,
.co-panel.co-form[data-mobile=true] button.modal-close.modal-close {
  width:44px;min-width:44px;height:44px;min-height:44px;padding:0;
}
</style>
