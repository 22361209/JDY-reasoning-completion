<script setup lang="ts">
import { onBeforeUnmount,watch,computed, ref } from "vue";
import {modalLayer} from "../../workspace/overlayStack";
import type { Group } from "../user/useUserManagementPage";
import { organizationRequest, type PermissionCatalogItem } from "../../../services/systemApi";
import { missingReads, moduleSelection } from "./usePermissionMatrixPage";
const props=defineProps<{roles:Group[];permissions:PermissionCatalogItem[];reload:()=>Promise<void>}>();
const controller=new AbortController();
const api=<T,>(path:string,method?:string,body?:unknown)=>organizationRequest<T>(path,method,body,controller.signal);
onBeforeUnmount(()=>controller.abort());
const fresh=():Group=>({id:"",code:"",name:"",enabled:true,version:0,builtIn:false,memberCount:0,permissionCodes:[]});
const group=ref(fresh()), snapshot=ref(""), busy=ref(false), error=ref("");
const members=ref<{displayName:string;departmentName:string;accounts:string}[]>(), page=ref(1);
const original=computed(()=>props.roles.find(g=>g.id===group.value.id));
const modules=computed(()=>{
  const sections=new Map<string,PermissionCatalogItem[]>();
  for(const p of props.permissions) {
    if(!sections.has(p.moduleName)) sections.set(p.moduleName,[]);
    sections.get(p.moduleName)!.push(p);
  }
  return [...sections];
});
const missing=computed(()=>missingReads(props.permissions,group.value.permissionCodes));
const dialog=ref<HTMLElement>();
function closeMembers(){if(!busy.value)members.value=undefined;}
watch(dialog,(el,_,cleanup)=>{if(el)cleanup(modalLayer(el,closeMembers));},{flush:"post"});
const signature=(g:Group)=>JSON.stringify({...g,permissionCodes:[...g.permissionCodes].sort()});
const dirty=computed(()=>!!snapshot.value && snapshot.value!==signature(group.value));
function mayLeave() {
  return !busy.value && (!snapshot.value || snapshot.value===signature(group.value) || window.confirm("放弃尚未保存的用户组更改？"));
}
defineExpose({mayLeave,dirty});
function select(item=fresh(),force=false) {
  if(!force && !mayLeave()) return;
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
  void execute(async()=>{
    members.value=await api("roles/"+group.value.code+"/members?page="+n);
    page.value=n;
  });
}
function save(remove=false) {
  const g=group.value;
  if(remove && !window.confirm("删除用户组 "+g.name+"？")) return;
  void execute(async()=>{
    const path="roles/"+g.code;
    if(remove) await api(path+"?expectedVersion="+g.version,"DELETE");
    else if(!g.id) await api("roles","POST",{name:g.name,code:g.code,permissionCodes:g.permissionCodes});
    else {
      const changed=JSON.stringify([...g.permissionCodes].sort())!==JSON.stringify([...(original.value?.permissionCodes??[])].sort());
      await api(path,"PATCH",{name:g.name,enabled:g.enabled,expectedVersion:g.version,
        permissionCodes:changed?g.permissionCodes:undefined});
    }
    await props.reload();
    select(props.roles.find(r=>r.code===g.code.toUpperCase())||props.roles[0],true);
    error.value=remove?"已删除":"已保存";
  });
}
</script>
<template>
  <div class="layout">
    <aside>
      <div class="row"><button @click="select()">新建用户组</button><button :disabled="!group.id" @click="select({...fresh(),permissionCodes:group.permissionCodes})">复制当前组</button></div>
      <button class="item" v-for="g in roles" :key="g.id" :class="{chosen:group.id===g.id}" @click="select(g)">
        <span>{{g.name}} <small>{{g.code}}</small></span><small>{{g.builtIn?'内置 · ':''}}{{g.enabled?g.memberCount+' 人':'已停用'}}</small>
      </button>
    </aside>
    <main>
      <fieldset :disabled="busy">
        <div class="row">
          <input v-model.trim="group.name" maxlength="120" placeholder="用户组名称" aria-label="用户组名称">
          <input v-model.trim="group.code" :disabled="!!group.id" maxlength="80" placeholder="用户组编码" aria-label="用户组编码">
          <label><input type="checkbox" v-model="group.enabled" :disabled="!group.id || group.code==='ADMIN' || group.identityOnly">启用</label>
          <button v-if="group.id" @click="showMembers(1)">查看成员</button>
          <button v-if="group.id && !group.builtIn" @click="save(true)">删除空组</button>
          <button class="primary" :disabled="!group.name || !group.code || !!missing.length" @click="save()">保存用户组</button>
        </div>
        <p role="status" v-if="error || missing.length">{{error || '请补选读取权限 · '+missing.join('、')}}</p>
        <section v-for="[title,items] in modules" :key="title">
          <div class="row"><b>{{title}}</b>
            <button v-for="mode in (['all','read','none'] as const)" :key="mode" :disabled="group.identityOnly"
              @click="group.permissionCodes=moduleSelection(group.permissionCodes,items,mode)">{{ {all:'全选',read:'只读',none:'清空'}[mode] }}</button>
          </div>
          <div class="checks"><label v-for="p in items" :key="p.permissionCode">
            <input type="checkbox" :disabled="group.identityOnly" v-model="group.permissionCodes" :value="p.permissionCode">{{p.permissionName}}
          </label></div>
        </section>
      </fieldset>
    </main>
    <div class="shade" v-if="members" @click.self="closeMembers">
      <article ref="dialog" role="dialog" aria-label="查看成员"><div class="row"><b>{{group.name}} · 成员</b><button @click="closeMembers">关闭</button></div>
        <p v-for="(m,i) in members" :key="i">{{m.displayName}} · {{m.departmentName||'未分配部门'}} · {{m.accounts}}</p>
        <p v-if="!members.length">本页暂无成员</p>
        <button :disabled="page===1" @click="showMembers(page-1)">上一页</button> {{page}} <button :disabled="members.length<100" @click="showMembers(page+1)">下一页</button>
      </article>
    </div>
  </div>
</template>
