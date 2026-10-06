# A220 01c 保留 suite 的精确恢复准备（只读）

本报告不执行 claim、信号、DB/Redis、Docker、API、浏览器或恢复，不修改运行/仓库/锁文件。仅原 helper 的文件验签读取、ACK 解析、源码/本轮文件读取；唯一写入为本报告。原 A153 报告保持。本次准备不激活恢复包，不触发普通 runner 自动恢复。

**关键结论：实际缺的是 detached ledger 的 seal，不是悬空 spawn intent。** 已验签前缀完整，spawn 1 已 spawned、pending0；Docker 24 已 completed、pending0。原 watchdog ACK 可按既有 unsealed recovery 读取模式验证 24 项 exact closure，但标准 `requireClosed/requireSealed:true` 仍正确拒绝。当前 `process-ownership-incomplete` 必須独立人工归属审查；没有“一条普通 runner 命令安全抹平此状态”的入口。另本次 A200 已走到退料草稿归属文件写入，不能视为未 seed 或以父身份关闭替代业务清理。

## 当前证据安全摘要

真正 canonical 为 `path.join(os.tmpdir(), "jdy-erp-regression-suite.lock")`（runner:212），本机是 `/var/folders/97/7tqts6sx2hl16hrmyjjzmy6m0000gn/T/jdy-erp-regression-suite.lock`。字面 `/tmp/...` 不存在不代表锁释放。

- owner runId `554e500eaa3b48348f084105176db0b7`；ownerRevision3418；state `process-ownership-incomplete`；记录 parent PID24006、child PID61925、childScript `scripts/a200-material-return-regression.mjs`；requestFenceGeneration1172；childProcessLedger=[]。owner 原字节 SHA `51379fb23e2f2a22138c247f86195982d0b3eaf398f64180da38d04705fc8334`。
- owner diagnosticError 的安全布尔：suiteCleanupClosed/Ok、childProcessGroupClosed、auxiliaryFixturesClosed、executionIntegrityComplete、secretResidueFree/ScanOk、postflightOk=true；processOwnershipComplete/dockerLeaseClosureComplete=false；SIGINT。它们是原父收尾记录，不是本报告重新读取进程/数据库的实时证明。root 交接父 terminal130、无新 runner，本报告未独立对进程存活作断言。
- execution-baseline 引用 SHA `fa01e5dc64b03d49cc625ec7f6e5a523265e2f18e140878b0e44602053245bb4`，rootDigest `3d1f9d9345d6ee6f96b9c4a6b44c0d362e301305619b6f12f3271e6862ecf6b2`；后续应依原读取器检验引用/inode/runId并实际重验冻结源，不能只信这些字符串。
- artifact-baseline 实际字节 SHA 与 owner 引用相同：`252b66a83aa3004533b4c28f85e5ca5b2552a9399e9c4426c23e7e3b5658f023`，8811 entries；latestPublication=null。本次新 A200 run 不在原 baseline 文本中。
- private 当前仅有 `007.detached-processes.jsonl` 与 `007.docker-watchdog.ack`；无 parent/child fixture ledger，也无 owner fixture reference。不可从历史 ledger 凑目标。原父 auxiliary closure 已记录成功，但后续需要实际原回执/现场安全投影承接；缺证要明确，不伪造遗失签名 ledger。

### 签名账本和 ACK

用 `readRegressionDetachedSpawnLedger({reference: owner.childDetachedSpawnLedger, expectedParentPid:61925, requireClosed:false})` 实际只读验签：

| 项目 | 结果 |
| --- | --- |
| ledger SHA/bytes | `f17d240e1076bb1d6469b54c7fdf07a5c8b08c616785604d7b949d4e6a0d0dc2` /25085 |
| sealed/partial | false/false |
| spawn | intent1、spawned1、failed0、pending0 |
| Docker | intent24、completed24、aborted0、pending0；psql19/redis-cli5 |
| 签名 member | PID62128、PPID61925、PGID62128、lstart Tue Oct 6 09:37:46 2026；仅历史身份元数据，不代表当前仍活 |

`readRegressionDockerWatchdogAck` 使用同 run/guard/ledger 和**账本中完整** intent/completed 集，唯一选择 `requireSealed:false` 作恢复证据读取（未改文件/产品规则）：ACK SHA `13175a95a88b33aad466e043d13f81b4e44874604edfd89157f86c31ac31c0f3`，2843 bytes，ok=true、sealed=false、partial=false、OWNER_EOF、intent/completed/cleaned各24、errors0、completedAt01:38:18.066Z。这证明现存 ACK 与验签租约集合精确匹配；不把 unsigned ACK 自称签名结果、不把其当业务事务回滚证明或标准 seal，也不宣布现在 Docker/进程绝无残留。

解析器 `regression-detached-spawn-ledger.mjs:456–458` 在 pending、partial 或缺 seal 任一情形均报 “unclosed spawn intent”。本次已分辨是缺 seal。严禁补写/伪造 seal、修改 signed JSONL、把 owner childPid 清零伪造闭包。

## 本次 A200 自有对象与不能推定的状态

路径 `verification/a200/A200-872027363530/`。内嵌 createdAt=2026-10-06T01:37:51.398Z 在本次窗口，随机 run code 不在原 artifact baseline；不用已恢复旧目录的 mtime 选证据。

| 文件 | SHA256 |
| --- | --- |
| fixture-recovery.json | `0e40d4837c679b885b7cebc4417507975b160637073722dfc6608df48fd91c60` |
| issue-ownership.json | `68a6268c4f915c3bc56f770b51df343183512be81ab239434c02d08f33153af6` |
| return-ownership.json | `51ead0100c3bc549f6ca8af61535629c619b5a53095c2c6bb82b1470b76d0d08` |

安全关联标识（均为业务 UUID/run ID，非认证凭据）：

- 领料 SOUT000081 / `25518442-efa0-4dcf-ab88-8433404e7d02`；退料 SCTL000006 / `2d873099-dae1-4e1c-9724-adeadfd81fba`。
- product `626d43ac-5d55-4864-9abf-2fe6930226ac`；warehouse `69cbe19f-7326-42b7-98ef-10739af2a7c3`；bom `4caf7dc6-b177-4724-b2f0-950cd3b1cfe8`；plan `5fb69979-a864-4194-950f-e68bbba16e4f`；task `6ac669bc-ca2b-4e4d-ac7e-e8df374fa722`；material snapshot `f755e8a6-017a-43f7-af93-49c0eb444806`；balance `d7d214d3-1b6e-4747-a511-6902d96f21a2`。
- fixture admin userId `caa4c0ba-415b-4267-aca5-ead7718e311e`；用户名只留在原私有 recovery，不在本报告复制。原目标 public / BLD-TEST；不是可整 schema DROP 的新账套。

本次目录没有 result.json、business-before-cleanup.json。A200:120 的 recovery 在 seed 前落盘，仅靠它不能证实 seed；但代码 :129 seed→:131–135 实际领料草稿成功及 ownership→:137–138 审核和库存断言→:155–157 实际退料草稿成功及 ownership，构成当前文件到该阶段的源码因果证据。因此本次已经经过 seed、领料审核及退料草稿保存，不能按“未到 seed”处置。return ownership 写入后是否已退料审核/反审、锁最终状态、库存/日志是否被后续清理改变，本报告未读 DB，均未知。

签名 docker-intent 只有 lease/container/daemon/tool/applicationName，**没有 SQL、argv 或业务命令摘要**。19 条 psql completed 不能证明 seed/cleanup SQL 内容，更不能当未 seed 或业务恢复证据。原父没有发表本次 A200 stdout，不能借旧 10-03/10-05 PASS 弥补。

## 可复用入口与真实边界

1. `regression-suite-lock.mjs:178` 的 `acquireRegressionSuiteRecoveryClaim` 可用于正式批准后的一次性 controller：完整 owner snapshot CAS、现场 claimant PID/fingerprint、同 run/最新 epoch、精确 fixtureTargets。它不替调用方证明业务已恢复；`:289` relocate 同样只检查 owner+claim后rename。当前 claim目标至多从现有原 owner 身份/代次及可信当次身份证据构造，不能凭私有用户名模式扩目标。
2. `regression-detached-spawn-ledger.mjs:265` 保留验签、连续 sequence/hash chain、parent PID/inode等；`:513` `removeRecoveredRegressionDetachedSpawnLedger` 专为 crash，允许没有 seal，但仍拒绝 partial/pending spawn。**该函数本身不检查进程死亡、Docker或业务闭包**，只可作为最后已证明闭包后的文件删除步骤，不能提前调用。
3. `regression-docker-lease.mjs:760` 读取现有 ACK；`:711` `cleanupRegressionDockerLeaseIntents` 为后续确需补收租约的唯一精确 helper，沿签名 run/guard/lease及容器 ID/start/image/daemon/endpoint，不是 docker rm/全局 kill。`:473–504、568–580` 约束身份，`:671` 原 helper按租约处理。已 completed 只表示客户端成功；可承接现有24 exact ACK，并按正式恢复审核决定是否仍需该 helper逐租约再次确认。任何实际 Docker调用均留待root批准执行。
4. `regression-process-tree.mjs` 的 adopt/merge/classify/signal helpers用于已证明身份，runner `:3237–3305` 的全局 process snapshot只选同PGID、已持久 PID/组及其后代；`:2187–2202` parent inactivity要求现场存活及fingerprint核对，不能因PID曾出现就kill，也不能因childProcessLedger=[]就判无逃逸。主/子/已签名62128及descendant/继承descriptor都须独立现场审查；若出现无连续身份的成员，停止自动信号而保留锁。
5. 身份 API 复用 `regression-auth.mjs:419` `closeRegressionFixtureRequestFenceForLedger`（只 CLOSE_AND_DRAIN；返回CLOSED/active0，有限代次回退规则），`:2054` `closeAndRecoverRegressionFixtureLedger` 与`:2008` `recoverIsolatedAdminSessionFixture`。这些是实际 DB/Redis/HTTP 副作用，本报告只读其源码。当前 ledger已移除，不要盲调组合helper或重新登录/创建身份补证；先承接原父真实closure并核当前quarantine/tombstone或absent，再决定是否确有补清。
6. A200 `businessSnapshotSql/validateBusinessOwnership/cleanBusiness` (`:58–113`) 可作为**本次临时恢复器的限定逻辑来源**，不是可直接import的恢复 API：该入口顶层会建立新夹具。它收集12业务表及编辑锁，按UUID/code/source关系检查，事务锁定完整行、比较全snapshot、按具体IDs删除、随后实际零残留。不得直接执行原 A200 entry重做业务。当前无 before-cleanup 快照，正式阶段先 fresh只读精确inspect，不能把“计划50库存/10领料”等预期拼成待删除实测行。
7. artifact helper为 `regression-artifact-safety.mjs` 的 `readPersistedRegressionArtifactBaseline` / `restoreRegressionArtifactBaselineBackup` / `purgeChangedRegressionArtifacts`。runner `:2205–2245` 示范来源恢复；**先私有保全本run新增/变化证据**，否则原 A153/A196/A200 本轮痕迹可被恢复/删除。父 latestPublication=null，不发布本run为PASS。

## 正式恢复阶段的最小顺序（仅建议，未执行）

1. 独立恢复包冻结当前源与本报告 pins、owner/ledger/ACK/业务归属文件；把所有本run失败和变更artifact保全到私有目录。保留A196 cleanup=false、A153导航FAIL、父terminal130及A200中断，不覆盖历史结果。
2. root现场证明 parent/child/watchdog/已签名浏览器组与后代已静止；核PID重用、PGID、lstart、fingerprint及继承descriptor。缺seal本身不阻止恢复分析，但不能跳过人工归属审查。冻结源必须与原 execution baseline相容，无新runner竞争。
3. 独立controller取得与完整 staleOwner对应的新live recovery claim，保持存活；同run精确对象/代次CLOSE_AND_DRAIN，已闭合身份只验证承接。没有可信身份/代次来源则先补只读证据，不放宽claim目标。核24 signed leases与ACK集合，再按批准的exact helper保证Docker工具/session收束。
4. 在无写者/fence闭合之后，只读A200实际完整12表+locks、系统日志、身份残留与入向依赖；UUID/code全匹配且任何相邻非owned行不受影响，保存完整私有snapshot/SHA。不可把公共 schema、共享FINANCE角色、原用户/原库存全清，也不可用业务反审核/DELETE路由来“恢复”未知状态。
5. 针对已审snapshot实施精确行CAS事务的 rollback演练→实际读回全相等→独立commit授权/receipt→再次零残留；保留原公共业务/原余额/目录角色摘要不变。若有额外引用或不明行，停止而非扩大WHERE。A196自身cleanup=false需要独立精确核实并收束，不能因只清A200就释放suite。
6. 各业务与身份闭包均证明、source/secret/原资源不变后，再删除/保全已验签账本与ACK、恢复artifact baseline/purge当次产物，最后复核完整owner/claim后用 `relocateRecoveredRegressionSuiteLock` 原子移出canonical并保留恢复receipt。保留原FAIL/130；只记录 RECOVERED，不制造标准PASS。

普通 runner stale 分支 `:2738–2825` 会取得claim、收进程/身份/产物但并不调用A200的cleanBusiness；且 `stopStaleChildGroup:2177–2178` 对当前 process-ownership-incomplete **即使精确进程及Docker已收完仍强制人工review**。因此不能以普通runner当恢复入口，不能靠改state绕过；建议用上述现有导出helper加本次固定pin的一次性编排，独立审查后由root执行。

## 源文件冻结指纹

- runner `f9489b56ef7e3b66631e0597264bd7061512748c6c771b9f8aa1a6783144a4fb`
- A200 `5d912ab3d4569b4eb93d4cb6e21f6d22bba6b9172812ed28f75884d2f42d2b24`
- suite-lock `17a6b81f40d8889e97e3bfa6b8a2571f800a515e483c3d015807c4e2174e7362`
- detached ledger `c01f7a799b1b129c868c0bd5ce13ce739c8b67141bb7b0491dbdccf413691e77`
- Docker lease `a1ac5d027031a9541f55de67405f8fb46199e1cd719086d0febb643b61ad872e`
- auth `bdf5a87e6e5647478a9f5e6fda56fbcac76e2e7815f81611216d06bcdea90ecd`

这份准备报告已识别可复用的 crash恢复边界与精确自有业务关联；尚未进行现场进程/Docker/DB复核，不能称恢复完成或允许启动下一runner。
