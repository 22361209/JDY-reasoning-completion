# A220 第三 full：A58 本轮 child 初步独立审查

结论：**本 child 自身业务、清理及四组图/DOM 证据接受，0 个阻断。formal parent/time/sealed binding PENDING；第三 full 未验收。**

本报告只读新独立 child 及其实际四组资产，未读 private、未运行测试/门禁/API/DB/浏览器/运行态操作，未改 repo/verification。父 `fc122319306d4a38a772893b066425ed` 尚在运行是 root 提供的上下文；其 diagnosticOnly/status0 不被本报告当成正式父 entry 或全量 PASS。

## 精确对象

- 文件：`verification/a58/ee091b6344704095822c46f4c3ee2214/result.json`
- SHA-256：`7af89567c788caa4142d9516e13297d2089edb838247e5b9ff09333087078adc`
- child run：`ee091b6344704095822c46f4c3ee2214`
- username：`a58_ee091b6344704095822c46f4c3ee2214`
- 创建后精确 userId：`324afb30-4680-4f5d-a6b5-5da1a747a919`
- child 开始：`2026-10-06T23:37:43.961Z`；结束：`2026-10-06T23:38:39.205Z`；自身窗口 **55.244 秒**。这是 child JSON 窗口，不能代替父 entry 或 wrapper 耗时。
- `ok=true`、`businessComplete=true`、`recoveryRequired=false`，13 个完整业务断言，4 个不同 PNG 路径与 4 个不同 DOM 路径，均在本 run 目录。

本次只读源码字节：A58 main `b2d545cdb828f8b1cc2f5efe48a3343f0eac5edf4ddf644f83c130c2958bbc02`，owned helper `51cf534ec50867df013c3ff0c6708fc9424d4681f382669b62428f75930ff63d`。main 仍在实际业务完成且 cleanup.ok 后才写 ok；其与本次正式 execution source/invocation 的完整绑定留待父终态审查，不把当前文件 hash 单独视作执行回执。

## 业务和响应证据

13 项断言覆盖：creator 正式登录、精确 UI 创建与完整 HTTP 200、初始员工登录、WAREHOUSE 管理用户 HTTP 403/菜单缺席、普通会话退出、creator 再登录、精确创建目标再选中、完整重置 HTTP 200、credential generation 递增、重置凭据登录、精确角色/账套及最后普通会话退出。

公开响应数组共 6 项：4 个正式 login 全部 status200/settled/authenticated/usernameMatches/passwordMatches/roleMatches/identityMatches=true；create 是 POST、reset 是 PUT，均 status200、settled、completion=complete，pathname/username/password/roleMatches=true。不是只有 header200 或 UI toast 的未知写入回执。

`initialLogin` generation0/version2，`reset` generation1/version4，generation 恰好 +1；reset scopes0、failedLoginCount0。最终 `resetSession` status200、authenticated=true，username 精确为本 child，roleCode=`WAREHOUSE`、accountSetCode=`BLD-TEST`、schemaName=`public`。凭据本身未读取或写入报告；新密码匹配依据本轮安全响应事实与现有脚本断言。

45 个公开 request 全部 settled/originMatches=true，无 failed 或 requestFailureObserved；其中 10 个非 GET/HEAD 写请求均 expected=true、status200：4 login、4 logout、1 create、1 reset。唯一预期拒绝为员工读取 managed-users 的 HTTP403；未把该拒绝误判为业务失败。

## 普通身份与 creator 分别闭合

- preparation.emptyBefore=true；普通身份 cleanup.identityRemoved=true，exactRoles1/exactGrants1/exactLogs4，`negativeCASRefusedWithoutChanges=true`、residue0。
- creator 为 run-unique-admin，cleaned/runtimeAccessCleaned/closed/principalDeleted=true，retainedDisabled/reusableTombstone=false，errorCount0、diagnostics=[]；实际 forcedRedisSessionCount=0、operationLogSchemaCount=1，不套旧运行计数。
- cleanup.ok/adminDrained/redisEmpty/clientsClosed=true；unknownWrite/closureFailed=false；failures=[]；originalOperations 精确 pending0/rejected0。
- ordinaryUsesServerFence=false 是本普通 UI 身份的现有约束；其确证清理由 ordinary exact cleanup 和 Redis 零回执承担，不能借父 suite 身份或 creator fence 代替。

以上接受该 child 公共回执所表达的精确自有身份及会话闭合，不声称独立读取了私有完整行/DB，也不推导全 105 表或其它 full 入口的业务均无变化。

## 四张新图实际查看及 hash

四张 PNG 均实际读取并逐张查看，1366×768；8 个 PNG/DOM hash 均按磁盘字节重算并与本 child 全等。以下名称均位于本 run 目录：

| 场景 | PNG SHA-256 | DOM SHA-256 |
|---|---|---|
| created-user | `4dfb780af2c4c0144dbb1b5190f1cd443e6e545cba648b56d0eced48c12fa9ca` | `d6cda0de94cb5f6089c62747a7106dfe65c9f81005478774e69b3326f3a65c9a` |
| warehouse-management-denied | `8a6ab923977eb0e5973f54d8872c2208d3a9db3a901900034d57b60fa1990dbe` | `1be3c793be339ac11fedbaea18602615adff137744a0895d881792cf2b77b6b5` |
| password-reset-confirmed | `066c90304e1eb96d08114486ba6bb1fde673f64a36bc9526e86a5832a8e8eb6b` | `8b5e5784fb16dfaa731e1eda83b90bc7d949b65f1fe3488ab20f5636c49df482` |
| reset-employee-login | `3916d095ea676e907161d54706e5d5d4049f1115eb4ad5f4bb5de85997e25759` | `226c996fa7e5dce16b12798bfeb1613e9d96464f36b7a6abf721b39f66f4dbb9` |

视觉观察：创建和重置图均显示本 child 员工、仓库员角色及 BLD-TEST 授权/默认账套，密码控件已遮罩；重置图精确选中同一员工。拒绝图显示仓库员会话和空的系统设置菜单，DOM 无用户角色入口，与 HTTP403 相互支持。最终登录图显示本 child 仓库员进入 BLD-TEST 首页工作台。创建/重置成功文案在对应 DOM 中存在；不把视口未展示的 toast 说成截图可见，也不让截图单独承担完整 HTTP 或 DB 删除证明。

## 后续正式父绑定必须补齐

**PENDING**：正式父结果的 runId/精确 A58 entry/status0；entry stdout 唯一 summary 与本 child run/path/13/cleanup/ok 相等；本父 invocation childScript/runId 精确、available/sealed/nonpartial；本 child 时间在实际 entry 窗口内；实际冻结源码/plan/readiness/parent SHA；父最终十项收尾及 A112/其它入口结果。

该 pending 不构成本 child 自身证据缺陷，但在完成前不能宣称第三 full 的正式 A58 父子绑定、full 安全续行或 A220 最终验收。后续如该 child/资产字节保持，可承接本报告而无需重复视觉检查；新正式父结果仍须独立核对。旧 R3/full02 的 child 未被用于填补任何本轮事实；前两次 full FAIL、第三次已启动消耗至 3/3 和不得自动第四次的边界保持。
