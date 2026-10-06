# A220 plan09 批 07 独立结果审查

结论：**PASS，新增阻断 0；A38、A39 本次标准入口各可承接 1 项，共 2 项。** 父级十项闭合成立，可按获审次序继续。范围限于本批实际脚本合同；不将 A39 描述为自带业务零残留回执，不把已恢复的历史固定 PDF/JSON 归档成新 run，不宣告新 PDF 页面渲染已验收。本报告不验收 08、最终 full 或 A220 主包。

`A220_PLAN09_07_REVIEW_PASS_CREDIT_2`

只读公开父/完成/终态/闭合/runtime-safe、两个完整 stdoutTail、两入口及必要直接 helper、现有固定 PDF 的少量标识字节、五张本次 PNG。仅写本 `/tmp` 文件；没有读取 private 凭据/原日志，没有执行测试、suite、API、DB、服务、浏览器、新截图或 PDF 重渲染，没有修改 repo/verification。使用 PDF 技能的内容/视觉区分原则；依任务限制只看现有图，不制造新渲染证据。

## 父级来源、身份、时间与闭合

- HEAD：`9fd582a411c618a91116fc683b90a16032628600`；plan09/frozen-plan 实读 SHA 同为 `08ad39a85eb829b78e2ac88cbb855246bd08a4dd7e5727f0c3e3bc820b74c8d2`。
- 执行 wrapper 实读 SHA `a4ed106d7d16d8c74ee2a390e93a5246395af2726a61519c77b2d15340dbeb83`，等于获审 v9 与 intent 所钉值。
- 命令、plan09 第 07 批 argv、intent 与父 selection 一致：标准 `area:print`，only A38 后 only A39，`continueOnFailure=false`；父 resultTier=`area:print-selected-2-54f8213dec66e77f`。
- 正式父 runId：`2bad601fb45543e9a53baeffbba35cc2`，ok=true，total/expectedTotal=2，badCount/scriptBadCount/skipped=0。两 entry ok=true/status=0、stderrTail 为空、sharedStateInvariantError=null。
- wrapper 时间 `2026-10-06T07:37:08.984754+00:00`—`07:38:48.057008+00:00`；原 exitCode=0、parentPid=920、processMetadataComplete=true，elapsedSeconds=`99.071718`。父区间 `07:37:10.341Z`—`07:38:47.151Z` 在 wrapper 内。
- intent 所有字段与 terminal 对应字段相等；terminal 所有字段与 completion 对应字段相等。latestBefore 不存在；latestAfter 的路径/runId/SHA 与新正式 parent 一致，其 SHA 也等于 closure.parentResultSHA。diagnosticEvents=2、invalidEvents=0；两项 diagnostic raw/formal status 均 0、matchesFormalStatus=true、outputReason=null。未读 private diagnostic 原文。

目录 `verification/a220/remaining-v9-batch-07/` 实读 SHA256：

| 文件 | SHA256 |
|---|---|
| parent-result.json | `c811f598025514e5a5b7e887ded7b5844f584dc293507a9400df0c1f32a9fa7b` |
| closure-review.json | `f618b9f4ef0966b7918cfe874dd06c26970aa95cc2ffcc7995bb24036ffbb12d` |
| runner-completion.json | `4899a2d38518e0c8d5beafbc323c736e31d1889e77b337aa1db3498d116fe16c` |
| intent.json | `3ce0f8eea9d921fbd8b5be99a5774a9c96d6bf83350d97c7701a53fef2e1b63b` |
| terminal.json | `72e498358ca34000f634ed440abff84932b356afdadf85f1efef1a04b01473d7` |
| runtime-before-safe.json | `8a10168ddb65182a4056e8dd7cab73db193cba44cb64285b4053fcddc43208a6` |
| runtime-after-safe.json | `830407798b5239fde5142a9d65adeaf64a8055434a5cf53464c5ec7e92fb2cb8` |

从实际 parent 按获审 close-v9 的字段重算 preflight、postflight、auxiliaryFixtures、processOwnership、dockerLeaseClosure、executionIntegrity、suiteLock、suiteIdentity、secretScan、perEntryOriginalState，十项均 true 且与 closureChecks 相等。包括 suite releasePrepared/releaseCommitted=true，suite identity cleanup ok/runtimeAccessCleaned/closed=true，secretScan ok/residueFree=true；closure safeToContinue/allPassed、unchangedFrozenInputs、parentPIDAbsent、canonicalLockAbsent、actualWorkingTreeCleanVerified 均 true。completion inputPinsUnchanged=true、canonicalPresent=false。strictClean=false 是 selected 的真实选项，不改写为已启用 strict-clean。

runtime before=`07:37:08.984149+00:00`、after=`07:38:48.992736+00:00`；均记录原 8 容器/11 卷不变、已注册应用监听者不变、应用指纹已验证、四个 HTTP 200，绑定既有 transition SHA `8da16bf7b48fd794798a67a533840a5f863754605319e5cffca26c76647c707a`。父 expected/direct/frontend fingerprint 同为 `2df54ed2362a9aa488a387476ffd1ef7f5e91dd2ad212986c4807b6293c5e887`。execution rootDigest=`f518b0bb32f0df5f13b03e06d0f16bb90e3b97271ae5eeec06a38294d80cf3be`。本审查核已有回执，不另探运行态。

已对两入口、regression-auth、sales-delivery-notice-flow、run-regression-tier 当前源字节与 plan pins 作窄比对，均相等。两入口 SHA 分别为 A38 `c14b1d92ef2815b0d80229136bf893dc8de29bdee0ce3524a7ec00e654c1268f`、A39 `5b2266c7784ad6ac3de3c5a99990a0f3116b03ff68f1df166200379614224f46`；没有重复完整来源/敏感扫描。

## A38：本次完整结果及精确清理

正式 entry `07:38:02.363Z`—`07:38:14.794Z`，12431ms。stdoutTail 是完整 JSON，按原字段重序列化并加结尾换行与原文逐字相等（2800 字符），SHA `4aff71f8fd868b68348294bc84150f16da140a8b6e3e2263f15ce2826c220814`。

- child runId=`9446e949-6620-480c-87b2-52364c327dfd`，runToken=`9446E9496620`，fixtureKey=`A38-9446E9496620`；generatedAt=`07:38:04.355Z` 在 entry 内。
- 本次单据 `XSDD000702`、响应 header ID 与两阶段快照 header/line 身份相同；三行的零单价/零数量边界由脚本实际建草稿后生成 PDF。response totalAmount=67.8；PDF `hasTotalAmount` 真实检查的是字符串 `60.00`，不可把该布尔解释成对 67.80 PDF 总额的独立断言。
- 脚本真实 GET print.pdf 后检验成功响应、application/pdf、`%PDF-1.4`、Catalog、STSong-Light 声明、本次单号、前两行 marker 备注、`60.00` 和非空尺寸；本次记录 pdfSize=4631、各 checks=true。该合同是字节/内容标识检查，不是字体已正确渲染或版面布局验收。
- ok=true、failure=null；fault requested=null、reached/injected=false。cleanup attempted/browserClosed=true，browserLogoutStatus/apiLogoutStatus=200，deleted 精确为 lines=3、locks=1、headers=1，errors=[]。
- residue 十类全 0：lines、locks、headers、outboxEvents、operationLogs、salesOutLines、salesOutHeaders、deliveryNoticeLines、inventoryTransactions、salesOrderSourceLines。只能将此结论归到 A38 本次 response-owned 夹具及其精确检查范围。
- invocationEvidence 正确绑定父 run/入口，available/sealed=true、partial=false，8627 bytes、SHA `9c0a0993f0465a629fcaff6f16a4f1eee373060606c004fbbde6277c00f82711`；公开 Docker intent/completed=7、pending/aborted=0，spawn=1、failed/pending=0。

## A39：按实际结果合同判定

正式 entry `07:38:15.095Z`—`07:38:25.601Z`，10506ms。stdoutTail 是完整 JSON，按原字段重序列化加结尾换行逐字相等（2790 字符），SHA `3609c8d69f37d9d0450b0bd98610f772c29ba75e5762d8691f3d051bcc1dd65b`。本次 batch=`20261006073817`、generatedAt=`07:38:24.347Z`，时间均在 entry 内。

实际结果只有 batch/generatedAt/expectedTotal/pdfChecks/frontendChecks，**没有顶层 ok、cleanup 或 residue 字段**。脚本所有 API/PDF/UI assert 均为失败即 throw；四份 PDF 检查及四次 UI 检查完成、browser finally close 后才写结果并输出。因此正式父 status=0/ok=true，结合本次完整结果与已绑定源码，支持其既有入口合同 PASS，不能用不存在的字段作判断。

四类本次单据依次为销售订单 `XSDD000703`、采购订单 `CGDD000158`、销售出库单 `XSCKD000336`、采购入库单 `CGRK000202`。每类 pdfChecks 检查 application/pdf、PDF1.4、Catalog、STSong-Light、文档标题、真实新单号、三行备注和 `124.30` 标识；新响应尺寸分别 4467/4471/4607/4487。每类 frontendChecks 的 rowCount=3、total=`124.30`，billNo 与对应 pdfChecks 相等。源码先检查真实详情行数和 total，再点击打印并等待“PDF 打印文件已生成”，而非仅凭截图推断内容。

源码会建立库存调整、审核销售/采购订单、按发货通知来源创建销售出库并审核、创建采购入库并审核；其 finally 关闭浏览器，但没有业务夹具删除/逐表残留断言。**不得称 A39 业务零残留、不得把 A38 cleanup 套用给 A39，也不得把父 session/process/lock 等十项安全闭合改述成 A39 业务表全恢复。** 这是既有脚本及本次证据的准确限制，不在当前 review 扩修脚本或补跑清理。父共享状态检查无异常及十项闭合仍按其真实范围成立。

invocationEvidence 绑定父 run/正确入口，available/sealed=true、partial=false，1616 bytes、SHA `bac82782544b2ac6dd901d9099a9bdd0d7b8f1e570c26adee58dc5d87bdc392d`；Docker intent=0，spawn=1、failed/pending=0。不能由 Docker=0 推断没有通过应用 API 写入业务数据。

## 新截图与 PDF/HTML 保全边界

五张现有 PNG 均已实际查看，全部 1366×768、mtime 落在对应 entry 内，路径 token/batch 与新 stdout 一致。它们是业务单据页与生成提示，不是 PDF 文档页面。右侧宽表有横向裁切；截图不能单独证明完整金额/全部备注或 PDF 页版面。截图依本次新身份可列为归档候选：

| `verification/playwright/` 下文件 | 实读 SHA256 | 本图实际可见范围 |
|---|---|---|
| a38-sales-order-pdf-print-9446E9496620.png | `bdd7ce5b8edcbf734e6e16fadc98058c811fee70e968eb7ac26f3ddb58013c73` | 草稿 XSDD000702、marker/部门绑定 9446E9496620、三行商品和 PDF 已生成提示；右侧数量/金额列裁切。 |
| a39-sales-order-pdf-print-20261006073817.png | `96dbc75d98cf4e5930eecc6d7025cef877d69ea7394f16209d4e335883428eb0` | XSDD000703、已审核/自动关闭、三行及 PDF 已生成提示；完整总额依 UI 断言，非图上可读。 |
| a39-purchase-order-pdf-print-20261006073817.png | `671488106c3cb119adfb39faf8854284801b5ecf9c815742edfe3980649828e3` | CGDD000158、已审核、三行数量 1/2/3 与合计 6、PDF 已生成提示；金额区域未完整呈现。 |
| a39-sales-out-pdf-print-20261006073817.png | `061a34c88985982b978f9d128aabe91267d296ff1dcd63fc041e99544e91e009` | XSCKD000336、已审核、三行及来源订单列/生成提示；来源号右侧裁切，不借图补全整条来源数据。 |
| a39-purchase-in-pdf-print-20261006073817.png | `63d1abfc7f0e25d1516d8d497f4e545f376b4979e432572cac3762be376117b3` | CGRK000202、已审核、三行数量 1/2/3、单价 10/5/30、含税单价 11.30/5.65/33.90 及生成提示；未显示完整金额总计。 |

五份固定 PDF 当前文件都不是本次新 PDF。实读字节均不含对应新单号的 UTF16BE 标识，包含明确旧单号，且尺寸比本次报告各少 44 bytes；mtime 位于父收尾约 07:38:42，与现有 artifact baseline 恢复流程一致。已据此排除，未把旧 PDF 渲染成“新证据”：

| 固定 PDF | 当前 / 本次报告 bytes | 当前旧单号 | 当前文件 SHA（仅用于明确排除） |
|---|---:|---|---|
| verification/a38-sales-order-print.pdf | 4587 / 4631 | XSDD010745（旧 marker A38-98D93A352AA6） | `55314c35c3c1893bee2a965f4b0a5e935b49dcf00a860be024d9966335dbdc6f` |
| verification/a39-sales-order-print.pdf | 4423 / 4467 | XSDD010746 | `99572622560e26622ba4834bd04046e27ac310aa3296a451ea26beb82f183ba5` |
| verification/a39-purchase-order-print.pdf | 4427 / 4471 | CGDD001041 | `0568e7808b49d96f4903e0be91289a4e12cd25a79553431c977cc456556095ea` |
| verification/a39-sales-out-print.pdf | 4563 / 4607 | XSCKD004863 | `7d4341929bf77d1411b2579166cb4f0d0a06989632f17ab64d38e2aa85188e2d` |
| verification/a39-purchase-in-print.pdf | 4443 / 4487 | CGRK002342 | `a53572e9d21eb88522f768faa87be92763a58c6d48bd0d3cb1c951ad7e4938fa` |

固定 `verification/a38-document-pdf-output-regression.json` 仍为 2026-07-16 的 run `98d93a35-2aa6-479a-b5a8-0c02aa1ef95a`（SHA `9a425ebad1ff634c1a43a9d00d9ab0b9f9e19212b312001a57155aa210e0c531`）；固定 A39 JSON 仍为旧 batch `20260716113615`（SHA `19a89f0796507d1a86fd6ca63034887906a643a0c9a86dc9ea10ad0305c7d89b`）。本次新完整子结果以正式父两个完整 stdoutTail 为准，归档时可由 root 原样派生并保留 parent SHA/entry 身份；不要复制旧固定 JSON 冒充新独立结果。

两入口不输出 HTML/DOM 文件，本次结果也未引用 HTML；固定前缀 HTML 候选不存在。不能要求或暗示本 run 已有 HTML 取证。现有证据支持新响应的内容断言及当前 UI 打印入口通过，**不支持新 PDF 文件可复查的二进制归档、独立页面渲染或多页布局验收**。此边界不改变已获审标准入口的既有验收合同，不触发自动重跑、新截图或恢复。
