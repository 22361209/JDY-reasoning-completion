# A220-R12 selected04 九张实际页面视觉核验

2026-10-07。root 已通过 view_image 查看本次 child `6c5bb1d6-d1c1-4762-ba09-df7c51083608` 的全部九张实际 PNG；前三张在运行收尾时查看，剩余六张在实际闭合独立审查期间查看。仅核本次画面，不承接 selected03 的截图。

| 图像场景 | 实际可见内容与结论 |
| --- | --- |
| quote-tab-own-fixture-isolation | 自有报价 XSBJ000007 及精确单行结果；报价与订单标签隔离。通过。 |
| a112b-header-sparse-fill | 自有订单 XSDD000892 的稀疏列表，表头、数据行及底部填充区可见。通过。 |
| a112b-header-deterministic-row-scroll | 当前 25 条订单形成确定性溢出，滚动区域、表头和底部区域保持布局。通过；滚动数值由本次 child 原断言补证。 |
| a112b-header-independent-column-resize | 当前 25 条订单列表，单据编号列与相邻客户列保持独立；列宽 150→194、邻列 200 由本次实际 metrics 补证。通过。 |
| a112b-tab-state-preserved | 切回 XSDD000892，已审核状态、当前单号、两条物料 CP-001/PJ-014 及仓库仍可见。通过。 |
| a112b-new-line-blank | 新增销售订单草稿，未保存提示、空白单号与分录、新行可选资料查询状态可见；无旧订单物料残值。通过。 |
| list-filter-alignment-no-seq | 列表筛选/查询区域和明细表头对齐，列表未增加分录序号列。通过。画面中的原列表总数 1168 不认领为本 run 创建数量。 |
| entry-stock-columns-horizontal-scroll | 自有通知 FHTZD000428，横向滚动后即时/锁定/可用/在途库存、单价、含税单价和金额列可见，表头与分录及合计保持对应。通过。 |
| entry-filter-alignment-seq-kept | 同一 FHTZD000428 的分录保留序号、物料 CP-001、仓库 CK-001 和来源订单列，工具区与表格保持对齐。通过。 |

九图均为实际 1366×710 画面，完整路径、字节和 SHA 由本次 closure-review.json 与独立实际闭合审查绑定。截图本身不证明数据库清理、库存补偿、账号退出或 105 表保持；这些仅承接本次真实 child、父正式结果和具体闭合回执。

视觉核验接受本次原 A112 场景，无新增产品成熟度结论。A210 产品基础资料和 A220 主包仍待各自验收；此前三次 selected FAIL 和两次标准 full FAIL 原样保留。
