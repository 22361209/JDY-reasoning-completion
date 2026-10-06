# A220-R12 selected-02 事故执行器独立静态审查

A220_R12_SELECTED_02_RECOVERY_EXECUTOR_STATIC_ACCEPTED_WITH_PRECONDITIONS

当前结论：最终执行器静态接受，0 个剩余阻断。首读提出的3项闭合缺口及 partial-ledger 拒绝均已窄修并逐项复核。执行器尚未运行；只有本报告及具体计划的精确绑定、新鲜来源/资源/调用者/完整图前置全部实际成立后，root 才可按已审具体计划执行一次事故恢复。本报告不是实际恢复 PASS，不允许自动重放或新 suite。

最终接受字节：`/tmp/a220-r12-execute-selected-02-recovery.mjs` SHA-256 `82577a799586cddccda5d906f482fc67eac9a9376bc00b52ed64736b422c82d5`。首读 `ee4b2386125c85399c7fc7fa2dce799f2c45d4873a8b8a7847935fb92c3f51ea` 已被取代，不是可执行接受版本。

具体安全计划：`verification/a220-r12/selected-02/recovery-plan-safe.json` SHA-256 `3164705f1f8df88c94b08f764e0443af9fe7c33120a79962394d8f35345555b6`，parent `36e0a47620884609a4520ac055dce932`、child `108b6ed6-8a53-4926-a5ad-37840464459e`、baseHEAD `c017e68dc7fdf712177b6e60a10042254c8b61d8`。本代理只审执行器与直接辅助代码，不重复另一代理的具体 SQL 审查。

## 首读缺口已关闭

1. **实际 dev-up 前的新鲜前置已补（当前28行）。** 现在在唯一 app-up command 前先 `source()`、`resources('pre-app-restore')`，再执行新鲜 DB other client count=0 检查；任一失败进入 catch，保留 claim 且不会启动应用。`dev-up --isolated` 本身148–155行在任何实际应用启动前要求 application-state 不存在、8080/5173无listener，和成功 stop 的 marker移除语义相合。没有人为删除未确认的 marker，也没有放松 registered-app 归属检查。

2. **最终拒绝条件前移及真实释放状态已补（当前29行）。** 原子移锁的 validateOwner 回调现在在 rename 前检查旧 latest SHA、原 owner完整对象/dev/inode、四阶段恢复状态，以及本次 epoch 对应 claim 的完整内容、claimant PID存活和 fingerprint相符。claim路径6位补零与 helper `recoveryClaimName` 一致。rename 返回后立即 `released=true`，再私有保全 releasedDir及做后验证；后置证据写入失败的正常 catch 会如实报 canonicalReleased=true，不再误称 claim 仍保留。原移锁函数不删 ledger，不发布新 latest；后续失败仍不得重放事务。

3. **私有解析统一受控（当前4–8行）。** 全部运行期 bootstrap读取/parse/校验已置于 async main 内；顶层 catch将原异常尝试以0600/wx保全到固定私有文件，公开 stderr 仅固定拒绝语句/exit1，不输出 private JSON片段或 deepEqual差异。内部恢复流程仍用自身固定安全字段及私有异常收尾。若私有保全本身失败，固定 stderr不能单独证明证据已落盘或具体阶段；root仍须根据实际存在的终态/回执判断，不能因此宣称恢复成功。

4. **半条 ledger 拒绝已补（当前11行）。** 在 claim/应用停止及任何恢复 mutation前明确要求 `ledger.hasPartialRecord === false`，随后才检查唯一entry及精确actor身份。继续允许事故账本尚未 sealed，未伪造CLOSED/封条，不修改原失败账本。

## 已核没有问题或仍然有效的边界

以下沿首读实际辅助代码结论继续适用；涉及首读执行器行号的描述仅定位既有逻辑，最终字节以上表及当前4项修订为准。另已只读具体计划独立报告 `/tmp/a220-r12-selected-02-recovery-plan-review.md`，其中接受 marker 和上述 plan SHA 完整存在；本代理未打开该报告引用的私有 SQL。

- `dev-down.sh --isolated` 使用 `isolated-app-process.py stop`。该实现先校验所有注册 supervisor 的 PID/PGID/cwd/nonce/command 与 listener 归属，再 TERM/KILL 自有 group、等待其消失，最后250行 unlink application-state。成功 stop 后 `dev-up.sh:149` 的 marker 检查不会必然失败；无需人为删除 marker 或绕过注册管理器。
- `dev-up --isolated` 使用既有 runtime prepare/verify 与受控 applications start/verify；不会因 canonical regression recovery claim 本身必然拒绝。执行器的普通 Docker 目标固定现有容器，原资源检查以既有 baseline 身份/mount/image/状态和11卷匹配，不重建环境。
- 3行绑定具体 plan SHA、独立 SQL/执行器 review marker、执行器 review 本身 SHA、builder/helper/inspectionSQL/snapshot/state/三份 SQL SHA。source 验证 clean HEAD 和冻结来源；这些是启动时检查，不是本代理运行过它们。
- 4行核原 canonical dev/inode、owner 原字节 SHA 和完整 owner 对象，要求父 PID 不再存活、childPid0/process ledger空/detached ledger null/latestPublication null。claim 使用现有 `acquireRegressionSuiteRecoveryClaim`，不修改 owner.json；该 helper 检查已有活跃恢复人、签发本次 epoch/token并读回确认。
- 现11行解析签名 fixture ledger 后只认 plan 指定 actor UUID/username/displayName，不从前缀或时间授予删除权；partial 拒绝已落实，不得改写原 failed ledger 为 CLOSED。
- DB/Redis 检查调用既有 `captureUserSessionInvariant` 的实际返回字段：database.activeSessionTokenDigest、scopeCount，以及 redis.primarySessions/relatedKeys/expirationMembers。这些字段确实存在（auth1052–1077），目标 Redis container/DB 与执行器固定环境一致；未误用不存在的字段。
- command 的正常执行路径等到原 child `close` 后才保存 stdout/stderr 私有文件及公开 terminal，只公开 PID/status/signal/hash/时间，不打印 SQL或双流正文。事务 COMMIT intent 先落盘，随后才设置 commitAttempted 并调用一次 command；失败路径没有再次执行 SQL、自动 dev-up 或自动移除 claim。
- 正确 COMMIT 需 exit0/signalnull/精确 receipt，再读回 context/numbers/actorLogs、owned graph0、105 protected 与余额补偿。actor 恢复随后使用既有 `recoverIsolatedAdminSessionFixture` 的精确 UUID/username/displayName，并要求 closed/principalDeleted/runtimeAccessCleaned。它不是按前缀删除；原业务图必须先闭合。
- COMMIT 回执丢失或解析/读回异常时，当前流程会进入 catch，保留 canonical 且不启动应用；commitAttempted、commitVerified、graphVerified 必须按真实阶段解释，sqlPhysicalTerminal=true只表示原命令物理终结，不表示事务结果已知或恢复成功。

## 本次安全证据适用范围

已只读 `retained-owner-diagnostic-safe.json`、`failure-observation-safe.json`、`incident-inspection-safe.json`、`original-lock-candidate-safe.json`。这些新事实补足此前诊断中待 root 提供的现场观察：原父未发布新 formal、来源冻结/clean、canonical保留、auxiliaryFixturesClosed=false、原运行FAIL不变；当前图为56业务行+2自有锁，actor处于disabled quarantine且无角色/grant/scope/session/log残留。

锁重建 safe projection 显示原37行经 PG typed digest 与 child 原始 doc_edit_lock baseline count37/SHA `4c760d438e4a51075b4216477014b30116e97ec9843b9c6b66a268cf29e80b08` 精确一致，且早于 baseline 已过期；原101表摘要相同，其他用户/角色/grant对早前完整快照的比较明确排除父 tombstone 和新actor。该说明没有把原105表全部直接相等伪造为事实。具体恢复SQL的58行/37回填/8补偿/105保护，由另一代理审查其字节与事务，本报告不越权重复结论。

未读取 `/tmp/a220-report-test-runtime-state.json`、任何 private snapshot/SQL/ledger/credential/rawlog；只读代码中的引用，不跟随读取私有值。未运行测试、executor、DB/API、Docker、服务或进程操作；仅写本 `/tmp` review，未修改 repo/verification。主9/10/full2/2、当前R12未验收、原selected02及更早FAIL均保持。

接受前置：root执行时必须继续实际满足最终executor自校验、本报告SHA参数、具体plan/另一独立review、所有SQL/源码/私有冻结图字节、原owner/claim、停仅注册应用/DBRedis会话与客户端0、新鲜完整105图等原条件；wrong-CAS/ROLLBACK/唯一目标COMMIT及完整读回结果只以实际终态证据认定。COMMIT未知或恢复证明不完整时不dev-up、不释放canonical、不自动重放；在完整证明后原子移锁发生的后置证据异常，必须如实保留已释放状态，不能再宣称尚持claim。计划的safeToExecute=false/mutationExecuted=false仍是“候选未执行”记录，不改写为已完成。
