# A220 plan09 05d 独立结果审查

结论：PASS，新增阻断 0。正式父 run `28639dd92a1a4ba98b1a7c9031090380` 的 A217、A218 两项均可承接；按 plan09 已核的 88 项去重后为 **90/97**，余 7 项为生命周期 2、打印 2、系统 3。05d 的安全闭合支持按获审次序继续。此结论只验收 05d，不验收正在执行的 06，不宣告 full ready、172 PASS 或 A220 主包完成。旧 A217 业务 FAIL、旧 05c preflight 失败及其原始 exit 均保持原样。

`A220_PLAN09_05D_REVIEW_PASS_CREDIT_90_OF_97`

## 审查边界及固定身份

只读公开正式父结果、闭合/完成/终态/intent/runtime-safe、两个唯一新 child 的指定安全字段、A218 四张 PNG/对应 DOM、必要未改动断言代码及 A217 独立业务报告；只写本 `/tmp` 报告。没有读取 private 原日志、凭据或 recovery 归属快照，没有运行 suite、测试、API、DB、浏览器、服务、运行态探针，也没有复制资产、改 repo/verification 或新做敏感扫描。

- base HEAD：`9fd582a411c618a91116fc683b90a16032628600`；沿用获审 plan09 来源结论。本次核正式回执来源不变，并独立重算 A217 23 个、A218 16 个 child source pins，全部相符；不冒称本次另做了一轮全部 1041 输入的完整性扫描。
- plan09 与本批 frozen-plan 实读 SHA 均为 `08ad39a85eb829b78e2ac88cbb855246bd08a4dd7e5727f0c3e3bc820b74c8d2`。
- executed-wrapper 实读 SHA 为 `a4ed106d7d16d8c74ee2a390e93a5246395af2726a61519c77b2d15340dbeb83`，与 intent 的获审 v9 相等。
- command 精确为标准 `area:production`，按顺序 only A217、only A218；与 plan09 首批 argv、intent 和父 selection 一致；`continueOnFailure=false`。
- 父 tier `area:production`，resultTier `area:production-selected-2-b5f767b6f2b820ef`；对应正式 latest 路径与 intent/completion 一致。latestBefore 不存在，latestAfter 的 runId、SHA 与新正式父一致。

目录 `verification/a220/remaining-v9-batch-05d/` 的实读 SHA256：

| 文件 | SHA256 |
|---|---|
| parent-result.json | `941e6ee6e591611253278f780cf891937ffb45290255131d9e8d956a1fbee507` |
| closure-review.json | `4beda2ae36d11490375283e82df8611590ef267187bae7f47bb314358b1ff878` |
| runner-completion.json | `9c1d3d4f2f2a5fadc9107f47864715a6280a7ca1026dc5c8665d1cc59af644b7` |
| intent.json | `42ff0c971c8fed2ce96a700463753b675ae6cb33000c75f2d5221dde77b1714c` |
| terminal.json | `75b961760a466df4ae4c7de0b6ae2552db8862161dcce21bcf2a00a01a636470` |
| runtime-before-safe.json | `4b2e9f5853b53997c4315de3fccfc9d9f49fec0d18fb68d65324c8b53acdc07d` |
| runtime-after-safe.json | `52dfc8463de34e438b2286c3073bb0049674d88e87eae57d16eeb172bd48d2df` |

## 正式父、时间和十项闭合

intent 所有字段与 terminal 继承字段逐项相等，terminal 全部字段与 completion 对应字段相等；parentResultSHA、latestAfter SHA 与实际 parent bytes 三者相等。终态记录 parentPid=73647、exitCode=0、processMetadataComplete=true；wrapper 区间为 `2026-10-06T07:25:14.349216+00:00`—`07:31:39.192561+00:00`，**384.842879 秒**。父区间为 `07:25:15.893Z`—`07:31:38.138Z`，在 wrapper 区间内。

父 `ok=true`，total/expectedTotal=2，badCount/scriptBadCount/skipped=0；两 entry 均 ok=true/status=0/sharedStateInvariantError=null。closure passed 精确为这两项，failed/unexecuted 均空；completion diagnosticEvents=2、invalidEvents=0。closure 保留的两项 rawChildStatus/formalStatus 均为 0，outputReason=null、matchesFormalStatus=true。本审查未读取 private diagnostic 原日志。

按已审 close-v9 的真实字段从 parent 独立重算以下十项，与 closureChecks 逐项相等且全 true：preflight、postflight、auxiliaryFixtures、processOwnership、dockerLeaseClosure、executionIntegrity、suiteLock、suiteIdentity、secretScan、perEntryOriginalState。具体包括 releasePrepared/releaseCommitted=true，suite identity cleanup ok/runtimeAccessCleaned/closed=true，secretScan ok/residueFree=true，两 child 原共享状态检查无异常。

closure 记录 safeToContinue/allPassed/unchangedFrozenInputs/parentPIDAbsent/canonicalLockAbsent/actualWorkingTreeCleanVerified 均 true；completion inputPinsUnchanged=true、canonicalPresent=false。selected 批次 `strictClean=false`、strictCleanOptionEnabled=false 如实保留，不称为启用了 strict-clean。父 execution rootDigest 为 `f518b0bb32f0df5f13b03e06d0f16bb90e3b97271ae5eeec06a38294d80cf3be`。

runtime-safe 的 before=`07:25:14.348725+00:00`、after=`07:31:40.153657+00:00` 包围本次执行，二者 ok=true、原 8 容器/11 卷保持、registeredApplicationListenersUnchanged/registeredApplicationFingerprintVerified=true，绑定获审 runtimeTransition SHA `8da16bf7b48fd794798a67a533840a5f863754605319e5cffca26c76647c707a`。四项 HTTP 记录均 200。父 preflight expected/direct/frontend fingerprint 精确同为 `2df54ed2362a9aa488a387476ffd1ef7f5e91dd2ad212986c4807b6293c5e887`。这是本次已结束执行留下的绑定证据，本 reviewer 未另发探针。

## A217 父子绑定及独立业务审查承接

- 唯一新 child：`verification/a217/eaaa09ac34fd037b/result.json`，SHA `9eb2a21e0d512fbdc6aa8b5842ade714445adf75e94464d268dc0ef2cc736975`，run=`A217-eaaa09ac34fd037b`。
- 正式 entry 为 `07:26:06.491Z`—`07:28:18.994Z`、132503ms；包含 child 的 `07:26:08.373Z`—`07:28:14.729Z`、126.356 秒及其四图时间。
- 父 stdoutTail 可由该 child 的 ok、12 条 assertions、四个唯一 screenshot 路径、main cleanup 及源码固定 resultPath 重建为完全相同的 580 字符 JSON（含末尾换行），SHA `4b7ccd6856b6b256bd5aedf277fddd4cb5e798e259bfa992115ea8ffb1cba8a6`；stderrTail 为空。固定 alias 本身不是新 run 的唯一证据。
- invocationEvidence 正确绑定父 runId/脚本，available/sealed=true、partial=false，184283 bytes，SHA `7fbc336feb05731097fa712f85665f32a2243b60fdb97615d1bc21ceb67a6516`。
- child ok/businessComplete/sourcePinsUnchanged/clientsClosed=true，unknownWrite/recoveryFailed=false，protectedChecks 两阶段 equal=true。main cleanup 所有完成布尔为 true、errors=[]，释放文档锁 1；20 类 exactRows 的 ID 数量与 businessFacts exactTableCounts 精确相等，总 41 行。controller ownership/clients/drain/identity/removed/recheck/otherAccounts/sharedAdmin/ok 均 true，actor 注册/排空/关闭均 2，lifecycleTransitions=2、numberedDocuments=0，accountId 与 child 业务账套一致。

A217 关键业务和四图承接已完成的 `/tmp/a220-plan09-a217-business-review.md`，实读 SHA `ef7d2a042c2e6634c9b118770c57e74d7641f9e0eb6c6e8186022f30e3f7dbbf`，其结论 PASS、无新增子业务阻断。本 reviewer 未重复 A217 图像审查；该报告对真实响应 remainingProductQty=6 与 completableQty=4、精确过账、关闭拒绝/反关闭成功及截图横向裁切边界的说明一并保留，不扩大其覆盖。

## A218 实际业务、只读范围及父尾部

唯一新 child：`verification/a218/79e96e623b3cbc63/result.json`，SHA `76be110ff1edb6383978ef49ad14ed655b34939b857ba1af15b7cde271d41adc`，run=`A218-79e96e623b3cbc63`。正式 entry 为 `07:28:19.281Z`—`07:31:18.061Z`、178780ms，完整包含 child 的 `07:28:21.159Z`—`07:31:13.205Z`、172.046 秒。child ok/businessComplete/sourcePinsUnchanged/clientsClosed=true，无 failure；unknownWrite/recoveryFailed=false。

父 stdoutTail 可按源码固定 alias `verification/a218-task-net-material-demand-regression.json`，从此唯一 child 的 ok、32 条 assertions、四个唯一 screenshot 路径和 cleanup 重建，**逐字等于 553 字符尾部，含末尾换行**；SHA `e0b50fbc7d6e0b5b1fc685eb00b3a3ce6fdd02866bcb0bbc1d0e5020f11f7c0c`，stderrTail 为空。invocationEvidence 正确绑定父 runId/脚本，available/sealed=true、partial=false，248529 bytes，SHA `cf7d759b976ff3c5e31acebd5b28e144d833ca8d827653b233b709c8b1fabbd3`。

32 条实际通过断言覆盖本 owned 账套的两商品、默认仓库、真实开账 10，以及三个手工任务 5/5/2、三张实际领料、两张退料与首张反审核。五个 quantityStates 的 expected 与 actual 逐字段相等；来源三项数量逐页相加等于表头，同一物料/仓库只在汇总处与当前库存比较一次：

| 状态 | 任务总需 | 净已领 | 净未领 | 可用库存 | 缺料 | 任务/来源数 |
|---|---:|---:|---:|---:|---:|---:|
| 两任务初始 | 10 | 0 | 10 | 10 | 0 | 2 |
| 领完 10 | 10 | 10 | 0 | 0 | 0 | 2 |
| 首次退料 2 审核 | 10 | 8 | 2 | 2 | 0 | 2 |
| 首次退料反审核 | 10 | 10 | 0 | 0 | 0 | 2 |
| 再退 2 后第三任务领走 2 | 12 | 10 | 2 | 0 | 2 | 3 |

库存快照 available 与表头一致；6 条 postedTraces 均 EXACT，依次 −5→5、−5→0、+2→2、−2→0、+2→2、−2→0。加上开账合计 7 条库存流水；最终余额 0、三任务/三领料/两退料、无完工/计划/请购，首退料 DRAFT、另一张 AUDITED 由已绑定脚本最终强制断言约束。源码 `queryFacts`/`assertSource` 与页面断言同时核冻结用料 UUID、任务/分录、筛选后汇总不缩水、分页唯一来源及越界空页。

12 个 readonlyChecks 的 before/after SHA 全等且 equal=true；对应源码 `readonly` 同时约束 20 表完整业务行、账套注册记录以及没有非 GET/HEAD/OPTIONS 请求。页面默认 TASK、只看缺料排除零缺口/取消后恢复、刷新、来源逐页和失败/空态/慢请求快切均通过。页面错误/延迟场景使用受控 GET route；真实任务/领料/退料和数量响应并非 route 伪造。

实际产品范围：已审核、未关闭、未冻结任务的冻结用料；未下推为任务的计划不计入 TASK；不预留、不分配库存，不承诺每个任务获料。无计划时显式 PLAN 和缺省 PLAN 为空且相等，证明独立 TASK 不混入 PLAN。rounding、来源生命周期、冻结/BOM/仓库有效性、tenant/permission、PLAN 聚合矩阵仍由既有后端针对性证据负责，本次不新增这些矩阵覆盖。

## A218 四张新图和 DOM

四 PNG 已逐张查看，实读尺寸全部 1920×1080。PNG/DOM 哈希均与 child artifacts 相等；token、groupId、quantityState、捕获时点均精确绑定 child，弹窗 sourceRowId 属于对应状态的 sourceIds。目录均为 `verification/a218/79e96e623b3cbc63/`：

| PNG（DOM 为同名 `-dom.txt`） | 捕获时间 UTC | 可见证据与限制 |
|---|---|---|
| fully-issued-zero-demand.png | 07:29:21.173 | 已加载 TASK 结果仍有该物料/仓库一行，10/10/0/0/0、齐套、2 任务/2 条。核心列可见；长商品名截短，由 DOM 补全本 run 名称。 |
| returned-two-current-stock.png | 07:29:34.205 | 同一行 10/8/2/2/0、齐套、2 任务/2 条；与真实退料后的 current stock/净未领对应。 |
| task-demand-source-page.png | 07:29:36.374 | 已加载来源弹窗，第 1/2 页、每页 1 条、共 2 条；SCRW000001 独立任务、用料行 1、5/3/2，明确不分配库存或缺料。此单图只展示第 1 页；第二页翻页及唯一 UUID 由本 run 断言和来源结果证明。 |
| current-stock-shortage-two.png | 07:30:04.411 | 已加载 TASK 汇总 12/10/2/0/2、红色缺料、3 任务/3 条；新增任务总需 2 已计入，没有将新任务遗漏而虚报总需仍 10。 |

PNG / DOM SHA256：

1. `fad34507e5e233e85d5b233e18e27f91c8824192b7b26608adb6b3b53cf36781` / `7a4b22bc1c0c7b2e4330bd6a3f60344ced1c2dd399ad373547a01da669825d46`
2. `464624f7d60490debf2e2e5de86c7f29ff098cfcc12ee8cc54d9baf7700ccdd3` / `4c8400d757855db3aa1de6da41ad5d3868fc48d863c4d41f9074ae76ba001e22`
3. `0658a84d9ca1e833cd30947eced07303f5a8469b582f439bbe29c1947888cae5` / `d19d543b81b3b5e558d5826e174c7fba7a5f2def2cb404ea4567b779995370a0`
4. `d565a924ee1840a16784e4d194f9457e74789e9d4d4969b62919b5b7258e2503` / `fe94ee0945d299d1d77d8233b0eaab78d3ec994c3a4d3fe344b6b80e2ac9e99c`

## A218 清理及承接限制

protectedChecks 的 business-complete/final 均 equal=true。唯一 main cleanup：documentLocksReleased=true（count=0）、loggedOut/drained/businessRemoved/identitiesClosed/schemaRemoved/ok 全 true，errors=[]。20 类 exactRows 的 ID 数量逐类等于 businessFacts exactTableCounts，共 **53 行**：流水 7、开账 1、余额 1、退料/行各 2、领料/行各 3、任务/冻结快照各 3、BOM/行各 1、商品 2、编号 3、操作日志 21，其余列明表为 0。

controller attempted/ownershipVerified/clientsClosed/requestsDrained/identitiesClosed/removed/ownershipRecheckPassed/otherAccountsUnchanged/sharedAdminUnchanged/ok 全 true；actor 注册/排空/关闭为 2/2/2，lifecycleTransitions=2、numberedDocuments=0，accountId 与业务账套一致。该结论依据已绑定结果与精确清理断言，不声称本 reviewer 另查 DB。

plan09 的 creditedScripts 实际去重为 88，necessaryScripts 去重为 97；本批两脚本属于必要集合，与此前 88 项不相交，合并为 90。所有计数只反映已审新 run 可承接范围；余 7 项及最终 full 仍须各自实际执行、收尾和独立审查，禁止用本报告补成未执行 PASS。
