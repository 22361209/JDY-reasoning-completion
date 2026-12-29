<script setup lang="ts">
import FeedbackToast from "../../../components/FeedbackToast.vue";
import SettingsShell from "../../../components/SettingsShell.vue";
import SettingsDialog from "../../../components/SettingsDialog.vue";
import { orderedRoles, roleOption } from "../permission/roleDisplay";
import { computed,ref,watch } from "vue";
import { useUserManagementPage } from "./useUserManagementPage";
import PermissionMatrixPage from "../permission/PermissionMatrixPage.vue";
const props=defineProps<{canManage:boolean;currentAccountSetCode:string;initialGroups:boolean}>();
const emit=defineEmits<{signOut:[username:string];"dirty-change":[value:boolean]}>();
const matrix=ref<InstanceType<typeof PermissionMatrixPage>>();
const {directoryLoading,question,respond,searching,dirty,availableGroups,links,resetTarget,chooseRequest,groups,busy,message,modal,directory,departments,roles,permissions,dept,selected,search,page,status,role,batch,candidates,
  keyword,employeePage,login,password,note,draft,original,link,pending,tree,filtered,mayLeave,choose,load,browse,selectDepartment,
  editDepartment,storeDepartment,findEmployee,pick,applyGroup,save,rename,secure}=useUserManagementPage(props,name=>emit("signOut",name));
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
<SettingsShell v-if="canManage" class="organization">
  <div class="row org-tabs" :inert="matrix?.modalOpen" :aria-hidden="matrix?.modalOpen || undefined">
    <button class="org-tab" :aria-pressed="!groups" @click="switchTab(false)">用户账户</button>
    <button class="org-tab" :aria-pressed="groups" @click="switchTab(true)">权限用户组</button>
    <span v-if="directoryLoading" role="status">正在刷新目录…</span>
    <FeedbackToast v-if="!modal" :message="busy ? '处理中…' : message" />
    <button v-if="!groups && directory && !directoryLoading && pending.length" @click="modal='找回密码'">找回密码 · {{pending.length}}</button>
    <button v-if="!directory && !busy && !directoryLoading" @click="browse(1)">重试</button>
  </div>
  <PermissionMatrixPage ref="matrix" v-if="groups && directory" :roles="roles" :permissions="permissions" :reload="load"/>
  <fieldset class="layout" v-else-if="directory" :disabled="busy || directoryLoading">
    <aside>
      <div class="row"><button v-if="directory.platformAdmin" class="uc-btn secondary-create" @click="editDepartment()">+ 新建部门</button><b>公司部门</b></div>
      <div class="tree">
        <button class="item" :class="{chosen:!selected}" @click="selectDepartment('')">全部人员</button>
        <button class="item" :class="{chosen:selected==='-'}" @click="selectDepartment('-')">未分配部门</button>
        <div class="row" v-for="d in tree" :key="d.id">
          <button class="item" :class="{chosen:selected===d.id}" @click="selectDepartment(d.id)">{{d.label}} <small>{{d.memberCount}}</small></button>
          <button v-if="directory.platformAdmin" @click="editDepartment(d)">编辑</button>
        </div>
      </div>
      <section>
        <div class="row account-search"><button class="uc-btn" data-kind="create" @click="choose()">+ 新增账户</button><input type="search" maxlength="100" v-model="search" placeholder="搜索姓名或登录名" @keyup.enter="browse(1)"><button @click="browse(1)">搜索</button></div>
        <div class="row">
          <select aria-label="账户状态" v-model="status" @change="browse(1)"><option value="">全部状态</option><option value="true">启用</option><option value="false">停用</option></select>
          <select aria-label="权限组筛选" v-model="role" @change="browse(1)"><option value="">当前账套全部组</option><option v-for="g in sortedRoles" :key="g.id" :value="g.id">{{roleOption(g)}}</option></select>
        </div>
        <button class="item" v-for="u in filtered" :key="u.id" :class="{chosen:u.id===draft.id}" @click="choose(u)">
          <span>{{u.displayName}} <small>{{u.username}}</small></span><small>{{u.departmentName||'未分配'}} · {{u.enabled?'启用':'停用'}}</small>
        </button>
        <p v-if="!filtered.length">本页无匹配账户</p>
        <div class="row" v-if="page>1 || directory.users.length===100"><button :disabled="page===1" @click="browse(page-1)">上一页</button>{{page}}<button :disabled="directory.users.length<100" @click="browse(page+1)">下一页</button></div>
      </section>
    </aside>
    <main>
      <div class="row"><b>{{draft.id?original?.displayName:'新增账户'}}</b>
        <button v-if="draft.id" @click="password='';modal='账户安全'">账户安全</button>
        <button class="erp-settings-button" data-kind="confirm" :disabled="!draft.displayName || !draft.username || (!draft.id && !draft.password)" @click="save">保存账户</button>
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
          <button v-if="draft.id && directory.platformAdmin" @click="login='';modal='修改登录名'">修改登录名</button>
          <label v-if="!draft.id">初始密码<input v-model="draft.password" type="password" autocomplete="new-password"></label>
          <label v-if="directory.platformAdmin"><input type="checkbox" v-model="draft.admin">系统超级管理员</label>
        </div>
      </section>
      <section v-if="links.length && draft.accountSetCodes.includes(currentAccountSetCode)">
        <div class="row"><b>当前账套员工</b>
          <span>{{draft.employee===null?'待解除':draft.employee?.name || link?.employeeName || '未关联'}}</span>
          <button @click="findEmployee()">关联已有员工</button>
          <button v-if="link?.employeeCode || draft.employee" @click="pick(null)">解除关联</button>
          <label v-else><input type="checkbox" v-model="draft.createEmployee">同步在当前账套建员工档案</label>
        </div>
      </section>
      <section>
        <div class="row"><b>账套与权限用户组</b>
          <select v-model="batch" aria-label="批量权限组"><option value="">选择权限组</option><option v-for="g in sortedAvailable" :key="g.id" :value="g.id">{{roleOption(g)}}</option></select>
          <button :disabled="!batch" @click="applyGroup">套用到已勾账套</button>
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
          <button class="erp-settings-button" data-kind="confirm" :disabled="!login" @click="rename">确认修改</button>
        </template>
        <template v-if="modal==='部门设置'">
          <label>部门名称<input v-model.trim="dept.name" maxlength="80"></label>
          <label>上级部门<select v-model="dept.parentId"><option :value="null">公司直属</option>
            <option v-for="d in tree" :key="d.id" :value="d.id" :disabled="d.id===dept.id">{{d.label}}</option>
          </select></label>
          <label>排序<input type="number" v-model.number="dept.sortOrder"></label>
          <label><input type="checkbox" v-model="dept.enabled">启用部门</label>
          <button v-if="dept.id" class="danger-action" @click="storeDepartment(true)">删除</button>
          <button class="erp-settings-button" data-kind="confirm" @click="storeDepartment()">保存部门</button>
        </template>
        <template v-if="modal==='关联已有员工'">
          <input v-model="keyword" maxlength="100" placeholder="姓名或员工编码" @keyup.enter="findEmployee()"><button @click="findEmployee()">搜索</button>
          <button class="item" v-for="e in candidates" :key="e.code" @click="pick(e)">{{e.name}} <small>{{e.code}}</small></button>
          <p v-if="searching">正在查询员工…</p>
          <p v-else-if="!candidates.length">暂无可关联员工</p>
          <button :disabled="employeePage===1" @click="findEmployee(employeePage-1)">上一页</button> {{employeePage}} <button :disabled="candidates.length<100" @click="findEmployee(employeePage+1)">下一页</button>
        </template>
        <template v-if="modal==='账户安全'">
          <p>{{draft.displayName}} · {{draft.username}}</p>
          <button :disabled="!original?.locked" @click="secure('unlock')">解除锁定</button>
          <button :disabled="!original?.activeSession" @click="secure('disconnect')">结束会话</button>
          <label>新密码<input type="password" autocomplete="new-password" v-model="password"></label>
          <button :disabled="!password" @click="secure('password')">重置密码</button>
        </template>
        <template v-if="modal==='核验重置'">
          <p>正在重置 {{pending.find(p=>p.userId===resetTarget)?.username}} 的密码</p>
          <label>新密码<input type="password" autocomplete="new-password" v-model="password"></label>
          <button class="erp-settings-button" data-kind="confirm" :disabled="!password" @click="secure('password',resetTarget)">重置密码</button>
        </template>
        <template v-if="modal==='找回密码'">
          <label>驳回说明<input v-model="note" maxlength="240"></label>
          <section v-for="p in pending" :key="p.id">{{p.displayName}} · {{p.username}}<p>{{p.contactNote}}</p>
            <button @click="secure('',p.userId,p.id)">驳回</button>
            <button @click="chooseRequest(p.userId)">核验后重置</button>
          </section>
        </template>
        </fieldset>
      </article>
    </SettingsDialog>
  </fieldset>
  <SettingsDialog v-if="question" label="确认操作" class="settings-modal" @close="respond(false)">
    <h3>确认操作</h3>
    <p>{{ question }}</p>
    <div class="settings-actions">
      <button type="button" class="erp-settings-button" @click="respond(false)">取消</button>
      <button type="button" class="erp-settings-button" data-kind="danger" @click="respond(true)">确认</button>
    </div>
  </SettingsDialog>
</SettingsShell>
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
.organization :is(button:not(.uc-link,.erp-settings-button),input:not([type=checkbox],[type=radio]),select){
  height:28px;box-sizing:border-box;border:1px solid #dfe6ed;border-radius:3px;color:#263953;
  background:white;padding:0 7px;font:inherit;min-width:0;max-width:100%
}
.organization .account-search,.organization .role-layout aside > .row{flex-wrap:nowrap;white-space:nowrap}
.organization .role-layout aside > .row button{padding-inline:4px;font-size:12px}
.organization input[type=search]{flex:1;width:100px}
.organization input::placeholder{color:#526579}
.organization :is(input[type=checkbox],input[type=radio]){width:15px;height:15px;margin:0}
.organization button{cursor:pointer}
.organization button:not([data-kind]):hover:enabled,.organization button.item.chosen{color:#174dbd;background:#eaf1ff;border-color:#b8d0ff}
.organization button:disabled,.organization button.erp-settings-button:disabled{background:var(--uc-disabled-bg); color:var(--uc-disabled-text); border-color:var(--uc-disabled-border); cursor:not-allowed;}
.organization button.item{display:flex;width:100%;flex:1;align-items:center;justify-content:space-between;text-align:left;border-color:transparent;height:auto;min-height:32px;overflow-wrap:anywhere;gap:8px;white-space:normal}
.organization .org-tabs{border-bottom:1px solid #dfe6ed;padding-inline:8px}
.organization .org-tabs button.org-tab{height:36px;border:0;border-radius:0;border-bottom:2px solid transparent;padding:0 12px}
.organization .org-tabs button.org-tab[aria-pressed=true]{color:var(--uc-primary);border-color:var(--uc-primary);font-weight:600}
.organization small{color:#465970;font-size:12px}
.organization :is(aside,main,article)>section{border-top:1px solid #e7ecf4;margin-top:10px;padding-top:10px}
.organization .tree{max-height:304px;overflow:auto;margin-top:8px;padding-bottom:8px;scrollbar-gutter:stable;scroll-snap-type:y proximity}
.organization .tree > .row{margin-top:0;scroll-snap-align:start}
.organization .grant{display:grid;gap:8px;grid-template-columns:1fr 1fr 90px;align-items:center;padding:6px 0;border-bottom:1px solid #eef1f6}
.organization article label{margin:10px 0}
.organization article button{margin:3px}
.organization [role=status]{color:#8e470a}
</style>
