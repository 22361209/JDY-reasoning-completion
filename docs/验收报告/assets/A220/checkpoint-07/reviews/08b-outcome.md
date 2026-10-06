# A220 plan10 批 08b 增量独立审查

**结论：PASS，无新增承接阻断。**本批两个指定入口可加入 plan10 已承接的95项，去重后恰好97/97，剩余差集为空。此为必要覆盖完成，不是最终 full 或 A220 主包验收完成；full 仍为0/1。旧 plan09 批08失败与当时 A140 未执行事实保持。

范围仅限本批正式父/terminal/closure/source/runtime、安全测试投影、8份精确 XML 的统计属性、两处测试 diff、A140 必要源码和6张本次 JPG。未运行任何测试、API、DB、服务、进程或浏览器；未读取私有凭据、原始日志、XML properties/system-out 内容；仅在指定 /tmp 报告写入。

## 正式执行及结果绑定

- HEAD 实读为 `34a1e44e523b1f9aabae1fd5e163c089bd8c62f1`，与全部本批回执一致。
- plan10 与 frozen-plan 实算 SHA 均为 `81dc95bfc7a0c49cf696a2c1694aa05b506490af3ad005741261231a4b3558ec`。
- run=`495b9467d8204c07989d81aa968a2b57`；命令严格为 `node scripts/run-regression-tier.mjs area:system --only scripts/a119-full-isolation-regression.mjs --only scripts/a140-employee-financial-account-regression.mjs`。intent、plan batch、父 requestedScripts/scripts、terminal 一致，continueOnFailure=false，没有重跑已承接95项。
- wrapper 起止 `2026-10-06T12:49:49.687665+00:00`—`12:53:19.156846+00:00`，209.468654秒，exitCode=0，processMetadataComplete=true。
- 正式父起止 `12:49:51.381Z`—`12:53:18.154Z`，ok=true，total=expectedTotal=2，badCount=scriptBadCount=skipped=0，terminationSignal=null。
- A119 isolation：status=0/ok=true，`12:50:42.592Z`—`12:51:28.765Z`，46173ms。
- A140：status=0/ok=true，`12:51:29.049Z`—`12:52:56.314Z`，87265ms。
- 两 entry sharedStateInvariantError=null；closure 的两条 raw/formal status 都为0且匹配，outputReason=null，failed/unexecuted=[]。

当前 parent-result 实算 SHA `12b6c4b69d61343b7ace773cfb7c6f149451639561e0c9a726e4e24dbc2c444a`，同时等于 completion.latestAfter.sha256、closure.parentResultSHA 和当前 selected-latest。latestBefore 不存在，latestAfter runId 匹配。executed-wrapper 实算 SHA `fd13b6e588d1ff4a0f54096799afdfd71c017dca54386951358cdf604ac87fe5` 与 intent/terminal/completion 相符。

## A119：本轮真实34项通过，不采用历史 canonical

父 stdoutTail 最后包含完整 console JSON：ok=true、totalSuites=8、durationMs=42734、resultPath 指向固定 `verification/a119-full-isolation-regression.json`。该固定文件现有内容却是 `2026-08-09T19:06:53.321Z` 的旧结果，SHA `d57705a1358b15f2dc358129c04f1e24fd5407fd5f0b764aee465d424a29ad6d`，因此不作为本轮 child 结果。

本轮新增公开载体 `verification/a220/remaining-v10-batch-08b/isolation-tests-safe.json` SHA 为 `dbefd944c2dc937145c1a92b4751d32fcb6159d9ff3e4319c0d240e581261528`。其 parentSHA、runId、script、entry 起止均与当前正式父匹配。本审查另独立核对8个精确 XML：整文件 SHA、mtime、suite类名/计数、testcase名/类/time，与安全投影逐项相同；全部 mtime 位于实际 A119 entry 内；testcase数量与 tests一致，无 failure/error/skipped 元素。解析只提取上述统计，没有输出或使用 JVM properties、system-out 或环境内容。

| suite | tests | failures/errors/skipped | XML mtime UTC |
|---|---:|---|---|
| AccountSetManagementServiceTest | 6 | 0/0/0 | 12:51:26.966656 |
| TenantMasterDataBomNumberingIsolationTest | 4 | 0/0/0 | 12:51:21.986242 |
| TenantInventoryIsolationTest | 3 | 0/0/0 | 12:50:53.322694 |
| TenantSalesChainIsolationTest | 2 | 0/0/0 | 12:51:04.836295 |
| TenantPurchaseChainIsolationTest | 3 | 0/0/0 | 12:51:07.926628 |
| TenantProductionChainIsolationTest | 10 | 0/0/0 | 12:51:17.274366 |
| TenantOutsourcingChainIsolationTest | 5 | 0/0/0 | 12:51:02.182880 |
| TenantReportingIsolationTest | 1 | 0/0/0 | 12:50:56.073551 |
| 合计 | 34 | 0/0/0 | 全部位于正式 entry |

8份 XML 的路径和完整 SHA 已由上述安全投影逐项保全并经本审查重算，不从历史 JSON 的 suites/acceptance 字段推导本次通过。

两处当前测试修复是真实执行范围内的合同调整：

- `TenantProductionChainIsolationTest.java:277–295`：preview.document 只允许 sourceOrderNo/billDate/department，精确校验来源任务号、部门和当前日期；billNo/planNo/sourceKind/planLineNo 转由 taskDetail.document 检查。不是删除任务上下文断言。该类10项中的 `materialIssueDraftKeepsRequestedQtyAndShowsTaskContext` 本轮实际通过；后续 requestedQty 与 productInfo 等原断言保留。
- `TenantSalesChainIsolationTest.java:168–172/:215–219/:718–740`：A/B 两账套选源分别检查 remainingQty=6/2，明确排除 ownerName 和四类库存字段；库存20/0/20与7/0/7仍由订单 detail 检查，后续17/1/16的 detail 库存检查也保留。该类2项中的 `salesDocumentsSourceSelectionListsAndInventoryReadsAreTenantScoped` 本轮实际通过，未放宽跨账套隔离或库存断言。

从旧 HEAD `9fd582a4...` 到当前 HEAD 的 backend/src/main、backend/src/test、frontend/src、scripts、config 差异中，仅这两份测试源发生变化；生产实现、A119/A140入口未改。两测试显式 source pins 分别为 `8b1cd17d965e40ec40d54415f91cc85f67218691ede22e8755a21a9204a7563e` 和 `fae231db89a9d9eceff8f60acffd001f46b838860abb0d377111c903bebfd900`，均与 plan10及当前文件相符。

销售和生产测试的 @AfterEach 仍执行租户上下文/数据源/本次 schema与账套及fixture身份清理；销售还核残留与共享管理员会话。XML 0 error/failure 与正式 status0 支持这些现有 teardown 成功；本报告没有新做 DB 残留查询，也没有虚构独立的新 child cleanup JSON。

## A140：正式 stdout 与6张新图的证据边界

A140 未保留独立唯一的新 child JSON。该脚本只写固定 `verification/a140-employee-financial-account-regression.json`（1320行）；当前固定文件是 run `20260716115103-9ae69127` / generatedAt=`2026-07-16T11:51:03.258Z` / completedAt=`11:51:10.305Z`，SHA `876e3d40383c67fd1edfb78a881c46704ddf3370b812277dc0f47fded92bf273`。不能用其 assertions、requests、旧 screenshots 等宣称本次“138断言”。

当前父的 A140 stdoutTail 是完整 JSON：ok=true，精确列出6个新 JPG（统一 token `20261006125130-ad7eeb12`）和13类 cleanup计数全部0。正式 entry status0、来源未改、图片 token/time/hash，以及代码1257–1327行“执行各验证→finally清理→failure抛出→成功console”的合同，共同构成本次承接证据。该层级不等同于独立保存了全部新请求/逐项断言明细。

A140 对本轮录单 lookup/主数据候选的适用边界：

- 174–178行直接访问 `/api/lists/{listKey}`，547–637行实际覆盖 employee/financial-account 的主档 list和selector查询/导出权限、审核/启禁用候选过滤；没有把这些维护用途的完整列表当成所有新录单用途的最小响应证明。
- 财务允许 financial-account list/selector、拒绝 employee list/selector；仓库拒绝这四个主档入口；基础资料管理员允许维护。当前 `ListStubStateGuard.java:66–74` 的权限替代集合与该合同一致，A220录单权限不被误解为普遍授予员工/账户主档权限。
- 643–678行仍核 A/B 同码员工和账户各自字段、账号字符串、切回A的完整一致性；933–955行管理员在用户员工关联页面实际选择本次员工候选。这证明现有员工关联和主档候选调用继续可用。
- 新岗位单据录入专属 lookup、其字段最小化和全角色用途矩阵仍由 A220 已有直接证据承担；A140通过不能替代那些断言或扩充成全部录单 lookup的直接页面证据。

当前 tail cleanup 13类：users、roles、grants、employees、accounts、logs、replayEmployees、replayAccounts、replayLogs、customRoles、customRolePermissions、replayAccountSets、replaySchemas，全部0。代码1190–1253行要求新账套请求栅栏排空、未知请求拒绝破坏性清理、身份闭合及本次账套/schema残留0，失败不能正常成功输出；本次正式status0支持该合同。browser.close在1280附近自身使用 catch吞止，所以不额外声称 A140 child提供了逐项“浏览器物理关闭已核”标志；父 processOwnership 等收尾另有完整结果。

补充保全：`verification/a220/remaining-v10-batch-08b/a140-formal-output-safe.json` 实算 SHA=`4bad338c50cb6046e588a1ccd1361e3a00f825ab385e1ade779cf8de99301ef7`。其 run、sourceSHA、stdoutTailSHA、entry起止、完整value与正式父逐项相同，6个artifact的SHA/bytes亦独立核实。该文件是当前父完整summary的安全投影，不升级为独立新child完整断言结果；仍不声明新138断言。

## A140六图实读

6图均已逐张查看，全部 mtime 在 A140 正式 entry 内，父完整 stdout精确列出它们，图内本次 token/身份与文件名一致。不是加载壳。公共目录为 `verification/playwright/`。

| JPG | mtime UTC | SHA256 |
|---|---|---|
| a140-employee-1366x768-20261006125130-ad7eeb12.jpg | 12:52:00.793223 | f1aa184a3423f09d49313599df27ff4a17793436939f352a507643bbdb08da08 |
| a140-financialAccount-1920x1080-20261006125130-ad7eeb12.jpg | 12:52:02.932580 | 99d15c7c6193a615d1a45783ad425f5879e2caa5d2105fab42be14711df7da4f |
| a140-employee-link-1920x1080-20261006125130-ad7eeb12.jpg | 12:52:03.426330 | f6f2c1c5661563b3f0f60439f765dd0d7530d1c27454556b5e91101de77f4fbd |
| a140-permission-master-1366x768-20261006125130-ad7eeb12.jpg | 12:52:05.290839 | 3a739593208a02b8bb751c847d876f6abd74b01540e944cbf5b02ace7fa7e609 |
| a140-permission-finance-1366x768-20261006125130-ad7eeb12.jpg | 12:52:07.062219 | be308081e4c7115a62c19753121d41dbf8275df1be93a77774dcb8fcf40e1531 |
| a140-permission-warehouse-1366x768-20261006125130-ad7eeb12.jpg | 12:52:08.770675 | 441657fb3031c5c9036f509f6b90c32ed6dda0421197cb976de311a86e58c5da |

可见结论：本次员工已启用/审核且有编辑后备注；银行账户已启用/审核，BANK/USD和账号前导零保留；本次仓库用户已关联本次 UI 员工；资料管理员账户列表新增可用，财务对应新增等写动作禁用；仓库“基础资料”菜单没有员工/账户入口。列表右侧存在水平裁切，报告只认定可见区域及脚本显式断言，不推定屏幕外全部列都已视觉验收。

## 来源、运行身份与安全闭包

重算172个 entry + 868个 shared source pins，1040个唯一路径全部相符；另manifest相符，共1041项。两个 testContractSourcePins 已包含于 shared源，再次核对相同，没有重复计成新增独立源。

- A119入口 SHA=`b7dfb8c6fd85a51395bb515ba952c1bacedd337af4683d522547679753ae03e9`。
- A140入口 SHA=`c2d367b46256916b11e128634c4a71e8d28ab7f3819884bd9e815fa3cfe8025b`。
- 父 expected/direct/frontend fingerprint 均为 `1123fefb5b7d54a5c0fbd684b9aec349f4309479926cd98333f9e7d850504505`，匹配 plan10登记的新应用运行身份。
- runtime-before/after 都 ok=true、原8容器/11卷保持、注册应用监听者不变、fingerprint已核，四项公开HTTP结果200；transition SHA=`13a946fd6a0ff9a0cfffe0a54a6297d11805e53df50771421754366d67f23688` 与 plan10指向的公开 after-safe 实算相符。未沿用 plan09旧应用fingerprint。
- closure十项均true，并与父直接字段核对：pre/post ok、auxiliary closed、process/docker/execution complete、suiteLock releasePrepared/releaseCommitted、suiteIdentity cleanup closed/ok、secretScan ok/residueFree、两entry原状态无错误。
- secret scan changedFiles=6，exposed/remediated/classificationErrors/cleanupErrors/residueFiles均空。suite identity retainedDisabled=true/principalDeleted=false/runtimeAccessCleaned=true，未夸大物理删除。
- completion inputPinsUnchanged=true/canonicalPresent=false，diagnosticEvents=2/invalidEvents=0；closure.safeToContinue/allPassed/unchangedFrozenInputs/parentPIDAbsent/canonicalLockAbsent/actualWorkingTreeCleanVerified均true。strictCleanOptionEnabled=false及父strictClean=false准确保留。

两项 invocationEvidence 都 available/sealed=true、partial=false、runId/script匹配：A119 SHA `0a893b6996bb6f66bd08185c805bf824a467f74dc711bac4b7a03530d8c1ec31`，Docker调用0；A140 SHA `66ec52bc49fde6657e2b2623411f87b62af5941ddaf1534f6bac73923f118ea7`，Docker intent/active/completed=82，其中psql70、redis-cli12，aborted/pending=0。两项spawn intent/spawned=1、failed/pending=0。

父 tail 绑定（stderr非空，不改述为空；未复制原日志）：

| entry | stdoutTail SHA | stderrTail SHA |
|---|---|---|
| A119 | 028ade252be1bced076f3cdaef2b79ce1ca209411029d9eb6b6dc873d5256252 | 54504c6d072ac046763e983cccf952402c358f94d1f39d687fcad9e20f7b8a31 |
| A140 | a394bfcd803c22ef2f03be2281fe0719e7d244ed4efbb8649825ddb3ece758f4 | 07fab34e6c7f763199f7662d41231efdfd7721b7c8c23fdf13ef8188bd8e17cc |

## 承接差集与历史保留

plan10 creditedScripts=95个唯一入口；本批2项与其交集为空；二者并集=97，恰等于 necessaryScripts，missing=[]/extra=[]。因此在 plan10承接规则及既有95项限制保持的前提下，本批可以补齐97/97，不是重新宣布所有旧证据都具有当前完整执行身份。

旧08 parent-result 实算仍为 `d174178031506373e079fb3aeb0002fe0fff197ed07b437a60d27ca0663fce8d`，run=`9661f4ec33a443948d990ed06eec8ab7`，ok=false；UI status0、isolation status1、skipped1保留。本次是新run修后通过，未改写旧失败。

plan10 finalFull仍明确172入口、quota used=0/allowed=1、requiresNecessaryUniqueCoverage=97、只允许无only的full。本审查不执行或批准替代最终full、不宣称主包验收完成。

## 安全回执 SHA

路径前缀 `verification/a220/remaining-v10-batch-08b/`：

| 文件 | SHA256 |
|---|---|
| intent.json | e7e66b35cb2ef0baca4646bff89f8a6bc39a828be2a58be0f24ca756319cdb19 |
| terminal.json | 1519260cfbd8a258e2eadb8a7e69f81dd9808fb511991ff0de37b612b10b51d1 |
| runner-completion.json | d22d144efa2760edb74a97a25bffceb3ecf7427a23d4a8b96120087ab8f5b44b |
| parent-result.json | 12b6c4b69d61343b7ace773cfb7c6f149451639561e0c9a726e4e24dbc2c444a |
| closure-review.json | cbd356a2ecf7b0724a12da0e98410f55a2d70431af7fddaff4370bc221f17351 |
| runtime-before-safe.json | 42391fd0dbdd744ab8d066c70be8cf946fd1f24702c1b66622122355d4c21b3f |
| runtime-after-safe.json | 2661ce761bd7ba2887ff4f4e9eaa0726a109ec3c5968148c491512a746405ab3 |
| isolation-tests-safe.json | dbefd944c2dc937145c1a92b4751d32fcb6159d9ff3e4319c0d240e581261528 |
| a140-formal-output-safe.json | 4bad338c50cb6046e588a1ccd1361e3a00f825ab385e1ade779cf8de99301ef7 |
