import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { missingReads, moduleSelection } from "../../frontend/src/modules/system/permission/usePermissionMatrixPage.ts";

const source = path => readFileSync(new URL("../../frontend/src/"+path, import.meta.url),"utf8");

test("权限组模块批选保留其他模块并提示缺失读权",()=>{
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
  assert.match(app,/entry.id !== "role-permission-settings"/);
  const page=source("modules/system/user/UserManagementPage.vue");
  assert.match(page,/draft.id && directory.platformAdmin/);
  assert.match(page,/chooseRequest\(p.userId\)/);
  const actions=source("modules/system/user/useUserManagementPage.ts");
  assert.match(actions,/if\(result.selfRenamed\) return signOut\(result.username\)/);
  assert.match(actions,/if\(!force && !mayLeave\(\)\) return/);
  assert.match(actions,/userId:target,status:"REJECTED"/);
  assert.match(source("modules/shell/useShellSession.ts"),/accountChanged[\s\S]*clearLocalSession[\s\S]*setUsername\(username\)/);
});
