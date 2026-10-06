# A220 plan09 批 06 独立结果审查

结论：PASS，可承接本批 A95 lifecycle / A104 document-lock 两个正式入口。实际范围是 `area:lifecycle` 的 selected 2；不是 area 全量、full 或主包最终验收。旧失败记录不变。本次只读公开回执、必要源码和四张新 PNG；没有运行测试、DB/API、浏览器、进程或服务操作，没有读取 private/raw logs，没有修改 repo/verification。

## 正式入口、终态与来源

- 父 run：`c06dd05676a045f9ad897f00d41f6216`。
- 命令：`node scripts/run-regression-tier.mjs area:lifecycle --only scripts/a95-lifecycle-workbench-regression.mjs --only scripts/a104-document-lock-regression.mjs`。intent、terminal、completion、plan09 的 batch06 及父 requestedScripts/scripts 均为这两个入口；continueOnFailure=false，无其他 entry、无 skipped。
- wrapper：开始 `2026-10-06T07:33:01.148555+00:00`，结束 `07:36:22.181486+00:00`，201.032399 秒，exitCode=0，processMetadataComplete=true。
- 正式父区间：`07:33:02.573Z`—`07:36:21.286Z`，ok=true、total=expectedTotal=2、badCount=scriptBadCount=skipped=0、terminationSignal=null。
- A95：status=0/ok=true，`07:33:55.835Z`—`07:35:45.144Z`，109309ms。
- A104：status=0/ok=true，`07:35:45.454Z`—`07:36:00.425Z`，14971ms。两项 sharedStateInvariantError=null；closure 的 rawChildStatus/formalStatus 均为0且匹配，outputReason=null。
- 实读当前 HEAD、intent/terminal/closure/frozen-plan 均绑定 `9fd582a411c618a91116fc683b90a16032628600`。
- 实算 plan09 与 frozen-plan SHA 相同：`08ad39a85eb829b78e2ac88cbb855246bd08a4dd7e5727f0c3e3bc820b74c8d2`。实际 executed-wrapper SHA 为 `a4ed106d7d16d8c74ee2a390e93a5246395af2726a61519c77b2d15340dbeb83`，等于 intent/terminal/completion。
- 当前 172 个 entry pins + 868 个 shared pins，共1040项全部逐项重算相符，另 manifest SHA `a3a9367fec560d838551e2bf69d214f3a4062f24afabe76d33a10d4c06bd703e` 相符（合计1041项源绑定）。A95 SHA 为 `e68607f57b9bafafb97c00d3078c673848a2819e556956df9eec68be84b49b6f`；A104 SHA 为 `6bd6efc2933396cf2a3dd7ea1279d360b9bfe4c614f1f818a44372910283da8d`。

## 当前父 tail 与旧 canonical 的区分

正式公开载体是 `verification/a220/remaining-v9-batch-06/parent-result.json` 内两个完整可解析的 stdoutTail JSON，及其绑定的新 token PNG。两项 stderrTail 均为空。

- A95 stdoutTail：1953 字符，SHA `95d2a64b6ae34a3fe158ef40bbee39c8747f5c661792ae92ed6421aa077c59be`；runId=`3e45468a-88e4-47bf-9569-aef1469e9c6d`，仓库 `A95-W-3E45468A88E4`，两图使用 `20261006073357-3E45468A88E4`。
- A104 stdoutTail：1873 字符，SHA `7e57b5942427a76aa2b9d387ae2d483ea2cc6d23db346ca97302925373b51ed0`；batch=`20261006073547`，generatedAt=`07:35:58.794Z`，订单 `XSDD000701`，两图相同 batch。
- 固定 `verification/a95-lifecycle-workbench-regression.json` 实际仍是 `2026-07-16T11:38:39.995Z` / run `b8d9b10c-e8e5-4bbb-9a05-4cac8f96c92d`，SHA `037b83ae04a8fd4129c1279013afdbaddd22fabe9801e226e456360e6736b46f`。
- 固定 `verification/a104-document-lock-regression.json` 实际是 `2026-07-16T11:39:23.522Z` / batch `20260716113921`，SHA `38f46b7990fa3174ace89f8df870ef37ead823989a31403090e722fa0729dac5`。

上述旧固定 JSON 的新 mtime 来自恢复，不构成本次子结果；本审查没有借它们证明本次通过。A95 当前 stdout JSON 是完整的 console 摘要，并不是包含全部内部 snapshot 的完整 evidence 文件；不能把历史 canonical 中更多字段拼接到本 run。A95 源码 2203–2277 行明确业务执行、finally 清理、结果写入之后才输出该摘要，任一 failure 均先抛出；正式 status0 与当前 tail 的意义保持此界限。A104 339–344 行则在清理断言后输出完整 result。

## A95 lifecycle 与工作台证据

当前 tail 的订单 XSDD000700 和出库 XSCKD000335 都记录 `AUDITED → DRAFT → DRAFT → AUDITED`，发货通知 FHTZD000358 带精确 reserveTxnId；出库同时记录首轮 forward/reverse txn 对及复审 txn，UUID 均为当前摘要中的明确标识。支持本脚本反审核恢复可编辑草稿、复审与新建编号流程；不外推未在该入口中执行的其他生命周期矩阵。

工作台两个 billNo 均为空，与两张当前截图一致：进入销售订单/销售出库新建页，单据编号空白，页面明确提示新单据首次保存时生成编号，不是列表加载壳，也不是已保存业务单号的证明。

当前 tail cleanup 的12类 residue 全部为0：balances、outLines、warehouse、orderLines、outHeaders、noticeLines、receivables、orderHeaders、transactions、documentLocks、noticeHeaders、operationLogs。这里报告的是脚本对 run-specific 残留的实际结果，未另行查询数据库；stdout 未展开的内部身份/所有权快照不从旧 canonical 补入。

## A104 五项断言与清理范围

当前 tail 中五项正式断言全部通过：B 遇 A 持锁进入只读；只读禁用保存/审核/删除；有 document.lock.override 的管理员可夺锁；夺锁后写入被423拒绝并提示持锁人；释放后 B 可重新取得可编辑锁。

API 安全字段相互一致：A acquire editable，B acquire readonly；blockedSaveStatus=423、kickedAuditStatus=423；releaseAdmin.released=true；reacquireB editable；releaseB.released=true。两张截图直接显示同一 `XSDD000701` / `seed-20261006073547` 单据从只读横幅和写按钮禁用，转为横幅消失、保存/审核/删除等可用。图片不直接显示 HTTP 状态，423与重新取锁由当前 tail 和已绑定脚本断言证明。源码 253–278 行检查只读横幅/按钮和夺锁后保存按钮，281–291 行检查423、释放和重取锁。

清理：`lockClear=true`；loggedOutUsers 和 disabledUsers 都精确列出本次两名唯一用户且数量为2。源码 103–109、117–120 行要求 disabled/enabled=false 且 activeSession=false，339–342 行要求清锁及两人登出、两人禁用后才允许输出成功。其语义是**释放锁、登出并禁用两身份**，不是删除身份。父 suite 身份同样记录 retainedDisabled=true/principalDeleted=false/runtimeAccessCleaned=true/closed=true，不把“闭合”改述为物理删除用户。

## 四图实读绑定

以下四图均逐张查看，均1366×768，路径由本次父 tail 指明；mtime 均落在对应 child entry 时间区间。mtime 仅用于交叉核对，身份主要来自父 tail 的唯一 token、图内内容与实算 SHA。

| 文件（均在 verification/playwright/） | mtime UTC | SHA256 |
|---|---|---|
| a95-workbench-sales-order-numbering-20261006073357-3E45468A88E4.png | 07:34:41.270000 | db8738130a3af8a0fc7383bb567ac0de199b163ae0384f0e97345243aca7edc1 |
| a95-workbench-sales-out-numbering-20261006073357-3E45468A88E4.png | 07:34:41.349929 | 03a40347303fb7dbc5a256b3001c8568b64d469dafb62843e99e953c18cdd8cd |
| a104-readonly-20261006073547.png | 07:35:57.010692 | c4d711646cd3418a0e803932ec80f46ae975255ff87f8e39c4097cdd70001ddf |
| a104-override-20261006073547.png | 07:35:57.119990 | 07feee5fa1818402209d10f9086b18e4a00c3cba9b58b5cc41ae6d6b6b10efdd |

A104 两图右侧表格延伸超出屏幕，所审锁横幅、动作按钮、单据号与 token 均完整可见；不因此声称验证了屏幕外的全部表格列。

## 父闭包、运行身份及回执 SHA

closure 十项均 true：preflight、postflight、auxiliaryFixtures、processOwnership、dockerLeaseClosure、executionIntegrity、suiteLock、suiteIdentity、secretScan、perEntryOriginalState。已对照父直接字段：pre/post ok=true，auxiliary closed=true，process/docker/execution complete=true，suiteLock releasePrepared/releaseCommitted=true，suite identity 清理 closed/ok=true，两 entry sharedStateInvariantError=null。secretScan ok/residueFree=true，changedFiles=4，exposed/remediated/classificationErrors/cleanupErrors/residueFiles 均空。

completion 的 latestBefore 不存在；latestAfter runId 正确，SHA 与正式 parent-result、closure.parentResultSHA 及当前 selected-latest 实算完全相同。diagnosticEvents=2/invalidEvents=0、canonicalPresent=false。closure.safeToContinue/allPassed/unchangedFrozenInputs/parentPIDAbsent/canonicalLockAbsent/actualWorkingTreeCleanVerified=true；`strictCleanOptionEnabled=false`、父 executionIntegrity.strictClean=false，未改述为启用了 strict-clean。

runtime-before/after 两份公开回执均 ok=true：原8容器/11卷保持，注册应用监听者未变且 fingerprint 已验证，四个公开 HTTP 检查均200。runtimeTransitionSha256 均为 `8da16bf7b48fd794798a67a533840a5f863754605319e5cffca26c76647c707a`，与 plan09 指向的公开 after-safe 实算相同。父 expected/direct/frontend build fingerprint 均为 `2df54ed2362a9aa488a387476ffd1ef7f5e91dd2ad212986c4807b6293c5e887`，与 plan09 登记运行身份相同。审查没有再发 HTTP 或查询 Docker/进程。

两个 invocation ledger 均 available/sealed=true、partial=false，runId/script 匹配：A95 ledger SHA `0e4bd01f91f9cbbda58ff5daa3d251ea203695f1c6b0d825797faa7d5f538a49`，133次 psql 全部完成；A104 SHA `82f428f1b78677d8207fe6488659360e964ac542af73c8e873a961f7be5be9a6`，Docker调用0。两者 spawn intent/spawned=1、failed/pending=0，无 aborted/pending。只读公开计数，不读私有 invocation 原文。

回执路径前缀 `verification/a220/remaining-v9-batch-06/`：

| 文件 | SHA256 |
|---|---|
| intent.json | ca1a5e270bbb27c146c102276d96a44a3ba50fc326da0e1fe47b52d3ed8c260a |
| terminal.json | 4801701284662ca96dc72da7fa0cc3144af4993a88261bfdb40b5b2ff9f436d4 |
| runner-completion.json | 902cd7eb2247bcd696db91328c47fb334847bd6e2f726f2be58ab23e0a372817 |
| parent-result.json | 37aa8ec8032fcc83052d67317a35a0251f2c2bec9a8fa71c53fcdf0203eddcb6 |
| closure-review.json | 64ec551beeb8d7b84f66f2faabcc440fe0e3ea2d43e98e22704943e0a8fa262d |
| runtime-before-safe.json | f349c343eb54e8abb7f2e5ec37424bf81cde2a178015fa7fdf3a917cb221ba04 |
| runtime-after-safe.json | a50ae44359a5347ce5cb8122679bdb9eb2c2729d6dccb3260d294ddef72c5f79 |

未发现本批新增阻断。允许承接的是上述两个指定入口及其现有断言范围；本报告不更新主包总覆盖或宣布最终 full 成立。
