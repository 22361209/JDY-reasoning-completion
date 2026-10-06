# A220 01d A200 辅助身份收尾失败只读诊断

## 边界与结论

本次只读仓库源码和 A220 当前任务/R9报告；未运行回归、DB、API、浏览器、服务，未读取任何 private 凭据/恢复文件及 `/tmp/a220-report-test-runtime-state.json`，未修改仓库。以下现场事实仅来自 root 提供：HEAD 748d9c02，area:security 选择 A200/A202，包装 exit 1，111.55 秒，pins不变，total 0 / expected 2，auxiliary fixture closure 报身份删除失败且禁用隔离保留，未发布 selected-latest。本报告不替代 root 的现场恢复结论。

**可确认代码事实：这不是足以证明“脚本未执行”的 setup 错误。** A200 子进程已经走过 `runScript` 返回点，随后父辅助身份清理失败，而结果尚未 push。实际 A200 做到哪一步、业务是否清理、失败根因均要取本 run 证据；A202 未进入第二轮的推断由异常跳出串行循环支持。

## 精确调用链

1. `scripts/run-regression-tier.mjs:511–537` 遍历选择集并调用 `runScript`；`:598–609` 子组收尾和存活检查；`:625–640` 才执行 `closeAndRecoverRegressionFixtureLedger`，其异常加上 `regression auxiliary fixture closure failed for <script>`。
2. 父仅在上述收尾通过后于 `:704–724` 构造并 `results.push(entry)`。`:742–744` 的 catch 包住整个循环，统一打印 `Regression suite setup failed before script execution`，所以该文字及 total 0 均不能说明 A200 没有运行、没有写入。
3. `scripts/helpers/regression-auth.mjs:2063–2076` 验证 ledger run 并去重身份；`:2078–2151` 核所有权、generation、关 request fence；`:2154–2163` 按身份顺序调用 `recoverIsolatedAdminSessionFixture`，其中某个异常立即中止后续身份。
4. `regression-auth.mjs:2011–2054` 精确解析身份并调用 `cleanupFixtureClosure`。`:1873–1888` 隔离/撤权；`:1889–1910` Redis 清理并双读零残留；`:1911–1938` 先清操作日志，再尝试删除非保留身份。
5. `regression-auth.mjs:1830–1844` 删除精确 userId/username/displayName、disabled且session空的用户。错误中的 `isolated regression identity cleanup failed` 正是 `:1842` 的 label 经 `:588–604` `runPsql` 捕获命令异常而生成，**不是** `:1843–1844` 删除后“没有删掉”的断言，也不是单凭字面可知的 PostgreSQL 外键错误。
6. `regression-auth.mjs:1959–1984` 再核 owned tombstone、disabled、session空、角色/授权/scope为0、Redis已清。非保留身份仍存在时才添加 `isolated regression identity retained in disabled quarantine`。这说明该次函数走到了“禁用隔离仍存在”的分支，不等于 clean/closed 成功；`:1986–2006` 保留 `closed:false` 并抛出 `error.cleanup`。
7. 父 `run-regression-tier.mjs:833–865` finally 还会重试活动 child ledger。不能把第一次错误和最终状态混为同一快照，重复 hard-disable也可能推进generation。
8. 父 `:1077–1100` 要求 suite/child/auxiliary/process/Docker/integrity/secrets 全部满足才进入 release-ready，`:1210–1235` 才发布latest。辅助身份失败保留锁、不发布latest符合源码；仍需真实锁状态佐证。

## root 最小安全取证字段

不要 dump owner、凭据、ledger原文、恢复文件、SQL/子进程原始stderr、Cookie/token/秘密通道。由 root 在私有上下文校验后输出以下白名单字段即可：

| 目的 | 安全字段 |
| --- | --- |
| 本run归属与启动 | parent runId、脚本路径、选定序号、child是否启动/exit status、start/end、当前源码hash匹配布尔；run独立 result路径/sha和其归属核验布尔，避免只看fixed latest |
| A200首次失败和已执行范围 | `ok`、断言条数/已清洗的断言标签、`seedAttempted`、`clientsClosed`、`requestsDrained`、`businessRestored`、`cleanup`、`recoveryRetained`、`recoveryRequired`、`completedAt`；首次业务错误及 cleanupFailures仅经受控清洗后的固定原因，不输出原对象 |
| 具体身份失败类别 | fixture角色或匿名序号、`mode`、`cleaned`、`closed`、`runtimeAccessCleaned`、`principalDeleted`、`retainedDisabled`、`reusableTombstone`、`forcedRedisSessionCount`、`operationLogSchemaCount`、`errorCount`；`diagnostics`限源码sanitize白名单 |
| safe diagnostics白名单 | `stage/tool/category/code/signal/status/elapsedMs/admittedCount/limit`。来源 `regression-auth.mjs:526–578`，尤其分辨 `IDENTITY_DELETE + PSQL + SUBPROCESS_EXIT`、`GUARD_REJECTED`、`INTENT_LIMIT`、`PROCESS_START`；当前父短消息已丢这些细节，不能声称一定可从日志恢复 |
| 父最终停止原因 | `run-regression-tier.mjs:1108–1142` 已定义结构字段：suiteCleanupClosed/Ok、childProcessGroupClosed、auxiliaryFixturesClosed、processOwnershipComplete、dockerLeaseClosureComplete、executionIntegrityComplete、secretResidueFree、secretScanOk、changedFiles/residueCount、postflightOk、terminationSignal。error文本仍需受控清洗 |
| 身份现场与所有权 | 只输出账本run绑定成立、userId/username/displayName一致、createdBy/updatedBy self-sentinel一致、generation关系、retain标志、request fence CLOSED及activeCount 0；`fixtureIdentityState`的 userCount/usernameMatchCount/enabledCount/activeSessionCount/ownedTombstoneCount/roleCount/grantCount/scopeCount（源码1807–1827） |
| 实际残留 | 精确run拥有的12类A200业务表计数、编辑锁计数、对应run来源/UUID/code/父子关系一致布尔、两次Redis hashes/keys/members计数、全适用schema操作日志exact/inconsistent计数；不得按全库前缀批量删 |
| 若命令层数据库错误仍不可知 | 由root只读核当前精确用户的引用表/约束名及计数；若已有错误允许安全提取SQLSTATE/约束名/关系名即可，不能为了取stderr再次执行DELETE。当前错误串不携带SQLSTATE |
| 最终恢复完成 | 无活跃/未证明子进程，guard/watchdog/Docker/PG活动归属收束；精确业务/库存/单据/编辑锁零残留；辅助身份删除，suite专属tombstone按原合同保留；ledger密封、canonical锁安全释放；原8080/5173 PID/cwd/fingerprint及DB/Redis身份不变 |

## 恢复顺序的必要约束

- root独占先确认实际进程/request fence已闭合，再按精确run归属恢复业务，再清辅助身份，再完成ledger/锁；不能直接抹锁或把辅助身份改为retain来获得PASS。
- A200 `:93–115` cleanBusiness先写私有快照，再验证所有权和保存日志，才按事务精确删除。`a200-material-return-regression.mjs:206–211` 即使business cleanup失败也继续两个fixture.cleanup。auth `:1911–1937` 又在删除身份前清日志。**因此当前失败可能已移除业务所有权验证需要的保存日志；恢复不能盲目再调用原cleanBusiness并假定其所有前提仍在。** root须在私有证据中核验既有响应、快照、精确UUID和关系，保留已缺证据事实，不能补造日志。
- `backend/src/main/resources/db/migration/V48__document_edit_locks.sql:4` 的 holder_user_id 外键确实可阻止用户删除。若 A200 business cleanup未完成，锁残留是合理待检候选；本报告没有现场证据认定它就是本次原因，也不认定清理失败是R9。
- 原 run 维持失败/未accepted；恢复成功不把本 run 变PASS。A202尚需后续正常运行，主包full额度不受本次area消费。

## 与 R9 的关系：可核实边界与尚缺证据

`git show 4633f55c -- scripts/helpers/regression-auth.mjs` 显示R9对此文件只有两处变动：`:32–34` 私有捕获 writeSync、`:101–108` 用该原语写固定编码秘密帧；未变动identity cleanup SQL/分支。R9报告 `docs/验收报告/验收报告-A220-R9-受保护文件描述符边界-20261006.md:11,24` 也明确凭据通道验收没有创建真实登录/DB业务身份。

guard新增FD/handle保护位于 `scripts/helpers/regression-child-process-guard.mjs:1794–1814`、`:1828–1899`、`:1950–1980`、`:1993–2035`。它可在A200子进程正常FS路径出现兼容问题时成为上游原因，但父runner的辅助身份恢复发生在父进程，不能把父的笼统PSQL失败直接指认为这些子guard分支。

判断R9关联至少要有：本run A200首次失败的受控清洗错误/栈定位与guard固定code；实际触发FS操作/handle类别；当前执行hash绑定；是否先导致business cleanup失败的顺序。A200 privateArtifact `:35–38`、恢复元数据写入 `:120`、business-before-cleanup写入 `:96`、最后结果写入 `:214–218` 都属于可核对的普通写路径。**现有短错误完全不足以在FK、业务清理前提失败、guard兼容、命令/DB服务失败间判定根因。** 不应由本诊断启动改造或重跑。

## root 后续现场事实与 A200 合同补充

以下由root消息提供、未由本代理另行访问现场：本run `2d2054e2bfc14a0395faa54ab70472ce`；owner state cleanup、childPid 0、childScript空；八项终局布尔只有auxiliaryFixturesClosed=false，其余suite/postflight/process/Docker/execution/secret均true；A200当次result现已不在verification。admin已disabled/无grant；low仍enabled且activeSession非空、roles/grants/scopes各1。精确引用只有admin持有的两条document lock和low的3类授权记录；还存在本run唯一A200物料。root已私有保全lock/log且尚未写入恢复。本代理未读该私有保全目录。

1. **业务确已运行，不只是创建身份。** 唯一A200产品及issue/return两类锁的现场存在证明有业务状态需恢复。它不证明走完任何业务断言、审核/反审成功或对应截图完成。当前A200源文件自 `374717c6` 后 `git diff 374717c6..HEAD -- scripts/a200-material-return-regression.mjs` 为空，不能声称R9改了A200脚本本身。
2. **low未被父恢复符合串行短路。** `auth:2154–2163` 对admin先recover，失败即throw，没有继续low。第一轮`:2078–2151`是request fence drain而非禁用/删session，故父调用已越过drain不等于low账户已禁用或session清空。root还需以身份与代际证明其fence状态；两个身份最终分别验收。
3. **两把锁提供了可验证的用户DELETE障碍。** V48:4的外键不带ON DELETE CASCADE；A200 business cleanup`:105–111`原定先删精确锁再删业务。当前锁存在说明该事务没有完成清理（或根本未开始）；可安全把它描述为“现场已确认的删除阻挡”，不能据此追溯断言最早错误是哪个API/UI/FS动作。
4. **必须保留的A200业务断言。** `:126–128`匿名和FINANCE拒绝；`:137–138`领料库存40/issued10/sets5；`:158`保存草稿不动账；`:160–163`退料审核43/7/3.5/1且重复审核不多记；`:164–170`来源剩余7/报表精确追溯/CSV/PDF；`:171–184`真实页面刷新、来源追溯、列表、反审核；`:185–188`反审核40/10/5/2、真实三种操作日志及页面10；`:112–115`12类业务+锁精确零残留。窄修不得通过删除这些断言造PASS。
5. **恢复证据先于身份日志清理。** A200 `:87`保存日志检查只在 `cleanBusiness` 调用时运行，不是创建成功后立即固定证据；`:135`和`:157`分别有真实issue/return响应归属写入。`:96`快照写入在validateBusinessOwnership之前，快照存在也不证明验证已经通过。若root用保全证据恢复，必须区分响应证明、快照、验证通过与当前一致性，不能把文件存在当作通过。
6. **A200本地改finally不足以保证恢复日志一直存在。** 即使A200在business cleanup失败时跳过自己的auth cleanup，父ledger恢复仍会在auth:1911先删同身份操作日志。因此若R10需要在自动身份清理后继续使用日志做归属证明，必须在子脚本身份清理前已有可核验且私有保存的证明，或正式授权的共享父收尾合同来保留必要证据。本报告只指出现有依赖，不建议绕过清理或放松所有权条件。
7. **不能用fixed结果消失倒推FS写失败。** runner:923–966先恢复旧baseline，再secret scan或（秘密通道不完整时）purge；artifact-safety:374–441可能移除新暴露文件且返回清理结果。root已报告当次结果缺失，应保留“当前无产物”的限制；仅能按已保全的safe remediated/purge计数或文件名归因，不能泛称所有缺失都是R9或都由baseline恢复造成。
8. **R9现有正向合同覆盖范围。** `scripts/tests/a220-protected-descriptor.test.mjs:129–183`验证sync/callback open、stream已登记FD、显式 `fsp.open` 后FileHandle写入/关闭；本代理在该文件未找到guard安装后单独 `fsp.writeFile(path, ...)` 的正向合同。这只说明待复核覆盖缺口：guard会全局包装FileHandle prototype (`guard:1861–1876`)，而A200用导入的promises.writeFile路径。没有本run错误/原生实证前，不能将这一机制候选写为根因，也不能扩写R9已验收结论。
