# A220 plan09 A217 修后子业务证据独立审查

结论：本次 A217 子业务与四张关键页面证据审查 PASS；05d 结束后已补充正式父 entry 的 A217 status=0、时间与四图路径绑定。审查最初发生在 A218 仍运行期间，之后只窄读正式 parent-result/closure-review 补绑定；整批及 A218 的独立审查由另一代理负责。本报告不单独宣告 90/97 或主包验收，不改变任何旧失败记录。

## 审查边界与结果绑定

只读以下新公开结果、四张 PNG/对应 DOM 和必要的未改动 A217 断言代码；没有读 private/raw receipt/credentials，没有调用浏览器、API、DB、测试、进程或运行态检查，没有修改 repo 或 verification。

- 子结果：`verification/a217/eaaa09ac34fd037b/result.json`
- SHA256：`9eb2a21e0d512fbdc6aa8b5842ade714445adf75e94464d268dc0ef2cc736975`
- run：`A217-eaaa09ac34fd037b`
- 时间：`2026-10-06T07:26:08.373Z`—`2026-10-06T07:28:14.729Z`，126.356 秒。
- 结果：`ok=true`、`businessComplete=true`；12 条业务断言、4 张图；`unknownWrite=false`、`recoveryFailed=false`、`clientsClosed=true`；无 failure。
- `protectedChecks` 的 business-complete、final 两项均 equal=true；`sourcePinsUnchanged=true`。
- 对 child 所列 23 个 source pins 独立重算，均相符。A217 脚本 SHA256 为 `774318384eefd5038f0297fcf0ee5d121eb784c4821a18d5e0071c22f96f7ffb`。
- 23 pins 不包含 `DocumentSourceProjection.java`，因此不能称 child pins 独立绑定整个后端或修复类运行来源。另只读重算当前修复类 SHA256 为 `282d6e7e31908ec6369408c218d261c1ada4b56c95649939e02186459d55aaf3`，与先前审过的单字段修复一致；正式父级 closure 现记录 unchangedFrozenInputs=true；本报告没有重新逐项计算整批全局来源 pins，整批来源审查仍归 root/整批 reviewer。本次不重复根因及补丁审查。

## 新字段是否由真实响应证明

已证明本 run 的真实产品入库候选响应包含 `remainingProductQty=6`，同时 `completableQty=4`，二者没有混用。证据链是已绑定源码的强制断言通过，而非单测或仅截图推断：

- `scripts/a217-partial-completion-material-return-regression.mjs:859–874` 实际打开并查询 `/api/lists/product-in-task-source-selector`；`browserRead` 在真实页面 GET response 上检查 200 并解析 JSON（同文件 202–209）。
- 第 865–867 行要求 total=1、rows=1、候选单号匹配，并对实际 candidate 的 `taskQty=10`、`issuedSets=8`、`completedQty=4`、`completableQty=4`、`remainingProductQty=6` 分别执行严格数值断言。
- 之后才检查页面 10/8/4/4、截图、读取任务详情 `productInfo.remainingQty=6`，并登记第 10 条断言；本次结果完整通过该链。旧缺字段产生的 NaN!==6 在本场景已有实际修复证明。

本审查没有另读敏感 raw response；结论依据本次公开结果、未改动且当前相符的脚本强制断言、页面与 DOM 的交叉证据。第三张 PNG 本身不能证明 remainingProductQty=6，也不能单独显示所有右侧数量列。

## 业务守恒、关闭及反审核

本次 owned 数据：任务 SCRW000001、领料 SOUT000001、完工 SCRK000001、退料 SCTL000001；均与本 run 结果和画面一致。实际流程为原料开账 100 → 领料 10 → 完工 4 → 退料 2 审核 → 正式关闭任务 → 拒绝退料反审核 → 反关闭 → 退料反审核成功。

- 初始部分完工退料候选显示任务 10、完工 4、净领料 10、最低保留 4、可退 6。6.0001 的真实 UI 保存请求被 409 拒绝，保留输入与来源；精确失败审计记录之外的业务行不变。
- 退料 2 保存为 DRAFT 时不记账；九个只读依据字段不进入提交 payload，原材料、仓库、来源 UUID 和价格快照保持。关闭/重开草稿后数量 2、依据 6 保持。
- 审核退料后：原料 92、净领料 8、完工 4、成品 4、当前可退 4；重开已审核退料依据为 4，读取不改变业务数据。
- 正式关闭任务后来源列表为空；真实 UI 反审核返回 409，显示应先反关闭/解冻的业务理由，退料仍已审核且业务行不变。精确失败审计与拒绝请求相符。
- 反关闭后，真实 UI 反审核 200 成功，原料回 90、净领料回 10、完工与成品仍为 4、来源恢复可退 6；退料回 DRAFT。

四条实际过账 trace 均为 EXACT：领料 AUDIT −10→90、完工 AUDIT +4→4、退料 AUDIT +2→92、退料 REVERSE −2→90。REVERSE 与相同退料 bill/line 绑定，`reversalOf` 精确指向本次退料 AUDIT txn `968953da-4cb3-4a22-918a-280ef2826753`。原料守恒为 `100−10+2−2=90`，成品为 `0+4=4`，净领料为 `10−2+2=10`。最终结果还要求 5 条库存流水、2 条拒绝审计、4 张图、1 任务/1 完工/1 退料及退料 DRAFT。

对应源码：关闭/反关闭及反审在 875–898 行；最终完整性和数量断言在 909–922 行；finally 清理和最终结果条件在 924–940 行。两条拒绝请求分别为 draft 409 和 SCTL000001/reverse 409，各有明确审计 ID、审计 SHA 与 unchangedBusinessSHA；没有把拒绝当作成功写入。

## 四张可见证据

所有 PNG 均已逐张查看，1920×1080；四个 DOM 和 PNG 的实读 SHA 与 result 记录相符，捕获时间均落在子运行期间，页面使用本 run 的业务单据和产品。目录均为 `verification/a217/eaaa09ac34fd037b/`。

| PNG / 对应 DOM | 捕获时间 UTC | 可见结论 |
|---|---|---|
| `partial-completion-return-source.png` / `partial-completion-return-source-dom.txt` | 07:26:55.270 | 已加载“选择可退领料行”，真实来源行和任务10/完工4/净领料10/最低保留4/可退6可见；底部是行数，没有可退数量求和。更右侧字段有水平裁切，核心依据可见。 |
| `return-two-audited-basis.png` / `return-two-audited-basis-dom.txt` | 07:27:03.542 | 已审核退料的完整依据弹窗：来源领料10、已退2、来源剩余8、净领料8、最低保留4、任务及本行当前可退4，并显示共享额度提示。 |
| `remaining-completable-four.png` / `remaining-completable-four-dom.txt` | 07:27:05.527 | 已加载真实可完工任务；底部清楚显示可完工合计4。本截图右侧列被横向裁切，完整10/8/4/4来自同图 DOM 与页面断言，剩余量6来自上文实际响应断言，不能夸大 PNG 单独证明范围。 |
| `closed-task-return-reverse-blocked.png` / `closed-task-return-reverse-blocked-dom.txt` | 07:27:11.533 | 已审核退料仍保留数量2/当前可退4，明确显示“来源生产任务未审核、已关闭或冻结，请先反关闭或解冻后操作”；结合真实409与业务守恒断言证明关闭时拒绝反审。后续反关闭成功反审由脚本、结果及 trace 证明，不冒称此图显示成功反审。 |

SHA256（PNG / DOM）：

1. `71e81eaf8efa36d23b283ef2bb9d68dcfbe90730e7b6a61d8ff8341ac16e1586` / `f3d802bb83f64d3e5c9d7493d0e4eb053d0b3f881986d2e3869b2075089d0b45`
2. `2b093141423a3d8196f2390c559c5ac2a25dab87cf177a84e4a1e326e5d0662e` / `74e03ceee79a5065d29c3165c5bf905dc60482acc200f20d0d66d9cb9f3ee748`
3. `76d9891ee5c2314e93045a1fb631378ddb426315a2a8dde2cf17a101993e0388` / `8de265aa1f2eb11c08ea7b48fa412f9a792b08edf42292882650e2da0691cd70`
4. `ceddfec7fe1e3b0f2ca886810040d24174c57ae29fb79da337e768a85331d924` / `80040d917e95bf92b6bd58539dfc65450aba61d269f60ccb0d1f26f39be09ba8`

## 精确清理与保留边界

公开子结果的唯一主 cleanup 为 ok=true：documentLocksReleased=true/count=1、loggedOut=true、drained=true、businessRemoved=true、identitiesClosed=true、schemaRemoved=true、errors=[]。20 类 `exactRows` 的 ID 数量与 businessFacts 的 exactTableCounts 逐类一致，共 41 行；其中库存流水5、余额2、开账1、任务/领料/完工/退料及明细各1、产品2、编号4、业务操作日志17。最终业务快照 SHA 为 `af7803d5a0bc055a04c727abaec085a027a8e73c6e141bf895790ba2d88b3904`。

fixture controller 的 attempted、ownershipVerified、clientsClosed、requestsDrained、identitiesClosed、removed、ownershipRecheckPassed、otherAccountsUnchanged、sharedAdminUnchanged、ok 均为 true；registeredActors/drained/closed 均为2，lifecycleTransitions=2，numberedDocuments=0；controller accountId 与 businessFacts accountSetId 相符。此处是已绑定子结果和断言的精确清理证据，未另查数据库，也不能替代父进程的锁、进程、环境及十项收尾验收。

本 child 明确保留既有依赖：后端针对性集成证据负责 rounding、repeated-source、red-completion、tenant、lock-wait 矩阵；本脚本仅负责部分完工退料 UI、精确库存/来源守恒、拒绝写入和关闭/反关闭流程。本审查不扩充其矩阵覆盖，也不以四图替代这些直接合同。

无新增 A217 子业务阻断。正式父 A217 entry 已补绑定，root 可结合另一代理的整批独立审查接纳；本报告不独立完成整批接纳、不更新覆盖总数、不消除历史 FAIL。


## 05d 结束后的正式父子绑定补充

仅补核新落盘父结果及 closure 的相关安全字段，没有重审 A218 或运行任何探针。

- 正式父：`verification/a220/remaining-v9-batch-05d/parent-result.json`，SHA256 `941e6ee6e591611253278f780cf891937ffb45290255131d9e8d956a1fbee507`。
- closure：`verification/a220/remaining-v9-batch-05d/closure-review.json`，SHA256 `4beda2ae36d11490375283e82df8611590ef267187bae7f47bb314358b1ff878`，其中 parentResultSHA 与上述实算相等。
- 正式 runId 为 `28639dd92a1a4ba98b1a7c9031090380`；父区间 `2026-10-06T07:25:15.893Z`—`2026-10-06T07:31:38.138Z`。
- A217 正式 entry 指定正确脚本，ok=true/status=0，`2026-10-06T07:26:06.491Z`—`2026-10-06T07:28:18.994Z`，132503ms；完整包含上述 child 起止区间和四张图捕获时间，sharedStateInvariantError=null。
- A217 stdoutTail 是完整 JSON，ok=true/assertions=12/main cleanup ok=true/errors=[]，screenshots 精确列出本报告四个 `verification/a217/eaaa09ac34fd037b/` 新文件；resultPath 指向固定别名 `verification/a217-partial-completion-material-return-regression.json`。本报告没有把固定别名本身当作唯一新 child 证明，而是以父 entry 四个唯一图路径、时间与本次唯一 child 内容/SHA 联合绑定。
- stdoutTail 为 580 字符，SHA256 `4b7ccd6856b6b256bd5aedf277fddd4cb5e798e259bfa992115ea8ffb1cba8a6`；stderrTail 为空。未读取或复制 raw logs。
- invocationEvidence runId/script 匹配，available/sealed=true、partial=false，SHA256 `7fbc336feb05731097fa712f85665f32a2243b60fdb97615d1bc21ceb67a6516`；仅核公开计数：Docker intent/active/completed=183，aborted/pending=0，psql=161、redis-cli=22、pg_dump/createdb/dropdb=0；spawn intent/spawned=1，failed/pending=0。
- closure 绑定 plan09 SHA `08ad39a85eb829b78e2ac88cbb855246bd08a4dd7e5727f0c3e3bc820b74c8d2`、baseHead `9fd582a411c618a91116fc683b90a16032628600`；wrapperExitCode=0、elapsedSeconds=384.842879，A217 raw/formal status 均为0且匹配。
- closure 公开记录 2/2 PASS、无 failed/unexecuted、十项 closureChecks 均 true，safeToContinue/allPassed/unchangedFrozenInputs/parentPIDAbsent/canonicalLockAbsent/actualWorkingTreeCleanVerified 均 true。`strictCleanOptionEnabled=false` 如实保留，不将其改述为 strict-clean 已启用。这里只记录正式回执并核 SHA/身份；整批、A218 与运行态独立验收由另一 reviewer 负责，未新设门禁。
