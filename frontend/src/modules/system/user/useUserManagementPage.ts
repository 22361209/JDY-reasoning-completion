import { readWithin } from "../../../services/readWithin";
import { defaultBusinessGroup } from "../permission/usePermissionMatrixPage";
import { onBeforeUnmount,watch,computed, onMounted, ref } from "vue";
import { organizationRequest, type ManagedUser, type ManagedUsersPayload, type CurrentAccountEmployeeLink,
  type PasswordResetRequestItem, type RolePermissionRole, type PermissionCatalogItem } from "../../../services/systemApi";

type User = ManagedUser & { version:number; departmentId:string|null; departmentName:string|null };
type Directory = Omit<ManagedUsersPayload,"users"|"passwordResetRequests"> & {
  platformAdmin:boolean; currentUserId:string; users:User[];
  passwordResetRequests:(PasswordResetRequestItem & {userId:string})[];
};
type Department = { id:string; parentId:string|null; name:string; enabled:boolean; sortOrder:number; version:number; memberCount:number };
export type Group = RolePermissionRole & { version:number; builtIn:boolean; deletable:boolean; identityOnly?:boolean; memberCount:number };
type Employee = { name:string; code:string };
type Link = CurrentAccountEmployeeLink & { userId:string };
const linksPath = "current-account-employee-links";
const blankDepartment = ():Department => ({id:"",parentId:null,name:"",enabled:true,sortOrder:0,version:0,memberCount:0});

export function useUserManagementPage(props:{currentAccountSetCode:string;initialGroups:boolean;canManage:boolean}, signOut:(username:string)=>void) {
  const groups=ref(props.initialGroups), busy=ref(false), message=ref(""), modal=ref("");
  const controller=new AbortController();
const api=<T,>(path:string,method?:string,body?:unknown)=>organizationRequest<T>(path,method,body,controller.signal);
onBeforeUnmount(()=>controller.abort());
const directory=ref<Directory>(), departments=ref<Department[]>([]), roles=ref<Group[]>([]), permissions=ref<PermissionCatalogItem[]>([]);
  const availableGroups=computed(()=>roles.value.filter(g=>g.enabled && !g.identityOnly));
  const links=ref<Link[]>([]), dept=ref(blankDepartment()), selected=ref(""), search=ref<string[]>([]), page=ref(1), status=ref(""), role=ref("");
  const batch=ref(""), candidates=ref<Employee[]>([]), keyword=ref<string[]>([]), employeePage=ref(1);
  const login=ref(""), password=ref(""), note=ref("");
  const profile=(u?:User)=>({
    id:u?.id||"", username:u?.username||"", displayName:u?.displayName||"", enabled:u?.enabled??true,
    admin:u?.roleCode==="ADMIN", departmentId:u ? u.departmentId : selected.value||null,
    password:"", expectedVersion:u?.version, defaultAccountSetCode:u?.defaultAccountSetCode||props.currentAccountSetCode,
    accountSetCodes:u ? u.accountSetRoles?.map(g=>g.accountSetCode)??[] : [props.currentAccountSetCode],
    grants:(u ? Object.fromEntries((u?.accountSetRoles||[]).map(g=>[g.accountSetCode,g.roleId])) : {[props.currentAccountSetCode]:defaultBusinessGroup(availableGroups.value)}) as Record<string,string|undefined>,
    employee:undefined as Employee|null|undefined, createEmployee:false
  });
  const draft=ref(profile()), snapshot=ref(""), original=ref<User>();
  const link=computed(()=>links.value.find(l=>l.userId===draft.value.id));
  const pending=computed(()=>directory.value?.passwordResetRequests.filter(p=>p.status==="PENDING")||[]);
  const tree=computed(()=>{
    const rows:(Department & {label:string})[]=[];
    function visit(parent:string|null,indent:string) {
      for(const d of departments.value.filter(d=>d.parentId===parent)){
        rows.push({...d,label:indent+d.name+(d.enabled?"":"（停用）")});
        visit(d.id,indent+"　");
      }
    }
    visit(null,"");
    return rows;
  });
  const filtered=computed(()=>directory.value?.users.filter(u=>
    (!selected.value || (u.departmentId||"-")===selected.value) &&
    (!role.value || u.accountSetRoles?.some(g=>g.accountSetCode===props.currentAccountSetCode && g.roleId===role.value)) &&
    (!status.value || String(u.enabled)===status.value))||[]);
  const dirty=computed(()=>!!snapshot.value && snapshot.value!==JSON.stringify(draft.value));
  watch(()=>draft.value.accountSetCodes.includes(props.currentAccountSetCode),included=>{
    if(!included){draft.value.employee=undefined;draft.value.createEmployee=false;}
  },{flush:"sync"});
  const question=ref("");
  let answer:((ok:boolean)=>void) | undefined;
  function confirmAction(text:string) {
    if(answer || busy.value) return Promise.resolve(false);
    question.value=text;
    return new Promise<boolean>(resolve=>{answer=resolve;});
  }
  function respond(ok:boolean) {
    const resolve=answer;
    answer=undefined;
    question.value="";
    resolve?.(ok);
  }
  onBeforeUnmount(()=>respond(false));
  function mayLeave() {
    return !dirty.value || confirmAction("更改尚未保存，确认放弃？");
  }
  async function choose(u?:User,force=false) {
    if(!force && dirty.value && !await mayLeave()) return;
    original.value=u;
    draft.value=profile(u);
    if(!u && selected.value==="-") draft.value.departmentId=null;
    snapshot.value=JSON.stringify(draft.value);
    modal.value=message.value=password.value=note.value="";
  }
  async function run(work:()=>Promise<void>) {
    if(busy.value) return;
    busy.value=true;
    message.value="";
    try { await work(); }
    catch(error) { if(controller.signal.aborted)return; message.value=error instanceof Error?error.message:"请求失败，请重试"; }
    finally { busy.value=false; }
  }
  const directoryLoading=ref(false);
  let directoryQuery:AbortController | undefined;
  onBeforeUnmount(()=>directoryQuery?.abort());
  async function load(id=draft.value.id, notice="") {
    directoryQuery?.abort();
    const request=directoryQuery=new AbortController();
    const account=props.currentAccountSetCode;
    const currentRequest=()=>request===directoryQuery && !controller.signal.aborted && props.canManage && account===props.currentAccountSetCode;
    directoryLoading.value=true;
    try {
      const {current,org,rights,employees,invalidRole}=await readWithin(async signal=>{
        const api=<T,>(path:string)=>organizationRequest<T>(path,"GET",undefined,signal);
        const params=new URLSearchParams({page:String(page.value)});
        for (const term of search.value) params.append("terms", term);
        if(selected.value==="-") params.set("unassigned","true");
        else if(selected.value) params.set("departmentId",selected.value);
        if(role.value) params.set("roleId",role.value);
        if(status.value) params.set("enabled",status.value);
        const [users,org,rights,employees]=await Promise.all([
          api<Directory>("managed-users?"+params),
          api<Department[]>("departments"),api<{roles:Group[];permissions:PermissionCatalogItem[]}>("role-permissions"),
          api<{employeeLinks:Link[]}>(linksPath).catch(error=>{
            if(error instanceof Error && error.message.includes("无权")) return {employeeLinks:[]};
            throw error;
          })
        ]);
        const invalidRole=!!role.value && !rights.roles.some(g=>g.id===role.value);
        let current=users;
        if(invalidRole) {
          params.delete("roleId");
          params.set("page","1");
          current=await api<Directory>("managed-users?"+params);
        }
        return {current,org,rights,employees,invalidRole};
      },request.signal);
      if(!currentRequest()) return false;
      if(invalidRole) { role.value=""; page.value=1; }
      roles.value=rights.roles;
      directory.value=current;
      departments.value=org;
      if(!availableGroups.value.some(g=>g.id===batch.value)) batch.value="";
      permissions.value=rights.permissions;
      links.value=employees.employeeLinks;
      choose(current.users.find(u=>u.id===id)||filtered.value[0],true);
      message.value=notice;
      return true;
    } catch {
      if(currentRequest()) message.value=notice+" 目录读取失败或超时，请重试。";
      return false;
    } finally {
      if(directoryQuery===request) { directoryQuery=undefined; directoryLoading.value=false; }
    }
  }
  function committed(notice:string,id=draft.value.id) {
    if(controller.signal.aborted) return;
    modal.value=password.value=note.value=login.value="";
    snapshot.value="";
    draft.value=profile();
    original.value=undefined;
    directory.value=undefined;
    message.value=notice;
    void load(id,notice);
  }
  async function browse(n:number) {
    if(!await mayLeave()) return;
    page.value=n;
    void load("");
  }
  async function selectDepartment(id:string) {
    if(!await mayLeave()) return;
    selected.value=id;
    page.value=1;
    void load("");
  }
  function editDepartment(row?:Department) {
    dept.value=row?{...row}:{...blankDepartment(),parentId:selected.value && selected.value!=="-"?selected.value:null};
    modal.value="部门设置";
  }
  async function storeDepartment(remove=false) {
    if(!await mayLeave() || (remove && !await confirmAction("确认删除此部门？"))) return;
    void run(async()=>{
      const d=dept.value;
      const path="departments"+(d.id?"/"+d.id:"");
      if(remove) { await api(path+"?expectedVersion="+d.version,"DELETE"); selected.value=""; }
      else await api(path,d.id?"PUT":"POST",{name:d.name,sortOrder:d.sortOrder,parentId:d.parentId,enabled:d.enabled,expectedVersion:d.version});
      committed(remove?"部门已删除":"部门已保存");
    });
  }
  const searching=ref(false);
  let employeeQuery:AbortController | undefined;
  function stopSearch() {
    employeeQuery?.abort();
    employeeQuery=undefined;
    searching.value=false;
    candidates.value=[];
  }
  watch(modal,mode=>{ if(mode!=="关联已有员工") stopSearch(); },{flush:"sync"});
  onBeforeUnmount(stopSearch);
  async function findEmployee(n=1) {
    if (busy.value || searching.value) return;
    modal.value="关联已有员工";
    message.value="";
    const request=employeeQuery=new AbortController();
    searching.value=true;
    try {
      const params=new URLSearchParams({page:String(n)});
      for (const term of keyword.value) params.append("terms", term);
      const result=await readWithin(signal=>organizationRequest<Employee[]>(linksPath+"/candidates?"+params,
        "GET",undefined,signal),request.signal);
      if(request!==employeeQuery) return;
      candidates.value=result;
      employeePage.value=n;
    } catch(e) {
      if(request===employeeQuery) message.value=e instanceof Error ? e.message : "员工查询失败";
    } finally {
      if(request===employeeQuery) { employeeQuery=undefined; searching.value=false; }
    }
  }
  function pick(employee:Employee|null) {
    draft.value.employee=employee;
    draft.value.createEmployee=false;
    if(employee) draft.value.displayName=employee.name;
    modal.value="";
  }
  function applyGroup() {
    void run(async()=>{
      const latest=await readWithin(signal=>organizationRequest<{roles:Group[]}>("role-permissions","GET",undefined,signal),controller.signal);
      roles.value=latest.roles;
      if(!availableGroups.value.some(g=>g.id===batch.value)) {
        batch.value="";
        throw Error("权限组已失效，请重新选择");
      }
      for(const code of draft.value.accountSetCodes) draft.value.grants[code]=batch.value;
    });
  }
  function save() {
    void run(async()=>{
      const d=draft.value;
      if(!d.accountSetCodes.includes(d.defaultAccountSetCode)) throw Error("请指定一个已授权的默认账套");
      if(d.accountSetCodes.some(code=>!availableGroups.value.some(g=>g.id===d.grants[code]))) throw Error("请为每个已勾账套选择权限用户组");
      const identity=roles.value.find(g=>g.identityOnly && g.enabled);
      if(!identity) throw Error("普通成员身份不可用，请刷新");
      const user={username:d.username,displayName:d.displayName,password:d.password,departmentId:d.departmentId,
        enabled:d.enabled,expectedVersion:d.expectedVersion,roleCode:d.admin?"ADMIN":original.value && original.value.roleCode!=="ADMIN" && roles.value.some(g=>g.enabled && g.code===original.value?.roleCode)?original.value.roleCode:identity.code,
        accountSetCodes:d.accountSetCodes,defaultAccountSetCode:d.defaultAccountSetCode,
        accountSetRoleIds:Object.fromEntries(d.accountSetCodes.map(code=>[code,d.grants[code]]))};
      const result=d.accountSetCodes.includes(props.currentAccountSetCode) && (d.createEmployee || d.employee!==undefined)
        ? await api<{createdUserId:string}>(linksPath+"/save-user","POST",{userId:d.id||null,user,
          scopeToken:links.value[0]?.scopeToken,grantVersion:link.value?.grantVersion,
          createEmployee:d.createEmployee,employeeCode:d.employee?.code??null})
        : await api<{createdUserId?:string}>(d.id?"managed-users/"+d.id:"managed-users",d.id?"PUT":"POST",user);
      if(d.id===directory.value?.currentUserId) return signOut(d.username);
      if(!d.id) { search.value=[d.username]; page.value=1; selected.value=role.value=status.value=""; }
      committed("账户已保存",result.createdUserId||d.id);
    });
  }
  async function rename() {
    const d=draft.value;
    if(!await mayLeave() || !await confirmAction("将 "+d.username+" 改为 "+login.value+" 并结束此用户会话？")) return;
    void run(async()=>{
      const result=await api<{selfRenamed:boolean;username:string}>("managed-users/"+d.id+"/username","PUT",
        {newUsername:login.value,expectedVersion:d.expectedVersion});
      if(result.selfRenamed) return signOut(result.username);
      search.value=[result.username];
      page.value=1;
      committed("登录名已修改");
    });
  }
  const resetTarget=ref("");
  function chooseRequest(userId:string) {
    resetTarget.value=userId;
    password.value="";
    modal.value="核验重置";
  }
  async function secure(action:string,target=draft.value.id,request="") {
    if(!await mayLeave() || !target || !await confirmAction("确认对所选账户执行此操作？")) return;
    void run(async()=>{
      if(request) await api("password-reset-requests/"+request,"PUT",{userId:target,status:"REJECTED",note:note.value});
      else await api("managed-users/"+target+"/"+action,"PUT",action==="password"?{password:password.value}:{});
      if(target===directory.value?.currentUserId && ["password","disconnect"].includes(action)) return signOut(directory.value.users.find(u=>u.id===target)?.username||"");
      committed("已处理");
    });
  }
  onMounted(()=>{ if(props.canManage) void load(); });
  return {directoryLoading,question,respond,searching,dirty,availableGroups,links,resetTarget,chooseRequest,groups,busy,message,modal,directory,departments,roles,permissions,dept,selected,search,page,status,role,batch,candidates,
    keyword,employeePage,login,password,note,draft,original,link,pending,tree,filtered,mayLeave,choose,run,load,browse,selectDepartment,
    editDepartment,storeDepartment,findEmployee,pick,applyGroup,save,rename,secure};
}
