# A220 full：A58 唯一失败的只读增量诊断

结论：**本次已定位到“管理员重置密码后，新建 WAREHOUSE 用户再次登录”阶段；根因仍未知，尚无证据证明由 A220 新增权限 diff 引入。**已证旧 A58 存在失败诊断与测试身份清理缺口；认证响应/前端时序只能作为待区分方向，不能仅凭历史同阶段超时认定同根因。建议在父安全闭合后按现有 A223 责任拆一个窄依赖包，先保全并精确处置本 run 身份，再补诊断/清理合同与一次单入口 targeted；不改 A220 的97项既有必要覆盖，不抹除原 full FAIL，不增加 full 额度。

本报告仅查看已脱敏父 entry、安全回执、固定历史产物身份及直接源码/窄 diff；未读取 private 凭据/日志/恢复文件，未运行测试、API、DB、浏览器、进程或服务，未修改 repo/verification。

## 1. 本次实际错误与已执行阶段

- 正式父 `verification/a220/final-full-01/parent-result.json` SHA256：`7b82a931684d8e0495344fffd88c5d912447efc389504b1806829ac1f41fa038`。
- run=`feed1155f5d743b3abf9b5a45310daaa`，tier=full；实际51/172执行，50 PASS、1 FAIL、121未执行。full已用1/1。
- 父起止 `2026-10-06T13:03:21.626Z`—`13:21:26.004Z`；wrapper exit1，1087.201099秒。
- 第51项 `scripts/a58-user-management-regression.mjs`：status=1/ok=false，`13:20:27.103Z`—`13:20:48.638Z`，21535ms；sharedStateInvariantError=null。
- stdoutTail为空；stderrTail SHA=`39b3329598400eaed1a1b22702e093a3224e95b3a4e8410cf1ae7f0fa1813bc2`。实际错误（去除终端颜色控制符）：

```text
locator.waitFor: Timeout 10000ms exceeded.
- waiting for getByTestId('content-area') to be visible
at loginAs (.../scripts/helpers/regression-auth.mjs:1165:42)
at .../scripts/a58-user-management-regression.mjs:80:3
```

这是 line80 的最后一次登录，不是首个管理员登录，也不是初次新建用户登录。按未改脚本的顺序，前面已越过：

1. 48–58行管理员进入用户管理，创建新 WAREHOUSE 用户，等待“用户已保存”与对应用户行。
2. 60–67行退出、重载，用初始密码登录新用户，等待姓名；真实 `/api/system/managed-users` 返回403，用户管理菜单不出现。
3. 69–76行再次退出，管理员登录，选中该用户，填写新密码、点击重置，并等到包含“密码已重置”的页面文字。
4. 78–79行管理员退出及页面重载。
5. 80行提交最后一次登录后等待 content-area 超时。

81–85行新会话用户名/WAREHOUSE角色断言、87–101行截图/结果/console均未完成。上面的“已越过”来自父堆栈与严格顺序，不等于保存了每个请求的独立 HTTP 收据；尤其没有最后登录的状态码和响应正文，不能说密码已被服务端拒绝、也不能说登录已成功而只是页面慢。

## 2. 当前子结果与清理边界

A58只在成功路径写固定 `verification/a58-user-management-regression.json`，没有唯一 run JSON、失败截图/DOM、catch阶段记录，也不保存最后登录响应。当前固定文件实际是 batch=`20260716113700`、generatedAt=`2026-07-16T11:37:03.656Z`，SHA=`e507e44dd55029df9824f5300b855d1243690d6302329072a1137f9411274d15`，指向7月截图，已排除。未找到 `verification/playwright/a58-user-management-20261006*` 新图；即使运行扫描可能影响生成物，也不能用旧文件填补本次缺证。

A58 102–103行 finally **仅 `await browser.close()`**；没有本次用户/角色关系/账套授权/会话/审计清理。该脚本中的新用户也没有经 `createIsolatedAdminSessionFixture` 创建或登记其独立所有权。用户名由时分秒构造而非完整唯一run token，无前置“同名不存在”检查。本次既已越过创建成功，必须由 root 用精确事实确认是否存在本 run 未登记身份；仅凭本报告不能宣称已残留或已清净，更不能按 a58 前缀广删。

父的十项闭包均true、safeToContinue=true/allPassed=false、parentPIDAbsent/canonicalLockAbsent/unchangedFrozenInputs=true，这证明父合同的安全终态，不等于所有未登记业务身份均不存在。runner 632–643行闭合的是该 child 的登记 fixture ledger；不能覆盖脚本未登记的 UI 新用户。

- terminal SHA=`3fdec6fe09acffa3032222193214eb09458a34a84127f6eeefac59ab4b0e32fe`。
- closure-review SHA=`29d6b0408b7ea98f8049065ce53f186102e583de64cd1fea79c51984d5553cae`。
- runtime-after-safe SHA=`4b4679bca505a428d1ff169022bb78f6eef6b9aa263d03c915c0b7f63e15c078`，ok、注册监听者保持与fingerprint验证均true。
- A58 invocation ledger available/sealed=true、partial=false；SHA=`dceeabbc6273fecdd91a5af290fa2f60ae73d067cf343b4ee5e8c131afdd03f9`，spawn intent/spawned=1，failed/pending=0，Docker调用0。此计数也没有额外的 DB清理证明。

## 3. 直接源码因果与 A220 前后比较

比较基点为 `1f39d8c70654c3345351eb0b413348be52d28d7b`：它是 A220 首检查点 fd985f82 的父提交，也由 `docs/验收报告/验收报告-A220-岗位权限与页面验收检查点-20261006.md:5` 明示为基点。当前full冻结HEAD为 `34a1e44e523b1f9aabae1fd5e163c089bd8c62f1`。

以下直接路径与基点逐字节相同：A58脚本、LoginPage.vue、useAuthForms.ts、useShellSession.ts、useUserManagementPage.ts、systemApi.ts、UserManagementController.java、CurrentSessionService.java、SystemShellController.java、AccountSetController.java。

关键机制与判断：

| 路径/行 | 当前合同 | 对本错的意义 |
|---|---|---|
| regression-auth.mjs:1111–1187 | 填账号/账套/密码并点击后先等待 content-area，再验角色和真实session；此函数与基点完全相同 | 超时屏蔽了失败响应细节。最后请求究竟200、401、423、其他状态或未完成均未知。 |
| regression-auth.mjs:1209–1230 | logout等真实POST响应成功、login-page可见，再确认session匿名 | 78行已通过这套合同；不能草率归因“根本没退出”。仍缺更晚异步事件顺序。 |
| useAuthForms.ts:44–59 / LoginPage.vue:86–91 | 登录返回非成功/未认证时只显示login-message；成功才emit loginSuccess | 非200/坏响应/网络错误均可造成content-area不出现；需要实际响应区分。 |
| useShellSession.ts:97–104 | handleLoginSuccess先await账套列表，再applySystemSession使isAuthenticated=true | 登录成功之后，后续账套请求迟迟不完成也可阻止shell出现；没有本次时长收据，不能定案。普通失败会被systemApi默认空列表处理，不宜将任何4xx直接等同卡死。 |
| useShellSession.ts:176–187/:202–224 | focus验会话无请求代次；非public API的401会清本地会话 | 旧会话/后台请求的迟到结果理论上可使新会话被清；这是既有风险，不是本次已复现事实。 |
| useUserManagementPage.ts:187–199 / systemApi.ts:644–659 | 重置API成功后清密码框、reload用户、显示成功信息 | 脚本等待提示支持已走过成功分支，但没有精确重置request/response、目标UUID与字段事实，本轮无法独立确认传入新密码及最后登录使用同一值。 |
| UserManagementController.java:358–432 | 重置hash、失败计数/锁定归零、撤当前token/scope、generation+1，返回ok | 当前代码没有管理员重置后强制改密页面/标志分支；不能虚构“被强制改密挡住”的原因。重置与session generation竞态仍须实际证据。 |
| CurrentSessionService.java:290–438 | 已停用/不存在401、密码错401、锁定或generation变化423，解析授权账套并建立新session | 这些结果都可被通用content-area超时遮住；本轮无响应，不能选择其中一个作为根因。 |

A220确实修改了共享权限层与App，但目前没有直接因果链：

- `App.vue`新增 `activeDocumentReadAllowed` 位于 content-area内部（152行容器、171行内容权限分支）。即使单据无权，也应呈现content-area及拒绝文字；该变化本身不会直接使整个容器因无权而消失。外层仍由未变的isAuthenticated控制。未采集pageerror，不能完全排除其他渲染异常。
- `PermissionGuardInterceptor` / `RequirePermission` 从单字符串扩展为全部声明码检查。重置的单一 `system.role_permission.manage` 声明未变；login/logout仍是未变 `@WriteAccess(LOGIN/LOGOUT)`，账套/session公开读取路径未加入单据权限。未出现本次拒权收据，不能把“权限改造”当错误原因。
- `regression-auth.mjs` 全文件只新增捕获 writeSync 并用该引用报告敏感值的变更。loginAs/logout/effectiveLoginCredentials三个函数与基点完全相同；非admin的A58新用户名不会被套件管理员凭据替换。secret FD异常会有不同显式错误，现有堆栈没有这项证据，不建议放松guard。

因此可确认“旧脚本诊断/清理债务”；认证失败更细分类仍为未知。不能以相关源码未变证明一定是环境，也不能以曾失败证明必然同一旧时序问题。

## 4. 现有责任可直接引用，但不替代诊断

`docs/plans/erp-delivery-remediation.md:139`明确保留旧 A214 full run `de2fc5747b944e07936e321413418fb5` 的“A58密码重置后登录超时，原因未知，尚无证据归于A214 diff”，当时身份通过A214-R1精确恢复，认证响应/失败证据及清理责任归A223/最终收口。

同文333行另登记 `useShellSession.verifyActiveSession` 旧focus请求缺代次、迟到响应可能覆盖登出/新登录的风险，并明确尚未真实复现。这与当前机制相符，但本次仍无请求顺序证据，**不能声称本错就是该竞态**。

A223正式范围在247–251行，含认证配置/登录退出/低权限拒绝与必要security/system针对性验收，full0。建议先拆A223认证链前置窄依赖，不把整包备份恢复演练或全部既有认证问题夹带进 A58 修复。

## 5. 最小下一步与安全证据

建议顺序（本报告均未执行）：

1. **本run身份事实先保全。** root从已结束run的精确时间、创建审计/响应和本次用户标识交叉确认唯一UUID。安全公开投影只需：run/阶段/创建时间、唯一用户UUID与用户名、role/grant/scope计数及归属、enabled/locked/failedLoginCount/sessionGeneration、是否有activeSession、相关审计ID/action/result/时间、所有FK引用计数、请求栅栏状态/activeCount、可确切归属Redis会话数量/哈希/TTL边界。不得公开密码/hash/token/cookie/完整Redis键或原始行。无匹配证据的历史孤儿键不能宣称已清除。
2. **精确恢复另立合同。** 若确认残留，冻结此用户及关联完整私有快照/安全摘要，先停用/闭合请求及会话，再只恢复明确属于本run的关联；保留审计和原业务事实。不要按显示名/前缀批删，不借清理去变动历史A58/A104身份，不用额外登录来试密码导致计数或会话变化。
3. **优先补 A58 本身的证据/清理缺口。** 在不改业务期望的条件下，增加唯一run标识、创建前碰撞拒绝、捕获创建UUID、阶段状态、成功和失败均写唯一安全结果、finally精确身份及关联闭合。复用已审隔离身份/请求栅栏/secret收集与脱敏合同；不能为A58另造无保护旁路。最小允许源范围首先是A58及其直接合同；共享helper或产品代码仅在证明必须修改后纳入同一明确依赖范围。
4. **最后登录的安全响应证据。** 在点击前安装精确method+path监听，绑定重置PUT、logout POST、最后login POST以及后续session/account-sets读取的开始/结束/status/耗时/顺序；只记录authenticated、username/role/tenant是否匹配、generation一致性、错误类别等白名单字段。记录UI login-page/content-area状态、login-message的脱敏文本、console/pageerror类别与失败截图/DOM（密码输入须遮罩）。不要保存请求密码、响应cookie、authorization、local/sessionStorage内容、token或原始stream。原有10秒成功等待与角色/tenant精确断言保持，不用任意延时、重试或忽略失败变绿。
5. **由事实决定是否有产品修复。** 若为HTTP401/423/授权/代际冲突，定位对应服务合同；若login200后迟到session或401清本地状态，则修精确请求代次/会话归属；若仅请求未完成，先核服务与请求终态。不能先改密码策略、强制改密、权限码、cookie策略或放宽guard。

目前仍缺：最后登录响应/请求顺序、重置精确收据、失败时login-message与DOM/pageerror、真实创建UUID和可归属会话/残留。上述缺口是不能定根因的实际原因，不是要求重做全部历史或全量环境审计。

## 6. 一次必要 targeted 门禁范围

独立依赖包冻结后，仅需一次标准runner单入口 selected A58，覆盖“创建→初次WAREHOUSE登录→403/菜单拒绝→管理员重置→新密码重新登录→精确身份/角色/tenant→正常和失败清理合同”。当前 manifest 将A58列在full数组第51项（config/regression-manifest.json:335），没有把它单独列入某area；因此由root按真实selector规则冻结单入口包装，不能凭空硬塞area或把未过滤full改名为targeted。

该依赖合同应明确 targeted=1、full=0；不执行第二次完整172，不自动重跑已经通过的97项，也不因本次targeted通过宣告A220原full转PASS。如果修改真实认证行为，只补与已证原因直接对应的负向合同（错误凭据/旧代际/迟到响应中实际受改动的一类）及同一A58实际链，不扩成A59—A77全套。如果一次targeted仍失败，保全新证据并重新定界，不自动循环。

## 7. 直接来源哈希

| 路径 | 当前SHA256 |
|---|---|
| scripts/a58-user-management-regression.mjs | 3cb73990f8524f5d1ee4cf9fa59ef3349fd00bee483b3985655152a085cae465 |
| scripts/helpers/regression-auth.mjs | 7bd3192921e5b2723d2099a4cf60e08fd7e4a1e4b48e6e22befc01dc44cfa1de |
| frontend/src/modules/shell/useShellSession.ts | b10a18cfa91ac777aa66d5cd643449f247a3e2876fe36bf7a6648df176ed26ed |
| frontend/src/modules/system/auth/LoginPage.vue | f176681f7db4dee86f7a09ddd6a33aaf60864c0575fbd577f6bc62e45b80796b |
| frontend/src/modules/system/auth/useAuthForms.ts | 39c7cfd5721618818700f5c9ff0cfce593a2028ced47c3f996b94e41332b0776 |
| frontend/src/modules/system/user/useUserManagementPage.ts | 9ff004b880d347d808d31e6b019fc89345fd9d4cdfc8843249331115a882a126 |
| frontend/src/services/systemApi.ts | f7d86f955c8ca1c7c28a7489636f51a81b509e13002e504c11a036b538f2ec40 |
| backend/src/main/java/com/jdy/erp/system/api/UserManagementController.java | aa07baba9a35bf51438562d9c60e7c0c3eb79177dd57cf52282e412cb81df43d |
| backend/src/main/java/com/jdy/erp/system/security/CurrentSessionService.java | 7b805ef174b8efaf0e513cee29084c8a824f13fd1ce9a2057c5d2a1ebe53948f |
| frontend/src/app/App.vue | 20623050d59c76b7261486f54e3b7d97d292a0ca4a06b0d19771ec61efbcf0b6 |

A58 hash与最终full冻结plan entry pin相同。历史FAIL、当前97必要覆盖及full1/1事实均未修改；报告没有给出无证据的产品根因或补额度结论。
