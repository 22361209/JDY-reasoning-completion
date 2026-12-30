<script setup lang="ts">
import AppNoPermission from "../../../components/ui/AppNoPermission.vue"
import { usePermission } from "../../../shared/standards/permissions/usePermission"
import { PERMISSIONS } from "../../../shared/standards/permissions/permissionCatalog.generated.ts"
import StatusBadge from "../../../components/ui/StatusBadge.vue"
import AppSearchTagInput from "../../../components/ui/AppSearchTagInput.vue"
import AppSearchEmpty from "../../../components/ui/AppSearchEmpty.vue"
import FeedbackToast from "../../../components/FeedbackToast.vue";
import SettingsShell from "../../../components/SettingsShell.vue";
import SettingsDialog from "../../../components/SettingsDialog.vue";
import { orderedRoles, roleOption } from "../permission/roleDisplay";
import { computed,ref,watch } from "vue";
import { useUserManagementPage } from "./useUserManagementPage";
import PermissionMatrixPage from "../permission/PermissionMatrixPage.vue";
const searchBox = ref<InstanceType<typeof AppSearchTagInput>>()
const props=defineProps<{canManage:boolean;currentAccountSetCode:string;initialGroups:boolean}>();
const granted = usePermission().canPlatform(PERMISSIONS.SYSTEM_ROLE_PERMISSION_MANAGE)
const canManage = computed(() => props.canManage && granted.value)

const emit=defineEmits<{signOut:[username:string];"dirty-change":[value:boolean]}>();
const employeeBox = ref<InstanceType<typeof AppSearchTagInput>>()
const matrix=ref<InstanceType<typeof PermissionMatrixPage>>();
const {directoryLoading,question,respond,searching,dirty,availableGroups,links,resetTarget,chooseRequest,groups,busy,message,modal,directory,departments,roles,permissions,dept,selected,search,page,status,role,batch,candidates,
  keyword,employeePage,login,password,note,draft,original,link,pending,tree,filtered,mayLeave,choose,load,browse,selectDepartment,
  editDepartment,storeDepartment,findEmployee,pick,applyGroup,save,rename,secure}=useUserManagementPage({ get canManage(){ return canManage.value }, get currentAccountSetCode(){ return props.currentAccountSetCode }, initialGroups:props.initialGroups },name=>emit("signOut",name));
const sortedRoles=computed(()=>orderedRoles(roles.value));
const sortedAvailable=computed(()=>orderedRoles(availableGroups.value));
function closeModal(){
  if(busy.value) return;
  password.value="";
  modal.value="";
}
watch(()=>groups.value?!!matrix.value?.dirty:dirty.value,value=>emit("dirty-change",value),{immediate:true,flush:"sync"});
function unavailable(code:string){
  const id=draft.value.grants[code];
  if(!id || availableGroups.value.some(g=>g.id===id))return "";
  const group=roles.value.find(g=>g.id===id);
  const previous=original.value?.accountSetRoles?.find(g=>g.roleId===id);
  const saved=previous && {name:previous.roleName,code:previous.roleCode};
  const option=group ?? saved;
  return (option ? roleOption(option) : "原权限组")+"（已停用/不可选）";
}
async function switchTab(next:boolean) {
  if(next===groups.value || busy.value || directoryLoading.value) return;
  if(groups.value) {
    matrix.value?.mayLeave(()=>{ groups.value=false; message.value=""; });
    return;
  }
  if(!await mayLeave()) return;
  if(next) choose(original.value,true);
  groups.value=next;
  message.value="";
}
</script>
<template>
  <AppNoPermission v-if="!canManage" :code="PERMISSIONS.SYSTEM_ROLE_PERMISSION_MANAGE" />
  <template v-else>
<SettingsShell v-if="canManage" class="organization">
  <div class="row org-tabs" :inert="matrix?.modalOpen" :aria-hidden="matrix?.modalOpen || undefined">
    <AppButton size="sm" variant="ghost" class="org-tab" :aria-pressed="!groups" @click="switchTab(false)">用户账户</AppButton>
    <AppButton size="sm" variant="ghost" class="org-tab" :aria-pressed="groups" @click="switchTab(true)">权限用户组</AppButton>
    <span v-if="directoryLoading" role="status">正在刷新目录…</span>
    <FeedbackToast v-if="!modal" :message="busy ? '处理中…' : message" />
    <AppButton size="sm" variant="secondary" v-if="!groups && directory && !directoryLoading && pending.length" @click="modal='找回密码'">找回密码 · {{pending.length}}</AppButton>
    <AppButton size="sm" variant="secondary" v-if="!directory && !busy && !directoryLoading" @click="browse(1)">重试</AppButton>
  </div>
  <PermissionMatrixPage ref="matrix" v-if="groups && directory" :roles="roles" :permissions="permissions" :reload="load"/>
  <fieldset class="layout" v-else-if="directory" :disabled="busy || directoryLoading">
    <aside>
      <div class="row"><AppButton size="sm" variant="secondary" v-if="directory.platformAdmin" @click="editDepartment()">+ 新建部门</AppButton><b>公司部门</b></div>
      <div class="tree">
        <AppButton size="sm" variant="ghost" class="item" :class="{chosen:!selected}" @click="selectDepartment('')">全部人员</AppButton>
        <AppButton size="sm" variant="ghost" class="item" :class="{chosen:selected==='-'}" @click="selectDepartment('-')">未分配部门</AppButton>
        <div class="row" v-for="d in tree" :key="d.id">
          <AppButton size="sm" variant="ghost" class="item" :class="{chosen:selected===d.id}" @click="selectDepartment(d.id)">{{d.label}} <small>{{d.memberCount}}</small></AppButton>
          <AppButton size="xs" variant="link" v-if="directory.platformAdmin" @click="editDepartment(d)">编辑</AppButton>
        </div>
      </div>
      <section>
        <div class="row account-search"><AppButton size="sm" variant="secondary" @click="choose()">+ 新增账户</AppButton><AppSearchTagInput ref="searchBox" :disabled="busy || directoryLoading" v-model="search" aria-label="搜索姓名或登录名" placeholder="姓名或登录名" @query="browse(1)" /><AppButton size="sm" variant="secondary" @click="searchBox?.submit()">搜索</AppButton></div>
        <AppSearchEmpty v-if="!directoryLoading && !filtered.length" :terms="search" @clear="searchBox?.clear()" />
        <div class="row">
          <select aria-label="账户状态" v-model="status" @change="browse(1)"><option value="">全部状态</option><option value="true">已启用</option><option value="false">已停用</option></select>
          <select aria-label="权限组筛选" v-model="role" @change="browse(1)"><option value="">当前账套全部组</option><option v-for="g in sortedRoles" :key="g.id" :value="g.id">{{roleOption(g)}}</option></select>
        </div>
        <AppButton size="sm" variant="ghost" class="item" v-for="u in filtered" :key="u.id" :class="{chosen:u.id===draft.id}" @click="choose(u)">
          <span>{{u.displayName}} <small>{{u.username}}</small></span><small>{{u.departmentName||'未分配'}} · <StatusBadge :status="u.enabled ? 'master.ENABLED' : 'master.DISABLED'" /></small>
        </AppButton>
        <p v-if="!filtered.length">本页无匹配账户</p>
        <div class="row" v-if="page>1 || directory.users.length===100"><AppButton size="sm" variant="secondary" :disabled="page===1" @click="browse(page-1)">上一页</AppButton>{{page}}<AppButton size="sm" variant="secondary" :disabled="directory.users.length<100" @click="browse(page+1)">下一页</AppButton></div>
      </section>
    </aside>
    <main>
      <div class="row"><b>{{draft.id?original?.displayName:'新增账户'}}</b>
        <AppButton size="sm" variant="secondary" v-if="draft.id" @click="password='';modal='账户安全'">账户安全</AppButton>
        <AppButton variant="primary" :disabled="!draft.displayName || !draft.username || (!draft.id && !draft.password)" @click="save">保存账户</AppButton>
      </div>
      <section>
        <div class="row">
          <label>显示姓名<input maxlength="80" v-model.trim="draft.displayName"></label>
          <label>所属部门<select v-model="draft.departmentId"><option :value="null">未分配部门</option>
            <option v-for="d in tree" :key="d.id" :value="d.id" :disabled="!d.enabled">{{d.label}}</option></select></label>
          <label><input type="checkbox" v-model="draft.enabled">启用账户</label>
        </div>
        <div class="row">
          <label>登录名<input maxlength="64" autocomplete="off" v-model.trim="draft.username" :readonly="!!draft.id"></label>
          <AppButton size="sm" variant="secondary" v-if="draft.id && directory.platformAdmin" @click="login='';modal='修改登录名'">修改登录名</AppButton>
          <label v-if="!draft.id">初始密码<input v-model="draft.password" type="password" autocomplete="new-password"></label>
          <label v-if="directory.platformAdmin"><input type="checkbox" v-model="draft.admin">系统超级管理员</label>
        </div>
      </section>
      <section v-if="links.length && draft.accountSetCodes.includes(currentAccountSetCode)">
        <div class="row"><b>当前账套员工</b>
          <span>{{draft.employee===null?'待解除':draft.employee?.name || link?.employeeName || '未关联'}}</span>
          <AppButton size="sm" variant="secondary" @click="findEmployee()">关联已有员工</AppButton>
          <AppButton size="sm" variant="secondary" v-if="link?.employeeCode || draft.employee" @click="pick(null)">解除关联</AppButton>
          <label v-else><input type="checkbox" v-model="draft.createEmployee">同步在当前账套建员工档案</label>
        </div>
      </section>
      <section>
        <div class="row"><b>账套与权限用户组</b>
          <select v-model="batch" aria-label="批量权限组"><option value="">选择权限组</option><option v-for="g in sortedAvailable" :key="g.id" :value="g.id">{{roleOption(g)}}</option></select>
          <AppButton size="sm" variant="secondary" :disabled="!batch" @click="applyGroup">套用到已勾账套</AppButton>
        </div>
        <div class="grant" v-for="a in directory.accountSets" :key="a.code">
          <label><input type="checkbox" v-model="draft.accountSetCodes" :value="a.code">{{a.name}}</label>
          <select :aria-label="a.name+'权限组'" :disabled="!draft.accountSetCodes.includes(a.code)" v-model="draft.grants[a.code]">
            <option :value="undefined">请选择权限组</option>
            <option v-if="unavailable(a.code)" disabled :value="draft.grants[a.code]">{{unavailable(a.code)}}</option>
            <option v-for="g in sortedAvailable" :key="g.id" :value="g.id">{{roleOption(g)}}</option>
          </select>
          <label><input type="radio" v-model="draft.defaultAccountSetCode" :disabled="!draft.accountSetCodes.includes(a.code)" :value="a.code">默认账套</label>
        </div>
      </section>
    </main>
    <SettingsDialog v-if="modal" :label="modal" class="settings-modal organization" :busy="busy" @close="closeModal">
      <article>
        <div class="row"><b>{{modal}}</b></div>
        <fieldset :disabled="busy || searching">
        <p role="status" v-if="message">{{message}}</p>
        <template v-if="modal==='修改登录名'">
          <p>{{draft.displayName}} · {{draft.username}}</p>
          <label>新登录名<input v-model.trim="login" maxlength="64" placeholder="字母开头，4–64 位"></label>
          <DialogFooter class="settings-actions">
            <template #cancel><AppButton @click="closeModal">取消</AppButton></template>
            <template #confirm><AppButton variant="primary" :disabled="!login" @click="rename">确认修改</AppButton></template>
          </DialogFooter>
        </template>
        <template v-if="modal==='部门设置'">
          <label>部门名称<input v-model.trim="dept.name" maxlength="80"></label>
          <label>上级部门<select v-model="dept.parentId"><option :value="null">公司直属</option>
            <option v-for="d in tree" :key="d.id" :value="d.id" :disabled="d.id===dept.id">{{d.label}}</option>
          </select></label>
          <label>排序<input type="number" v-model.number="dept.sortOrder"></label>
          <label><input type="checkbox" v-model="dept.enabled">启用部门</label>
          <AppButton variant="danger-outline" v-if="dept.id" @click="storeDepartment(true)">删除</AppButton>
          <DialogFooter class="settings-actions">
            <template #cancel><AppButton @click="closeModal">取消</AppButton></template>
            <template #confirm><AppButton variant="primary" @click="storeDepartment()">保存部门</AppButton></template>
          </DialogFooter>
        </template>
        <template v-if="modal==='关联已有员工'">
          <AppSearchTagInput ref="employeeBox" v-model="keyword" aria-label="搜索员工" placeholder="姓名或员工编码" :disabled="busy || directoryLoading || searching" @query="findEmployee()" /><AppButton size="sm" variant="secondary" @click="employeeBox?.submit()">搜索</AppButton>
          <AppButton size="sm" variant="ghost" class="item" v-for="e in candidates" :key="e.code" @click="pick(e)">{{e.name}} <small>{{e.code}}</small></AppButton>
          <p v-if="searching">正在查询员工…</p>
          <AppSearchEmpty v-else-if="!candidates.length" :terms="keyword" @clear="employeeBox?.clear()">暂无可关联员工</AppSearchEmpty>
          <AppButton size="sm" variant="secondary" :disabled="employeePage===1" @click="findEmployee(employeePage-1)">上一页</AppButton> {{employeePage}} <AppButton size="sm" variant="secondary" :disabled="candidates.length<100" @click="findEmployee(employeePage+1)">下一页</AppButton>
        </template>
        <template v-if="modal==='账户安全'">
          <p>{{draft.displayName}} · {{draft.username}}</p>
          <AppButton size="sm" variant="secondary" :disabled="!original?.locked" @click="secure('unlock')">解除锁定</AppButton>
          <AppButton size="sm" variant="secondary" :disabled="!original?.activeSession" @click="secure('disconnect')">结束会话</AppButton>
          <label>新密码<input type="password" autocomplete="new-password" v-model="password"></label>
          <DialogFooter class="settings-actions">
            <template #cancel><AppButton @click="closeModal">取消</AppButton></template>
            <template #confirm><AppButton variant="danger" :disabled="!password" @click="secure('password')">重置密码</AppButton></template>
          </DialogFooter>
        </template>
        <template v-if="modal==='核验重置'">
          <p>正在重置 {{pending.find(p=>p.userId===resetTarget)?.username}} 的密码</p>
          <label>新密码<input type="password" autocomplete="new-password" v-model="password"></label>
          <DialogFooter class="settings-actions">
            <template #cancel><AppButton @click="closeModal">取消</AppButton></template>
            <template #confirm><AppButton variant="danger" :disabled="!password" @click="secure('password',resetTarget)">重置密码</AppButton></template>
          </DialogFooter>
        </template>
        <template v-if="modal==='找回密码'">
          <label>驳回说明<input v-model="note" maxlength="240"></label>
          <section v-for="p in pending" :key="p.id">{{p.displayName}} · {{p.username}}<p>{{p.contactNote}}</p>
            <AppButton size="xs" variant="link" tone="danger" @click="secure('',p.userId,p.id)">驳回</AppButton>
            <AppButton size="xs" variant="link" @click="chooseRequest(p.userId)">核验后重置</AppButton>
          </section>
        </template>
        </fieldset>
      </article>
    </SettingsDialog>
  </fieldset>
  <SettingsDialog v-if="question" label="确认操作" class="settings-modal" @close="respond(false)">
    <h3>确认操作</h3>
    <p>{{ question }}</p>
    <DialogFooter class="settings-actions">
      <template #cancel><AppButton variant="secondary" type="button" @click="respond(false)">取消</AppButton></template>
      <template #confirm><AppButton variant="danger" type="button" @click="respond(true)">确认</AppButton></template>
    </DialogFooter>
  </SettingsDialog>
</SettingsShell>
  </template>
</template>
<style>
.organization :is(fieldset,article,aside,main){min-width:0;min-height:0;border:none;margin:0;padding:0}
.organization .layout{display:grid;grid-template-columns:clamp(300px,26%,430px) minmax(0,1fr);flex:1;min-height:0}
.organization .role-layout{grid-template-columns:clamp(245px,22%,330px) minmax(0,1fr)}
.organization :is(aside,main){padding:10px;overflow:auto}
.organization aside{border-right:1px solid #dfe6ed}
.organization .row,.organization label{display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0}
.organization .row+.row{margin-top:8px}
.organization .row b,.organization .row span[role=status]{margin-right:auto}
.organization :is(input:not([type=checkbox],[type=radio]):not(.search-tags > input),select){
  height:28px;box-sizing:border-box;border:1px solid #dfe6ed;border-radius:3px;color:#263953;
  background:white;padding:0 7px;font:inherit;min-width:0;max-width:100%
}
.organization .account-search,.organization .role-layout aside > .row{flex-wrap:nowrap;white-space:nowrap}
.organization .role-layout aside > .row button:not(.search-tags *){padding-inline:4px;font-size:12px}
.organization .account-search .search-tags{flex:1;min-width:90px}
.organization input:not(.search-tags > input)::placeholder{color:#526579}
.organization :is(input[type=checkbox],input[type=radio]){width:15px;height:15px;margin:0}
.organization .item:enabled:hover,.organization button.item.chosen:enabled{color:var(--uc-primary);background:var(--uc-selected);border-color:var(--erp-accent-border)}
.organization button.item{display:flex;width:100%;flex:1;align-items:center;justify-content:space-between;text-align:left;border-color:transparent;height:auto;min-height:32px;overflow-wrap:anywhere;gap:8px;white-space:normal}
.organization .item .app-button__label{display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;white-space:normal}
.organization .org-tabs{border-bottom:1px solid #dfe6ed;padding-inline:8px}
.organization .org-tabs button.org-tab{height:36px;border:0;border-radius:0;border-bottom:2px solid transparent;padding:0 12px}
.organization .org-tabs button.org-tab[aria-pressed=true]{color:var(--uc-primary);border-color:var(--uc-primary);font-weight:600}
.organization small{color:#465970;font-size:12px}
.organization :is(aside,main,article)>section{border-top:1px solid #e7ecf4;margin-top:10px;padding-top:10px}
.organization .tree{max-height:304px;overflow:auto;margin-top:8px;padding-bottom:8px;scrollbar-gutter:stable;scroll-snap-type:y proximity}
.organization .tree > .row{margin-top:0;scroll-snap-align:start}
.organization .grant{display:grid;gap:8px;grid-template-columns:1fr 1fr 90px;align-items:center;padding:6px 0;border-bottom:1px solid #eef1f6}
.organization article label{margin:10px 0}
.organization article button:not(.search-tags *){margin:3px}
.organization [role=status]{color:#8e470a}
</style>
