# A220 plan05 / 05 失败批次只读增量审查

结论：SAFE_CLOSED_PARTIAL_PASS。正式父 run `3e10d9ac93144b92ba1d3d2a63905825` 为 **6 PASS / A151-migration FAIL / 7 未执行**；批次失败事实保留。首六个不同 entry 可按下表实际范围承接，在已接受 76/97 基线上增加 6 至 **82/97**。十项父收尾均通过，未见未收束写入或资源残留阻断；这不等于失败用例已修复、整批 PASS，或允许跳过失败直接把后七项记账。

本审只读指定公开父回执及由 token 定位的 A151 本轮独立安全结果；仅定位 A151 最后 console 序列化格式，不重复 helper 实现/修复审查。未读取 private 凭据或原始日志，未展开审阅 backup sourceProof 字段，未运行 API、DB、门禁、浏览器或进程操作，未改 repo；唯一写入此报告。

## 父终态、归属与承接

- 标准 `area:production` 选择 14 entry，continueOnFailure=false；实际 total=7、expectedTotal=14、badCount/scriptBadCount=1、skipped=7，ok=false，terminationSignal=null。七个 raw child status 与 formal status 一致：六个0、A151为1。
- wrapper 2026-10-06 06:01:41.836022Z–06:06:51.461159Z，耗时309.624653秒、exit1。正式父06:01:43.044Z–06:06:50.625Z；不是尚未发布的子诊断。
- plan05 SHA256 `487e576c34d243355e2dcb19ff51322dbc4e9c9b78be707272696924377cbd2f`，冻结HEAD `39f51af5e707ca5ddd238fe06ea7072a7fbe5b91`；completion与closure均绑定此plan/head。旧latest执行前不存在，新latest归档SHA与parent-result完全相同。
- closure.allPassed=false 与 safeToContinue=true 同时成立：前者保留业务/合同失败，后者指父资源及原环境已安全收尾。它不能当作跳过A151或未执行项的验收授权。
- 首六项stdout中的PNG/PDF路径只按本轮结果记录承接，本审未打开或视觉审查这些文件；固定名称PDF及恢复后的固定JSON都没有用来冒充本轮新产物。A46/A118只有4000字符尾部，明确不称完整子JSON。

| 已通过正式entry | 本轮结果可承接范围 | 明确限制 |
| --- | --- | --- |
| A40 production-document-pdf | 完整stdout：生产领料SOUT000085、产品入库SCRK000055；PDF content-type/header/catalog/中文字体/标题/单号/金额检查true，尺寸4283/4095；前端各3行、两张本轮时间戳图路径 | 记录的是本轮检查结果；未另做PDF视觉检查，不以固定PDF当前字节证明本轮排版；无child cleanup字段，不称其自证业务零残留。 |
| A46 document-print-template | 正式entry exit0。截断尾部可见采购入库CGRK000201、领料SOUT000087、产品入库SCRK000056的模板HTML/PDF字段检查，以及销售订单XSDD000699前端3行/一图路径 | 4000字符尾部无法列完整模板矩阵/所有前置检查或子清理；不借旧固定结果补齐，不宣称本审目视PDF/截图通过。 |
| A53 production-red-source-print | 完整stdout两类：领料原SOUT000089/红SOUT000090，产品入库原SCRK000057/红SCRK000058；详情3行/负金额，HTML/PDF含原单与红单号，两图路径 | 覆盖红字来源字段/打印输出，不外推全部红字库存/财务生命周期；固定PDF未重验视觉，child无独立cleanup字段。 |
| A64 production-red-source-ui | 完整stdout：领料红SOUT000093→原SOUT000092、产品入库红SCRK000060→原SCRK000059；打开红单、来源按钮可见、打开原单均true，四图路径 | 只承接实际来源导航检查；不称本审逐图看或其他业务动作全部通过。 |
| A114 production-plan-snapshot | 完整stdout ok=true，本轮BOM-A114-20261006060305、任务SCRW000107、领料SOUT000095；standaloneTaskHasNoPlanNo/issueUsesSnapshotQty=true | 两个显式checks，不泛化为整个生产计划/多模型矩阵；无child cleanup字段。 |
| A118 outsourcing-chain | 正式委外链entry exit0；本轮tail marker含8755da725a66；清理快照记录委外工单/领料/收货/退料/报废及七条流水等自有对象，13类residue均0、errors=[]、failure=null | 4000字符截断主要保留清理部分，不能据它编造完整业务断言数量/链上每个结果。198次Docker intent/completed，0pending；Redis before/after ownedKeys/sharedMembers均空。保护/精确清理只限该run对象，不宣称清空全库。 |

本次六项信用来自正式父entry及完整闭合；对无子cleanup字段的A40/A46/A53/A64/A114，不以父perEntryOriginalState替代其未提供的逐表零残留证明。

| 已通过entry时间UTC | durationMs | stdout SHA256 |
| --- | --- | --- |
| `scripts/a40-production-document-pdf-regression.mjs` 2026-10-06T06:02:31.461Z–2026-10-06T06:02:40.024Z | 8563 | `7abde4edf68e6955584779f38b4d6c7270e7a194539a08d4f4fff36589d33269` |
| `scripts/a46-document-print-template-regression.mjs` 2026-10-06T06:02:40.296Z–2026-10-06T06:02:49.204Z | 8908 | `07d4b9575a901ed384d03b1412c0bd20f58e38daaf83e34f6d7c7e6dd4927427` |
| `scripts/a53-production-red-source-print-regression.mjs` 2026-10-06T06:02:49.476Z–2026-10-06T06:02:55.192Z | 5716 | `d81965b17f2d4d97fde64700704271c38f4daae9bc26800af85b6a178638f740` |
| `scripts/a64-production-red-source-ui-regression.mjs` 2026-10-06T06:02:55.474Z–2026-10-06T06:03:02.817Z | 7343 | `6f5ce08d885843f666ecdb2ffd03ccbdd111605286270b436d46ea408410c0d5` |
| `scripts/a114-production-plan-snapshot-regression.mjs` 2026-10-06T06:03:03.095Z–2026-10-06T06:03:06.537Z | 3442 | `5af79aa25e25539d152ecd6759364e11daf033405967e82cb77b19a651a14323` |
| `scripts/a118-outsourcing-chain-regression.mjs` 2026-10-06T06:03:06.810Z–2026-10-06T06:05:16.046Z | 129236 | `22e9bfd0d38b0a32e30ba1b27370e49d97db89bcf30c319efc3d4044d268dd5d` |

## A151 本轮独立失败结果绑定

- 独立文件 `verification/a151-material-scrap-migration-isolation/a151-migration-304d667dc6a3-result.json`；SHA256 `336f269408a27aad30efa618a65660d1761846ed7426c6416a578e0f830dd9a5`，token=`304d667dc6a3`，ok=false。
- generatedAt=2026-10-06T06:05:17.525Z、finishedAt=06:06:27.719Z，文件mtime=06:06:27.720038Z；全部处于正式entry 06:05:16.329Z–06:06:29.505Z、73176ms内。
- 当前最后console格式为 `{ok:result.ok&&!primaryError,resultPath,upgrade,historicalBackupRestore,fresh,cleanup}`。从本轮独立结果按相同字段顺序及缩进序列化加换行，其末4000字符与正式stdoutTail逐字相等；本轮failure加换行也是正式stderrTail的精确后缀。不是只凭文件名或旧成功结果推定。
- stdoutTail SHA256 `e20f2fd6d24867bfde0b796c9b73452cae89a9900ecf2c4719f80e4d2d1d1587`；stderrTail SHA256 `6a9f48c09af0f3ce62cb4fae5d4df1c6c89bdc07dc68f4807b9a57656b509fef`。两者各4000字符均截断，本审使用上面独立文件支持未落入尾部的终态字段。

实际失败为：

`AssertionError [ERR_ASSERTION]: only reviewed V126 with ordered suffix [], [127], [127,128], [127,128,129] or [127,128,129,130] is supported`

栈精确指向 `legacy-backup-material-return-compatibility.mjs:67 assertLegacyBackupReviewedHistory` → `:304 validateCurrentOld` → `:326 prepareLegacyBackupAllowlist` → `a151-material-scrap-migration-regression.mjs:862`。本轮result.upgrade.currentMigrationHead.version=131，history尾项为V131，129条migrationHistory全部success，repeat.noOp=true。故本轮暴露的是旧备份兼容helper已审白名单只到V130、当前V131的拒绝边界；不能改写为V131 SQL迁移自身失败，也不能称备份兼容恢复已经成功。

`historicalBackupRestore={}`、`fresh={}`，这两阶段没有完成结果。本审未展开审阅backupCompatibility.sourceProof，也未证明其全量源证据；真实兼容边界与实现修复继续由独立诊断/后续任务处理。旧固定 `verification/a151-material-scrap-migration-regression.json` 未被用于本轮通过结论，失败结果不得被历史成功覆盖。

## 子资源与父完整闭合

A151只创建了 `jdy_a151_mig_304d667dc6a3` 一个数据库：invocationEvidence createdb=1/dropdb=1、共54Docker intent/completed、0pending/aborted。cleanup.databases.residue为空字符串；未创建/完成fresh库阶段，不能说“两库全部迁移成功”。

两自有迁移进程flyway-1(pid43865)、flyway-2(pid54204)的processStates均closed，processesClosed=true；processResidue/unprovenProcesses/forcedProcessKills/errors均空，redisKeys=[]。这里的PID是既成回执身份，本审未查询或操作进程。它们与父processOwnership/dockerLeaseClosure.complete=true共同支持已收束资源，不把primary failure误当清理失败。

父十项closure全部true，七个执行entry sharedStateInvariantError均null；inputPinsUnchanged/unchangedFrozenInputs=true（冻结1041来源）；actualWorkingTreeCleanVerified=true。strictCleanOptionEnabled=false是selected模式。parentPIDAbsent/canonicalLockAbsent=true，latest已正式归档。

suiteIdentity.cleanup.ok/closed/runtimeAccessCleaned=true、errorCount=0；retainedDisabled/reusableTombstone=true是既定禁用墓碑保留，不是运行访问未回收；forcedRedisSessionCount=8为已清理量。runtime-after于06:06:52.304611Z记录四HTTP200、原8容器/11卷/listeners/fingerprint保持。未据本批重写任何旧失败。

## 七项未执行，不计信用

- `scripts/a167-production-multi-model-chain-regression.mjs`
- `scripts/a168-production-plan-entry-ux-regression.mjs`
- `scripts/a188-production-line-remark-regression.mjs`
- `scripts/a197-kit-analysis-regression.mjs`
- `scripts/a216-selective-issue-task-quantity-regression.mjs`
- `scripts/a217-partial-completion-material-return-regression.mjs`
- `scripts/a218-task-net-material-demand-regression.mjs`

它们在默认fail-fast遇到A151后未运行，不能称FAIL，也不能当PASS。A151本轮仍FAIL；总信用只增加首六项至82/97，余15项继续保持待完成，不从本报告预支。

## 公开父证据 SHA256

| 文件（verification/a220/remaining-batch-05/） | SHA256 |
| --- | --- |
| `intent.json` | `8f2793254af16395648c01d1fa0a524eb7df9d9b0ee94322caeec8952b1aec78` |
| `terminal.json` | `1fb3a1c5d78604f32da1d3e5174e98dec84c0c934ea783f53a008e6813af452c` |
| `runner-completion.json` | `448a630c3ac57462a3bb37af5d487220df95e99fadd7abd7ee91ad3800fcd28a` |
| `parent-result.json` | `2285970bb26ef4e1463a2e4b84511b67da6a86ff38d4faac0b4ec940c24dd391` |
| `closure-review.json` | `bf6d044b1c3b6b0ac13e4e312b198cfcb6f3a6578813ca0ff8284b311eceeb04` |
| `runtime-after-safe.json` | `37242f002c1d66f023e5970dd4be41b4689597804bf9c8b6beadbd86a675c1ff` |

终态：批次业务/合同FAIL，但已完整安全收尾；首六项可按列明实证承接。A151版本白名单失败与七项未执行原样保留。本审不修源码、不安排重跑、不执行后续门禁。
