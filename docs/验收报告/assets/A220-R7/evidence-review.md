A220-R7 实际证据独立终审

结论：PASS，未发现阻断 R7 本次导航可靠性验收的证据问题。结论只覆盖已保存的本次 selected A153 fault/formal 运行、来源与清理记录，以及 R7 完整性读取修复的前后计时。A220-R7-OUT-01 的公开 protected FD close 原失败保持，归 A220-R9 在主 A220 最终验收前处理；本报告不声称该项已修复，也不代表主 A220 或整个 ERP 完成。

审查方式：只读仓库与证据文件，调用既有 verifyEvidenceBundle 做一次双读完整性验证，调用只读签名账本与 ACK 验证器复核两次计时；另按实际 JSON 字段执行只读计数、比较和断言，并抽看两张 PNG。未运行 suite、DB、API 或 Docker；未修改仓库。只写本 /tmp 报告。私有 token、签名 capability、原私有 reference 内容均未投影到报告。

来源和运行归属：

- 标准父 run：c2f618eda66b4228b690470ecd46f919。
- A208 子 run：70f887d6642f60f0b8ec09a4f6c27b50。
- 执行 HEAD：f80936c42a22a521b7ecff52fb4882430e6a823b。
- 标准命令：node scripts/run-regression-tier.mjs area:system --only scripts/a153-6e-closure-regression.mjs。
- actual-01/runner-completion.json：exitCode=0，elapsedSeconds=281.564767，pinnedSourceChanges=[]；8 个冻结来源 SHA256 与审查时文件全部一致。子入口 durationMs=212261。
- 父结果 scriptSelection.mode=selected，scripts 只有 A153；ok=true，total=expectedTotal=1，badCount=scriptBadCount=skipped=0，子 status=0、stderrTail 为空、sharedStateInvariantError=null。
- 父 stdout 子身份与 formal.identity 完全一致：sourceFileCount=1042，sourceSha256=1212466b019032f7e5a974f932e52549f43313d42f4bc608a8920c5575becb3f，runnerSha256=6d78096368b22a8e963e19d134ad298c49c469335ccdb8d9b93e2dbeb051cbac；backendFingerprint=2daf7c07f7c6369039e1614f705a03b85b76667a672bd720d238b60ac535c726。

父级收尾按实际字段核对：

| 项目 | 实际证据 |
| --- | --- |
| postflight | ok=true；角色权限矩阵及 securitySettings 与 preflight 相等 |
| auxiliaryFixtures | closed=true |
| processOwnership | complete=true |
| dockerLeaseClosure | complete=true；账本 sealed=true、partial=false；142 intent、142 completed、0 pending、0 aborted；132 psql、6 redis-cli、2 createdb、2 dropdb；1 watchdog spawn、0 pending |
| executionIntegrity | complete=true；rootDigest=399eb2799d0c9ff1c33390705016ecf90133d104e2fde25d0ff8e487087ee300；strictClean=false，不能写成 clean-worktree 门禁 |
| suiteIdentity | cleanup.ok/closed/runtimeAccessCleaned=true；errorCount=0；retainedDisabled/reusableTombstone=true；cleaned=false、principalDeleted=false，属于保留禁用 tombstone，并非删除全部身份 |
| secretScan | ok/residueFree=true；scannedChangedFiles=27；exposed/remediated/classificationErrors/cleanupErrors/residueFiles 全空 |
| suiteLock | releasePrepared/releaseCommitted=true；只读 lstat 确认 canonical /var/folders/97/7tqts6sx2hl16hrmyjjzmy6m0000gn/T/jdy-erp-regression-suite.lock 实际不存在 |

preflight.ok=true、setup.ok=true、setup.error=null、terminationSignal=null。上述运行中进程、DB、Redis 清理结论来源于记录；本次审查未重新访问它们。canonical 不存在是本次文件系统的独立确认。

bundle 完整性：验证器使用源码明确列出的 11 个入口 × 1366×768/1920×1080，核 22 个预期 PNG，不使用目录数量替代预期集合。verifyEvidenceBundle 完整读取两遍成功，bundleSha256=7989ac097d9a71789c7e0a7d98945cdd65220b262b9b0780a550d362cb02eec1，与父结果、commit.json 一致；marker COMMITTED/consumable=true，fault/formal/PNG 摘要及图像结构有效。bundle .lock/.stage 和额外事务残留均被验证器拒绝性边界核过，本次完整目录通过。

导航以 domContentLoadedAt − startedAt 计算，未把第一份 HTML 响应当作完成：

| role | viewport | DOMContentLoaded 毫秒 | status | pending |
| --- | --- | ---: | ---: | ---: |
| admin | 1366x768 | 138 | 200 | 0 |
| low | 1366x768 | 111 | 200 | 0 |
| anonymous | 1366x768 | 106 | 200 | 0 |
| admin | 1920x1080 | 111 | 200 | 0 |
| low | 1920x1080 | 107 | 200 | 0 |
| anonymous | 1920x1080 | 106 | 200 | 0 |

6/6 均有 completedAt/domContentLoadedAt，failedAt=null，pendingRequests=[]，pendingRequestsTruncated=false，均小于原 20 秒上限。browserDiagnostics 的 consoleErrors/pageErrors/requestFailures 都为空。代理记录 upstreamErrors/rejectedRequests/adjustmentRequests=0，transportClosure observed=closed=4789、pending=0，responseDrainsStarted=Completed=4。

业务覆盖按实体数组计数：

- catalog.viewports：每个 viewport 恰好 11 entries，22 项 passed=true；formal.screenshots、commit.screenshots 和实际 PNG 文件均为 22。
- reports：7 个报表各 4 runs，总 28；全部 oracleMatched=true、csv.oracleMatched=true，API/browser/CSV 的 total 均为 21。
- permissions.api：实际 50 项，50/50 actual===expected。
- permissions.browser：实际 24 项，24/24 actual 与 expected 对象一致。
- tenantIsolation.runs：实际 2 项，每个 viewport 各 1；每项有 public-before→tenant→public-after 三阶段，每阶段 2 runs，合计 12 个 oracleMatched=true。此处是 2 次 tenant 流程，不混写成 12 次。
- specials：F042/F061/F093 各 2 runs，未以这些条目冲抵上述覆盖。

fault/formal 与清理：

- fault.status=EXPECTED_FAILURE、ok=true、injectionReached=true，failure 为唯一预期 A208_AFTER_FIXTURE_INJECTED_FAILURE，browser=null；这是故障注入及恢复通过，不是普通业务过程无故障。
- formal.status=PASS、ok=true、failure=null、injectionReached=false；原 formal-result.json 的 failures=[]。
- 两阶段 resource.closed=true，cleanup.ok=true；database/processes/redis/residue/sessions/sessionsBeforeCleanup 全为 0，explicitSessionClosureVerified=true。两阶段使用独立 databaseOid 1564229/1570020，记录的 run/phase/identity 与各自 bundle 一致。
- 原 logs 的 fault 共享字段与 fault.evidence 完全一致。formal 原日志是源码 1327–1340 的安全精简投影：navigationDiagnostics/cleanup/proxy/summary/diagnostics 均与 bundle 对应字段一致，catalogCounts 为 11+11、reportCounts 为 7×4。原日志 completedAt 为 02:50:00.584Z，bundle 为 02:50:00.585Z；源码顺序分别生成时间，1ms 差值不是证据漂移。
- browser.cleanup：contextsOpened=contextsClosed=6、browserClosed/proxyClosed=true、temporaryFilesRemaining=0；28 downloads.deleted=true、4 个 admin/low 浏览器 logout 都 status=200、sessionStatus=200、authenticated=false；1 profile.removed=true。审查时 28 个 download 路径及该 profile 路径均实际不存在。

真实 guard 性能证据及签名闭合：

| 指标 | 修改前 gDyP4e | 修改后 V8lm94 | 均值下降 |
| --- | ---: | ---: | ---: |
| 三次 guarded ps wall 平均 ms | 946.764 | 469.313 | 50.43% |
| 三次自身 CPU user+system 平均 ms | 861.030 | 377.493 | 56.16% |
| 50ms timer stall 平均 ms | 897.153 | 419.669 | 53.22% |
| installMs | 1608.044 | 778.314 | — |

修改前 wall=944.816/946.820/948.655ms，修改后=478.055/461.020/468.863ms。前来源 2435873fc934de2989ce9d3466696617da0318b4，4187 文件/140097849 bytes；后来源 f80936c42a22a521b7ecff52fb4882430e6a823b，4189 文件/140114359 bytes。它是两套已冻结来源各三样本的诊断，支持同步额外成本明显下降；不声称旧导航超时唯一由此造成，也不以计时代替业务 PASS。

两次 public-result 与 closure 均 diagnosticCompleted=1、businessPass=0，childExitObserved/controlClosed/watchdogAckVerified/ledgerSealed/watchdogExited/privateDescriptorsClosed 全为 1，pendingSpawnIntents/dockerIntents=0。额外从各自私有文件调用只读生产验证器，独立确认两份签名 ledger 与 ACK 有效、sealed=true、members=1、pendingSpawn=0、dockerIntents=0、pendingDocker=0。未重新运行计时或 Docker 身份采集；没有公开 private reference 或 token。

局部合同和既有边界：

- /tmp/a220-r7-readonly-after-02.tap：Node 报告 tests=9、pass=9、fail/cancelled/skipped/todo=0。该口径包含外层组合 test，不写成 9 个独立业务场景。
- /tmp/a220-r7-existing-integrity-contract.log：ok=true，包含 unsafeGitScopeSettingsRejected=24、captureAndVerificationScopeDriftRejected=4、来源/字节/hardlink/roster/capability 等原合同通过。
- /tmp/a220-r7-guard-contract.log：ok=true，detachedSpawnLedgerClosed=true、descriptorRetentionMs=0，原 child/浏览器/嵌套控制管道及各策略案例记录通过。a220HeadedPolicyMode 明确是 actual-guard-functions-with-virtual-external-io-no-headed-launch；不能把其 55 项写成真实 headed Chrome 运行。该 direct guard contract 也不是 full tier。
- /tmp/a220-r7-readonly-before.tap 保留重复保护路径校验 42!=0，以及公开 protected descriptor close 的 Missing expected exception。/tmp/a220-r7-readonly-after-01.tap 中重复校验项通过，但同一公开 close 失败仍保留；最终 9/9 不表示这项失败消失。原严格合同 /tmp/a220-r7-readonly-original-contract.mjs 仍在；docs/plans/a220-r9-protected-descriptor-boundary.md 明确登记 OUT-01、待激活及主 A220 验收前处理边界。

目视抽查只覆盖两张实际 PNG：sales-summary-1366x768.png 可见真实筛选、21 行服务端结果、金额合计及分页；material-scrap-form-1920x1080.png 可见已审核材料报废单、21 行标记及报废/入库列。两图都已渲染应用内容，未见导航错误、空白画面或加载遮挡。此次没有 UI 修改，也没有把两张抽查扩写成 22 张逐像素视觉全验。

已读主要证据：verification/regression-tier-area-system-only-a153-6e-closure-regression-latest.json；verification/a220-r7/actual-01/{intent,runner-completion,process}.json；verification/a208/70f887d6642f60f0b8ec09a4f6c27b50 全 bundle；verification/logs/a208-70f887d6642f60f0b8ec09a4f6c27b50-{fault,formal}-result.json；上述两套 guard 私有目录的安全摘要/闭合记录及只读签名材料；上述五份 TAP/合同输出和 R9 独立计划。

后续建议：root 可按现有冻结范围归档 R7 证据并独立本地提交，继续保持 R9 原失败及主 A220 未验收状态；不需要为本次独立审查重复运行任何门禁。
