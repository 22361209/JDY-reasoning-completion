# A223-R1 launcher03 reset 请求只读诊断

结论：本次 A58 仍为实际 FAIL，普通身份 cleanup 未完成，不能承接业务 PASS 或 safeToContinue。已证 reset 请求目标/凭据符合当前脚本允许集合，UI 进入成功分支，但脚本未形成完整 reset HTTP 回执；实际等待/失败来源仍需 root 的安全投影区分。未发现 reset 点击链上存在确认弹窗，也没有静态依据修改生产认证、放宽围栏或延长 10 秒期限。本审查仅只读公开产物与直接源码；未读 private，未执行测试/API/DB/浏览器/进程操作，未修改 repo/verification。

## 实际身份与失败边界

- 冻结来源 HEAD：82292d3f9813865ad0b71f55593b4b642679cda5；本次 plan SHA：26abe3c5c91a51492949c5f3379ea264eaa0f3d74d9bf552839d4726e7227575。
- 父 run：3994fc47d04c4f55814f02771229f862，精确 full --only scripts/a58-user-management-regression.mjs，1 项/1 FAIL；父开始 2026-10-06T14:44:24.379Z，结束 14:46:31.006Z。wrapper exit 1，129.398710 秒；不构成新增 standard full 运行额度。
- entry 开始 14:45:17.889Z、结束 14:46:10.498Z、status 1，formal stdout 唯一绑定 child fbdc9b03b50e4b069ea414ff6f108c22、8 assertions、failedPhase=reset-password、cleanup=false。该父 entry stderrTail 为空。
- child 开始 14:45:19.864Z、结束 14:46:07.541Z，公开 failure.kind=Error，具体信息已安全概括，不能由此还原私有 exception/message。
- 创建接管、初始普通用户登录、管理 API 403、菜单缺席、普通用户登出、creator 再登录、精确 reset 目标已推进到 8 个断言；3 图为 created-user、warehouse-management-denied、failure。本次未形成 reset-source-confirmed、新代际断言、重置后普通用户登录/最终账户核验。
- 33 个公开 API 请求最终全部 settled；唯一 failed 是 phase=reset-password、method=PUT、route=owned-user-password、originMatches=true、expected=true、status=null。源码 scripts/a58-user-management-regression.mjs:68–91 表明 expected=true 对此 PUT 包含精确 username 路径、reset-password 阶段与 resetPassword 相等；它不等于完成 HTTP 成功。
- responses 仅有 creator-login、create、initial-employee-login、creator-relogin 的完整 200，尚无 reset 完整回执。
- child cleanup：adminDrained=true、clientsClosed=true、failures=[caller-drain]、unknownWrite=true、closureFailed=true、originalOperations={pending:0,rejected:1}、recoveryRequired=true。pending=0 表示最终结束等待，不撤销此前未知写入/期限拒绝。
- 父十项检查全部 true、父 PID/canonical 消失、来源保持；窄 closure 的 childCleanupProven=false、allPassed=false、safeToContinue=false 正确。父收尾不能替代普通用户业务恢复。R1 未验收，A220 full 1/1 及历史失败保持。

## 最强的新可见证据与解释边界

本次 failure-dom.txt:178 是当前操作区的“密码已重置，待处理找回申请已标记完成”，精确匹配 frontend/src/modules/system/user/useUserManagementPage.ts:199。不是页面旧通知中的近似“密码已重置”文案。按本次来源，只有 service 返回 ok 后、loadManagedUsers 完成之后才赋该文案（187–200）。同阶段 PUT 之后还有 managed-users GET 200，与此分支一致。

因此“按钮没触发/等待确认弹窗/前端从未认为成功”不符合当前证据；可支持浏览器 UI 走过 response.ok 的成功分支。该 DOM 不等同于完整响应 body、数据库 fresh CAS、RESET 审计或新密码登录证明。图与 DOM 文件 hash 已绑定；本次没有像素级查看图片，不冒称已做三图视觉验收。

尤其，公开 status=null 不能翻译成“从未收到 HTTP 响应头”：scripts/helpers/a58-owned-user-fixture.mjs:350–362 仅在 await finished() 成功后才赋 event.status；失败/挂起时，即使 response 事件已有 status，公开状态仍可为 null。A58:111–123 也在 bounded(response.finished()) 返回后才把 reset event 加入 result.responses。因此“无 reset receipt”仍兼容“先收到响应头/UI 认为成功，但完整传输观察未完成”。

公开 failed=true 同时由 helper:344–348 的 requestfailed 路径和 359–361 的 response.finished catch 产生；公开结果没有失败来源、时间或错误码。不能单靠该布尔区分首发 transport failure 与 finally browser.close 引发的后续终结。root 已确认其公开观察也只有 failed=true，没有独立保存 requestfailed 来源/时间。因此事件来源与先后未知，可能是 browser.close 之后的终结；本报告不虚构具体时序。

## 直接源码链

1. 实际页面是 frontend/src/modules/system/user/UserManagementPage.vue（不是独立 UserRolePage）：76–79 密码输入与 ActionBar；213–217 reset 操作使能；268–270 直接调用 resetManagedUserPasswordAction。frontend/src/components/ActionBar.vue:6/10 使用 type=button、emit(action)。该链没有 confirm/dialog 或原生 form submit。
2. useUserManagementPage.ts:187–200 将所选 username/password 交给 service；失败设置失败提示并返回，成功才清空输入、重新读用户、刷新通知并设置上述成功消息。
3. frontend/src/services/systemApi.ts:644–659 发出精确 PUT、JSON {password}；非 ok 分支读 response.text，成功分支直接返回 status，未主动消费成功响应体。frontend/src/modules/shell/useShellSession.ts:198–214 的 fetch 包装返回原响应，主要处理 401；没有此 reset 专有确认、重试或 abort。
4. A58:249–254 在点击前以 10 秒 waitForResponse 监听精确 PUT，随后 receipt 以现有 10 秒 bounded 等完整 finished，再检查完整 200/精确目标/密码匹配。只有之后才验成功提示和 DB capture。当前缺口落在这个完整响应/后续闭包观察边界，不能省略该验收。
5. 后端 backend/src/main/java/com/jdy/erp/system/api/UserManagementController.java:358–432 为带 system.role_permission.manage 权限与 platformTransactionManager 事务的 reset。顺序为校验密码/查 userId 与代际，UPDATE sys_user 设置新 hash、清登录失败/锁/active session、generation+1、version+1；DELETE 目标 session scopes；处理该目标的待办找回申请与必要通知；写精确 RESET_PASSWORD 审计；返回 {ok:true}。没有 controller 内部主动等待围栏 drain 或确认交互。
6. backend/src/main/java/com/jdy/erp/system/security/SessionAuthInterceptor.java:50–83 为当前 caller 认证并登记 fence。RegressionActiveRequestTracker.java:39–66 的 begin 对缺登记/关闭/代际错误直接 423/409 拒绝，正常分支只登记 activeCount；不是等待所有请求清空。此次 caller 是 creator，reset target 是普通用户，不能把 target generation+1 直接当成 creator fence 失效。
7. RegressionRequestCompletionFilter.java:15–17/35–59 刻意包住 Redis session 保存，在 filterChain finally 才关闭请求 lease。最终 adminDrained=true 只能证明后续关闭时服务器围栏完成，不能证明浏览器已经拿到完整响应体。服务端普通 SQL UPDATE/DELETE、事务提交、日志写入或 Redis session 持久化理论上都可能等待/失败，但本次无锁等待/阻塞 PID/服务错误安全证据，不能据代码断言任一项是根因。

## 根因判断及最小后续证据

root 完成本报告期间补充了其独占 fresh 私有图检查：精确 reset 已提交，version 3→4、generation 0→1、reset credential 匹配；不可变列/role/grant/scope/ref 保持，RESET actor/target/state 正确。此处明确为 root 传入的安全结论，本代理未读取该私有图，也未独立运行 DB/凭据核验。它支持区分“后端已提交”与“原完整 HTTP 未证明”，不撤销本次 unknownWrite/cleanup=false，更不等价于新密码登录成功。

已证的是“UI reset 成功分支与测试完整响应观察分离”，不是生产重置失败。前端成功分支不消费 body 是直接源码事实，是否导致本次 finished 挂起尚无实证；不能预设 fetch 成功响应必须由页面消费才会结束，也不能据此改生产 API。原 create 请求 pre-response 漏登记 race 已被当前 request 同步 ownership 接线修复；本次请求已经被持有且最终拒绝安全闭包，不能仅因都涉及异步就认定同一根因。

root 的既有只读现场核证只需补充安全、有限字段：

- reset responseHeadersObserved/headerStatus、精确 target/passwordMatch 布尔；finished 是否开始/完成/超时/返回 transport error，错误类别或已脱敏固定错误码，不公开 body/password/cookie。
- requestfailed 首次发生阶段/时间与 browser.close 开始/结束的先后；caller-drain 期限失败时仍 pending 的精确固定路由/方法及数量；不用原始请求 URL、凭据或全日志。
- 普通 user UUID/version/generation、initial/reset credential match 布尔、active session/scopes/Redis 计数、精确 RESET_PASSWORD actor/target 与 before/after gen、安全关系图和 final snapshot/CAS 是否一致。由 root 独占完成，并保持未知写入现场；本报告不授权删除。

当前最小动作是保全失败及原 HTTP 未知写入边界、完成独立精确恢复，不修改生产 auth/fence/锁规则，不延长 10 秒、不改断言为仅 HTTP headers 或 UI 文案成功。root 拟于 R1 窄补 headers 安全观察、在 finished 等待之前私有持久化 status/target/passwordMatch 布尔：方向与此诊断相符，但本报告没有审阅其尚未落盘的实现。必须保留 headers 与完整响应两个状态、原 operation ownership 和现有完整 200 断言，不输出 raw error。systemApi 成功 reset 未消费 body 是已证代码缺口，与现象相容；拟另包 R3 的 await response.text 仍需独立具体源码与真实补验，不能预先称为已确定的本次 timeout 根因。本报告不批准重跑或新增 full。

## 证据 SHA-256

| 路径（repo 相对） | SHA-256 |
|---|---|
| verification/a223-r1/targeted-a58-03/parent-result.json | 50abc2d53d6a7cab1dc127b7aa66809c6f0ee7a9f38fed5b0335e931d5669f1f |
| verification/a223-r1/targeted-a58-03/closure-review.json | 7c0199fbdffbbf1d0bdeecc8e3b0b73f4e0d6d403e683a646f5c2fdb922b6727 |
| verification/a223-r1/targeted-a58-03/terminal.json | c1535a3555fd4c287938984d2f4fb32a77c11dc0d4b20fc6f2a83f0261eb77a9 |
| verification/a58/fbdc9b03b50e4b069ea414ff6f108c22/result.json | 3f051c75b6543ab134b4c67050ddc14b1745628b896de32456e7ee2575eb5411 |
| verification/a58/fbdc9b03b50e4b069ea414ff6f108c22/created-user.png | b9a096ffecde0f26b5e2b24764d12de027b5c7a30632269649300acfe7b99c69 |
| verification/a58/fbdc9b03b50e4b069ea414ff6f108c22/warehouse-management-denied.png | 8a6ab923977eb0e5973f54d8872c2208d3a9db3a901900034d57b60fa1990dbe |
| verification/a58/fbdc9b03b50e4b069ea414ff6f108c22/failure.png | c1a77f61f3f38771d3b6f3cba15267accf7d4e76689ba70ec7e291c6de7f6ffc |
| verification/a58/fbdc9b03b50e4b069ea414ff6f108c22/failure-dom.txt | 3b2ca1c9fe8e243ebafbe171e85466fa388b7c62eeb6675708d9020975cd75dd |
| scripts/a58-user-management-regression.mjs | 44396b436dd5bafe6aab078e11be34df595a199e4bea42402f236c2c4cc072b6 |
| scripts/helpers/a58-owned-user-fixture.mjs | 51cf534ec50867df013c3ff0c6708fc9424d4681f382669b62428f75930ff63d |
| frontend/src/modules/system/user/UserManagementPage.vue | f9f76be8b069f65fdd12636504862b36f351fc3cf0b1bd9cb06eeef0823cfaa8 |
| frontend/src/modules/system/user/useUserManagementPage.ts | 9ff004b880d347d808d31e6b019fc89345fd9d4cdfc8843249331115a882a126 |
| frontend/src/services/systemApi.ts | f7d86f955c8ca1c7c28a7489636f51a81b509e13002e504c11a036b538f2ec40 |
| backend/src/main/java/com/jdy/erp/system/api/UserManagementController.java | aa07baba9a35bf51438562d9c60e7c0c3eb79177dd57cf52282e412cb81df43d |
| backend/src/main/java/com/jdy/erp/system/security/RegressionActiveRequestTracker.java | 9552a3af2d67a21d5374f5c6f4dc220094de4fddee7d8a1150a9c2c7300f6a7c |
| backend/src/main/java/com/jdy/erp/system/security/RegressionRequestCompletionFilter.java | 93a2dd95f7a4ec356a39e7d828c5d359d4272030c7c42748de11433705ce94f1 |
| backend/src/main/java/com/jdy/erp/system/security/SessionAuthInterceptor.java | 7143ae86738f67ceb34e0b929b8556394509ce211fa857b8b634834c1f0df6f0 |
