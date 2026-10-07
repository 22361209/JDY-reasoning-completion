# A220-R19 实际 A210 业务与变化状态视觉独立复核

A220_R19_ACTUAL_BUSINESS_VISUAL_ACCEPTED

结论：本次 repaired A210 标准 selected 1/1 及其约定业务、变化状态图和自有收尾证明接受，0阻断。没有将单项结果升级为原 A210 主包/A220 全部验收，没有改写 R18 或四次 full 的 FAIL；余10尚未由本证据证明。

本次仅只读公开安全结果、直接受测源码、既有root观察及本轮PNG；实际逐张 view 13张变化图，承接 root 已逐张查看且哈希相符的另4张。未执行任何门禁、DB/API、浏览器控制、运行态、Git或仓库写入，未读私有凭据/原日志。

## 原父子、来源与终态绑定

- execution HEAD：`0caea1c5b0d50de6985d53f091551d9c02c1b5c4`。
- 父 run：`5460e8b3215c4f32b6bd0db0168ad943`；selected 恰1项 `scripts/a210-material-capability-regression.mjs`，continueOnFailure=false，resultTier=`full-only-a210-material-capability-regression`，newStandardFull=false、累计full仍4。
- wrapper 开始 `2026-10-07T13:08:26.657265Z`，terminal `13:11:13.090437Z`、exit0、166.432921秒；formal 父 `13:08:28.613Z–13:11:11.871Z`。
- 正式 entry `13:09:28.025Z–13:10:49.187Z`、status0、81162ms、stderr空、sharedStateInvariantError=null；invocation sealed=true/partial=false/available=true，精确父run/script相符，Docker55 intent/active/completed、pending0（psql41、redis-cli14），spawn1/pending0。不是把摘要pending等同未核实的其他进程事实。
- 唯一 child：`verification/a210/A210-0405d91619853732/result.json`，run=`A210-0405d91619853732`，`13:09:29.956Z–13:10:46.537Z` 完整落在entry内；与 selected-01/child-result.json 逐字相等。其完整compact JSON加换行的末4000字符逐字等于本父stdoutTail；tail SHA `ee6640ed5f573a8fb384b8cb33ed23f8f0fc2dab8d1a6ded0daf5250173a3c96`。没有借固定canonical旧结果。
- plan 的1050 source pins 中 A210 pin、当前源码及前次独立源码审查共同为 `55f9a0905222245359fa3e2fef860387e3eeebc3203d9c59c9122b3a08d1e176`。直接候选/共享DocumentForm/EntryTable/通用与销售出库粘贴/盘点源码当前hash均与本plan相符；本轮父 executionIntegrity.complete、strictClean，wrapper inputPinsUnchanged、closure sourcePinsUnchanged均true。

## 12表单真实粘贴及响应证据

从完整 native 独立核了17个动作、160条实际响应摘要：所有顺序/页号/pageSize100/HTTP200/bodyComplete/body hash、mandatory用途条件、页行数和页内ID唯一相符。阈内每轮scan分页顺序、total一致、跨页ID集合及总数均吻合。没有请求凭空补成仓库事件，没有用原失败547截图作为本次响应证明。

| 表单 | 实际模式 | 物料全域 total / 页数（每次scan） | 本次响应数 |
| --- | --- | --- | --- |
| 销售报价 | lowercase-success | 326 / 4 | 20 |
| 销售订单 | lowercase-success | 326 / 4 | 20 |
| 销售出库 | lowercase-success | 291 / 3 | 18 |
| 发货通知 | lowercase-success | 291 / 3 | 18 |
| 采购订单 | lowercase-success | 246 / 3 | 18 |
| 采购入库 | lowercase-success | 211 / 3 | 18 |
| 其他入库 | 拒绝小写，随后canonical成功 | 547 / 拒绝首100条 | 3 + 3 |
| 其他出库 | 同上 | 547 / 拒绝首100条 | 3 + 3 |
| 调拨 | 同上 | 547 / 拒绝首100条 | 3 + 3 |
| 盘点 | 同上 | 547 / 拒绝首100条 | 3 + 3 |
| 生产领料 | 同上 | 547 / 拒绝首100条 | 3 + 3 |
| 产品入库 | lowercase-success | 226 / 3 | 18 |

7种成功模式每轮物料scan总页完整；相应仓库casefold实际total9/1页。物料 mandatory 包括启用/已审核及当前 selection 的能力；仓库只有启用/已审核。冻结脚本343–387实际对 Request 校了 origin、GET、无body、固定且唯一query、空keyword/code升序，以及scan无额外缩窄，然后完成response.finished/body后才产生摘要；本次投影无未完成body。完整原HTTP URL/body未作为公共原文保存，故本复核是“受测精确断言 + 本轮原生摘要/哈希 + 正式entry绑定”，不冒称独立抓包或重新解析完整外部候选payload。

5种拒绝实际均为物料：先当前小写code exact=0、name exact=0，再 mandatory-only casefold total547/page1/100行；仓库尚未请求。每个UI/组件错误全文都为该实际total的既有500提示；completeRowsUnchanged/noSuccessReceipt=true。before与after的componentUid、count=1、formSame/linesSame/rowIdentitiesSame和完整行hash逐项相同：

| 表单 | before = after 完整行 SHA-256 |
| --- | --- |
| 其他入库、其他出库、生产领料 | 2ebe7f6a2bb3c0bd66edfbd131068b8807a5745aa350a1d82b523b525b71f898 |
| 调拨 | b97f895e8beee624450f845216506c2104e0caba34671212e42d795fbba34e4a |
| 盘点 | 87b470455e367b1acf5e514a4333e2ba33f7d3a9d9591c205bf74ac1e3504873 |

这里的“完整行”来自受测脚本实际 Vue props/form/lines 同一引用、全部own-field带类型编码及比较；公开native保留hash/identity结果，不保留全部原行编码，本复核未重建或伪称另有完整原行快照。

随后每个canonical动作实际3个请求（产品420、仓库、产品419），均code exact、total1、完整回执。全部12表单最终真实模型精确相同的两个product身份：420=`d2891277-d9ce-4eb6-aa3e-8bafae9cfc88`，419=`8e5e221a-cea2-4120-936e-ae17767d516a`，均与本run所有权清单相符；原编码、同一自有warehouse code、qty=[2,3]、unitPrice=[10,11]、count2及可见/组件“已粘贴2行分录”均成立。成功后rowIdentitiesSame=false是正常替换分录事实，未要求把新行伪装成原对象。盘点成功hash不同于其它表单，保留其额外账面字段，未剪裁以求一致。

## 其余原断言、业务范围与收尾

- 8组API的本run限定420夹具候选，按当前源种类规则重新核原生全部codes/页集合：all350、sale175、purchase175、inventory245、produce175、sale-inventory140、purchase-inventory140、produce-inventory140，均一致。它们是fixture前缀域；不能混同上表用于casefold的整个有效域326/547等。
- 12表单原full selector完整集合与API对应集合一致，late420跨前300选择及late419精确选择保持；每表单原能力/未审核/禁用3项及missing均total0、无候选。本轮没有因阈值修复跳过这些负例。
- 其它5 browser case齐全：BOM母件produce175、子件inventory245、生产计划produce175的分页/late选择和不适用负例；名称字典350/24及late唯一/未审核拒绝；同名车间按唯一编码选择、重新打开、无先blur的小写直接保存和canonical重校、同名total2拒绝且原身份保持。未因此补认A210旧生产计划其它验收责任。
- 2项HTTP为销售/采购能力守卫：无能力draft POST400且原头行快照不变；合法物料draft201；随后撤销当前能力，audit400且草稿头行不变，finally恢复本fixture能力。不是成功审核/过账，也不是12表单均保存审核运行。
- child cleanup complete/browserClosed/pendingResponsesSettled/clientClosed/requestsDrained/identityClosed均true，fence=CLOSED/activeCount0，自有businessRowsRemaining0。受测cleanup按确切UUID与编码归属核对，事务清理12类表内的自有商品/名称/仓库/客商/部门/销售采购头行/BOM头行，并读回自有范围0。父十项全true、parentPIDAbsent/canonicalLockAbsent、strictClean及来源保持有正式公开回执支持。仅此自有夹具和父框架收尾，不声称全库历史零残留或全部外部原行逐行相等。

## 视觉结论及适用限制

独立逐张查看13张：销售报价/销售订单/销售出库/发货通知/采购订单/采购入库6张paste-complete；其他出库/调拨/生产领料各拒绝+成功6张；盘点成功1张。另4张承接 `/tmp/a220-r19-root-key-visual-observations.json` 的本轮实际view记录：其他入库拒绝/成功、盘点拒绝、产品入库成功。该观察SHA为 `b59c4e3faf38325a79ff12f08da4850bbb74e0d9f05b346770f898de8f85dc91`，4张原PNG hash与closure逐项一致。root观察中“父终态尚待确认”是其当时时点，现由上述正式父子/terminal/closure绑定补足。

实际看到的变化状态：拒绝页清楚显示547>500全文、原规格419单行/数量0与已打开仓库菜单；成功页显示“已粘贴2行”、规格420/419、数量2/3及合计5。报价、销售出库、采购订单/入库、其他入出库、调拨、盘点的可见单价10/11与部分金额20/33合计53相符；销售订单/发货通知当前视口、生产领料/产品入库未显示价格的区域不作可见单价证明，价格强值来自本次真实模型。调拨目标仓库仍空、产品/领料头源单等仍空，均只是本次草稿粘贴场景，不声明单据已具备完整保存条件。

拒绝提示仍使用既有绿色form-message；长fixture编码/仓库名受列宽截断，完整身份须native而非肉眼补猜；有些右侧列在当前1600×1000视口外。没有把这些限制写成已优化。图均为真实已加载表单状态，不是loading占位，但本次没有移动端检查，也不关闭旧A162/A137/A140视觉或A210其他未验收事项。

48张原PNG、native引用与closure截图集合精确一致且无重复；逐项核SHA/bytes/PNG 1600×1000/路径均本run，文件mtime全位于child开始—完成区间。17张变化状态采用上面的13+4逐张视觉审查；另外31张完整选择器/原负例等只核来源及哈希，未伪称本代理重新逐张看过。完整48项绑定附在下表。

## 主要证据 SHA-256

以下除另注外位于 `verification/a220-r19/selected-01/`：

| 文件 | SHA-256 |
| --- | --- |
| parent-result.json | 244cf54748650dfaf50a373d912fb759bf739a7d50149f02775b91949a02fa80 |
| child-result.json（与本run唯一result原字节相同） | b3134ea7d2c3c27b95bb37d7026248d4ded2f77189421e8d014fcc93b116138c |
| closure-review.json | 0d9a717d671be5c53b843dd92f9609ab9074d3cb4966c716ae4307b3b67b9ff7 |
| intent.json | 3ffe78fd208391a931607fb31104c06fea173a88e571cf3a2a14c63d616be949 |
| terminal.json | 03f11a00bf0d097e2fd04dfbe924eead725e4d9bace89b7311c90602816f0b67 |
| runner-completion.json | 28eb12f50b1bf8968039f0427672076ee07673ca6e5b60307bb4b1b48c50b5b2 |
| ../selected-plan-01.json | fd785360355582c755ecfd4ecaad2bd67b579497328c0799898963f162ff01eb |
| 本run fixture-ownership.json | 5c847d1d56889b244566403709626fa5356e7f783e5b486bcbe93d696163b88b |

原 closure 的 independentVisualReviewPending=true 是视觉复核前真实记录，不改其原件；本独立报告提供后续视觉结论。R19最终文档/归档/治理/本地验收保存由root另负责，本报告不预写其完成或原18包计数升级。

## 48张实际图绑定

统一目录：`verification/a210/A210-0405d91619853732/`。标记“本次view”为本代理逐张查看；“承接root”为已核原图hash的root本轮逐张观察；“来源核对”为仅来源/原生引用/实际hash/尺寸/时间检查。

| PNG | 本次审查层级 | SHA-256 |
| --- | --- | --- |
| sales-quote-form-full-exact.png | 来源核对 | da55090ad64d17c69ced77ac58597961664090bc225671b77776f763c7f05402 |
| sales-quote-form-paste-complete.png | 本次view | 1235870da1cf346ca2853b1943b051904315726ba6250774f3013a983f5ece22 |
| sales-quote-form-missing-keyword.png | 来源核对 | a8a597f9b05953f122d4703309b7b6968dc7b3225d9ea81af7ebd75bf77f9dc8 |
| sales-order-form-full-exact.png | 来源核对 | cfe81bc79fab7576337a458f3a86d0455db561eab406d99ef2b3cc9cbbcae480 |
| sales-order-form-paste-complete.png | 本次view | 1632d79eb7e8e57d1e88ca54f0c2b2c8f0f4d4c04bf220258ac4323f06b605ca |
| sales-order-form-missing-keyword.png | 来源核对 | ce095311aadcac75f9edaf92636270b0c5def8566d33f8e9172d197832314146 |
| sales-out-form-full-exact.png | 来源核对 | 097747c4061e1ff76b228806e1f69b480f06a130db42d9108b59528752b6de00 |
| sales-out-form-paste-complete.png | 本次view | 561b5071d9b30f5e234833c083ee75e7e326301d1683b0efcd80086b5b56feac |
| sales-out-form-missing-keyword.png | 来源核对 | 88ff7604d649f572337b671f19581f2016100f049704c9dba53d45e9f68721ab |
| delivery-notice-form-full-exact.png | 来源核对 | b4aee67adb374140bdfa3cd1c729f55fc7cd01334423a88ccc5536b8da80cb66 |
| delivery-notice-form-paste-complete.png | 本次view | b9e3f7142ad3baa3f2e18c0b2b5dcb649ab46663f9e0716e4312a9d97d2e4b41 |
| delivery-notice-form-missing-keyword.png | 来源核对 | 5f91740dae95accbb6ed8b5f5e78c4626cc445af160b7836e1064e9688399036 |
| purchase-order-form-full-exact.png | 来源核对 | 5499087f6ae550d6d8d09ccb334e75432ed67ab40dce508f9ff5839c418e91af |
| purchase-order-form-paste-complete.png | 本次view | 55ced2b56634a165408cc80d07d37f972a081b52f7d83449949127048762cfd4 |
| purchase-order-form-missing-keyword.png | 来源核对 | a83cd0b5262b2aab46c8182dea9ddf432dde593f03558709bba6b5030997f8e9 |
| purchase-in-form-full-exact.png | 来源核对 | c6c05a0e348e54ab6ea37afc7ddba1f6a70f0067cd8fa26234fe59d5bfd812c9 |
| purchase-in-form-paste-complete.png | 本次view | ba08c05d726580bbc198f8b8854be6f609d1c5617bc9beb4c3ea16b95dabe253 |
| purchase-in-form-missing-keyword.png | 来源核对 | e948ae5907796c0a8f14abafd4cfd83b3358819a01752392c3c2a150262b0de1 |
| other-in-form-full-exact.png | 来源核对 | 18e479e31cad615f90093680b2eb6fd1b0900eabb45ea04784fd22a96821607d |
| other-in-form-lowercase-limit-preserved.png | 承接root | dd5a48d17a9374f618a759b0e422a6865f22a5efb440561958f4d87e14a65229 |
| other-in-form-paste-complete.png | 承接root | 8cedb8b439b22188b43881be4ef4cfb6e19c257c148a9a8fea3f418b6f0629ee |
| other-in-form-missing-keyword.png | 来源核对 | 3d176a29d94eee8c1840ab377c2265463b7adeac0788bfa76c6ec267097c6ca0 |
| other-out-form-full-exact.png | 来源核对 | 165234696f1d2604576c87e6f89b11fa563c388828f42044b0a54d20a209cb78 |
| other-out-form-lowercase-limit-preserved.png | 本次view | 2288fc76fee5c603b3e0e748e26f16f686287dcbd9d42cdf9308a3af36bf04d5 |
| other-out-form-paste-complete.png | 本次view | cd87552cea127c29f814c6065c04d64b457490a743f54ca86721a2d28f6d4ae6 |
| other-out-form-missing-keyword.png | 来源核对 | 19e280330ac860766a0a0b6897c9f5c8f7378e1b89fc8abedeb0bb3af3c71865 |
| stock-transfer-form-full-exact.png | 来源核对 | edf04a5a88e11f948fc95ee2ee6bf425dd0e5c187567ddebf865bcf35d87089b |
| stock-transfer-form-lowercase-limit-preserved.png | 本次view | 82f672873402921d7c90e95b9f7ef0506a3b1ebe55a75d4e839821acef1bfb22 |
| stock-transfer-form-paste-complete.png | 本次view | ac2b8b632adf4a0642c8c99658bbc58e1c21f16a4c4046a4e6aabd7b2106ec59 |
| stock-transfer-form-missing-keyword.png | 来源核对 | 09c0cd741b4abe8d378ccb9007cb77177c359435f837fad893796a35068d9708 |
| stock-count-form-full-exact.png | 来源核对 | 85ddf94f4596cb15b3724531ca92204cbdaaa4f45784cb6d82d7bc1d7f6afc12 |
| stock-count-form-lowercase-limit-preserved.png | 承接root | 75f0819e5c8d196ae174e43f15ab48ee15fa59d752f4c8536c227606f5bf73ff |
| stock-count-form-paste-complete.png | 本次view | de5e1d7491f46dcf650f977bab64a7327a38b36830db2b032c58c564751c8f26 |
| stock-count-form-missing-keyword.png | 来源核对 | 2a760b132e75d93620e8f1d4d024608dd1ad094086a54107d2645a1280bd9e8d |
| material-issue-form-full-exact.png | 来源核对 | 2fa0bfc0c56bdb68b7684aab03224a43017fbe30f17254210ce42957320cb35c |
| material-issue-form-lowercase-limit-preserved.png | 本次view | 8e51493507c57f960920b2638109072cb4ffbb3db71e3be6cf9f66b17560c183 |
| material-issue-form-paste-complete.png | 本次view | 8a2962c3c6ddcc6ec04e356cdd9f7d9ed9aade3f8585ff3d73eb39f57843f7c1 |
| material-issue-form-missing-keyword.png | 来源核对 | c1ae23f720c3588d55c2c417a7319bc913cd4ba419fa995a657ee4155feac2f4 |
| product-in-form-full-exact.png | 来源核对 | cb60ca41df4e77902d0d2e54b51b52098c66f88d57b16950fb774c787a4a4132 |
| product-in-form-paste-complete.png | 承接root | ec34a22b3441505ad1694aaa50824a0baef7ec2dfa17ab99413d3a41b54a9bc0 |
| product-in-form-missing-keyword.png | 来源核对 | 206e7db34f771a8253fa3c3da517de410b1576c9eeb41524694e43bc59770257 |
| ui-bom-parent-full-exact.png | 来源核对 | ea75c99309789810ae6034fbfe8dedbec7c8cdab0a55b150fcddfbfd71e7d528 |
| ui-bom-child-full-exact.png | 来源核对 | f244ec99424a98859ec481a6c5d085298c2f37aebc52f6119466f6a5b09a5f94 |
| ui-production-plan-full-exact.png | 来源核对 | ff2cdbfa4fd65816657f25006c4a94e2f8a1c58fe2af4860a3f544917110e91c |
| strict-name-dictionary-broad.png | 来源核对 | b95b83280f5c4de1e1c308163bb1f79ee809de14f388f71915caeefef806fb35 |
| same-name-department-reopened-code.png | 来源核对 | d93f2d028d5ebe78c273e5af5e53b66d45c0dd196f11a3bf783fc69ac737bacc |
| same-name-department-lowercase-direct-save.png | 来源核对 | aac33b92f35bd6baf958cab0b63c853270d09cc5c4454419f74f420fb80be7d4 |
| same-name-department-lowercase-revalidated.png | 来源核对 | 1f8fe074e72bcc344e3ec7fb4a7bf327251c75d47b3ea6e272212e8076cc61a1 |
