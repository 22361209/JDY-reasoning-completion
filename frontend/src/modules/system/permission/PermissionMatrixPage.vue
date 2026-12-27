<script setup lang="ts">
import { nextTick, onBeforeUnmount,watch,computed, ref } from "vue";
import {modalLayer, restoreFocus} from "../../workspace/overlayStack";
import PermissionMatrixTable from "../../../shared/ui-constitution/PermissionMatrixTable.vue";
import type { Group } from "../user/useUserManagementPage";
import { organizationRequest, type PermissionCatalogItem } from "../../../services/systemApi";
import { cycleRoleFocus, missingReads } from "./usePermissionMatrixPage";
const props=defineProps<{roles:Group[];permissions:PermissionCatalogItem[];reload:()=>Promise<void>}>();
const controller=new AbortController();
const api=<T,>(path:string,method?:string,body?:unknown)=>organizationRequest<T>(path,method,body,controller.signal);
onBeforeUnmount(()=>controller.abort());
const fresh=():Group=>({id:"",code:"",name:"",enabled:true,version:0,builtIn:false,deletable:false,memberCount:0,permissionCodes:[]});
const group=ref(fresh()), snapshot=ref(""), busy=ref(false), error=ref("");
const members=ref<{displayName:string;departmentName:string;accounts:string}[]>(), page=ref(1);
const original=computed(()=>props.roles.find(g=>g.id===group.value.id));
// Preserve the server-issued role editor catalog; never manufacture actions from object names.
const assignable = computed(() => group.value.identityOnly || busy.value ? [] : props.permissions.map(p => p.permissionCode));
const missing=computed(()=>missingReads(props.permissions,group.value.permissionCodes));
const dialog=ref<HTMLElement>();
function closeMembers(){if(!busy.value)members.value=undefined;}
watch(dialog,(el,_,cleanup)=>{if(el)cleanup(modalLayer(el,closeMembers));},{flush:"post"});
const signature=(g:Group)=>JSON.stringify({...g,permissionCodes:[...g.permissionCodes].sort()});
const dirty=computed(()=>!!snapshot.value && snapshot.value!==signature(group.value));
const action=ref<"新建用户组"|"复制当前组"|"删除用户组"|"放弃更改">();
const form=ref<HTMLElement>(), name=ref(""), code=ref("");
const modalOpen=computed(()=>!!action.value || !!members.value);
watch(modalOpen,(opened,_,cleanup)=>{
  if(!opened) return;
  const trap=(event:KeyboardEvent)=>{
    const root=form.value??dialog.value;
    if(root?.getClientRects().length) cycleRoleFocus(event,root);
  };
  window.addEventListener("keydown",trap,true);
  cleanup(()=>window.removeEventListener("keydown",trap,true));
});
let returnTarget:HTMLElement|null=null;
function rememberTrigger() {
  if(!returnTarget && document.activeElement instanceof HTMLElement) returnTarget=document.activeElement;
}
watch([modalOpen,busy],async()=>{
  if(modalOpen.value || busy.value || !returnTarget) return;
  await nextTick();
  if(modalOpen.value || busy.value || !returnTarget) return;
  restoreFocus(returnTarget);
  returnTarget=null;
},{flush:"post"});
let proceed:(()=>void)|undefined;
function closeAction(){
  if(busy.value) return;
  action.value=undefined;
  proceed=undefined;
  error.value="";
}
watch(form,(el,_,cleanup)=>{if(el)cleanup(modalLayer(el,closeAction));},{flush:"post"});
function mayLeave(next:()=>void) {
  if(busy.value || modalOpen.value) return;
  if(!dirty.value) return next();
  error.value="";
  proceed=next;
  rememberTrigger();
  action.value="放弃更改";
}
function open(mode:"新建用户组"|"复制当前组"|"删除用户组") {
  mayLeave(()=>{
    error.value=name.value=code.value="";
    rememberTrigger();
    action.value=mode;
  });
}
defineExpose({mayLeave,dirty,modalOpen});
function select(item=fresh(),force=false):void {
  if(!force) return mayLeave(()=>select(item,true));
  group.value={...item,permissionCodes:[...item.permissionCodes]};
  snapshot.value=signature(group.value);
  error.value="";
}
select(props.roles[0]);
async function execute(work:()=>Promise<void>) {
  if(busy.value) return;
  busy.value=true;
  error.value="";
  try { await work(); }
  catch(e) { if(controller.signal.aborted)return; error.value=e instanceof Error?e.message:"操作失败"; }
  finally { busy.value=false; }
}
function showMembers(n:number) {
  if(!modalOpen.value && !busy.value) rememberTrigger();
  void execute(async()=>{
    members.value=await api("roles/"+group.value.code+"/members?page="+n);
    page.value=n;
  });
}
function refresh() {
  mayLeave(()=>void execute(()=>reloadGroup(group.value.code,"已刷新")));
}
async function reloadGroup(target:string,message="已保存") {
  await props.reload();
  select(props.roles.find(r=>r.code===target)||props.roles[0],true);
  error.value=message;
}
function saveSelectedRole() {
  const g=group.value;
  if(busy.value || modalOpen.value || !g.id) return;
  void execute(async()=>{
    const changed=JSON.stringify([...g.permissionCodes].sort())!==JSON.stringify([...(original.value?.permissionCodes??[])].sort());
    await api("roles/"+g.code,"PATCH",{name:g.name,enabled:g.enabled,expectedVersion:g.version,expectedRoleId:g.id,
      permissionCodes:changed?g.permissionCodes:undefined});
    await reloadGroup(g.code);
  });
}
function confirmRoleModal() {
  if(busy.value || !action.value) return;
  if(action.value==="放弃更改") {
    const next=proceed;
    closeAction();
    select(original.value,true);
    next?.();
    return;
  }
  const g=group.value;
  const remove=action.value==="删除用户组";
  const target=remove?g.code:code.value.trim().toUpperCase();
  void execute(async()=>{
    if(remove) {
      if(!g.id || !g.deletable || g.memberCount>0) throw Error("当前用户组不可删除");
      const query=new URLSearchParams({expectedVersion:String(g.version),expectedRoleId:g.id});
      try {
        await api("roles/"+g.code+"?"+query,"DELETE");
      } catch(e) {
        if(!(e instanceof Error) || !("status" in e) || e.status!==409 || dirty.value) throw e;
        action.value=undefined;
        try { await reloadGroup(g.code,e.message); }
        catch { throw Error(e.message+"。列表刷新失败，请手动刷新"); }
        return;
      }
    } else {
      if(!name.value.trim()) throw Error("请输入用户组名称");
      if(!/^[A-Za-z][A-Za-z0-9_-]{0,79}$/.test(code.value.trim())) throw Error("编码须以英文字母开头，只能包含英文字母、数字、下划线和连字符");
      if(props.roles.some(r=>r.code===target)) throw Error("该编码已使用，请更换");
      await api("roles","POST",{name:name.value.trim(),code:target,permissionCodes:action.value==="复制当前组"?g.permissionCodes:[]});
    }
    action.value=undefined;
    await reloadGroup(target,remove?"已删除":"已保存");
  });
}
</script>
<template>
  <div class="layout role-layout">
    <aside :inert="modalOpen" :aria-hidden="modalOpen || undefined">
      <div class="row"><button class="uc-btn" @click="open('新建用户组')">+ 新建用户组</button><button :disabled="!group.id || !!missing.length" @click="open('复制当前组')">复制当前组</button><button :disabled="busy" @click="refresh">刷新</button></div>
      <button class="item" v-for="g in roles" :key="g.id" :class="{chosen:group.id===g.id}" @click="select(g)">
        <span>{{g.name}} <small>{{g.code}}</small></span><small>{{!g.deletable?'系统核心 · ':g.builtIn?'预置 · ':''}}{{g.enabled?g.memberCount+' 人':'已停用'}}</small>
      </button>
    </aside>
    <main :inert="modalOpen" :aria-hidden="modalOpen || undefined">
      <fieldset :disabled="busy">
        <div class="row">
          <input v-model.trim="group.name" maxlength="120" placeholder="用户组名称" aria-label="用户组名称">
          <input v-model.trim="group.code" :disabled="!!group.id" maxlength="80" placeholder="用户组编码" aria-label="用户组编码">
          <label><input type="checkbox" v-model="group.enabled" :disabled="!group.id || group.code==='ADMIN' || group.identityOnly">启用</label>
          <button v-if="group.id" @click="showMembers(1)">查看成员</button>
          <template v-if="group.deletable">
            <button :disabled="group.memberCount>0" @click="open('删除用户组')">删除用户组</button>
            <small v-if="group.memberCount">本账套已绑定 {{group.memberCount}} 人，请先转移成员</small>
          </template>
          <small v-else>系统核心组不可删除或停用</small>
          <button class="primary" :disabled="!group.name || !group.code || !!missing.length" @click="saveSelectedRole">保存用户组</button>
        </div>
        <p role="status" v-if="!action && (error || missing.length)">{{error || '请补选读取权限 · '+missing.join('、')}}</p>
        <small v-if="group.permissionCodes.includes('system.businessParams.manage')">
          维护账套业务参数还须具备当前账套或平台管理员身份，并能访问该账套。
        </small>
        <PermissionMatrixTable v-model="group.permissionCodes" :catalog="permissions"
          :assignable="assignable" :disabled="busy || group.identityOnly" />
      </fieldset>
    </main>
    <div v-if="action" class="modal-mask group-mask" @click.self="closeAction">
      <form :key="action" ref="form" class="dialog group-dialog" tabindex="-1" role="dialog" aria-modal="true" :aria-label="action" @submit.prevent="confirmRoleModal">
        <h3>{{action}}</h3>
        <template v-if="action==='删除用户组'">
          <p>确认删除「{{group.name}}」（{{group.code}}）及其权限？删除后无法恢复。</p>
          <small>请先转移所有成员，并清理或改绑各账套的打印模板与筛选预设。</small>
        </template>
        <p v-else-if="action==='放弃更改'">「{{group.name}}」尚未保存，确认放弃更改？</p>
        <template v-else>
          <small v-if="action==='复制当前组'">仅复制「{{group.name}}」的权限，不复制成员。新组默认启用。</small>
          <small v-else>新组默认启用。创建后请勾选权限并保存。</small>
          <label class="dialog-field">用户组名称<input v-model="name" :disabled="busy" maxlength="120" placeholder="请输入名称"></label>
          <label class="dialog-field">用户组编码<input v-model="code" :disabled="busy" maxlength="80" placeholder="英文字母开头，自动转为大写"></label>
        </template>
        <p v-if="error" role="alert">{{error}}</p>
        <div class="dialog-actions">
          <button type="button" :disabled="busy" @click="closeAction">取消</button>
          <button type="submit" :disabled="busy" :class="action==='删除用户组'||action==='放弃更改'?'danger':'primary'">{{busy?'处理中…':'确认'}}</button>
        </div>
      </form>
    </div>
    <div class="shade" v-if="members" @click.self="closeMembers">
      <article ref="dialog" aria-modal="true" tabindex="-1" role="dialog" aria-label="查看成员"><div class="row"><b>{{group.name}} · 成员</b><button @click="closeMembers">关闭</button></div>
        <p v-for="(m,i) in members" :key="i">{{m.displayName}} · {{m.departmentName||'未分配部门'}} · {{m.accounts}}</p>
        <p v-if="!members.length">本页暂无成员</p>
        <button :disabled="page===1" @click="showMembers(page-1)">上一页</button> {{page}} <button :disabled="members.length<100" @click="showMembers(page+1)">下一页</button>
      </article>
    </div>
  </div>
</template>

<style scoped>

.group-mask{z-index:1200}
.group-dialog{display:grid;gap:16px;width:min(440px,92vw);padding:24px;overflow-wrap:anywhere;max-height:90vh;overflow:auto}
.group-dialog h3,.group-dialog p{margin:0}
.group-dialog .dialog-field{display:grid;gap:6px}
.group-dialog .dialog-actions{margin:0;justify-content:flex-end}
.group-dialog button{min-width:80px}
.group-dialog [role=alert]{color:#b42318}
.organization .group-dialog button.danger:enabled{background:#c52a29;border-color:#c52a29;color:white}
.organization .group-dialog button.danger:hover:enabled{background:#a61c1c}
.organization .group-dialog .dialog-actions button.primary:enabled{background:#2563eb;color:#fff;border-color:#2563eb}
.organization .group-dialog .dialog-actions button.primary:hover:enabled{background:#1d4ed8;color:#fff;border-color:#1d4ed8}
.organization .group-dialog .dialog-actions button:disabled{background:#e2e8f0;color:#334155;border-color:#cbd5e1;opacity:1}
@media(max-width:1150px) {
  .organization .layout.role-layout { grid-template-columns:215px minmax(0,1fr); }
  .role-layout aside,.role-layout main { padding:10px; }
  .role-layout aside .row { margin-bottom:8px; }
  .role-layout aside .item { height:auto; min-height:36px; white-space:normal; }
  .role-layout aside .item > small { white-space:nowrap; }
  .role-layout fieldset > .row > input { flex:1 1 100px; width:100px; }
  .role-layout fieldset > .row > button { white-space:nowrap; }
}
</style>
