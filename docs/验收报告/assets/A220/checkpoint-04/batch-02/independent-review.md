# A220 plan05 批次 02 销售增量证据独立审查

结论：**02 的 11 项标准 selected 结果与父闭合证据通过增量审查，可按下述实际证据范围承接。未发现阻断按计划继续 03 的安全事项。** A198 固定 PNG/DOM 已恢复成旧轮次内容，不能作为本轮视觉证据；已向 root 即时报告并获确认，保留本轮完整 stdout/15 条断言/清理和父闭合，不重跑未改用例。

本审查只读指定批次证据、plan05、当前相关脚本的证据落盘/console 段和已定位的本 run 结果产物；读取摘要并计算 SHA、时间和 console-tail 绑定，查看 A126 销售订单图与 A198 固定图。未读取 private 设置/fixture ownership 原文、凭据或 raw logs，未执行任何 suite/API/DB/测试/Git，也未修改仓库。唯一写入为本报告。

## 父 run 与冻结范围

- 父 run：`c8f215a4ae1641b98c92c8e021f487e1`；计划 SHA `487e576c34d243355e2dcb19ff51322dbc4e9c9b78be707272696924377cbd2f`；被测 HEAD `39f51af5e707ca5ddd238fe06ea7072a7fbe5b91`。
- plan05 的 02 scripts、intent scripts、正式 results 顺序逐项相等，精确 11 项；标准 `area:sales --only ...`，continueOnFailure false，没有跳过、额外脚本或 full。
- wrapper PID 16767、exit 0；开始 2026-10-06T05:19:56.487330Z，结束 05:24:57.832386Z，耗时 301.344636 秒。正式 ok true、11/11，badCount/scriptBadCount/skipped 均 0，11 项均 status 0 且 sharedStateInvariantError null。
- 1041 冻结运行输入为 172 脚本 + 868 共享源码 + 当前任务 1；completion/closure 均确认保持。strictClean false 为非 full 选项，实际工作区干净另有 true 断言。
- 目标 latest 启动前不存在；本次 latestAfter 的 runId、73058 bytes 和 SHA 与复制的 parent-result 及 closure-review 一致。11 条诊断和正式状态逐项相符、invalidEvents 0；诊断仍不是正式验收替代品。

| 核心文件 | SHA256 |
| --- | --- |
| intent.json | `d4e31f926badc816cedd2ea34cdac63df7ef034d99115fd1711b2baaa616742f` |
| terminal.json | `54ff8b44bffc593c9af4d162e806219a7b882adfc39eacd64cb4391fc76aa472` |
| runner-completion.json | `886d897c357eb8fef9437550abd5e3d6fb1d78216fc6019344b4689cf4933db4` |
| parent-result.json | `31d937afe08ddd63776555b80c76584e1aed9b2d5db5f4d89891c86caba69bdd` |
| closure-review.json | `4b145da79a0c8cec44cee86bb7a4aa7e29f8da0e797dba3a80cda1ac0caaac8f` |
| runtime-after-safe.json | `398665cd47dadb6f379c14a6c7431be2e8d777dc463e4427c6c1f2afbce2c9da` |

## 11 项实证范围

| 脚本 | 本轮归属/证据 | 可以承接的范围及限制 |
| --- | --- | --- |
| A20 entry-name-spec-paste | stdout 3596 字符完整 JSON；batch `A20-9d9c677b-f183-4b08-a8e6-6f999df411ac`；自产 result/PNG 路径；cleanup.ok true、三类自有记录 remaining 0 | 商品名称/规格和多行粘贴、仓库/数量/价格保存；本轮输出明示的精确夹具清理。 |
| A89 sales-order-detail-pushdown | stdout 829 字符完整 JSON；batch `20261006052102`；4 个带本 batch 的截图路径 | 详情下推发货通知/销售出库、审核、源行剩余、反审核/409 下游阻断及导航；没有把该摘要补写成独立全库归零回执。 |
| A92 sales-document-fields | stdout 1230 字符完整 JSON；batch `20261006052113`；3 图路径 | 客户/操作员/表头及行备注、计划交货日期和来源字段传递/保存。 |
| A98 line-level-source | stdout 1034 字符完整 JSON；batch `20261006052121`；2 图路径 | 多源单逐行来源、未保存及重新加载后的追溯、剩余 0、重复审核 409。 |
| A100 purchase-direct-push | stdout 1139 字符完整 JSON；batch `20261006052130`；1 图路径 | 采购订单直接下推、全行/数量/仓库/单价/备注、多订单行级来源、草稿不占余量、审核超量守卫。虽名称属采购，本项已明确列入本批冻结 selected，非临时扩展。 |
| A103 price-memory | stdout 1016 字符完整 JSON；batch `20261006052137`；1 图路径 | 已审核销售出库最近成交价 222、商品默认价 333、无两类价格时 0。 |
| A113b unit-price-bulk-fill | stdout 814 字符完整 JSON；batch `20261006052157`；2 图路径 | 历史最高单价 150/260 加 5 得 155/265 的批量填充来源及 UI 结果。 |
| A126 sales-daily-usability | 父 stdout 4000 字符被截断；另已绑定本 run 完整结果、136 条 ok 断言和 3 图 | 真实业务/API/UI 日常销售链与精确清理；完整结果承接来自独立 run 文件，不称父 tail 是完整 JSON。详情见后节。 |
| A149 sales-report | stdout 为 53 字符 pass 文本，明确 `74 assertions` | 74 项源码/文档/导入图静态合同。当前脚本读源码并做文本/结构断言，不运行被读取的 Java integration test；本项不是真实报表页面/真实报表查询或后端集成测试执行证据。 |
| A186 selector-bom | 父 stdout 4000 字符被截断；另已绑定本 run 完整 result，12 检查组 | 真实浏览器中的 mock 选择器/BOM/异步竞争合同，2 次 mocked business writes、0 unexpected writes；不能称真实后端业务写入/过账通过。 |
| A198 database-pagination | stdout 1052 字符完整 JSON；generatedAt 05:23:26.980Z；run-owned prefix `A198-1e39c96281d1-`；15 断言、cleanup/requestsDrained true | 605 商品的稳定分页、字面 `%_` 查询、CSV 全 605、页面 200 行及下一页 200 不同行、库存保持和 605 自有商品清理。现有固定图/DOM 为旧轮次，排除本轮视觉引用。 |

前七项表中的图路径来自本次完整终端 JSON，不等于本增量审查逐张完成视觉复验。未明示独立业务清理回执的项只按其真实输出和标准父安全闭合承接，不将所有 11 项合并夸称为独立完整数据库零残留证明。

## A126：精确补齐被截断的父输出

当前脚本最后 console 的结构是 `{ok:true,resultPath,batch,cleanup:evidence.cleanup,data:evidence.data}` 经 `JSON.stringify(...,null,2)` 后换行。已按此原始结构，从本 run 证据做只读重建；重建输出长度 28742 字符，最后 4000 字符与父 stdoutTail **逐字符相等**。

- 完整结果：`verification/a126-sales-daily-usability-20261006052204-97a60d03.json`
- SHA256：`50cc47a8a80633d0c10d213b5c9ba44bc9b7307fe77d3aa04a1e17c8ba48e774`
- runId：`97a60d03-e8bd-476b-a7e1-074868a86dc6`；batch `20261006052204-97a60d03`。
- generatedAt 05:22:04.138Z、completedAt 05:23:08.740Z 均落在父子项 05:22:02.844Z—05:23:12.688Z 内；marker 也出现在父 tail 中。
- 136 assertions 全部 ok；cleanup attempted/success true、phaseErrors 空。两 fence、业务事实与库存基线、仓库身份、管理员身份五阶段均 ok，业务结果 restored true、两身份 closed true。
- 数据覆盖 main/partial flow、已通知未出库、草稿/分组审核数量守卫、关闭剩余、红冲、冻结、作废、权限和页面可用性。
- 原证据 notes 明确使用 run-owned ADMIN 模拟销售人员、WAREHOUSE 执行仓库链路，不能将此归纳成独立 SALES 角色的所有岗位验收。

三张 PNG 路径/摘要均绑定本 batch，修改时间 05:22:31 内、处于子执行范围：

| 本轮截图路径 | SHA256 |
| --- | --- |
| verification/playwright/a126-sales-order-list-20261006052204-97a60d03.png | `22ad5409e68613a477524b382ba9a0e99e1fae026b396386ddcf67410cf186f9` |
| verification/playwright/a126-delivery-notice-list-20261006052204-97a60d03.png | `6e9391b65fe2b63b65267afa71729d8d93fe413f8ae7926a04c93c323d9a6395` |
| verification/playwright/a126-sales-out-list-20261006052204-97a60d03.png | `56899a4b117f3a97a0c987ef35125a41271c14780a1fd7c4407b0735918843c9` |

实际抽看第一张：XSDD000686、已审核、全部出库、自动关闭和数量 12 与本轮结果一致。另两图已核存在/摘要/时间归属，本审未逐张视觉判读。

## A186：完整独立 artifact 与 mock 边界

当前脚本将完整 evidence 写入 `verification/a186/<runId>/result.json` 后再 `console.log(JSON.stringify(evidence,null,2))`。已读取本 run 结果并按此格式只读重建：14719 字符输出末尾 4000 字符与父 tail **逐字符相等**。所以可承接独立完整 artifact，仍不能称父 tail 自身完整。

- 完整结果：`verification/a186/1f9f8db4-a8eb-4bd7-867a-37385b0a7d35/result.json`
- SHA256：`636e3a882fd1a73147192dff8c96dbd67ce143d50592a29ed0f5736531ceed12`
- generatedAt 05:23:16.872Z、completedAt 05:23:24.179Z 均在父子项 05:23:15.568Z—05:23:25.397Z 内。
- ok true、error 空、browserClosed true；12 检查组覆盖不同表单仓库/目标仓库、普通/结构化粘贴、报价、异步价格与稳定目标、委外取消失效、BOM error/empty/success/反序/并发等。
- productLists 52、warehouseLists 49、bomLists 9；mockedBusinessWrites 2，blockedUnexpectedWrites 0；mock gates beforeClose/afterClose 为空，未残留待释放门。
- 对应 PNG：`verification/playwright/a186-selector-bom-1f9f8db4a8eb.png`，SHA `0b7e4e5b31cac6d6593fb76533c06b3ea2e8a48c36c9f80d387dee6360256ee5`，mtime 05:23:24.159300Z 在父子项内。本审核其存在/摘要/时间，没有宣称完成此图视觉验收。

该项可提供真实浏览器 UI 与模拟业务响应合同证据，不能扩大为真实数据库 BOM/单据写入或业务库存闭环。

## A198：完整当前终端结果，固定图属于旧 run

完整 stdout JSON 可直接解析，15 条断言包括本 run 605 商品生成/全量清理，cleanup/requestsDrained true。fixtureOwnership 指向 `verification/a198/A198-1e39c96281d1-fixture-ownership.json` 并给出 SHA/count605；本审没有读取该 ownership 私有原文。

当前脚本固定写 `verification/a198/pagination-dom.txt` 和 `pagination.png`，没有为 PNG 使用 run 独占目录。检查发现：

- 当前 DOM 不含 `A198-1e39c96281d1-`，出现次数 0；本轮第 2 页首行 `...0200` 也不存在。
- 实际查看当前 PNG，搜索框显示旧前缀 **A198-452643a96968-**。
- 两固定文件 mtime 为 05:24:51，晚于 A198 子完成 05:24:35，处于父 artifact 收尾；与通用产物恢复旧 baseline 的行为一致。
- 当前 PNG SHA `6633043954e332f3bae95caacbfc5ce93e5f82ba95291fae05e4378ddbdf9eac`，DOM SHA `b7eea145603823b4ac98a0fecc02d8662b280a27116cfb35e9f613456cbb4580`。这些值仅用于明确排除，不能列为本次 A198 新视觉产物。

root 已明确接受：本轮 A198 按真实完整 stdout/15 断言/精确清理及父闭合承接，不引用该旧固定 PNG/DOM，不为缺失本轮固定图重跑未改用例或扩展 runner。

## 安全闭合及最终承接口径

十项父条件均 true：preflight/postflight、auxiliary、process、Docker、execution、suite lock、suite identity、secret scan、per-entry 原状态；safeToContinue/allPassed true，父 PID 不存在、canonical 无。全部 invocation evidence sealed/非 partial，pending/aborted/failed 无未闭合项。suite tombstone retainedDisabled/closed/runtimeAccessCleaned true；本次 forcedRedisSessionCount 15 是已清理数量，非剩余数量。secretScan 24 件变化产物无 residue/分类/清理错误。

runtime-after 四 HTTP 200，原 8 容器/11 卷、listener/fingerprint 保持；与完成回执相符。本结论是安全产物与源码输出合同的只读证据核对，不替代本代理未执行的 DB/API 现场复查。

本批可作为 11 个冻结必要脚本的标准通过记录由 root 承接，但 A149 必须标注静态合同，A186 必须标注 mock 浏览器合同，A198 必须保留本轮无新 PNG/DOM 的限制。A126/A186 新独立完整文件的明确路径与 SHA 可用于归档，敏感完整性处理仍按主包既定规则执行。本报告不更新总表、不增加 full、不改写历史失败、不把该销售 selected 批次等同主 A220/全产品验收。

A220_PLAN05_02_INCREMENTAL_REVIEW_PASSED_WITH_EVIDENCE_LIMITS
