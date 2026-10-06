# A220 第二次 full 实际失败与安全收尾独立审查

结论：**真实终态、来源绑定和既定父资源/普通 A58 身份收尾审核通过；本次 full 业务验收失败，A220 未完成。** 实际执行 98/172：前 97 项 PASS，A112 FAIL，后 74 项未执行。full 已消耗 **2/2**，不自动第三次，不重跑已过 97 项，不计为原 18 包的第 13 包完成。

`A220_SECOND_FULL_ACTUAL_FAILURE_AND_RESOURCE_CLOSURE_REVIEW_PASS_WITH_DATA_SCOPE_LIMIT`

有一项必须保留的声明限制：父 `perEntryOriginalState` 证明的是受保护的共享权限/角色/安全设置/管理员会话基线，**不是全部业务数据前后逐行不变**。A112 自有报价精确删除后 404 有独立证据；其余业务夹具的全量恢复不得从父十项 true 推导。本报告不新增运行/恢复要求，也不把此声明限制改写为未知数据损坏。

本次仅阅读当前正式父、闭合、frozen/intent/process/terminal/completion/runtime 安全文件、当前 A58 与 A112 独立结果、A112 清理路径与既有共享状态校验源码；核文件 SHA、精确集合和时间绑定。未运行测试、API、DB、浏览器、进程或清理，未读 private，未改 repo/verification，未重验旧必要97。

## 实际父与配额

- 父 run：`5c16e44b2f09466f99f10de69cb26e61`；实际 HEAD `272d7d47dee4be27319bc0fdba52f38b9a1cd6c2`。
- 启动命令精确为 `node scripts/run-regression-tier.mjs full`；正式 tier/resultTier=full，selection.mode=tier、requestedScripts=[]，continueOnFailure=false。完整 selection 数组与 frozen plan、intent、当前 manifest 原有序172逐项一致。
- intent 起点 2026-10-06T16:25:47.390510Z；process PID97469，记录启动 16:25:47.392400Z；原 terminal exit1、endedAt=16:59:12.301214Z、elapsedSeconds=2004.910447（约33分24.910秒）。正式父窗口 16:25:49.317Z 至16:59:10.852Z，包在进程终态内。
- terminal 的 PID/exit/time/elapsed/attempt/已用次数逐字段与 runner-completion 一致；completion.ok=false，没有把 wrapper 正常保全当作业务成功。fullAttempt=2、standardFullRunsUsed=2，intent 的 usedBefore1/allowed2、用户授权标识与冻结 readiness 相符。
- 98 个实际 entry 精确等于 manifest 前98个有序前缀；前97个均 ok/status0，第98个且唯一失败为 `scripts/a112-table-core-scroll-regression.mjs`（status1）。badCount/scriptBadCount=1，skipped=74；closure passed/failed/unexecuted 分别逐项等于正式父和完整剩余后缀。
- **本次 full 的97个 PASS 不等于原 necessary97**：交集40项，本次PASS集合外于necessary的57项，原necessary有57项本次未执行；两集合不相等。旧必要97/97仅按原独立证据继续保留，不能记为本次又全部通过，也不能拿它填满本次74个未执行项。

## 冻结、latest 与诊断

| 实际文件（verification/a220/final-full-02 内） | SHA-256 |
| --- | --- |
| parent-result.json | 8c414b227b7c2e2ebca1539c9f998fad5bf86bf344b4900c37b1c5e4af566d1d |
| closure-review.json | 8a30fb2db81d99ef7ed8366de721964aed982b62cb708135c0385504e2ce06ef |
| terminal.json | e9a29d00992a941c0f15207f64b96bb9621b560ecef71ba3fb83b36243572fae |
| runner-completion.json | ec94b41f3dd3ebb6f3108f4d9c6f19a1ca383b9ce0509a510e9bf0244fc080fe |
| intent.json | 65c8eaf7d2530d6df9aac9f9df70a4972e6ebf1361b01b2cdc7e1b5acc107e7e |
| frozen-plan.json | 94744c3ff78e0e7fda26c3968af3a264983900264959b5c447b429dd817469c0 |
| frozen-readiness.json（实际 finalized） | f4cca24bff60ffa188801a6d89488b468221b1b6f8bbdd94ccf6b7d92dcab906 |
| runtime-before-safe.json | e3b703b5fae47414b89cb3e4df5d0d8c0d34c1765291c5dc7a208e1579e2e6bf |
| runtime-after-safe.json | 2c1fb9aab9141c964698736cdc8f4697a1c0264e134bed5adcbee4cfb9f7ebd5 |

父 SHA 与 completion.latestAfter、closure.parentResultSha256、实际标准 latest 字节相等；latestBefore 保存首轮原 run/SHA，本次是不同新 run，不借旧 latest。98 条诊断与98正式 entry对应，raw/formal status本次逐项相同（97个0、末项1）；诊断仍只是附属证据，正式结果为 FAIL。

实际 executed-wrapper SHA 等于 intent 的已审 run `caedcb36aaad720b913cd239f268e7ced2799185b639776e0384a393763da66f`。实际 frozen readiness 已接受，两个 review pins 精确等于 wrapper review `58307f0a…` 和具体 readiness review `30f81471…`；intent 绑定其 finalized SHA，不是先前 pending 对象。frozen task SHA `89b7480d40ba5fd713c992f32fd0067265ac97d327425922aee2aefccb1bcbf2` 与 plan.currentTaskSha256 相等。

1045 source pins 当前逐项匹配、127 evidence pins 当前逐项匹配，Git HEAD如上且含 untracked 的状态检查为空；completion.inputPinsUnchanged、closure.sourcePinsUnchanged、正式 executionIntegrity.complete/strictClean 及 pre/postflight cleanWorktree 为 true。此处是本次冻结链和实际后验证，不声称首轮旧全包来源等于新来源。

## 既定安全收尾

正式父与 close 的十项 preflight/postflight、auxiliaryFixtures、processOwnership、dockerLeaseClosure、executionIntegrity、suiteLock、suiteIdentity、secretScan、perEntryOriginalState 全 true。closure.safeToContinue=true、allPassed=false；parentPIDAbsent/canonicalLockAbsent/strictCleanEnabled/actualWorkingTreeCleanVerified true。未自行探测进程或锁，仅核正式回执及具体校验来源。

runtime before/after 均 ok，固定 transition SHA `6ff6cb44d6c270cb2945f915786149fc287d4fad89b171ec1118194a0341bc73`；原8容器、11卷、注册app listeners与fingerprint保持，四条health/首页均200。after checkedAt=16:59:13.167991Z，晚于原 terminal；close checkedAt=16:59:50.919604Z。

父 suite 身份使用既定 tombstone 合同：runtimeAccessCleaned/closed=true，principalDeleted=false、retainedDisabled/reusableTombstone=true，forcedRedisSessionCount=121、errorCount0。这不是“所有父身份已删除”；本次普通 A58 身份另有下述完整删除。secretScan ok/residueFree，exposed/classification/cleanup/residue列表均空。本 reviewer 未重复敏感扫描或打开私有流。

## 同次 A58 独立闭环

父唯一 A58 entry 为 16:43:35.586Z 至16:44:34.477Z，status0。其完整安全 stdout summary 指向本次 `verification/a58/83703b57628f476194f1b4109671c050/result.json`，SHA `e3a4f61f9457f60541bee379fd44d0005e76e45c578bc1975a621564a62fb980`，精确等于 closure.child SHA；子窗口16:43:36.984Z至16:44:31.053Z位于该 entry 内。没有借用 R3 旧 child。

13断言、4组PNG/DOM全部新路径/hash相符；完整创建与reset HTTP200/settled/complete、WAREHOUSE管理403/菜单拒绝、generation0→1、新密码登录精确username/WAREHOUSE/BLD-TEST/public及退出成立。45请求全settled，原操作pending/rejected0；businessComplete/cleanup.ok true，unknownWrite/closureFailed/recoveryRequired false。ordinary identityRemoved、wrongCASRefusedWithoutChanges true，精确role1/grant1/log4、residue0；creator principalDeleted/runtimeAccessCleaned/closed true，errorCount0。

四图实际视觉由 root 的 `/tmp/a220-full02-a58-visual-review.md` 承担，SHA `4aa1c730f25a543d9c43bed81d67398e11fd9e3b9ed6a178382bd5b292428fab`；本 reviewer 核图/DOM字节绑定，不重复视觉。报告正确保留“reset成功toast在截图视口之外”，完整200与提示由当前result/DOM证明，不夸大PNG。A58 invocation审计原计数62 intent/active、61 completed、1 pending保留；父独立进程/lease正式闭合为true，不把该计数改写成62/62终态或据此虚构存活进程。

## A112 失败及独立报价清理的准确边界

独立文件 `verification/a112-b9cb4447-2668-45e1-abf3-681af58f7c68-result.json`，SHA `1a9733f22a10a72b047bed22906893fa06d3e1858c060c8ef521f678b544ee27`。父 A112 entry 16:58:02.250Z 至16:58:10.133Z；独立结果16:58:03.657Z至16:58:08.710Z，所有 stdout summary 字段与该文件相等。其 `runnerRunId:null` 如实保留，来源靠本次正式 entry 的完整新UUID/result路径及子时间窗口绑定，不伪造直接 parentRunId 字段。

实际失败停在 queryOwnedRow 精确筛选断言：sales-quote-form-list HTTP200，返回本次自有报价，但记录的 keyword 为空，不等于所要求精确单号。screenshots=[]，后续表格/滚动完整验收没有执行；本报告不将其直接定性为产品滚动缺陷，也不重复独立根因分析。

quoteCleanup ok/identityVerified true；创建返回的精确UUID `5ad7370b-0700-4858-90a3-fe45dcf83075`、单号XSBJ000004与DELETE回执相等，随后GET absenceStatus404。当前源码131—159行在删除前核同一UUID/单号/本run marker/KH-001/DRAFT，未知身份拒绝，不按前缀清扫；finally即使业务失败仍保存独立结果，只有ok才更新canonical成功结果。因此此新FAIL不能由旧固定A112 JSON代替，报价清理404也不是失败HTTP的原因。

**数据保持只能按实际证明范围表述。** `perEntryOriginalState` 来自所有entry的 sharedStateInvariantError为空；`assertSharedRegressionBaseline` 实际比较权限目录/管理员权限/会话权限/角色矩阵/安全设置与shared admin DB/Redis会话，不比较105张业务表完整行。A112独立结果还记录25个已审核订单及1个发货通知；其finally只显式cleanupQuote，当前所给公开结果未证明这些全部被删除或全部业务表恢复原值。可以确认本次共享受保护基线无漂移、自有报价精确清理、A58普通身份清零及原运行资源保持；不能写“A112所有业务数据不变/全部测试业务残留0”。此限制不改写父已定义的safeToContinue=true，也不授权额外清理或继续消耗full。

## 保留的失败与下一步边界

首轮正式父仍为 run `feed1155f5d743b3abf9b5a45310daaa`、SHA `7b82a931684d8e0495344fffd88c5d912447efc389504b1806829ac1f41fa038`，与本次 intent.latestBefore 一致；50 PASS/A58 FAIL/121未执行原样保留。本次修后 A58 PASS 不倒改历史，第二 full 的 A112 FAIL与74未执行另列，未执行不是74项FAIL。

最小归档可保存本次正式父的安全投影、intent/terminal/completion/closure/runtime、原执行plan/readiness/review SHA，以及本次 A58 result/四图DOM、A112独立失败和quoteCleanup的必要安全投影。A112大列表响应不必整份公开复制；保持原完整文件hash即可。归档扫描和复制由root按既定流程处理，本报告未代做。

A220仍未验收、原18包仍12/18；主包9/10后剩最后一次只保存实际结果或失败检查点。full2/2已用尽，不建议或授权第三次full、不重跑本次97个PASS；后续A112处理与最终收口必须遵守实际授权和任务边界。
