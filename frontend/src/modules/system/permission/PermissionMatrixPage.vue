<script setup lang="ts">
import { PERMISSIONS } from "../../../shared/standards/permissions/permissionCatalog.generated.ts"

import StatusBadge from "../../../components/ui/StatusBadge.vue"
import { nextTick, onBeforeUnmount,watch,computed, ref } from "vue";
import { readWithin } from "../../../services/readWithin";
import SettingsDialog from "../../../components/SettingsDialog.vue";
import {restoreFocus} from "../../workspace/overlayStack";
import PermissionMatrixTable from "../../../shared/ui-constitution/PermissionMatrixTable.vue";
import { orderedRoles, rankBadge } from "./roleDisplay";
import type { Group } from "../user/useUserManagementPage";
import { organizationRequest, type PermissionCatalogItem } from "../../../services/systemApi";
import { cycleRoleFocus, missingReads, suggestGroupCode } from "./usePermissionMatrixPage";
const props=defineProps<{roles:Group[];permissions:PermissionCatalogItem[];reload:()=>Promise<boolean>}>();
const controller=new AbortController();
const api=<T,>(path:string,method?:string,body?:unknown)=>organizationRequest<T>(path,method,body,controller.signal);
onBeforeUnmount(()=>controller.abort());
const fresh=():Group=>({id:"",code:"",name:"",enabled:true,version:0,builtIn:false,deletable:false,memberCount:0,permissionCodes:[]});
const group=ref(fresh()), snapshot=ref(""), busy=ref(false), error=ref("");
const members=ref<{displayName:string;departmentName:string;accounts:string}[]>(), page=ref(1);
const sortedRoles=computed(()=>orderedRoles(props.roles));
const original=computed(()=>props.roles.find(g=>g.id===group.value.id));
const enabledTip=computed(()=>group.value.id && (group.value.code==="ADMIN" || group.value.identityOnly)
  ? "系统核心组不可删除或停用" : undefined);
const deleteTip=computed(()=>!group.value.id ? undefined
  : !group.value.deletable ? "系统核心组不可删除或停用"
  : group.value.memberCount ? "本账套已绑定 "+group.value.memberCount+" 人，请先转移成员" : undefined);
// Preserve the server-issued role editor catalog; never manufacture actions from object names.
const assignable = computed(() => group.value.identityOnly || busy.value ? [] : props.permissions
  .map(p => p.permissionCode)
  .filter(code => !(group.value.code === "ADMIN" && code === PERMISSIONS.SYSTEM_ROLE_PERMISSION_MANAGE
    && original.value?.permissionCodes.includes(code))));
const missing=computed(()=>missingReads(props.permissions,group.value.permissionCodes));
const dialog=ref<HTMLElement>();
let memberQuery:AbortController | undefined;
onBeforeUnmount(()=>memberQuery?.abort());
const reading=ref(false), refreshing=ref(false);
function closeMembers(){
  memberQuery?.abort();
  memberQuery=undefined;
  reading.value=false;
  members.value=undefined;
}
const signature=(g:Group)=>JSON.stringify({...g,permissionCodes:[...g.permissionCodes].sort()});
const dirty=computed(()=>!!snapshot.value && snapshot.value!==signature(group.value));
const action=ref<"新建用户组"|"复制当前组"|"删除用户组"|"放弃更改">();
const form=ref<HTMLElement>(), name=ref(""), code=ref("");
const manualCode=ref(false);
watch(name,value=>{
  if(!manualCode.value) code.value=suggestGroupCode(value,props.roles);
});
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
function mayLeave(next:()=>void) {
  if(busy.value || refreshing.value || modalOpen.value) return;
  if(!dirty.value) return next();
  error.value="";
  proceed=next;
  rememberTrigger();
  action.value="放弃更改";
}
function open(mode:"新建用户组"|"复制当前组"|"删除用户组") {
  mayLeave(()=>{
    manualCode.value=false;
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
select(sortedRoles.value[0]);
async function execute(work:()=>Promise<void>) {
  if(busy.value) return;
  busy.value=true;
  error.value="";
  try { await work(); }
  catch(e) { if(controller.signal.aborted)return; error.value=e instanceof Error?e.message:"操作失败"; }
  finally { busy.value=false; }
}
async function showMembers(n:number) {
  if(busy.value || reading.value) return;
  if(!modalOpen.value) { rememberTrigger(); page.value=1; }
  const request=memberQuery=new AbortController();
  reading.value=true;
  error.value="";
  members.value ??= [];
  try {
    const result=await readWithin(signal=>organizationRequest<NonNullable<typeof members.value>>("roles/"+group.value.code+"/members?page="+n,
      "GET",undefined,signal),request.signal);
    if(request!==memberQuery) return;
    members.value=result;
    page.value=n;
  } catch(e) {
    if(request===memberQuery && !controller.signal.aborted) error.value=e instanceof Error?e.message:"成员读取失败";
  } finally {
    if(request===memberQuery) { memberQuery=undefined; reading.value=false; }
  }
}
function refresh() {
  mayLeave(()=>void reloadGroup(group.value.code,"已刷新"));
}
async function reloadGroup(target:string,message="已保存") {
  if(refreshing.value) return;
  refreshing.value=true;
  error.value=message==="已刷新"?"正在刷新…":message;
  try {
    if(!await props.reload()) {
      error.value=(message==="已刷新"?"":message+"。")+"目录刷新失败，请手动刷新";
      return;
    }
    await nextTick();
    if(controller.signal.aborted) return;
    select(props.roles.find(r=>r.code===target)||sortedRoles.value[0],true);
    error.value=message;
  } finally {
    refreshing.value=false;
  }
}
function saveSelectedRole() {
  const g=group.value;
  if(busy.value || modalOpen.value || !g.id) return;
  void execute(async()=>{
    const changed=JSON.stringify([...g.permissionCodes].sort())!==JSON.stringify([...(original.value?.permissionCodes??[])].sort());
    await api("roles/"+g.code,"PATCH",{name:g.name,enabled:g.enabled,expectedVersion:g.version,expectedRoleId:g.id,
      permissionCodes:changed?g.permissionCodes:undefined});
    snapshot.value=signature(g);
    void reloadGroup(g.code);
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
    void reloadGroup(target,remove?"已删除":"已保存");
  });
}
</script>
<template>
  <div class="layout role-layout">
    <aside :inert="modalOpen" :aria-hidden="modalOpen || undefined">
      <div class="row"><AppButton size="sm" variant="secondary" class="new-role" @click="open('新建用户组')">+ 新建用户组</AppButton><AppButton size="sm" variant="secondary" :disabled="busy || refreshing" @click="refresh">刷新</AppButton><AppButton size="sm" variant="secondary" :disabled="!group.id || !!missing.length" @click="open('复制当前组')">复制当前组</AppButton></div>
      <AppButton size="sm" variant="ghost" class="item" v-for="g in sortedRoles" :key="g.id" :class="{chosen:group.id===g.id}" @click="select(g)">
        <span class="group-info" :title="'真实用户组编码 · '+g.code">
          <strong>{{g.name}}</strong>
          <span class="codes">
            <code v-if="rankBadge(g)" class="rank" title="段位代号" :aria-label="'段位代号 '+rankBadge(g)">{{rankBadge(g)}}</code>
            <code v-if="g.builtIn || g.name !== g.code">{{g.code}}</code>
          </span>
        </span>
        <small>{{!g.deletable?'系统核心 · ':g.builtIn?'预置 · ':''}}<template v-if="g.enabled">{{g.memberCount}} 人</template><StatusBadge v-else status="master.DISABLED" /></small>
      </AppButton>
    </aside>
    <main :inert="modalOpen" :aria-hidden="modalOpen || undefined">
      <fieldset :disabled="busy || refreshing">
        <div class="row role-toolbar">
          <label :title="'用户组编码 · '+group.code">用户组名称<input type="text" v-model.trim="group.name" maxlength="120" placeholder="用户组名称" aria-label="用户组名称"></label>
          <label :title="enabledTip"><input type="checkbox" v-model="group.enabled" :disabled="!group.id || group.code==='ADMIN' || group.identityOnly">启用</label>
          <AppButton size="sm" variant="secondary" v-if="group.id" @click="showMembers(1)">查看成员</AppButton>
          <span v-if="group.id" :title="deleteTip">
            <AppButton size="sm" variant="danger-outline" :disabled="!group.deletable || group.memberCount>0" @click="open('删除用户组')">删除用户组</AppButton>
          </span>
          <AppButton variant="primary" :disabled="!group.name || !group.code || !!missing.length" @click="saveSelectedRole">保存用户组</AppButton>
        </div>
        <p role="status" v-if="!action && (error || missing.length)">{{error || '请补选读取权限 · '+missing.join('、')}}</p>
        <small v-if="group.permissionCodes.includes(PERMISSIONS.SYSTEM_BUSINESS_PARAMS_MANAGE)">
          维护账套业务参数还须具备当前账套或平台管理员身份，并能访问该账套。
        </small>
        <PermissionMatrixTable v-model="group.permissionCodes" :catalog="permissions"
          :assignable="assignable" :disabled="busy || group.identityOnly" />
      </fieldset>
    </main>
    <SettingsDialog v-if="action" :key="action" :label="action" class="settings-modal" :busy="busy" @close="closeAction">
      <form :key="action" ref="form" class="erp-settings-fields group-dialog" tabindex="-1" @submit.prevent="confirmRoleModal">
        <h3>{{action}}</h3>
        <template v-if="action==='删除用户组'">
          <p>确认删除「{{group.name}}」及其权限？删除后无法恢复。</p>
          <small>请先转移所有成员，并清理或改绑各账套的打印模板与筛选预设。</small>
        </template>
        <p v-else-if="action==='放弃更改'">「{{group.name}}」尚未保存，确认放弃更改？</p>
        <template v-else>
          <small v-if="action==='复制当前组'">仅复制「{{group.name}}」的权限，不复制成员。新组默认启用。</small>
          <small v-else>新组默认启用。创建后请勾选权限并保存。</small>
          <label class="dialog-field">用户组名称<input v-model="name" :disabled="busy" maxlength="120" placeholder="请输入名称"></label>
          <label class="dialog-field">用户组编码<input v-model="code" @input="manualCode=true" :disabled="busy" maxlength="80" placeholder="英文字母开头，自动转为大写"></label>
        </template>
        <p v-if="error" role="alert">{{error}}</p>
        <DialogFooter class="settings-actions">
          <template #cancel><AppButton variant="secondary" type="button" :disabled="busy" @click="closeAction">取消</AppButton></template>
          <template #confirm><AppButton type="submit" :disabled="busy" :variant="action==='删除用户组'||action==='放弃更改'?'danger':'primary'">{{busy?'处理中…':'确认'}}</AppButton></template>
        </DialogFooter>
      </form>
    </SettingsDialog>
    <SettingsDialog v-if="members" label="查看成员" class="settings-modal" @close="closeMembers">
      <article ref="dialog" class="erp-settings-fields" tabindex="-1"><div class="erp-settings-toolbar"><b>{{group.name}} · 成员</b></div>
        <p v-for="(m,i) in members" :key="i">{{m.displayName}} · {{m.departmentName||'未分配部门'}} · {{m.accounts}}</p>
        <p v-if="reading || error">{{reading ? "正在读取成员…" : error}}</p>
        <p v-else-if="!members.length">本页暂无成员</p>
        <AppButton size="sm" variant="secondary" :disabled="reading || page===1" @click="showMembers(page-1)">上一页</AppButton> {{page}} <AppButton size="sm" variant="secondary" :disabled="reading || members.length<100" @click="showMembers(page+1)">下一页</AppButton>
      </article>
    </SettingsDialog>
  </div>
</template>

<style scoped>
.group-dialog .dialog-field { display:grid; gap:6px; }
.group-dialog [role=alert] { color:#a12821; }
.role-layout aside .row { margin-bottom:8px; }
.group-info { display:grid; min-width:0; gap:4px; padding-block:5px; }
.codes { display:flex; flex-wrap:wrap; gap:4px; }
.codes code { font:600 12px/18px ui-monospace, monospace; padding-inline:5px; border-radius:4px;
  background:#edf0f5; color:#34445a; max-width:100%; box-sizing:border-box; overflow-wrap:anywhere; white-space:normal; }
.codes .rank { color:#084886; background:#d8eaff; }
.role-layout aside .item small { white-space:nowrap; }
.role-layout main > fieldset { display:flex; flex-direction:column; height:100%; gap:8px; }
.role-layout main .role-toolbar { flex-wrap:nowrap; }
.role-layout main .role-toolbar > :not(:first-child) { flex:none; white-space:nowrap; }
.role-layout main .role-toolbar label:first-child { flex:1 1 130px; min-width:0; margin-right:auto; flex-wrap:nowrap; }
.role-layout main .role-toolbar label:first-child input[type=text] { flex:1 1 80px; width:140px; min-width:72px; max-width:160px; }
.role-layout .new-role { background:white; border:1px solid #095dbd; color:#095dbd }
</style>
