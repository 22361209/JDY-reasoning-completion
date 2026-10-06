# A223-R1 create-user 失败静态诊断

更新结论：已静态定位 R1 新增请求跟踪 race，root 的独占私有安全投影与该路径一致：创建 HTTP 200 后、adoptCreation 之前的 settleBodies 可因尚未收到 response 的请求而提前 drain，再断言失败。没有发现生产创建字段与 fixture 的已证不一致；不得修改生产认证/创建或放宽 ownership 断言。下文保留初步字段排查及补充的完整生命周期方案。

特别限制：公开快照清单没有 `creation-observed`。helper 第 205 行在全部用户/关联/审计字段断言前先取得 snapshot 并持久化该 observed；清单却由 `0004-create-http-observed.json` 直接到 `0005-caller-terminal-observation.json`。因此实际错误不能直接按“version / MEMBER / CREATE_USER 断言不一致”定性。root 随后已提供下文安全投影，确认 closureFailed=true，定位到创建前 settleBodies/assert 路径；并非 adoptCreation 行字段断言。本报告未读任何 private、未运行 DB/API/browser/suite/进程/测试，未改 repo 或运行态。

## 当前公开证据

子结果：`verification/a58/a47b73f9bfdf4bdbafd886dac30bb450/result.json`，SHA-256 `50791c1a6645b4fed2d623475f7e4a2a57b61c81ae835f3bf9cf0ed02d368c5e`。

- runId `a47b73f9bfdf4bdbafd886dac30bb450`；started `2026-10-06T14:31:36.041Z`，finished `2026-10-06T14:31:53.495Z`，failedPhase `create-user`，ok false。
- 两条已完成断言：creator 实际登录身份正确；create exact UI target/credential/完整 HTTP 200。公开 create receipt 的 settled、pathnameMatches、usernameMatches、passwordMatches、roleMatches 均 true，status 200。
- 普通用户首次登录、重置和重置后登录均未有本次完成证据。该 run 不复现旧 full 的最终密码登录故障。
- cleanup.ok false、recoveryRequired true；adminDrained/clientsClosed true、unknownWrite false、原操作 pending/rejected 均 0。cleanup.failures 空不等于清理成功：finally 的条件可能根本未进入身份/creator 清理。
- 有 1 份 failure PNG/DOM 的 hash 引用；此次任务只读源码/结果，未查看图片，不据此新增页面验收。
- root 另报父十项 true，但 narrow close safe=false。这与子结果一致：父级闭合不能替代普通用户 ownership/精确恢复。

## 直接调用链与判断边界

A58 `receipt:116–128` 保存的是普通 event 对象，HTTP target/password/role 只保留布尔。`229–232` 等 create response、构造 receipt、settleBodies 后调用 `fixture.adoptCreation`；只有该 Promise 成功后才 `created=true`。

helper `adoptCreation:202–225` 顺序为：

1. `203–204` 检查 settled/status/username/password/role receipt。
2. `205` 同步 locked snapshot，随后 `persist('creation-observed',...)`，再 refsEmpty。
3. `206–221` 检查用户/roles/grants/scopes、完整 user 字段、初始 credential/version/default account、role、grant、唯一 CREATE_USER 审计来源。
4. `222–225` 设置 userId/creationSnapshot/latest，登记 knownLogs，保存 creation-source-confirmed，再返回。

A58 `persist:44–55` 只有 writeFile 成功才把 filename/hash 加入公开 recovery 索引；但 index 在写入前增加。当前索引没有 creation-observed，也没有对应编号空档。结合控制流，至少不能证明已抵达字段断言；可能在 adopt 前置/快照/持久化准备之前失败。这里是定位线索，不将任何一种可能冒称真实错误。

A58 `finally:274–314` 在未完成创建接管时仍有 private terminal/final identity observation；普通 cleanup 需要已知操作、private 持久化等条件，且 helper `284` 明确“未确认创建但存在身份必须保留”。creator 清理又依赖 ordinary identity 完成。当前 recoveryRequired 必须保留；本报告不批准删除残留身份。

请求中的 `assertCurrent` 在当前两个 A58 文件中不存在；现行对应校验方法为 helper `capture:227–279`，并配合 `adoptCreation` 和 `cleanup`。不要引用并不存在的方法或历史版本行号。

## 创建合同逐项对照：目前相符

| fixture 当前要求 | 后端直接事实 | 静态判断 |
| --- | --- | --- |
| user 初始 version=1 | UserManagementController `283–310` 在 platform 事务 INSERT user；V1 `3–14` 的 version 默认 0；同 create 调用 saveUserAccountSetGrants，controller `701–707` 更新 default account 并 version+1 | 相符，不能改成 0 来消错 |
| created_at=updated_at，grant 时间等于 user.created_at | V1 `9/11` 和 V78 `8/9` 都用 now()，controller 全流程同平台事务；grant 更新/default account 更新也用 now() | 当前代码无确定矛盾；实际 metadata/值由 root 安全投影核实 |
| WAREHOUSE role mapping，grant.role_code=MEMBER | controller `292/300–305` 插入所选 role；`679/688–698` 对非 ADMIN 账套 grant 写 MEMBER | 相符；不得把 grant 改成 WAREHOUSE |
| 1 user/1 role/1 grant/0 scope，default account BLD-TEST | 创建流程不登录新用户；保存请求的账户集合/default account；helper prepare `194–196` 固定存在的 BLD-TEST 和 WAREHOUSE | 代码意图相容；是否 UI 提交了唯一 BLD-TEST 需完整安全布尔/计数证据，不猜多授权 |
| grant version0、enabled/default true、employee_code null | 全新用户无旧 grant；V78 `1–11` insert version 默认0，controller `690–698` insert enabled true/default 判定；无旧授权可 conflict 更新 | 相符；实际 row 仍需精确检查 |
| user created_by/updated_by null、安全初始会话字段 | create INSERT 未填 actor 两列；login 前不创建普通会话；相关列默认/null 机制与当前断言一致 | 未见静态冲突 |
| CREATE_USER/SYSTEM/sys_user，target=id/username，actor=creator | controller `309` logUserChange；`888–905` 使用 CURRENT_USER，SYSTEM/sys_user/目标 UUID 和 username | 相符；实际审计行与 creator actor 对只可按完整证据判定 |

现有 A196 `validateCreation:329–342` 也采用 version1/MEMBER/version0/同事务时间的完整初始行合同；此次仅作直接先例对照，不承接其历史实跑结果为本次通过。

## expectedState 与后续 capture

A58 `expectedState:174–181` 将 version 设为 `1 + 已完成普通登录 + 已完成reset + 已完成普通logout`，generation 为 reset 次数；helper `capture:237–250` 同时核相邻阶段的 exact version delta 和最终 expected version/会话状态。当前实际失败尚未抵达这些阶段，不能将它们当成本次 create 失败点；也不能因本次创建失败宣布后续合同已经真实验证。

既有离线合同 `scripts/a58-owned-user-fixture-contract.mjs` 共 5 项，实际覆盖 operation tracker、未知 caller/session 拒绝和不完整/错误创建 receipt 拒绝。最后一项刻意让 SQL 抛 forbidden，并断言 queries=0；它没有覆盖 prepare→合法 receipt→真实结构 snapshot→adoptCreation 成功。因此原 5 PASS 不证明创建接管路径完整可执行。这是已证覆盖边界，不是生产缺陷。

## root 定位最小安全字段与下一步

只需从已保全本次私有证据提取小型公开安全投影，不复制 SQL、完整行、密码/hash/cookie/token：

- 实际首个异常 name、固定错误标签/脱敏 message、源码文件/行；区分 A58:231 caller 断言、helper:203 receipt、helper:205 snapshot、persist 准备/写入、helper:206–221 具体断言。
- `adoptEntered / snapshotCompleted / creationObservedPersisted / identityConfirmed`；`privateFailure / closureFailed / unknownWrite` 的精确布尔。若原代码没记录这些字段，注明 unknown，不能后造执行轨迹。
- 如已抵达字段断言，仅发布对应比较布尔及必要非敏感计数/version/role/时间相等，不公开私有整行。特别将 receipt.pathnameMatches 与 post target 的证明保持；不凭前缀或时间授权恢复。
- 若是 snapshot/私有写入阶段，先定位该固定错误及执行安全边界，不改生产 createUser。若能证明是 fixture 与后端某项实际合同不一致，仅在当前包允许范围修该具体不一致，保留全行 shape、metadata、外部引用、caller/session终结和 CAS 拒绝保障。
- 新身份恢复继续由 root 独占按完整现场、审计因果、所有外部引用与 full-row/metadata CAS 审查处理；当前 failed/recoveryRequired 保持。此次实际 A58 已消耗唯一真实执行，本报告不授予额外真实门禁或 full。

## 源码绑定

| 文件 | SHA-256 |
| --- | --- |
| scripts/helpers/a58-owned-user-fixture.mjs | 23278f335bc5ed416f1b6effa252857de6e5b9f74d3f41ceffd110264145b2f5 |
| scripts/a58-user-management-regression.mjs | c1d035e1bcc1130a54c9d4028ad3dead4301356c8e250ddda70ad246b47d60ac |
| scripts/a58-owned-user-fixture-contract.mjs | 7a7deefa9bd0ba8473465a9e20b8e4208b8c850f9d7ccb635a96653d278fa2ac |
| backend/src/main/java/com/jdy/erp/system/api/UserManagementController.java | aa07baba9a35bf51438562d9c60e7c0c3eb79177dd57cf52282e412cb81df43d |
| backend/src/main/resources/db/migration/V1__baseline.sql | b9e1c4f50b5648d8f2a940779808a8b1dbd8c3ad0c1dba88b6c34c61e5bb6352 |
| backend/src/main/resources/db/migration/V78__account_set_user_grants.sql | 91080f13c25c4234b9b1dd426cb5d2771432c57251579bac175678f71f86c0b6 |


## root 安全投影后的定点复核

本节新增事实来自 root 独占私有现场检查后发来的安全投影，reviewer 没有读取其原文：caller-terminal 中 browserClosed=true、closureFailed=true、unknownWrite=false，11 个请求最终全部 settled；初始/最终 snapshot 可正常读取；普通用户及两关联仍在，version1/generation0、无会话、初始凭据匹配；105 表外部引用 0。唯一 CREATE_USER 审计原先已保全，但随后被父 creator 正常清理移除。新现场不能反过来补造缺失日志，也不能只凭前缀/时间自动删除 3 行。

### 已证源码缺口与运行归因边界

`A58 observe:81–90` 在 request 事件只保存 settled=false 的 event，没有将“请求已发、等待任何终态”的 promise 加入 operations。只有 `response:97–103` 到来才 observe response.finished() 的异步 task。`requestfailed:92–96` 也只是修改 event。

`settleBodies:108` 调用 operations.drain(10000)，而 tracker `317–324` 只等待 pending Set；pending.size=0 时立即返回。因此以下执行次序确定可以失败，无需任何慢请求超过 10 秒：

1. 创建 200 已返回；UI 发出后续 API 请求，request handler 已把它记为 unsettled。
2. 该请求 response 尚未来，operations 中还没有对应任务。
3. settleBodies 的 drain 立即返回，109 行看见 unsettled request 并同步断言失败。
4. catch 的111行永久置 closureFailed=true；若未完成请求是 GET/HEAD，112 行不置 unknownWrite，符合此次 safe flags。
5. 后续 response 最终到达，全部请求可在 finally 时 settled，但 closureFailed 保持 true，普通 cleanup 和 creator cleanup 的条件不成立；保留现场正确地使 recoveryRequired=true。

root 的安全投影、公开结果无 creation-observed，以及此完整控制流相互吻合，定位为 R1 新增 observation/ownership race。已证明的是代码窗口与 root 提供的现场阶段关联；公开结果本身未含首抛 stack 或当时具体未完成 request 的序号，所以报告不捏造 exact 未完成 GET、响应延迟数值或原 AssertionError 原文。该问题不能归因生产 version/MEMBER/时间戳，不能归因旧 full 最后密码登录故障。

### 最小完整 request ownership 方案

- 对每个受观测的 `/api/` request，在 request 回调同一同步段内先建立唯一 deferred completion，立即 `operations.observe`，并保存 Request 对象到该 lifecycle 的精确映射。event 入表与 completion 入 tracker 必须同步完成，不能推迟到 response。只读 GET/HEAD 也跟踪，不能为消除本次错误跳过它们。
- lifecycle 从 request 开始，一直保留到对应 `response.finished()` 真正终态或 `requestfailed`。response/status/failed/settled/unknownWrite 等事实先更新，再幂等结束 completion；同一个 request 只能结束一次。原 response.finished/body operation 自身也继续独立跟踪，避免 requestfailed 先到后遗漏一个已开始但仍未终结的 body promise。
- `requestfailed` 没有 response 时也必须能结束该 request 的 completion，但保留 failed 标志；对于写请求继续置 unknownWrite。response.finished 返回 error/抛错同样记录终态并保留原未知写入语义，不能仅因 lifecycle Promise 正常 resolve 就把 transport 失败当业务成功。
- 不清空 unresolved lifecycle，不在 observer 超时后伪造 settled，不丢弃 request/body promise；保留原 10,000ms drain 上限、动态 pending 循环和最终 requests 全 settled 断言。超时仍 closureFailed，未完成写请求仍 unknownWrite；页面/browser 物理关闭后的最终真实终态可供保全，但不能把此前 unknown 或恢复冲突自动改成安全。
- 写入 allowlist、origin/精确路由/target/password/role、重复写、HTTP>=400、HTTP body 和 caller 终结的规则保持不变。UI login/reset 业务断言不变，不加重试，不延长等待，不改生产 auth 或请求围栏。
- deferred resolver/Promise 存入独立内部 Map，不作为公开 result/request JSON 字段，不因此持久化整个 Playwright Request/Response。原公开安全 route 投影不扩展。

### 新直接反例应验证真实调用接线

仅追加 `tracker.observe(deferred)` 的自构造测试不足以证明 A58 request handler 已接线；应测试实际被 observe() 使用的窄生命周期实现（可在当前已允许 helper 中提取纯 Request 状态协调函数），而不是另外模拟一份逻辑。

必要案例：

1. 先触发 request、暂不触发 response；启动 drain 后即使其他 Promise 全已完成也不能返回。随后 response 到来仍不能在 finished 之前返回；finished 真正完成后才允许所有 request settled/继续 adopt。这一例直接击中本次 race。
2. 没有 response 的 requestfailed 终态释放 lifecycle；GET 的 failed 标志保留，写请求同时 unknownWrite。response.finished 失败和 requestfailed 重复到达不得重复完成或覆盖先前失败。
3. response.finished/body 原 Promise 仍 pending 时，其他失败/超时不能使 tracker 变成 0；对应原操作真正结束后才移出。超时保持原 rejection 与 ownership；生产 10 秒参数不变，离线测试可注入短期限验证机制。
4. drain 等待期间新出现 request，新的 lifecycle 必须进入同一次有界 drain；最终 pending=0 与所有 requests settled 同时成立。保留现有原操作迟到、body rejection、动态新工作和未知清理拒绝五项断言。

这是必要的新针对性离线反例设计，不代表已执行或已通过。本次真实 A58 失败和额度事实保持；root 先独占完成当前 3 行的精确恢复，源码修复和任何后续实际运行必须沿当前任务合同/连续授权明确处理，不由本报告自动新增 full 或真实业务重跑。
