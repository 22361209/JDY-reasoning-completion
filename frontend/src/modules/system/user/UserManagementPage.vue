<script setup lang="ts">
import FeedbackToast from "../../../components/FeedbackToast.vue";
import {modalLayer} from "../../workspace/overlayStack";
import { ref,watch } from "vue";
import { useUserManagementPage } from "./useUserManagementPage";
import PermissionMatrixPage from "../permission/PermissionMatrixPage.vue";
const props=defineProps<{canManage:boolean;currentAccountSetCode:string;initialGroups:boolean}>();
const emit=defineEmits<{signOut:[username:string];"dirty-change":[value:boolean]}>();
const matrix=ref<InstanceType<typeof PermissionMatrixPage>>();
const {dirty,availableGroups,links,resetTarget,chooseRequest,groups,busy,message,modal,directory,departments,roles,permissions,dept,selected,search,page,status,role,batch,candidates,
  keyword,employeePage,login,password,note,draft,original,link,pending,tree,filtered,mayLeave,choose,load,browse,selectDepartment,
  editDepartment,storeDepartment,findEmployee,pick,applyGroup,save,rename,secure}=useUserManagementPage(props,name=>emit("signOut",name));
const dialog=ref<HTMLElement>();
function closeModal(){if(!busy.value)modal.value="";}
watch(dialog,(el,_,cleanup)=>{if(el)cleanup(modalLayer(el,closeModal));},{flush:"post"});
watch(()=>groups.value?!!matrix.value?.dirty:dirty.value,value=>emit("dirty-change",value),{immediate:true,flush:"sync"});
function unavailable(code:string){
  const id=draft.value.grants[code];
  if(!id || availableGroups.value.some(g=>g.id===id))return "";
  return (roles.value.find(g=>g.id===id)?.name||original.value?.accountSetRoles?.find(g=>g.roleId===id)?.roleName||"原权限组")+"（已停用/不可选）";
}
function switchTab(next:boolean) {
  if(next===groups.value || busy.value) return;
  if(groups.value) {
    matrix.value?.mayLeave(()=>{ groups.value=false; message.value=""; });
    return;
  }
  if(!mayLeave()) return;
  if(next) choose(original.value,true);
  groups.value=next;
  message.value="";
}
</script>
<template>
<div v-if="canManage" class="organization">
  <div class="row" :inert="matrix?.modalOpen" :aria-hidden="matrix?.modalOpen || undefined">
    <button :class="{chosen:!groups}" @click="switchTab(false)">用户账户</button>
    <button :class="{chosen:groups}" @click="switchTab(true)">权限用户组</button>
    <FeedbackToast v-if="!modal" :message="busy ? '处理中…' : message" />
    <button v-if="!groups && pending.length" @click="modal='找回密码'">找回密码 · {{pending.length}}</button>
    <button v-if="!directory && !busy" @click="browse(1)">重试</button>
  </div>
  <PermissionMatrixPage ref="matrix" v-if="groups && directory" :roles="roles" :permissions="permissions" :reload="load"/>
  <fieldset class="layout" v-else-if="directory" :disabled="busy">
    <aside>
      <div class="row"><b>公司部门</b><button v-if="directory.platformAdmin" class="uc-btn" @click="editDepartment()">+ 新建部门</button></div>
      <div class="tree">
        <button class="item" :class="{chosen:!selected}" @click="selectDepartment('')">全部人员</button>
        <button class="item" :class="{chosen:selected==='-'}" @click="selectDepartment('-')">未分配部门</button>
        <div class="row" v-for="d in tree" :key="d.id">
          <button class="item" :class="{chosen:selected===d.id}" @click="selectDepartment(d.id)">{{d.label}} <small>{{d.memberCount}}</small></button>
          <button v-if="directory.platformAdmin" @click="editDepartment(d)">编辑</button>
        </div>
      </div>
      <section>
        <div class="row"><input type="search" maxlength="100" v-model="search" placeholder="搜索姓名或登录名" @keyup.enter="browse(1)"><button @click="browse(1)">搜索</button><button class="uc-btn" @click="choose()">+ 新增账户</button></div>
        <div class="row">
          <select aria-label="账户状态" v-model="status" @change="browse(1)"><option value="">全部状态</option><option value="true">启用</option><option value="false">停用</option></select>
          <select aria-label="权限组筛选" v-model="role" @change="browse(1)"><option value="">当前账套全部组</option><option v-for="g in roles" :key="g.id" :value="g.id">{{g.name}}</option></select>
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
        <button class="primary" :disabled="!draft.displayName || !draft.username || (!draft.id && !draft.password)" @click="save">保存账户</button>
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
          <select v-model="batch" aria-label="批量权限组"><option value="">选择权限组</option><option v-for="g in availableGroups" :key="g.id" :value="g.id">{{g.name}}</option></select>
          <button :disabled="!batch" @click="applyGroup">套用到已勾账套</button>
        </div>
        <div class="grant" v-for="a in directory.accountSets" :key="a.code">
          <label><input type="checkbox" v-model="draft.accountSetCodes" :value="a.code">{{a.name}}</label>
          <select :aria-label="a.name+'权限组'" :disabled="!draft.accountSetCodes.includes(a.code)" v-model="draft.grants[a.code]">
            <option :value="undefined">请选择权限组</option>
            <option v-if="unavailable(a.code)" disabled :value="draft.grants[a.code]">{{unavailable(a.code)}}</option>
            <option v-for="g in availableGroups" :key="g.id" :value="g.id">{{g.name}}</option>
          </select>
          <label><input type="radio" v-model="draft.defaultAccountSetCode" :disabled="!draft.accountSetCodes.includes(a.code)" :value="a.code">默认账套</label>
        </div>
      </section>
    </main>
    <div v-if="modal" class="shade" @click.self="closeModal">
      <article ref="dialog" role="dialog" :aria-label="modal">
        <div class="row"><b>{{modal}}</b><button @click="closeModal">关闭</button></div>
        <p role="status" v-if="message">{{message}}</p>
        <template v-if="modal==='修改登录名'">
          <p>{{draft.displayName}} · {{draft.username}}</p>
          <label>新登录名<input v-model.trim="login" maxlength="64" placeholder="字母开头，4–64 位"></label>
          <button class="primary" :disabled="!login" @click="rename">确认修改</button>
        </template>
        <template v-if="modal==='部门设置'">
          <label>部门名称<input v-model.trim="dept.name" maxlength="80"></label>
          <label>上级部门<select v-model="dept.parentId"><option :value="null">公司直属</option>
            <option v-for="d in tree" :key="d.id" :value="d.id" :disabled="d.id===dept.id">{{d.label}}</option>
          </select></label>
          <label>排序<input type="number" v-model.number="dept.sortOrder"></label>
          <label><input type="checkbox" v-model="dept.enabled">启用部门</label>
          <button v-if="dept.id" @click="storeDepartment(true)">删除</button>
          <button class="primary" @click="storeDepartment()">保存部门</button>
        </template>
        <template v-if="modal==='关联已有员工'">
          <input v-model="keyword" maxlength="100" placeholder="姓名或员工编码" @keyup.enter="findEmployee()"><button @click="findEmployee()">搜索</button>
          <button class="item" v-for="e in candidates" :key="e.code" @click="pick(e)">{{e.name}} <small>{{e.code}}</small></button>
          <p v-if="!candidates.length">暂无可关联员工</p>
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
          <button class="primary" :disabled="!password" @click="secure('password',resetTarget)">重置密码</button>
        </template>
        <template v-if="modal==='找回密码'">
          <label>驳回说明<input v-model="note" maxlength="240"></label>
          <section v-for="p in pending" :key="p.id">{{p.displayName}} · {{p.username}}<p>{{p.contactNote}}</p>
            <button @click="secure('',p.userId,p.id)">驳回</button>
            <button @click="chooseRequest(p.userId)">核验后重置</button>
          </section>
        </template>
      </article>
    </div>
  </fieldset>
</div>
</template>
<style>
.organization{background:#f3f5f9;padding:12px;height:100%;min-height:0;overflow:auto;color:#20304a;font-size:14px;box-sizing:border-box}
.organization :is(fieldset,article,aside,main){min-width:0;min-height:0;border:none;margin:0;padding:0}
.organization .layout{display:grid;grid-template-columns:clamp(350px,28%,470px) minmax(480px,1fr);gap:12px;height:calc(100% - 46px);margin-top:10px}
.organization :is(aside,main,article){background:white;padding:16px;border-radius:10px;overflow:auto;border:1px solid #e4e9f1}
.organization .row,.organization label{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.organization .row+.row{margin-top:8px}
.organization .row b,.organization .row span[role=status]{margin-right:auto}
.organization :is(button,input:not([type=checkbox],[type=radio]),select){height:32px;box-sizing:border-box;border:1px solid #cbd5e1;border-radius:6px;color:#263953;background:white;padding:0 10px;font:inherit;min-width:0}
.organization input[type=search]{flex:1;width:100px}
.organization :is(input,select){accent-color:#2563eb;max-width:100%}
.organization :is(input[type=checkbox],input[type=radio]){width:16px;height:16px;margin:0}
.organization button{cursor:pointer}
.organization button:hover:enabled,.organization button.chosen{color:#174dbd;background:#eaf1ff;border-color:#b8d0ff}
.organization button.primary{background:#2563eb;color:white;border-color:#2563eb}
.organization button.primary:hover:enabled{background:#1d4ed8;color:white}
.organization :disabled{opacity:1;cursor:default}
.organization button:disabled,.organization button.primary:disabled{background:#e2e8f0;color:#334155;border-color:#cbd5e1;opacity:1}
.organization .item{display:flex;width:100%;flex:1;align-items:center;justify-content:space-between;text-align:left;border-color:transparent;height:auto;min-height:36px;overflow-wrap:anywhere;gap:8px}
.organization small{color:#526681;font-size:12px}
.organization section{border-top:1px solid #e7ecf4;margin-top:14px;padding-top:14px}
.organization .tree{max-height:304px;overflow:auto;margin-top:8px;padding-bottom:12px;scrollbar-gutter:stable;scroll-snap-type:y proximity}
.organization .tree > .row{margin-top:0;scroll-snap-align:start}
.organization .tree::-webkit-scrollbar{width:8px}
.organization .tree::-webkit-scrollbar-thumb{background:#9eafc2;border-radius:4px}
.organization .grant{display:grid;gap:12px;grid-template-columns:1fr 1fr 112px;align-items:center;padding:10px 0;border-bottom:1px solid #eef1f6}
.organization .checks{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:12px;margin-top:12px}
.organization .shade{position:fixed;inset:0;z-index:1200;background:#12203955;display:grid;place-items:center}
.organization article{width:min(480px,90vw);max-height:76vh;padding:22px;box-shadow:0 12px 50px #19314a22}
.organization article label{margin:14px 0}
.organization article button{margin:4px}
.organization [role=status]{color:#8e470a}
</style>
