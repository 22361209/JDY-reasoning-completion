# A220-R18 原余10之前9项：独立业务与可见内容审查准备

状态：仅准备，未填写任何本轮 PASS。当前唯一包 A220-R18；主 11/11、full 4/4、原18包12/18保持。第10项 A220 岗位矩阵由独立审查负责。本报告不重复前162来源、wrapper、runtime或R19图像。

依据：`/tmp/a220-r18-final10-readiness-review.md`、当前 docs09/12，以及下列9个现行入口。冻结来源 HEAD `9c3059f8d62f58eb6c421dbc1f632fe5c07293e8`。本次范围是既有 manifest.full[162:] 中前9项，不能据此称新的完整full。

## 逐项最小核对

| 入口 | 本轮实际业务合同 | 原生载体及有用视觉状态 |
|---|---|---|
| A211 `a211-product-master-usability-regression.mjs` | 三参考价0.123456及999999999999.999999从创建/保存/重开到数据库保持；版本冲突、身份保护、非法价格、低权限拒绝；废弃库存阈值不再出现；按仓库预警50/阈值20→100、另一仓库/tenant不变；全量筛选CSV越过1000分页、29列/BOM/前导零/公式文本/六位精度。 | `verification/a211/<token>/result.json` 的 assertions、screenshots、artifacts；7图：create-reference-price-boundary、reference-prices-six-decimals、reference-prices-boundary、warehouse-alert-settings、warehouse-alert-result、warehouse-alert-readonly、product-columns-and-csv；另3份CSV原字节。核清理true、businessRemoved/roleRemoved、无unknown及cleanupFailures。CSV下载不代表所有Excel解析器；旧dialog未独立挂载。 |
| A212 `a212-product-attachments-regression.mjs` | 审核/引用中的物料保存PDF/PNG/JPEG后重开、两页真实PDF画布/图片解码/原文件下载；替换/删除独立文件组、复制清空附件；真实FileReader乱序/失败/切记录隔离；WAREHOUSE可读不可写、FINANCE不可读；400/409及旧不可用附件无假下载。 | `verification/a212/<token>/result.json` 的 screenshots/artifacts、downloads、samples全联合，不能只看15图漏文件。重点PDF第一页/第二页/重开、PNG/JPEG、只读、替换、复制、Reader失败及迟到隔离、legacy unavailable；逐字核样本/下载SHA和长度、实际文件类型。实际10/11MiB解码及两tenant由既定backend矩阵覆盖；本入口不替代。 |
| A213 `a213-master-batch-name-import-regression.mjs` | 200批量198成功+400/409各1；只重试失败、选择/换列表停止与继续、同态零请求；预登记两传输故障下已提交未知和旧态未知均不能盲重试；名称Excel逐行错误、有效预览零写、确认草稿/重复确认不多写、跨用户任务与WAREHOUSE拒绝、审核名称后物料预览。 | `verification/a213/<token>/result.json`；必须 scenario=all、completedScenarios含batch/list-context-and-noop/transport-unknown/import。截图按batch、retry、context、no-op、lost-response两态、import错误/预览/草稿/审核来源；artifacts与downloads联合包含真实XLSX。5000/5001、并发确认回滚、双tenant及真正物料导入确认仍是已有backend边界。 |
| A214 `a214-opening-activation-regression.mjs` | public/无效账套开账拒绝且保护状态；自有A账套OPEN库存100、未保存两行输入稳定；手工启用一次/重复幂等，旧开账页保存拒绝；自有B由低权仓管首次正式库存审核封账，A不漂移。 | 唯一token result；3图 opening-open-100、account-manual-locked、stale-opening-remark-rejected。两个fixture清理必须各成立；不得臆造本脚本没有的sourcePinsUnchanged或documentLocksReleased字段。 |
| A215 `a215-stock-count-baseline-regression.mjs` | 盘点固定100基准，在库存100→90后旧单审核409；dirty重盘拒绝；预览零写且新数量留空；新85基准90差-5，盘点审核仅生成损益草稿、损益审核才入账；来源伪造/低权拒绝、混合盈亏、下游阻断、原流水精确反向且余额归100。 | 唯一token result；3图 fixed-baseline-conflict、recount-empty-new-quantity、source-adjustment-blocked。核实际来源UUID、版本、数量及反向关联，单fixture与编辑锁等原定义清理。 |
| A216 `a216-selective-issue-task-quantity-regression.mjs` | 任务下推后删B仅保存A4，保存不扣库存，审核A100→96/B仍0，精确反审回100；根任务有领料/子任务关联时10→5拒绝，10.0000等值保持；BOM子项保护；无关联普通任务10→5及两物料需求5真实成功。 | 唯一token result；4图 selected-A4-reopened、A4-audited-B-still-zero、root-quantity-guard-after-save、ordinary-task-quantity-five。核仅1领料单/1行、source pins/锁释放和fixture清理。 |
| A217 `a217-partial-completion-material-return-regression.mjs` | 领10/完工4，最低保留4可退6；退2草稿不入账，审核库存90→92/net8且完工4，超6.0001拒绝；product-in remainingProductQty6与completable4分别真实返回；关闭阻断反审/来源、反关闭后退料反审精确恢复库存90/net10/可退6。 | 唯一token result；4图 partial-completion-return-source、return-two-audited-basis、remaining-completable-four、closed-task-return-reverse-blocked。核12断言实际数及HTTP/来源事实，不用图代替库存与流水守恒；原backend矩阵边界保留。 |
| A218 `a218-task-net-material-demand-regression.mjs` | 任务需求10、领足后净领10/待领0/库存0/缺料0仍保留行；退2→净领8/待领2/库存2/缺料0；第三任务耗用2后总需12/净领10/待领2/库存0/缺料2；来源分页按具体任务，缺料筛选/关键词空态/错误/慢请求切模式拒绝迟到结果，PLAN不混TASK。 | 唯一token result；4图 fully-issued-zero-demand、returned-two-current-stock、task-demand-source-page、current-stock-shortage-two。核读20表无写、实际3任务/3领料/2退料及流水数，单fixture/sourcepins/锁闭合。 |
| A219 `a219-purchase-return-replenishment-regression.mjs` | 订单100入100退10后原单剩余额度10，补入10后退料反审409；先反审补入再反审退货恢复；历史待复核退10不自动回补、预览/取消零写、理由确认恢复10且重复幂等；迟到预览不得跨订单。 | 唯一token result；4图 returned-ten-original-order-source、replenished-return-reverse-blocked、legacy-pending-preview、legacy-reviewed-record。核gross/return/net/quota及库存/AP、来源版本/日志；14表只读保护与单fixture/sourcepins/锁闭合。 |

## 实际审查时的最小绑定方法

1. 只接纳root提供的本轮唯一token原native，不用固定canonical的旧恢复结果；父结束后逐项绑定精确script/status/time及原stdout。A211—213以完整原JSON尾部绑定；A214/215 summary还含durableResultPath；A216—219只有resultPath，不虚构字段。
2. 所有截图/DOM按native有序数组、实际SHA/字节/时间核对；下载和样本独立数组并入清单。看能改变业务结论的状态，明确遮挡、裁切、只读、空态及数字精度限制。PDF附件样本/预览不属于财务打印或角色打印证据。
3. 按各脚本实际公开字段核自有清理、unknown/recovery、客户端/请求及tenant controller，不把父十项替代业务清理，也不把不存在的105字段加作既有合同。A211—213复核原精确UUID/历史保护；A214—219复核isolated tenant及原controller收尾。
4. 父仍运行时只记录已结束child事实，最终parent未绑定前不写九项接受marker。不提前接受最后角色入口、主A220、原A210或原18包任何新完成数。
