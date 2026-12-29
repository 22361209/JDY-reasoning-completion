import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { orderedRoles, rankBadge, roleOption } from "../../frontend/src/modules/system/permission/roleDisplay.ts";
import { cycleRoleFocus, defaultBusinessGroup, missingReads, moduleSelection } from "../../frontend/src/modules/system/permission/usePermissionMatrixPage.ts";

const source = path => readFileSync(new URL("../../frontend/src/"+path, import.meta.url),"utf8");

test("权限组模块批选保留其他模块并提示缺失读权",()=>{
  const group=code=>({code,id:code,enabled:true,builtIn:true});
  const core=[group("ADMIN"),{...group("MEMBER_1"),identityOnly:true}];
  assert.equal(defaultBusinessGroup([...core,group("FINANCE"),group("WAREHOUSE")]),"WAREHOUSE");
  assert.equal(defaultBusinessGroup([...core,group("FINANCE")]),undefined);
  assert.equal(defaultBusinessGroup([group("CUSTOM"),group("FINANCE")]),undefined);
  assert.equal(defaultBusinessGroup([{...group("WAREHOUSE"),builtIn:false}]),undefined);
  const doc={};
  const buttons=[0,1,2].map(()=>({focus(){doc.activeElement=this;}}));
  const root={ownerDocument:doc,querySelectorAll:()=>buttons};
  function tab(shiftKey) {
    let trapped=false;
    cycleRoleFocus({key:"Tab",shiftKey,preventDefault(){trapped=true;}},root);
    assert.ok(trapped);
    return doc.activeElement;
  }
  buttons[0].focus();
  assert.equal(tab(true),buttons[2]);
  assert.equal(tab(false),buttons[0]);
  assert.equal(tab(false),buttons[1]);
  const matrix=source("modules/system/permission/PermissionMatrixPage.vue");
  assert.match(matrix,/@click="saveSelectedRole">保存用户组/);
  assert.match(matrix,/@submit.prevent="confirmRoleModal"/);
  const save=matrix.split("function saveSelectedRole()")[1].split("function confirmRoleModal()")[0];
  assert.match(save,/modalOpen.value/);
  assert.match(save,/"PATCH"/);
  assert.doesNotMatch(save,/DELETE|confirmRoleModal/);
  assert.equal(matrix.match(/:inert="modalOpen" :aria-hidden="modalOpen \|\| undefined"/g)?.length,2);
  assert.match(matrix,/cycleRoleFocus\(event,root\)/);
  assert.equal(defaultBusinessGroup([...core,{...group("WAREHOUSE"),enabled:false}]),undefined);
  const items=["purchase.order.read","purchase.order.audit"].map(permissionCode=>({permissionCode,permissionName:permissionCode}));
  const previous=["sales.order.create","purchase.order.audit"];
  assert.deepEqual(missingReads(items,previous),["purchase.order.read"]);
  const read=moduleSelection(previous,items,"read");
  assert.deepEqual(read,["sales.order.create","purchase.order.read"]);
  const all=moduleSelection(read,items,"all");
  assert.deepEqual(missingReads(items,all),[]);
  assert.deepEqual(moduleSelection(all,items,"none"),["sales.order.create"]);
  assert.deepEqual(previous,["sales.order.create","purchase.order.audit"]);
});

test("统一入口保留旧路径，改名后退登并按申请用户处理找回",()=>{
  const app=source("app/App.vue");
  for(const alias of ["user-role-list","role-permission-settings","user-management","permission-matrix"])
    assert.ok(app.includes("'"+alias+"'"));
  // The host keeps the same keyed page while the home tab is active.
  assert.match(app,/v-for="orgId in organizationTabs" v-show="activeEntryId === orgId"/);
  const expression=app.split("const organizationTabs = computed(() => ")[1].split(");")[0];
  const tabs={tabs:{value:[{id:"home"},{id:"user-role-list"},{id:"permission-matrix"}]}};
  const retained=Function("tabs","canManageRolePermissions","activeEntryId","return "+expression);
  for(const current of ["user-role-list","home","permission-matrix","home","user-role-list"])
    assert.deepEqual(retained(tabs,{value:true},current),["user-role-list","permission-matrix"]);
  tabs.tabs.value.pop();
  assert.deepEqual(retained(tabs,{value:true},"home"),["user-role-list"]);
  assert.deepEqual(retained(tabs,{value:false},"home"),[]);
  assert.match(app,/entry.id !== "role-permission-settings"/);
  const page=source("modules/system/user/UserManagementPage.vue");
  assert.match(page,/draft.id && directory.platformAdmin/);
  assert.match(page,/chooseRequest\(p.userId\)/);
  const actions=source("modules/system/user/useUserManagementPage.ts");
  assert.ok(actions.includes("defaultBusinessGroup(availableGroups.value)"));
  assert.ok(actions.includes("请为每个已勾账套选择权限用户组"));
  assert.match(actions,/original.value.roleCode:identity.code/);
  assert.match(actions,/find\(g=>g.identityOnly && g.enabled\)/);
  assert.match(actions,/if\(result.selfRenamed\) return signOut\(result.username\)/);
  assert.match(actions,/if\(!force && dirty.value && !await mayLeave\(\)\) return/);
  assert.match(actions,/roles.value=latest.roles;[\s\S]*availableGroups.value.some[\s\S]*batch.value="";[\s\S]*draft.value.grants/);
  assert.equal(page.match(/g in sortedAvailable/g).length,2);
  assert.match(actions,/userId:target,status:"REJECTED"/);
  assert.match(source("modules/shell/useShellSession.ts"),/accountChanged[\s\S]*clearLocalSession[\s\S]*setUsername\(username\)/);
});

test("协同只按账套接收刷新信号，审核任务跟随审核，聚合需求逐行选择",async()=>{
  const co=source("modules/collaboration/collaboration.ts"),bell=source("modules/collaboration/Bell.vue");
  assert.match(co,/"X-Account-Set-Id":id,Accept:"text\/event-stream"/);
  assert.match(co,/controller.abort\(\);account=""/);
  assert.match(co,/signal.throwIfAborted/);
  assert.match(co,/data.length===1 &&/);
  const expr=source("components/DataListPage.vue").split("function priorityId(row:Record<string,unknown>){")[1].split("\n}")[0];
  const id="fedcba98-7654-3210-9876-abcdef123456";
  const documentId=Function("props","row",expr);
  assert.equal(documentId({listKey:"outsourcing-receipt-list"},{id:id+"-23"}),id);
  assert.equal(documentId({listKey:"purchase-in-list"},{id:"row",documentId:id}),id);
  assert.ok(!co.includes("purchaseRequisition"));
  assert.ok(bell.includes(`v-if="t.intent!=='AUDIT' && t.summaryCode!=='OPEN_SALES_REVIEW'"`));
  assert.match(bell,/requestId:key/);
  assert.match(bell,/q.set\("roleId"/);
  assert.match(bell,/q.set\("departmentId"/);
  assert.match(source("services/documentApi.ts"), /function purchaseRequestId\(\) {\s*return clientUuid\(\)/);
  const { clientUuid } = await import("../../frontend/src/services/clientUuid.ts");
  const original = Object.getOwnPropertyDescriptor(globalThis, "crypto");
  try {
    Object.defineProperty(globalThis, "crypto", { configurable: true, value: { getRandomValues: bytes => bytes.fill(7) } });
    assert.equal(clientUuid(), "07070707-0707-4707-8707-070707070707");
  } finally {
    Object.defineProperty(globalThis, "crypto", original);
  }
  assert.ok(bell.includes("purchaseRequestId()")&&!bell.includes("crypto.randomUUID"));
  assert.ok(co.includes('result?.head.status==="VOID"'));
  assert.ok(co.includes("!id||!name||switching()"));
  assert.match(co,/finally \{reader.releaseLock\(\);\}/);
  assert.match(co,/function wake\(\)\{\s*clearTimeout/);
  const app=source("app/App.vue");
  assert.match(app,/createCollaboration\(.*accountSetSwitching.value/);
  assert.ok(app.includes('@dirty-change="orgDirty(orgId,$event)"'));
  const matrix=source("modules/system/permission/PermissionMatrixPage.vue");
  assert.match(matrix,/signature=.*permissionCodes:\[\.\.\.g.permissionCodes\].sort\(\)/);
  assert.ok(matrix.includes('<form :key="action" ref="form"'));
  assert.ok(matrix.includes("rememberTrigger();\n    action.value=mode"));
  assert.ok(matrix.includes("rememberTrigger();\n  action.value="));
  assert.match(matrix,/await nextTick\(\);[\s\S]*restoreFocus\(returnTarget\)/);
  assert.match(matrix,/function refresh\(\) \{\s*mayLeave[\s\S]*reloadGroup/);
  assert.match(matrix,/e.status!==409 \|\| dirty.value[\s\S]*await reloadGroup\(g.code,e.message\)/);
  assert.match(matrix,/class="erp-settings-button" data-kind="confirm".*saveSelectedRole/);
  assert.match(matrix,/data-kind="action===.*'danger':'confirm'"/);
  assert.match(source("components/settings.css"),/button.erp-settings-button:disabled,[^{]+{[^}]*color: var\(--erp-color-text-disabled/);
  assert.match(source("modules/system/user/useUserManagementPage.ts"),/invalidRole=!!role.value && !rights.roles.some[\s\S]*params.delete\("roleId"\);\s*params.set\("page","1"\);\s*current=await api<Directory>[\s\S]*if\(invalidRole\) \{ role.value=""; page.value=1;/);
  assert.match(matrix,/<SettingsDialog v-if="members"[^>]*@close="closeMembers"/);
  assert.match(matrix,/if\(request!==memberQuery\) return/);
  assert.match(source("components/SettingsDialog.vue"),/modalLayer\(el,[^]*if \(!props.busy\)/);
  assert.match(source("components/DataListPage.vue"),/generation===watchGeneration .*kitAnalysisMode.value==="PLAN"/);
  const body=co.split("async function group(id:string,current:()=>boolean){")[1].split("\n  }")[0].replace("request<Line[]>","request");
  let resolve,queries=0,writes=0,plan=true;
  const pending={value:false};
  const group=Function("pending","scope","tab","request","toggle","return async(id,current)=>{"+body+"}")(
    pending,{value:1},{value:"plan"},()=>new Promise(done=>{queries++;resolve=done;}),()=>writes++);
  const first=group(id,()=>plan);
  await group(id,()=>plan);
  assert.equal(queries,1);
  plan=false;
  resolve([{eligible:true}]);
  await first;
  assert.equal(writes,0);
  assert.equal(pending.value,false);
});

test("六段位兼容改名前后，重名核心在前，历史 MEMBER 自建组与未知码不丢失",()=>{
  const group=(code,name,identityOnly=false)=>({code,name,identityOnly,id:code,builtIn:identityOnly||code==="ADMIN",enabled:true});
  const admin=group("ADMIN","系统管理员"), member=group("MEMBER_1","普通成员",true);
  const roles=Object.freeze([group("Z","其他"),group("SSS","傲世宗师"),group("B","英勇黄铜"),
    member,group("A","流光翡翠"),group("D","坚韧黑铁"),group("AA","璀璨钻石"),
    group("MEMBER","旧自建组"),group("AAA","超凡大师"),admin].map(x=>Object.freeze(x)));
  const expected=["ADMIN","SSS","AAA","AA","A","B","MEMBER_1","D","MEMBER","Z"];
  assert.deepEqual(orderedRoles(roles).map(g=>g.code),expected);
  const renamed=roles.map(g=>g===admin?{...g,name:"傲世宗师"}:g===member?{...g,name:"坚韧黑铁"}:g);
  assert.deepEqual(orderedRoles(renamed).map(g=>g.code),expected);
  assert.deepEqual(orderedRoles(renamed.filter(g=>!["D","SSS","MEMBER","Z"].includes(g.code))).map(g=>g.code),
    ["ADMIN","AAA","AA","A","B","MEMBER_1"]);
  assert.equal(defaultBusinessGroup(orderedRoles(roles)),undefined);
});

test("SSS 仅供核心展示，选择与保存始终用真实身份，账套授权排除身份组",()=>{
  const admin=Object.freeze({name:"傲世宗师",code:"ADMIN"});
  assert.equal(rankBadge(admin),"SSS");
  assert.equal(rankBadge({name:"系统管理员",code:"OLD",builtinKind:"ADMIN"}),"SSS");
  assert.equal(rankBadge({name:"傲世宗师",code:"SSS"}),"");
  assert.equal(roleOption(admin),"傲世宗师（ADMIN）");
  assert.equal(roleOption({name:"超凡大师",code:"AAA"}),"超凡大师（AAA）");
  const page=source("modules/system/permission/PermissionMatrixPage.vue");
  assert.ok(page.includes('api("roles/"+g.code,"PATCH"'));
  assert.ok(page.includes("select(sortedRoles.value[0])") && page.includes("r.code===target"));
  assert.ok(page.includes("{{rankBadge(g)}}") && page.includes("{{g.code}}"));
  assert.match(page,/group\.value\.identityOnly \|\| busy\.value \? \[\]/);
  assert.ok(page.includes('group.value.code === "ADMIN" && code === "system.role_permission.manage"'));
  assert.match(source("modules/system/user/useUserManagementPage.ts"),/filter\(g=>g.enabled && !g.identityOnly\)/);
  assert.equal(source("modules/system/user/UserManagementPage.vue").match(/{{roleOption\(g\)}}/g).length,3);
});
