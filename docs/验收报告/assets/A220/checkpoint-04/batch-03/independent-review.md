# A220 plan05 / 03 采购批次只读增量证据审查

结论：PASS_WITH_EVIDENCE_LIMITS。父 run `a46a9f30d4df4dadb285360ade83e244` 的九个正式 entry 可按各自实际覆盖范围承接；未发现阻断按既有安全闭合继续 04 的证据。A162 页面证据仍欠加载完成和关键操作验收，必须保留为 A210 后续责任，不能据本批脚本 PASS 宣称 A210 页面可用性完成。

本审查只读既成安全证据、相关源码与本轮 PNG；未执行 API、SQL、门禁、浏览器或运行进程操作，未读取 private 恢复文件、凭据或原始私有日志，未修改仓库。唯一写入为此报告。闭合判断基于既成回执及源码匹配，不冒充本审查重新查询 DB。

## 父运行归属与安全闭合

- plan05 SHA256 `487e576c34d243355e2dcb19ff51322dbc4e9c9b78be707272696924377cbd2f`，冻结 HEAD `39f51af5e707ca5ddd238fe06ea7072a7fbe5b91`。命令为标准 `area:purchase` 九个 `--only`；未开启 continue-on-failure。
- 2026-10-06 05:26:04.327270Z 至 05:42:40.443925Z，996.116165 秒，wrapper exit 0。正式父结果 9/9，bad/skipped/unexecuted 均 0，九个 raw child status 与正式 status 均为 0 且一致。旧 latest 执行前不存在；新 latest 与归档 parent-result SHA 完全相同。
- 十项闭合：preflight、postflight、auxiliaryFixtures、processOwnership、dockerLeaseClosure、executionIntegrity、suiteLock、suiteIdentity、secretScan、perEntryOriginalState 均 true。各 entry sharedStateInvariantError 均 null；parent PID 消失，canonical 不存在。
- wrapper 与 closure 证明 172 脚本 + 868 shared source + docs12 共 1041 输入未变，工作树实际干净；本审查另逐一复核九个 entry 当前源码 SHA 与 plan 冻结值相符。`strictCleanOptionEnabled=false` 为 selected 模式选项，不能说成工作树不干净。
- runtime-after 回执中四个 HTTP 检查 200，原监听器/指纹、8 个容器和 11 个卷保持。suiteIdentity 的 forcedRedisSessionCount=5 是本轮收尾删除的会话计数，不是残留数量；原禁用 suite 身份 tombstone 不误计为未恢复。
- 本报告承接九个必要区域 entry，不运行 full，不改变原失败事实、不重算旧根因，也不等同 A220 主包或原 18 包验收完成。

| 批次文件（相对仓库） | SHA256 |
| --- | --- |
| `verification/a220/remaining-batch-03/intent.json` | `b0e4579c31489cfbfb6f8291b163cec17285f71218973461e36fc948cc08d527` |
| `verification/a220/remaining-batch-03/terminal.json` | `9b86842184b607cca991231da678d4ac14b32547dc06880e8c62956edb9e955e` |
| `verification/a220/remaining-batch-03/runner-completion.json` | `919c6635601afbe7dda07b2d2d142aa4160335e0beb11915d40450f2c64b332d` |
| `verification/a220/remaining-batch-03/parent-result.json` | `0e681897bdbdce5d27b206e0979eb0646aa8777cd7817881432aebd28eabca08` |
| `verification/a220/remaining-batch-03/closure-review.json` | `f09e043d79f7cbf4df2675474e9daabed9e9f0b88bb79233bde9570c62ddb4b0` |
| `verification/a220/remaining-batch-03/runtime-after-safe.json` | `50851f79d10de69e109afa2f05d43041e26155fa81a52dd5e0ac03031f3a7dec` |

## A162：本轮业务/权限成立，页面可用性仍欠证据

正式 entry 时间为 05:27:13.591Z–05:28:01.298Z。父 `stdoutTail` 为真实 4000 字符后缀（SHA256 `6d40551d9ced078fb24e9ef4d50ee2a17cd37cd00010846db66b78d1509afb9e`），开头截在 batch 值中，不能称完整子 JSON。当前源码最后以 `JSON.stringify(evidence, null, 2)` 输出；后缀实际保留 generatedAt=05:27:18.342Z、全部 staticGuards、deniedWrites、businessChain、browser 与 deniedRolePreconditions，六个独特文件名共同绑定 batch `20261006052714`。未制造或写入“重建原结果”。

可承接：三采购单据控制器权限注解静态核对；明确 FINANCE 无三项 read 权限前提下，三单据 draft/audit 均 403；真实 API 订单 `CGDD000138` → 入库 `CGRK000200` → 退货 `CGTH000010`，入库审核前/后 receivedQty 0/2，退货反审后 remainingQty=2，下游引用阻止入库反审 409，审/反审操作日志存在。图中会话为本 run 隔离 ADMIN、BLD-TEST/public；源码在输出前完成 browser/page/session 和 identity cleanup，任何 cleanup 错误均抛错，父 entry 与父闭合均成功。此处不追加子脚本未提供的逐表业务残留零断言。

固定 `verification/a162-purchase-publication-regression.json` 当前 batch 为 `20260716114551`，SHA256 `0cae380ed655a0b93706e2fa571e368f2fc0d01c3496715d1187b704b10ab30a`，为恢复后的旧产物，明确排除。此处缺少本轮独立完整 JSON；实证来自正式父后缀及六张本轮唯一 PNG。

六图已逐张视觉审查：分别显示采购订单、采购入库、采购退货列表入口，桌面 1440×900、窄屏 390×844；所有图底部仍为“正在加载列表…”，窄屏内容水平裁切。源码 `openDocumentList` 只等待 tab 和 list-keyword 可见便截图，并未等待 rows 或 loading 消失。因此仅证明真实登录后的列表入口和框架可见，不能证明列表加载完成、单据表单关键操作或窄屏完整可用。**A210 页面验收仍欠加载完成和关键操作证据**，后续按既有责任补齐；当前不改源码、不插入额外门禁。

| 本轮 PNG | SHA256 | UTC mtime（均在 entry 内） |
| --- | --- | --- |
| `verification/playwright/a162-narrow-purchase-in-form-20261006052714.png` | `e44c1093a74c71aa4ba04cf2eb54ada564ac956d91484ef9c606f3d70a320970` | 2026-10-06T05:27:37.546313+00:00 |
| `verification/playwright/a162-narrow-purchase-order-form-20261006052714.png` | `c3f5040788f35bae4759dd2d5ce18683892fe4cf721c8ef1e87eed603f684ce9` | 2026-10-06T05:27:36.730272+00:00 |
| `verification/playwright/a162-narrow-purchase-return-form-20261006052714.png` | `922c672050772b965c1bf0df2ab36b4a6984f88a2a072db8d7242477b80a942b` | 2026-10-06T05:27:38.338149+00:00 |
| `verification/playwright/a162-wide-purchase-in-form-20261006052714.png` | `ddf5ba7a46d583c455ede0e327da071a720bcd1f1e68cd1e1be13b68e0050010` | 2026-10-06T05:27:30.014575+00:00 |
| `verification/playwright/a162-wide-purchase-order-form-20261006052714.png` | `e60b8ce2dcf048709464169f25b310157a40114a1eb13d7b33e160242cbe16c4` | 2026-10-06T05:27:29.228956+00:00 |
| `verification/playwright/a162-wide-purchase-return-form-20261006052714.png` | `14fe39e95d535cbc5aba01c8bedbc13c2409f3117d7d0fb104a94ca4030c11ad` | 2026-10-06T05:27:30.841625+00:00 |

## A167：隔离迁移证据与收尾

独立本轮 `verification/a167-migration-isolation/a167-migration-a4065fda2842-result.json`，SHA256 `60073ae22a470042b6cd41e29aa49159554c9f2994226ae2bfc299c1cf3bdf34`，token `a4065fda2842`、generatedAt=05:28:03.210Z、mtime=05:33:41.300Z，均落于正式 entry 05:28:01.577Z–05:33:49.098Z。按当前最后 console 的 `{ok:true,resultPath,cleanup}` 投影加换行重建，420 bytes 与正式 stdoutTail **逐字相等**，不是借用固定旧结果。

结果 ok=true、failure=null；945 条成功断言记录含大量数据库/identifier 守卫，去重 message=144，不能称 945 个独立业务场景。隔离 upgrade/fresh 两数据库实际到当前 V131；upgrade、repeat、fresh 三次 Spring Boot/Flyway 执行各有 129 条 SQL/JDBC 历史且全部 success，末版本 131，processStopped=true。覆盖 staged 历史升级、受控异常拒绝、schema 拓扑/列形态/来源历史/重复迁移保持、全新建库，非仅迁移文件语法扫描。不能外推为任意真实原库全量数据已迁移。

两自有数据库 `jdy_a167_mig_a4065fda2842`、`jdy_a167_fresh_a4065fda2842` 的清理均 true；residue/errors/processResidue/forcedProcessKills 均空，Redis keys remaining=0，processesClosed=true。原 runtime 保持由父回执另证。

保留账面限制：本 entry invocationEvidence 439 intent/active、430 completed、9 pending、0 aborted。当前脚本恰有九次 expectPsqlFileFailure 场景且将预期非零退出捕获后继续；但本审查未读取私有逐条 ledger，因此不伪称已对九个 pending invocation id 逐一归因，也不把该计数写成 0。独立结果的三个迁移进程已停、两数据库已删、父 processOwnership/dockerLeaseClosure 均 complete，支持安全闭合继续；不能把 summary 的 pending 直接解释为九个活跃 DB 进程。

## A219：真实 34 断言与四张本轮图

本轮 run `A219-e2cc436857848a2e`；独立 `verification/a219/e2cc436857848a2e/result.json` SHA256 `53fbcd6cb58f5043fbfc40baea4a65812d4a626966da4d16f8d6e29d8e7c5e94`。startedAt=05:36:24.961Z，endedAt=05:42:10.796Z，子结果 elapsed=345.835 秒，位于父 entry 05:36:23.636Z–05:42:19.053Z。按当前 console 的 ok/assertion-count/screenshots/cleanup-summary/resultPath 投影逐字重建，与完整正式 stdoutTail 相等（UTF-8 579 bytes，SHA256 `c98442937bd66f4686d6cee2a53c0f1aaeee1d1213568e603ce94d3b66f1eac9`）。

ok/businessComplete/sourcePinsUnchanged/clientsClosed=true；unknownWrite/recoveryFailed=false。34 条断言确为独立 result 中实际完成的数组，覆盖同一自有采购+库存物料、两条不同原订单链：订单 100、入 100、退 10，原订单净 90/可补 10；真实入库选源只给原订单 10、补入后毛 110/净 100；已补时退货反审 409 且业务同态、精确失败审计；反审补入/退货撤销额度；历史待复核预览与取消零写、确认理由恢复 10、同 token/版本/理由幂等、库存应付不重过、记录与两级来源可见；延迟 preview 后关闭/换单不污染新单。

四图逐张查看；PNG 与对应 DOM 的实际 SHA 全部等于独立 result.artifacts 声明，token/capturedAt/mtime 均在本轮，均为 1920×1080。第一图可见原订单 100、净 90、可补 10；第二图可见“已自动恢复原单额度”及补入后反审受阻提示；第三图为真实历史复核预览/来源/当前可入 0/复核后 10；第四图为已复核记录/来源/恢复 10/复核人时间理由。未引用固定覆盖文件。

| 独立 artifact（目录 `verification/a219/e2cc436857848a2e/`） | PNG SHA256 | DOM SHA256 | capturedAt UTC |
| --- | --- | --- | --- |
| `returned-ten-original-order-source` | `80f384abcb6b694157cf73cbf15c6a22d9f767cc958f5840182681406da656e7` | `72b0f90d7f36c4104d466e108c17d1774e8e869332059a79ba7b5cfd34d4f66e` | 2026-10-06T05:38:02.704Z |
| `replenished-return-reverse-blocked` | `0d0ed4418759b89105610bca9e60eec3054b6d638537a5beeed8f43fb23d9101` | `694250c70cd05f0ec25276db6c1c9b6ff8ce7ea37eb03f1ed56d434572c3eb4a` | 2026-10-06T05:38:36.822Z |
| `legacy-pending-preview` | `61fdad799355b158996a7203fe5e08a9a2351a023084557431ca1ba69cab1217` | `80acd8f810958d99028550ac3d1ba8232b1d33c3c687cd622ab4fa775840da4b` | 2026-10-06T05:39:56.772Z |
| `legacy-reviewed-record` | `2ad04243eb083eba9e3510c5ec5f7204eecb3fafe35fdd8b6fb0a3a6356d9d74` | `d19454de122a76dee6b5efa6f3f68d2a0b2a6703663d19a4d7e0bed7e3d89b60` | 2026-10-06T05:40:27.363Z |

收尾：一个 main cleanup ok，documentLocksReleased=true/count=5，loggedOut/drained/businessRemoved/identitiesClosed/schemaRemoved=true，errors=[]；精确清理记录涉及 14 张业务/日志表。business-complete/final protectedChecks 均 equal=true。父 526 个 Docker invocation 全 completed，0 pending。保护与恢复是该自有 fixture/脚本边界，未宣称重跑所有原数据检查。

范围限制：历史 fixture 是锁内完整 CAS 的受控模拟（清空 replenishment_basis、恢复旧毛量缓存），不是本脚本做真实 V129→V130 历史迁移。过量入库、red/reverse、重复物料/多单、源单生命周期、并发、tenant/权限及实际历史迁移保留由其声明的后端 targeted integration 承接；本轮浏览器 34 条和四图不能替代那些证据。

## 其余六项实际范围

| 正式 entry | 本轮证据范围 | 清理与限制 |
| --- | --- | --- |
| A116 | 完整 stdout JSON；BOM/生产计划审核与下推，草稿不允许下推，默认车间，采购子件数量 10，重复下推/反审阻断 | componentCreated=false，复用已验证采购前置；子 stdout 无逐表业务清理断言。仅承接父 perEntryOriginalState/整体闭合，不写成新夹具已全删或 UI 已验收。 |
| A116b | 完整 stdout JSON；BOM 历史 v1/v2、默认车间、单个可编辑申请、供应商分组计划、草稿不占量/审核占量/反审释放、领料→产品入库八项 checks | 没有独立子 cleanup；按父闭合承接，未引用被恢复的固定结果。 |
| A129 | 完整 stdout JSON；申请到订单草稿占用 0→0、审核占用 4、可订 10→6；源码另验证零数量销售草稿可保存、审核 400 且保持草稿 | 正式 entry 12 次 psql 全 completed；子 stdout 无 cleanup，不宣称逐表零残留或截图证据。 |
| A170 | 15 项真实 API checks，多层任务/采购开关、嵌套 BOM 数量、默认供应商、分组计划/占量、仓库快照及失效/陈旧源/权限原子拒绝；85 请求 settled、0 rejected/pending、unknownWrite=false | 本轮独立 result 完整 console 投影逐字匹配。warehouse identity/loggedOut/fence CLOSED0/runtimeAccessCleaned 均 true；API-only 明确无浏览器图，父结果仍是必要验收依据。 |
| A172 | 本轮独立结果与正式 4000 字符尾部逐字匹配；并发超量、audit/reverse、强制 audit winner、多行串行化、草稿修改/取消；79 dispatched work 全 fulfilled | winner/fault barrier 的 allDispatchedSettled/fence CLOSED0/holderAbsent/actorClosed/cleanup.ok 均 true；fault 记录预期注入 A172_INJECTED_AFTER_AUDIT_WAIT_BEFORE_REVERSE，不能抹去或写作真实业务故障；无整体逐表清理数组。 |
| A176 | 完整 stdout JSON 中 42 条静态源码/迁移/前端合同断言 | 无 Docker；不是实际 API 并发、DB 迁移或真实页面操作；不扩写为端到端业务验收。 |

补充独立文件绑定：

- A170 `verification/a210-r10/400af8346c3e49708499685bc69829b4/result.json` SHA256 `dd06ef028ad2b385b3b579c01e7b07ca9d4bb0f2f9223ebdbdac690f922d4e34`，05:33:51.034Z–05:34:14.899Z 落入正式 entry；当前 console projection 与 stdoutTail 完全相等。路径的历史包名 a210-r10 不改变本轮父 run 归属。
- A172 `verification/a172/72bc048b3643739b/result.json` SHA256 `b524a0ca47a5933678ab2f7c9ffdb328f51411e4b0795aee6f82619411930930`，batch=1264859060，05:34:19.060Z–05:36:15.458Z 落入正式 entry；`JSON.stringify(result,null,2)+换行` 的末 4000 字符逐字匹配。报告引用该独立完整文件，不假称父 tail 本身是完整 JSON。

## 九个正式 entry 来源 SHA256

| 源码 | 当前 SHA256（已与 plan05 逐一相等） |
| --- | --- |
| `scripts/a116-production-plan-pushdown-regression.mjs` | `c3da87ae3883f7330a1eb78ea13e317db9c7077f27c5cd8c7015386024241f39` |
| `scripts/a116b-production-source-chain-regression.mjs` | `c04a7ad38fd21c4b02c4f1779e6d6c358010cb20d96c16c330e50638309b6bbd` |
| `scripts/a129-purchase-requisition-order-lifecycle-regression.mjs` | `cfdd3ccd4575fb6289e25e01caff034aa0056d5e4fe6d06ef6369f88f8760381` |
| `scripts/a162-purchase-publication-regression.mjs` | `e6b7dda42b3dbd9dfa9421260cb34cb054ba24400742b8a9b1b95bfe85ae8808` |
| `scripts/a167-production-plan-multi-line-migration-regression.mjs` | `0e4581cb08fa63913b598e33f0c925dba9adbfd08b39557243f3f143bec163f5` |
| `scripts/a170-multilevel-production-procurement-regression.mjs` | `a04d55ecc141fd0d9b905647099838663a426c81c9ccc15e511f50afef88ce99` |
| `scripts/a172-purchase-planning-concurrency-regression.mjs` | `f7e8d3f5eeb2b563c50016c06f9ab6182c83a4d8096aae07ad978bd0d0a59244` |
| `scripts/a176-purchase-plan-order-closure-regression.mjs` | `95ed09cc07f63ccdc64b7808a131eac7070a55c46c4d8de71c460934b3983e0e` |
| `scripts/a219-purchase-return-replenishment-regression.mjs` | `9533c681d68c0ed74f71ac227d644e9352f176952e2f15e1f7f2de010e0542de` |

审查终态：九项脚本 PASS 与父安全闭合可承接；A162 六图仍加载中及窄屏仅框架、独立完整 JSON 未留存，A167 的 ledger pending=9 口径，以及 A176 静态合同/A219 受控历史模拟边界均已保留。A210 页面加载完成与关键操作仍待其自身验收；本报告不授权当前插入额外门禁或改源码。
