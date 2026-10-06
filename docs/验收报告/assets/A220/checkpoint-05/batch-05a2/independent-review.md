# A220 plan07 / 05a2 A151 migration 独立结果审查

结论：PASS，0 项阻断发现。本次正式父 entry 与当前子结果一致，旧 V131 历史兼容阻断之后的实际 historical restore、升级/新库/重复迁移及清理均有成功证据。可承接 `scripts/a151-material-scrap-migration-regression.mjs`，necessary 覆盖从 82/97 到 83/97，剩余 14；原 plan05 生产批 A151 FAIL 与 plan06 05a 启动拒绝保持原结论。

## 身份、时间与 hash

父 runId：`e3e4bec320bb443dbaa67d8ce03f7856`。plan07 SHA `0df035fbba918b320a40d0ad4b598b3df37fe2ae37a7440b62db4baeff1ad896`；HEAD `4030eeec3a5e56f8f2e6e252bb3c4bbaa907994d`；执行 wrapper SHA `724eaa51b7fc1006436596543702ab15078f734498156fd4872fb95bbae8b659`。

父证据目录 `verification/a220/remaining-v7-batch-05a2/`：

| 文件 | SHA-256 |
| --- | --- |
| intent.json | `93502c9aa6109b4b2e3c1c6bc2a1287e3a41e653ce6f8018cc6e1589ba104c2e` |
| terminal.json | `6da63b3edebdbf1ce2d221b060411ced29f213e9e344726fb2e489866b05988f` |
| runner-completion.json | `93ca3f9c9d9b1a0587961625836189438941a614bc9072d4ace3283d219e7d39` |
| parent-result.json | `2c5c9307fd3ef2d44a2c2050110301b376871bd3ec0e6cdc2ef18035ac2c7d9c` |
| closure-review.json | `7848ef67d054951954b71b3816069923f723cdfc4163eda9e7056d5b21ebd67a` |
| runtime-after-safe.json | `282dbbf84fb2e57c53404c19724458a77552d8cc51dcdc5eaa42ece540be0090` |

子文件：`verification/a151-material-scrap-migration-isolation/a151-migration-d5d2e003f6c6-result.json`；SHA `30decff7f00b0fc5a5a7ac7e792e0601cdbc53e30d701e9fa55859238b27f2e8`。

- wrapper：06:40:08.912798Z 至 06:43:53.056449Z，224.143185 秒，exit 0。
- 父 entry：06:40:59.449Z 至 06:43:32.851Z，153402 ms，唯一 A151 migration，ok true/status 0；父 total/expected 1/1、bad/skipped 0。
- 子 generatedAt 06:41:01.129Z、finishedAt 06:43:31.020Z，严格落在 entry 区间内；ok true、failure null。
- 根据 A151 最终输出代码 993–1000 行的固定 projection（ok/resultPath/upgrade/historicalBackupRestore/fresh/cleanup），由该子结果重建最终 JSON console 文本，其最后 4000 字符与父 entry stdoutTail **完全一致**。该 stdoutTail SHA `63500764fa14278f2ee84773d21c81d5fb28ded3e47ebfee7a78ec1a28dab0c3`；stderrTail SHA `9bc1ec2793e8d3f07241a3b390610a0f5b282a267fa987c0bbd02bace63a14dc`。这里只绑定公开最终尾部与子文件实际 hash，没有把尾部当作完整 raw 日志或原生全文件签名。
- 当前 selected-latest SHA 与保存的 parent-result 和 closure.parentResultSHA 完全相同；completion 的 latestAfter runId/SHA 一致，diagnosticEvents 1、invalidEvents 0，rawChildStatus/formalStatus 均 0。

## 旧阻断后的真实业务/迁移证据

- **升级**：记录 target107 的历史 SQL 迁移，随后实际 classpath Flyway 至 131；upgrade.migrationHistory 共 129 行全部 success。head 精确为 `V131__document_action_permissions.sql`、version131、checksum `-585677237`。public/tenant 均 92 表，syncCounts `[92,92]`；public 拓扑 fk207/pk92/uk90/check130，tenant fk203/pk92/uk90/check130。
- **历史备份恢复**：backupCompatibility.receipt ok/changed 均 true，repeatUnchanged true，manifest 仅绑定 SHA `5e8f62e6bc8923f0e42050370d559e06ea7726e8f7c157986003a107fb8edc33`。实际 historicalBackupRestore status200，恢复客户 `A151-C-D5D2E003F6C6`，scrapRows0；历史 metadata 表数82、当前 targetManagedTables92。这是跨过旧兼容阻断后的实际恢复证据，不只依赖先前 PG 合同或旧 A151 结果。本次没有展开 sourceProof、receipt before/after 或 backup/manifest 原快照。
- **重复升级**：repeat.noOp true，V108–V113 各一条 history，currentHeadRows1。
- **新库与再次执行**：fresh.migrationHistory 129 行全部 success，V131 script/version/checksum 与升级一致；public/tenant 表数及拓扑与升级一致。子结果内 fresh repeat 输出记载验证129迁移、当前版本131及 `No migration necessary`。
- migrationExecutions 共5：历史107一次，既有隔离库升级131/重复131各一次，新库131/重复131各一次。命名持有进程另为5个（4个 Flyway 服务、1个 restore 服务），两种计数含义不同。

## 清理、父闭合与调用证据

子 cleanup：两个 createdDatabases 为 `jdy_a151_mig_d5d2e003f6c6`、`jdy_a151_fresh_d5d2e003f6c6`；数据库 residue 为空，Redis keys/errors/processResidue/forcedProcessKills/unprovenProcesses 均空，processesClosed true。5 个命名持有进程与 cleanup.processStates 精确对应且全部 closed；四个正式 classpath migration execution 也都 processStopped true。

父 closure 十项全部 true：preflight、postflight、auxiliaryFixtures、processOwnership、dockerLeaseClosure、executionIntegrity、suiteLock、suiteIdentity、secretScan、perEntryOriginalState。对应父原字段通过，suiteLock releasePrepared/releaseCommitted true，entry sharedStateInvariantError null；suiteIdentity cleanup closed/runtimeAccessCleaned true、errorCount0，身份按合同保留 disabled reusable tombstone，不能说 principal 已删除。

closure safeToContinue/allPassed/unchangedFrozenInputs/parentPIDAbsent/canonicalLockAbsent 均 true。strictCleanOptionEnabled/父 strictClean 为 false，但 actualWorkingTreeCleanVerified true；本次只读 Git 也确认干净，不把两者混同。当前 1041 个源码/docs12 绑定实际 SHA 全匹配，HEAD/plan 未变。

runtime-after-safe 保留原8容器、11卷、监听和 fingerprint，四个健康端点200。这里使用公开回执事实；本审查没有重新运行 DB/API/进程查询。

entry.invocationEvidence 绑定本父 runId 与唯一 childScript：available/sealed true，partial false，97472 bytes，SHA `e4b85029dfb003608a7af448239073fb5ae20b71d011a77ab363b592c0f266c8`。Docker intent/active/completed 均96、aborted/pending0；工具分布 psql82、redis-cli10、createdb2、dropdb2、pg_dump0，合计96。spawn intent/spawned1、failed/pending0。该计数只描述所记录的 invocation 通道，不等于迁移条数、业务断言数、全部数据库内部 SQL 数或5个命名服务的数量，也不外推未被此 entry 证明的其他入口覆盖。

## 承接边界

只新增此一个正式必要 entry：83/97，剩余14仍为 05b原7项、life2、print2、system3。此结果不等于 production 整区、full172 或 A220 主包验收，也不完成 A210 等其他未验收责任。旧生产失败、旧启动拒绝、各自证据和次数原样保留。

本次仅阅读公开父/子 JSON 安全字段、最终 console projection 的直接行、文件 SHA 和只读 Git；未展开私有 sourceProof/backup 原快照，未读 credentials/rawlogs，未运行 tests/DB/API/进程/服务操作，未重审 helper 源码或 PG，唯一写入本报告。
