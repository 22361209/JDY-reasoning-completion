# A223-R1 fixture 复用与精确恢复设计审查

结论：可在本包允许的 A58 脚本及独立 helper 中增加诊断和普通 UI 用户的生命周期保护，不需要改生产认证或共享请求 guard。已有隔离管理员 helper 可直接复用；普通 UI 创建用户的完整 CAS/审计清理是 A196 内部实现，可局部按合同抽取，不能直接 import 整个 A196 脚本。对旧用户 `99cc9271-c85d-4e50-9ac5-63c3baaa80e8`，本审查只提出取证及拒绝条件，不证明归属、不批准恢复写入。

只读审查时 HEAD：`7a7d6df7e80129a0b129a7fc235c66014d043253`。已读当前 docs/09、docs/12 的 A223-R1 合同、CLAUDE 及以下直接代码；未运行测试、SQL、API、Redis、浏览器或服务，未读 private/raw log，未修改 repo/verification。唯一输出本文件。A220 必要97/97、原 full50PASS/1FAIL/121未执行及 full1/1 不变。

## 1. 先修正动作命名与已证边界

- A58:48–58 是 `POST /api/system/managed-users` 创建；:73–76 的重置实际为 **PUT** `/api/system/managed-users/{encodeURIComponent(username)}/password`，见 `frontend/src/services/systemApi.ts:644`、`UserManagementController.java:358`。当前任务文字写的“POST重置”应理解为重置请求，不应据此监听错误 method。
- A58:80 的最终登录是 POST `/api/system/login`。`SystemShellController.java:104–108` 成功后返回 `session()`；`regression-auth.mjs:1165` 等待 content-area 10秒，当前 A58 未记录最终登录响应。不能由这一 UI timeout 确认 401，也不能由一条 failedLoginCount 确认是哪一次请求。
- 当前 reset UI `useUserManagementPage.ts:187–199` 在 PUT 成功后清空密码，再 reload managed users，最后显示成功消息。公开“成功消息可见”不等于已证明目标和实际提交密码正确；这两个布尔量应从同一请求对象提取。
- 后端 reset :369–395 对精确目标写入新 hash，清零失败计数/锁定，清空 active token 和 scope，generation+1；:396–413 还可能处理已有找回申请/通知。因此外部 reset-request/outbox 绝不能因测试名字而顺手删除。

## 2. 现有可直接复用的导出

路径均相对于仓库根；下列函数本次仅静态读取，未调用。

| 导出/对象方法 | 源码位置 | 适用范围与限制 |
|---|---|---|
| `createIsolatedAdminSessionFixture(apiBase, options)` | regression-auth:2670 | ADMIN 操作者；内部委托 role fixture，并非普通 UI 用户。自动生成 r_随机用户名/UUID/密码，注册 runner ledger。 |
| `createIsolatedRoleSessionFixture(apiBase, options)` | regression-auth:2188 | 关联既有 enabled role 和既有精确 account set；不创建/修改共享角色。默认 BLD-TEST。不能用它代替 A58 UI 创建及首次 WAREHOUSE 登录。 |
| `fixture.openRequestFence()` / `closeAndDrainRequestFence()` | :2459–2494 | 操作者 server request fence；必须实际 OPEN 后才能把 CLOSED/active0 当围栏成立，UNMANAGED不是证据。默认 runtime 中登录/install 时自动 open；显式 open 便于阶段绑定。 |
| `fixture.login()` / `installInBrowser()` / `installForApi()` | :2428–2457、:2496–2506 | API 登录、严格 session/role/tenant 检查，追踪 cookie；若合同需 UI 登录，可用下行 shared login 后将对应 SESSION 交给 trackCookie，勿静默替换普通用户真实 UI 登录。 |
| `loginAs(page, username, password, role, accountSet, expectations)` / `logout(page)` | :1115、:1209 | 维持正式 UI 登录/注销及精确 session 身份检查；不修改10秒 content-area断言，不增加登录重试。 |
| `fixture.trackCookie` / `logout(cookie)` / `confirmReleased` / `cleanup()` | 返回对象:2648–2668 | 所有该操作者实际 cookie 必须追踪；先普通用户恢复后操作者 cleanup，核真实 `closed/principalDeleted/retainedDisabled`，不能只由 closed 声称物理删除。 |
| `captureRedisSessionForCookie(cookie, expectedUsername)` / `verifyRedisSessionReleased(snapshot)` | :827、:852 | 在普通用户成功登录后、密码重置失效前保存原 session 所有权证明。原证明留私有；公开仅证明存在/释放布尔及计数。 |
| `logoutApiSession(apiBase, cookie)` | :1373 | POST logout 完成 body，并 GET session 验证已匿名；调用前必须有精确所属 session，不能向猜测 cookie 发送请求。 |
| `captureUserSessionInvariant(username)` | :927 | 返回 digest/计数等身份与 Redis 不变量；它内部确实访问 DB/Redis，未来只能 root 在授权运行中调用。不要直接输出整个返回对象，公开安全字段单独投影。 |
| `fixture.sensitiveArtifactValues()` | :2663 | 提供该 fixture 已知秘密副本；不自动包含独立普通用户的所有密码、cookie、hash/恢复数据。 |
| `regressionArtifactPayloadContainsSecret(payload, {exactSecrets})` | regression-artifact-safety:445 | 可用于输出前拒绝已知 secret/会话形态；是检查器，不是 redact。其 :818 变体含 raw/base64/base64url/URI，**不含 JSON escaped**，普通用户输出仍需显式涵盖此变体或从结构上仅构造安全字段。 |

最小调用形状（设计示例，不是本轮已执行代码；track/cleanup 普通用户函数须在新 helper 中实现）：

```js
import {
  createIsolatedAdminSessionFixture, loginAs, logout,
  captureRedisSessionForCookie, verifyRedisSessionReleased, logoutApiSession
} from './helpers/regression-auth.mjs';

const actor = createIsolatedAdminSessionFixture(apiBase, {
  label: 'a58_admin', accountSetCodes: ['BLD-TEST'],
  defaultAccountSetCode: 'BLD-TEST'
});
const opened = await actor.openRequestFence(); // require OPEN, activeCount === 0
await loginAs(page, actor.username, actor.password, '系统管理员', 'BLD-TEST', {
  expectedRoleCode: 'ADMIN', expectedSchemaName: 'public'
});
// 将本 origin 的真实 SESSION cookie 私有登记到 actor.trackCookie；不输出。
// 仍用现存 A58 UI 新建按钮创建全新 GUID 普通用户；不 DB 预建、不改 created_by。
// 每次普通用户成功登录即保存其 cookie + Redis 原所有权证明。
// finally: 结束并验证所有 browser/request/body -> ordinary logout/release ->
// actor logout -> actor CLOSE_AND_DRAIN -> ordinary完整CAS恢复 -> actor.cleanup。
```

`manageRegressionRequestFence`(:327) / `closeRegressionFixtureRequestFenceForLedger`(:422) 是已有导出，但无需为 A58 自己重写使用低层 capability。其输入有 r_命名、UUID、generation、签名 ledger/owned 等约束。fixture 闭包捕获固定 generation；不要把被重置密码的普通用户改成自有 fixture 来绕过限制。

不能复用的捷径：

- `recoverIsolatedAdminSessionFixture`(:2011) 仍要求自有 namespace + provenance；`resolveFixtureIdentity`(:1629) 检查 `created_by=id AND updated_by=id`。旧 `a58u132028` 和真实 managed-users UI 用户都不满足。
- 服务端 `RegressionFixtureController.java:91–106` 同样要求 self-owned 哨兵，:27/:136要求 r_；:67–81核代际。不得为普通用户写入 self-owned 哨兵、伪造 ledger、使用旧 generation，也不能放松服务端。
- `createOwnedAccountSetFixture`（regression-owned-account-set-fixture:86）是整账套 fixture，label 有固定批准名单，当前不含 A58/A223；A58 不需要新账套。不得冒用其他包 label。
- `scripts/a196-password-security-regression.mjs` 不是 library。不要 import 触发完整脚本/其恢复模式。

## 3. 最小局部抽取点：A196 普通 UI 用户合同

可参考并局部抽取至允许的 `scripts/helpers/a58-owned-user-fixture.mjs`：

1. A196:160–218 元数据/trigger/依赖验证；:220–279 包含 user/roles/grants/scopes/logs/外部引用的完整集合与元数据 CAS。
2. :289–397 将真实完成请求映射为版本、代际、失败计数、密码匹配、日志变迁；:330–345 在首次 CREATE 回执后冻结普通用户完整初态。不能硬编码 A196 的请求数或全部日志集合：A58 有两次管理员 UI 登录及受拒403，必须只按 A58 实际完成的动作合同列出预期，未知写入/日志不能当噪声删掉。
3. :538–620 对 browser context 全 API request/response/requestfinished/requestfailed + body promise 有界追踪，保留不确定结果；不能只 await response headers，也不能浏览器 close 后就把仍未知的服务端写入当已终结。
4. :623–633 成功登录及时捕获 SESSION 原所有权证明；重置之后“查不到原 Redis”不能代替原成功登录证明。:745–918 关 client、session release、drain、精确 CAS 清理、原子失败/保留恢复证据。
5. :782–813 清理事务锁定完整元数据及全部关联关系；完整行 `IS NOT DISTINCT FROM`、关系全集相等、每一步影响行数、未知外部引用拒绝；:834–846 错误预期快照负向 probe 必须拒绝且事务回滚无变化。

A196:879明确 `ordinaryUsesServerFence:false`。普通用户没有 server fence，须依靠精确客户端所有权、全部请求和响应 body 终结、cookie/DB/Redis一致的阶段快照；创建/重置管理员有 server fence。任何写请求 failed/5xx/未获完整响应造成未知写入，不能借 actor drain 直接批准普通用户删除；保留现场并失败。若现成合同无法证明终结，应拆依赖，不能扩大 guard。

**清理顺序的重要原因**：regression-auth:1572–1600 精确按操作者 USER/id/username删除审计，不限 target。先清 admin 可能删除普通用户 CREATE_USER/RESET_PASSWORD 的因果证据。新流程应先保存完整私有审计并完成 ordinary CAS 清理，再调用 actor.cleanup；失败时也保全普通用户因果快照后单独关闭可证明自有的 actor，且普通用户恢复仍不得被标成功。

## 4. 旧用户的代码级取证表与 SQL 约束（未执行）

精确候选固定为 UUID `99cc9271-c85d-4e50-9ac5-63c3baaa80e8` 和用户名 `a58u132028`。时间仅是交叉约束。root先前安全读回的 createdBy/updatedBy=null 是 UI 创建正常形态，既不是自有哨兵，也不能单独证伪 UI 来源。已终止父/浏览器不自动等于完整普通用户清理。

### 4.1 最小身份、角色、账套、会话与外部关系

需要私有完整快照、公开安全投影：

- `public.sys_user`：以 id **OR** username 查询并要求唯一一行且两者一致，防止 UUID/用户名两行碰撞。全部列进入私有CAS，公开仅 version/generation/enabled/activePresent/失败计数和身份匹配布尔。密码/hash/token不公开。
- `public.sys_user_role` 精确全部 `(user_id, role_id)`；关联既有 `sys_role` 的角色身份、enabled与必要权限基线，保护共享角色/权限不被修改。
- `public.sys_user_account_set` 全部grant ID/完整行；精确 `sys_account_set` 路由/默认授权；role_code可能是 MEMBER，与 sys_role 的 WAREHOUSE 不矛盾，不能为凑期望改授权。
- `public.sys_session_account_scope` 全部user及已知session_token/scope_token。NULL active token不能推出 Redis无会话；还需真实primary owner username验证、相关Redis与expiration membership、原已知session release证据。不按Redis key前缀删。
- `sys_password_reset_request`：`requested_user_id=$1 OR handled_by=$1 OR username=$2`；`sys_notification_outbox`：`recipient_user_id=$1 OR recipient_username=$2`，以及与匹配请求的source_type/source_id关系。预期测试并未创建此类对象，任何现存条目原则上是外部引用/需独立证明，不能自动收为测试所有。
- `doc_edit_lock`：`holder_user_id=$1 OR holder_username=$2`，任何命中都要求独立归属和请求终结；不能由用户名前缀清锁。
- 源码已见其他外部FK：`sys_list_filter_preset.created_by`、`sys_setting.updated_by`、`sales_order/sales_out/sales_quote/delivery_notice.created_by`、`inv_stock_opening.updated_by`、`sys_account_set_backup.restored_by/created_by`。这些只是代码举例，**不能作为穷尽名单**；以现场PG catalog为准。
- 基线许多业务表的 `created_by/updated_by` 是无FK UUID，`sys_operation_log.operated_by/target_id` 也无FK（V1:3–28）。除FK发现外需发现/核查所有业务schema中这类语义用户引用，以及代码定义的 holder/recipient/actor/username引用。只查public五表或只查FK不完整。

只读身份/审计查询形状（`$1=精确UUID,$2=精确username`，参数绑定；不要直接执行本报告）：

```sql
SELECT id, username, enabled, version, session_generation,
       failed_login_count, locked_until IS NOT NULL AS locked_present,
       active_session_token IS NOT NULL AS active_present,
       created_by = id AS owned_created, updated_by = id AS owned_updated,
       created_at, updated_at, last_login_at
FROM public.sys_user WHERE id = $1::uuid OR username = $2;

SELECT id, action_code, actor_type, success, operated_at,
       operated_by = $1::uuid AS actor_is_target,
       actor_username = $2 AS actor_name_matches,
       target_id = $1::uuid AS target_matches,
       target_no = $2 AS target_name_matches
FROM public.sys_operation_log
WHERE operated_by = $1::uuid OR actor_username = $2
   OR target_id = $1::uuid OR target_no = $2
ORDER BY operated_at, id;
```

上项公开投影不输出 before/after/failure_reason；完整行私有核验还必须确认 module='SYSTEM'、target_type='sys_user'、actual actor id/name，不能由目标投影猜管理员身份。也不要只以 target_type筛查询而漏掉未知目标关系。需要先从 catalog 查找所有 `sys_operation_log` schema并验证列型，再以正确quoted identifier逐个查询，不只public。

只读发现FK的 SQL 形状：

```sql
SELECT f.oid, ns.nspname AS schema_name, c.relname AS table_name,
       f.confrelid::regclass::text AS target_table,
       f.conkey, f.confkey, f.confdeltype, f.convalidated,
       c.relkind, c.relrowsecurity, c.relforcerowsecurity,
       pg_get_constraintdef(f.oid) AS definition
FROM pg_constraint f
JOIN pg_class c ON c.oid = f.conrelid
JOIN pg_namespace ns ON ns.oid = c.relnamespace
WHERE f.contype = 'f'
  AND f.confrelid IN ('public.sys_user'::regclass,
                     'public.sys_user_role'::regclass,
                     'public.sys_user_account_set'::regclass,
                     'public.sys_session_account_scope'::regclass,
                     'public.sys_operation_log'::regclass)
ORDER BY f.oid;
```

应按 `conkey/confkey WITH ORDINALITY`成对解码列，不忽略 composite FK。若沿用 A196 单列UUID清理合同，遇到复合键、未知类型、RLS、view/partition/inheritance/rule、非预期 trigger及函数指纹、未验证约束等直接拒绝，不展平后继续。所有schema/table/column必须取catalog并引用标识符，不能拼外部字符串。对grant/log/session等已确认ID的下游引用也要查，不能只有sys_user直接FK。

### 4.2 归属所需因果与原有保护基线

- 先绑定本次旧 full父run/entry时间/child源码SHA、旧suite管理员精确id/name和其真实会话/结束证据。原用户集合、角色/权限、账套/授权、原有session等保护基线若存在，必须先绑定，不能把现在读到的状态补写成“创建前空集”。
- 核CREATE_USER因果：当时成功请求或同时保存的回执/完整创建快照，exact target UUID+username，actor为该run的精确suite管理员，成功审计的角色/display/accountset状态与源码意图一致。版本、时间、当前密码匹配只能补强，不能单独替代创建绑定。
- 核初次LOGIN → 注销 → 管理员RESET_PASSWORD → 最后LOGIN的完整已知变迁；RESET审计只给 generation/locked状态，不记录密码。当前version4/失败计数1不能脱离完整响应与日志硬推每一步。任何未知 actor/额外UPDATE/未知write/外部引用都拒绝恢复。
- 上述 shared admin日志清理可能已移除 CREATE_USER/RESET_PASSWORD。**这是已读代码导致的可能性，不是本次已确认删除事实**。若现场缺失，必须绑定清理前原始私有快照/可信回执与精确删除证明；不能用“父cleaned=true”重建缺失内容，不能伪造 CREATE 行。
- 若只有 prefix+时间+当前相似字段，即使所有外部引用为0，仍缺ownership依据，不得删除。当前审查没有足够证据批准旧用户删除；root需要把缺口作为恢复前置单独完成，不能在新A58 finally中顺带清此用户。

### 4.3 未来获证后的CAS/事务要求

精确恢复须重新读取终态，私有0700/0600保存全行/所有关系/元数据/原证明并读回hash；建立 stable client/request终结事实。锁定身份和全部会影响关系集合的表，metadata CAS + user完整行CAS +完整roles/grants/scopes/logs集合CAS +外部引用为空；删除仅逐个已确认主键，行数逐步严格相等，任一差异回滚。仅靠id/version WHERE不覆盖新增关系、审计变化和触发器漂移。先做错误预期行/外部引用/未知请求负向合同，证明拒绝且保护基线不变；不存在先批量清掉再补证明。恢复后精确零残留和原有保护不变量另读回。这里未提供或执行破坏性SQL。

## 5. 安全记录 reset 与最终 login 的最小设计

可实现且无需生产改动，但只能证明**新实际执行**，不能回溯补造旧run响应。

- 从 `browserContext` 注册 request/response/finished/failed 观察器，早于创建和重置点击/最终sharedLoginAs。每阶段记录序号边界，只认精确origin、method、pathname和同一个request对象；要求目标动作实际只有1次。不要 getByText消息作为请求替代，也不能监听重置POST。
- 本地内存读取PUT request.postDataJSON()，只构造：`methodMatches/pathMatches/targetUsernameMatches/targetUuidMatches/bodyKeysMatch/passwordPresent/passwordMatchesExpected/passwordInputMatchesExpected`布尔。targetUuid来自已冻结的UI创建回执/数据库审计UUID↔username映射，**PUT本身没有UUID字段**，不能声称直接从PUT获得targetUUID。记录响应status/ok布尔及 request/body terminal布尔、时间、阶段；target/password不匹配保留 false 并终止，不自动修正或重试。
- 最终POST login 同样只记 submittedUsername/accountSet/password匹配布尔；完整响应只在内存parse，公开status和 `authenticated/usernameMatches/roleCodeMatches/accountSetMatches/schemaMatches`。401可记录HTTP401，不公开任意error.message/text。只能用已知有限错误码分类；未知payload/parse失败用固定诊断码。
- 即使 `sharedLoginAs` 在content-area等待时抛出，也必须保存已捕获的那一次登录响应投影/时间与安全页面，同时保留原失败。若没收到响应，明确 responseSeen=false/status=null，不以UI文本或failedLoginCount填造HTTP状态。不增加第二次登录“验证”。
- response headers到达不代表请求/body完整终结；跟踪原body promise至实际完成。unknown write、5xx、requestfailed、body失败、诊断溢出均设置保守状态，禁止普通用户清理。观察器自身异常须进入受控错误记录，不能unhandled rejection掩盖原失败或跳过finally。
- 新普通用户用GUID运行标识，密码随机且只保留私有。本地秘密集合包含普通初始/reset密码、所有已见cookie、token/hash、actor.sensitiveArtifactValues()及其编码变体；共享`reportSensitiveValue`是未导出的内部函数，不能假定有通用registerSecret导出。
- 公开结果从固定schema构造；异常仅固定code/name/安全阶段，不能复制raw response/error/request/header。截图遮盖所有password输入；DOM须删除/掩码value、表单/脚本/存储中的秘密后再写。安全输出构造或secret集收集失败应输出最小固定失败记录，不回退到raw对象。未知秘密不能靠“redact已知串”解决。
- 清理前/后独立run结果要同时说明业务assertion状态与cleanup状态；finally失败不能将业务通过冒领整体PASS，也不能漏失原登录401/timeout诊断。

## 6. 本包一次离线直接合同建议

仅列必要负向设计，本审查没有运行：

1. 旧prefix/时间同但无创建回执、错UUID/用户名双行冲突、CREATE actor错误或缺失、额外外部FK/无FK用户引用、roles/grants/log全集变化、metadata/trigger变化，全部拒绝恢复。
2. 用户完整行（含hash/代际）变化、额外日志、session/scope新增、CAS错误、预期删除行数不符，应原子回滚，原有行不变。
3. request仅response headers、requestfailed/body未终结、未知write/5xx、clientclose失败或私有恢复写失败，拒绝清理；已终结的原错误仍保存，不替换成PASS。
4. PUT目标/密码不匹配、只出现POST同路径、错阶段/重复响应、最终login401/无response/非法JSON，都保留相应安全字段；不能放宽A58原角色/403/menu/reset-login断言。
5. secret作为raw/URI/base64/base64url/JSONescaped、cookie/hash/error文字/DOM值进入候选产物时拒绝；diagnostic异常不允许原对象fallback。
6. admin cleanup必须晚于普通用户审计/CAS处理，普通用户失败仍公开保留和精确actor闭合结果；禁止以同前缀用户列表清理。

实际唯一针对性门禁仍按docs/12：`node scripts/run-regression-tier.mjs full --only=a58-user-management-regression.mjs`。实施、离线合同、独立review、旧身份恢复前置成立后由root执行一次；此报告未批准现在启动，也未增加full额度。

## 源码SHA256绑定

| 文件 | SHA256 |
|---|---|
| scripts/a58-user-management-regression.mjs | 3cb73990f8524f5d1ee4cf9fa59ef3349fd00bee483b3985655152a085cae465 |
| scripts/helpers/regression-auth.mjs | 7bd3192921e5b2723d2099a4cf60e08fd7e4a1e4b48e6e22befc01dc44cfa1de |
| scripts/a196-password-security-regression.mjs | 33b89ed336351b145fe2e15ed40c39a39ca2da6fb53ddebed540b3d69836c678 |
| scripts/helpers/regression-owned-account-set-fixture.mjs | bc1c8e0efe18c2e6f4fed60501964ee33e347f2a71081a5111ec576a7fd525b8 |
| backend/src/main/java/com/jdy/erp/system/api/RegressionFixtureController.java | 1ff4a19a0784f591ca3b8405e192519bf3c3739b0e62d612b13f69a2a382e732 |
| backend/src/main/java/com/jdy/erp/system/api/UserManagementController.java | aa07baba9a35bf51438562d9c60e7c0c3eb79177dd57cf52282e412cb81df43d |
| backend/src/main/java/com/jdy/erp/system/api/SystemShellController.java | f0a2c0abd842f6c8f70a1efa9efa872011e5978a8ad0b2116ba09fcb9788c377 |
| frontend/src/modules/system/user/useUserManagementPage.ts | 9ff004b880d347d808d31e6b019fc89345fd9d4cdfc8843249331115a882a126 |
| frontend/src/services/systemApi.ts | f7d86f955c8ca1c7c28a7489636f51a81b509e13002e504c11a036b538f2ec40 |
