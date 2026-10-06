# A223-R1 reset 失败身份恢复归属审查

A223_R1_RESET_OWNERSHIP_ACCEPTED_WITH_PRECONDITIONS

结论：**条件性接受本次固定四行的恢复归属候选。** 仅限当前已确认创建的普通用户、其一个 user-role 关联、一个 grant 及精确普通 LOGIN 日志；尚未执行恢复，最终 SQL / executor 与实际前置仍须另核。本标记不是 A58 PASS、不是父 closure 的 safeToContinue=true，也不授权重跑或新增 full。

本次仅读安全 ownership plan、公开实际 child/parent/closure、终态和必要安全 runtime 回执；核截图/DOM 摘要并只检查已有 failure DOM 的精确提示与用户名。未读 private 原行/SQL/日志/凭据，未执行 DB/API/浏览器/进程/suite/服务动作。对私有完整行差异和持久化 reset audit 的认可依赖 root 已生成且绑定摘要的安全投影，不冒称 reviewer 逐值读取过它们。

## 只接受的目标

- child run：`fbdc9b03b50e4b069ea414ff6f108c22`。
- user UUID：`0ad3a91a-69aa-46f6-bddd-3288ae4b1d9b`；username：`a58_fbdc9b03b50e4b069ea414ff6f108c22`。
- 当前集合为 1 sys_user、1 sys_user_role 关联、1 sys_user_account_set grant、1 sys_operation_log、0 scope；roles/grant 精确键及全部行值必须由既有私有完整 snapshot 与后续具体 plan 固定。
- 唯一可删日志 ID：`7d66943e-65aa-457b-af01-0d194e621e0a`，LOGIN/success true，actorId 和 targetId 都是上述普通用户 UUID。没有其他日志、共享 sys_role、原账套或其他身份删除权。

## 真实失败与身份来源绑定

父 run `3994fc47d04c4f55814f02771229f862`，冻结 HEAD `82292d3f9813865ad0b71f55593b4b642679cda5`、plan SHA `26abe3c5c91a51492949c5f3379ea264eaa0f3d74d9bf552839d4726e7227575`。精确 selected A58 一项，actual/expected 1/1、bad/scriptBad 1、skipped0；父 PID67845、exit1、129.398710秒。父 entry stdout 唯一 observation 精确指向当前 child、8断言、reset-password、cleanup false。

父时间 `14:44:24.379Z—14:46:31.006Z`；entry `14:45:17.889Z—14:46:10.498Z`；child `14:45:19.864Z—14:46:07.541Z`；terminal `14:46:31.943056Z`。全部嵌套和 terminal/completion 字段匹配。formal 父十项与 closure 一致均为真，parentPIDAbsent/canonicalLockAbsent 有回执，invocation sealed true/partial false、工具与 spawn pending0；这些只支持父运行终结，不代表普通身份已清理。

公开 child 已有 emptyBefore true、完整 create HTTP200/精确用户名/凭据/WAREHOUSE 匹配，以及成功的 creation.userId，与候选 UUID 相同；后续初次精确员工登录、403/菜单拒绝、普通会话注销和 creator 再登录均有实际断言。因此普通身份来源不再只是前缀/时间推断，不能扩大为其他同前缀身份。

reset PUT 的公开原始状态仍是 **settled true、status null、failed true**，responses 中没有 reset 完整回执。child cleanup 保留 unknownWrite true、closureFailed true、caller-drain 失败、originalOperations pending0/rejected1，cleanup false / recoveryRequired true。所有33个公开 request 最终 settled，clientsClosed/adminDrained true，与安全 plan 的 physical closure 结论相容，但不能把传输失败更名为 HTTP200。

## 为什么可条件性接受当前完整图

1. root 安全投影将最后确认的 version3/gen0 与当前 version4/gen1 绑定，初始凭据匹配 false、预期 reset 凭据匹配 true；immutableUserColumnsPreserved 与 completeRoleGrantScopeReferencesPreserved 均 true。只支持这一次已提交重置的精确状态后果，不支持成功完成响应读取或重置后登录。
2. 持久化 final graph 内唯一新增 RESET_PASSWORD 被投影为正确目标/creator、before/after generation0→1；freshGraphEqualsFinalExceptParentCreatorOwnedLogs 和 removedCreateAndResetLogsExplainedByParentCreatorCleanup 明确解释父 cleanup 后 CREATE/RESET 两条 creator-owned 日志消失。`currentMatchesBeforeParentClose:false` 不被抹去，也不容忍其他差异。
3. 当前只剩上述四行，105表外部引用0、activeSessionAbsent true、scope0。普通用户确实曾登录，因此不能从“未登录”推断会话为空；下述 mutation 前 DB/Redis 新鲜检查仍是必要条件。
4. plan 中 intent/create receipt/caller terminal/final graph 四个摘要与公开 child.recovery 索引逐项一致；freshGraph 只作为新鲜私有图的安全摘要引用，未打开内容。三张 artifact 与对应 DOM 实物 SHA 均匹配本 child。failure DOM 确含精确用户名及完整“密码已重置，待处理找回申请已标记完成”提示；该 UI 事实只是状态投影的旁证，不能替代完整 HTTP 回执或 CAS。

## mutation 前必须全部满足

1. 保全本次原父/child/closure、原 unknownWrite/closureFailed 和 private intent/最后确认图/final graph/新鲜图；固定这份候选摘要，不回写历史 FAIL。root 保持独占，停止按当前记录识别的匹配应用，证明旧注册调用方、child/parent 全部终结、无另一个 suite/canonical；不按端口猜身份，不动原8容器11卷。
2. 停应用后，在同一验证过的隔离 DB/账套重新核 metadata、完整105表引用图与固定四行所有值。新图必须与已绑定 fresh 图完全相同；只承接本次已解释的父 creator 日志删除，不增加允许漂移、未知引用或宽范围清理。
3. 精确普通 username/UUID 的 DB active session、startedAt、scope 为空/0；Redis primary、related keys、expiration membership 全0。现有安全 plan 的 activeSessionAbsent 或父十项不能代替此新鲜 Redis 证明。
4. 最终具体 SQL / executor 需固定 UUID/username、user-role 精确键、grant ID、上述唯一 LOGIN ID；原 metadata/trigger/function/FK/marker 范围不变。锁定后执行完整 user-row/full-graph CAS，105表非 owned 原行以排序完整 JSON 摘要及计数保护，共享角色和所有非目标日志保持。
5. wrong-row 真实因预期 CAS 拒绝而回滚，完整图/其他原行不变；正确候选先 ROLLBACK 并复核图与原行保持，再仅一次 COMMIT。事务 COMMIT 前必须同时证明固定图0、引用0、105表其他原行保护值不变；不得把进程错误/超时当负向成功。
6. 提交终态必须已知；unknown/transport 不确定时保持停止应用、保全证据，不自动重试 COMMIT 或 up。提交后重新读回固定图0与原行保持并保存安全回执，再按同一登记 build 恢复应用并核原 runtime/Docker/fingerprint，另做实际结果验收。

## 安全来源 SHA-256

| 来源 | SHA-256 |
| --- | --- |
| /tmp/a223-r1-reset-ownership-plan-safe.json | `facd84ebd8093eaa6bc255e05c3076fa814161ef95e78526e34308cf48491d92` |
| 当前 child result.json | `3f051c75b6543ab134b4c67050ddc14b1745628b896de32456e7ee2575eb5411` |
| targeted-a58-03/parent-result.json | `50abc2d53d6a7cab1dc127b7aa66809c6f0ee7a9f38fed5b0335e931d5669f1f` |
| targeted-a58-03/closure-review.json | `7c0199fbdffbbf1d0bdeecc8e3b0b73f4e0d6d403e683a646f5c2fdb922b6727` |
| targeted-a58-03/terminal.json | `c1535a3555fd4c287938984d2f4fb32a77c11dc0d4b20fc6f2a83f0261eb77a9` |
| targeted-a58-03/runner-completion.json | `71dd1a4bfbd1c7abcbe2167f1cd7e8406e47f38480515ea03dfce0ffa4acbab9` |
| targeted-a58-03/runtime-after-safe.json | `b516cafbac527b7dfedeb6a99686672193ec24150060b795c73e8ef96dc9f0d1` |

私有摘要仅按公开索引绑定：intent `aed48148beccafa07e9c0c2f3cbec8e1f588918b225384d6dd44e8a21fba3f79`，create receipt `ef25d5ba4694eb2f0c0798d2a5af4f88e6210fcda2a5bc4889c51f45a96e3145`，caller terminal `9d38aee0b39498bbc22cc3227849a0ddd88ae29a9a28f8b9589f54e48c1b1153`，final graph `bc35d8a5f98c647a56bb8ed46d027f0accfe485a9118a614b2342125c9a59c17`；fresh graph 引用 `2a42de0875141a08a044241a6e3ae26e4815bca4c177564396f1584d934a2ce1`。

当前 deleted false / ownershipAccepted false 仍是原计划执行前事实。本次条件认可只解除“能否提出固定四行恢复候选”的归属疑问，不宣称恢复完成。原 child FAIL、父 safeToContinue false、缺失完整 reset HTTP 回执、未完成重置后登录均保留；R1/A220 未验收，旧 A220 50PASS/1FAIL/121未执行与 full1/1 不变。
