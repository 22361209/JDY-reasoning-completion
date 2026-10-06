# A223-R1 当前失败身份精确恢复归属审查

A223_R1_CURRENT_OWNERSHIP_ACCEPTED_WITH_PRECONDITIONS

结论：条件性接受当前固定三行的归属/恢复候选。此标记不是删除已完成、不是对未查看的最终 SQL 无条件批准，也不是把实际 A58 FAIL 改为 PASS。root 仍为唯一运行/恢复写入者，必须先满足下述执行前置，再执行一次精确 COMMIT；任一证据漂移即拒绝并保留现场。

审查者仅读取指定安全投影、当前公开 child、当前精确 parent/closure/terminal/runtime 回执和冻结计划必要字段，未读任何私有行/密码/hash/cookie/原日志，未连接 DB/API、未运行进程/浏览器/suite/测试，未修改 repo/verification 或运行态。本报告对完整私有图相等的认可依赖 root 生成的指定安全投影和其 hash 链，未冒称逐值阅读私有快照。

## 只接受的目标

- child run：`a47b73f9bfdf4bdbafd886dac30bb450`。
- user UUID：`f2bfcd05-f3d6-4bd4-8304-44b7b44cad54`。
- username：`a58_a47b73f9bfdf4bdbafd886dac30bb450`。
- 当前候选仅 `sys_user` 1 行、以该 user_id 关联的 `sys_user_role` 1 行、该用户 `sys_user_account_set` 1 行。两个关联的精确键和值必须由保全私有完整快照绑定，不准按 user 前缀/时间范围扩大。
- 不删除 `sys_role` 原共享角色，不修改原账套、权限、其他身份或其他业务行。当前日志/会话计数均 0，无可“顺手清扫”的同前缀目标。

## 归属证据为何足够支持条件候选

1. 创建前，公开 child preparation.emptyBefore=true，私有 intent/identity-intent 有公开 hash 链；不是仅凭 username 前缀或 createdAt 猜测。
2. 本次唯一 create response 在实际 UI 流程记录完整 HTTP 200，settled/路径/用户名/密码/WAREHOUSE role 匹配均 true；child 与父 entry 的时间和 formal stdout 唯一 run 对齐。
3. root 安全投影声明 `knownCreateReceiptComplete/callersClosed/allRecordedRequestsTerminal/allOriginalOperationsTerminal/parentAndChildPhysicalClosureProven=true`。公开 child 也显示 clientsClosed/adminDrained=true、unknownWrite=false、operation pending/rejected=0；11 个公开请求最终均 settled。本次 closureFailed 是中间跟踪拒绝，不能抹去，但它不等于结束时仍有未知写请求。
4. 新鲜安全图：metadataMatchesOriginal=true；105 表外部引用 0；1 user/1 role/1 grant/0 scope/0 log；version1/generation0、activeSessionAbsent=true、ordinaryUserEverLoggedIn=false，初始凭据匹配 true / 重置凭据匹配 false。均与当前 create 后且尚未普通登录的限定状态相容。
5. `currentMatchesBeforeParentClose=false` 必须保留。安全投影同时明确唯一允许差异：`freshGraphEqualsPrivateFinalExceptCreatorOwnedCreateLog=true`、`removedCreateLogExplainedByParentCreatorCleanup=true`。先前 CREATE_USER 行已在 child 最终私有图保全，随后父 creator cleanup 移除；不能补造该日志或把缺失反说成从未创建。条件认可只适用于这一已解释缺口，不能容忍额外行漂移。
6. 父十项安全收尾真实为 true，父 PID/canonical 已释放；但独立 closure 正确记录 childCleanupProven=false、safeToContinue=false、allPassed=false。当前恢复候选需单独满足前置，绝不从父十项推出 ordinary identity 已被清理。

## formal 身份和时间绑定

冻结 HEAD `3ac1c49796315465a22ac6931541a287e2111f48`，frozen-plan SHA `7663f7bcc76d4d988d10e115ceb8b29936d75c00ff2af0398677fd25656c48d2`。launcherAttempt2、priorActualChildCount0、firstActualChildBudget1；精确选中 scripts/a58-user-management-regression.mjs 一项。

父 run `86343145e1e444538d63a7a996265d85`：started `2026-10-06T14:30:40.216Z`，finished `14:32:17.159Z`；terminal exit1，parent PID44858、ended `14:32:18.116186Z`，99.693569秒。total/expectedTotal 1/1、badCount1、skipped0、setup.ok=true；不是 preflight-only，也不借用 launcher01 历史结果。

A58 entry started `14:31:34.091Z`、finished `14:31:56.402Z`、status1/okfalse；其 formal stdout 指向本次唯一 child run/result、2断言、create-user、cleanupfalse。child started `14:31:36.041Z`、finished `14:31:53.495Z` 位于该 entry 时间内。invocation sealed=true/partial=false、8 次 psql intent 均 completed、spawn1 pending0；这证明入口执行/工具闭合，不代表普通身份恢复通过。

runtime-after safe 声明原8容器/11卷、注册应用 listener/fingerprint保持；恢复前必须重新停止被注册的应用并重新取证，不能把这条已过时间的回执当最终恢复时的排他证明。

## 必须在 mutation 前成立的前置

1. 精确保全原失败父子证据与原私有 intent/create/terminal/final/current 图；不得改写 failure、cleanupfalse、recoveryRequiredtrue、safeToContinuefalse。root 停止已登记的应用实例，并证明原注册 caller/child/parent 全终结、无另一个 suite/canonical；不按端口猜 PID，不重启/替换原8容器11卷。
2. 在同一已验证隔离 DB/账套重新取得完整 metadata、105 表 graph 和所有其他原行的保护基线；对 user UUID/username、role/grant 精确键及三行完整值做 fresh CAS。新鲜图必须与已保全当前图完全一致，仅允许此前已解释的 CREATE 日志在本次基线中为 absent；不新增“可接受漂移”。
3. DB 当前 user active session/startedAt、scope 均为 0/空；精确 ordinary 用户的 Redis primary/related/expiration membership 均为 0。不能由“未登录过”或 DB scope0 单独推断 Redis0，也不能借用 creator 的 Redis 证明。
4. 元数据/表结构/trigger/function/FK/105 marker 范围与原审核来源保持，恢复事务按明确顺序锁住相关图及原行保护范围。full-row CAS、外部引用0、无新增用户名/UUID标记都在事务内再次成立；不清理被发现的业务引用。
5. wrong-row/full-row-CAS 负向操作必须因预期拒绝而 ROLLBACK，证明全部图和其他原行不变；正确候选先执行完整 ROLLBACK 路径，证明删除集合恰为上述3行，所有其他原行保持，再只执行一次正确 COMMIT。不能将进程错误/超时当作 wrongCAS 成功。
6. COMMIT 结果必须已知。事务删除后固定 UUID/username 全图为零（包括本次105表marker/FK范围）、角色主行与其他原行保护摘要/完整比较均保持、DB/Redis0；否则保留 outcomeUnknown/FAIL，不自动重试。最后保存公开安全终态及私有完整恢复证据，再按原登记来源恢复应用并证明原 runtime/Docker identity 保持。

本报告认可的是上述前提下固定候选的归属，不替代 root 对最终恢复 SQL/一次执行/提交后零图的审查；当前 plan.deleted=false、ownershipAccepted=false 是执行前事实，不能提前改成恢复成功。此次没有授权新的真实 A58 run 或 full，原 A220 50 PASS/1 FAIL/121未执行与 full1/1 保持。

## 安全证据 hash

| 安全来源 | SHA-256 |
| --- | --- |
| /tmp/a223-r1-current-ownership-plan-safe.json | 83df4e4bd0ee11aa351b5b3b6a64872693fbdc3c302bc2c6dcf4ef61b4d3c1e5 |
| verification/a58/a47b73f9bfdf4bdbafd886dac30bb450/result.json | 50791c1a6645b4fed2d623475f7e4a2a57b61c81ae835f3bf9cf0ed02d368c5e |
| verification/a223-r1/targeted-a58-02/parent-result.json | afb62e424d42dd1eddc400569c41b251d805d39e400b50f4fac71c53d83facd5 |
| verification/a223-r1/targeted-a58-02/closure-review.json | 7da173c28808270273d39e67345f44dc25bc8a51a1ae73342e1930bbe6b7cb9e |
| verification/a223-r1/targeted-a58-02/terminal.json | ffe8ca15b1378d4eff0633736a3fe4034a2b2c383f5d0ffa9748f090f44cbe22 |
| verification/a223-r1/targeted-a58-02/runner-completion.json | 979a19b8da5f907da45ade0e3e5140bfa9eca773bc700b4f3e95a73e72488992 |
| verification/a223-r1/targeted-a58-02/runtime-after-safe.json | e5fbd6e44676ef9b869decff6c2ae8317e72b6afe7db0ecd6d464558a4093dde |

安全 plan 的私有保全 hash 引用与公开 child recovery 索引逐项相符：intent `155f36f8fe27b772a6c7633df3aeea52140b3ea89d9b3b176a702d3f744185b9`、create receipt `c058ec4953d51ac418130362c9ca5d56809abfb4e50647353fba24dcb03aa0b3`、caller terminal `fa953bb64138c426ad1494425c2f07a3a560838e1b565e274a75b32acf53e258`、final graph `d05c8f0373155b4868b30ce26d690ee92219412eba457c2b8ec5ecc8b80143fc`。新鲜 graph 安全引用 `f01652613e64f36a91fcae83dc20a19b9a1e658228ee122678ecc2bdb014285c`；仅绑定摘要，不展开私有内容。
