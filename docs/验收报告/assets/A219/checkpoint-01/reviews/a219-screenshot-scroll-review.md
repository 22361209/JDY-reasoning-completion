# A219 选源截图正常滚动窄审查

2026-10-05；a219_browser_review。仅只读检查脚本截图改动及直接 TableCore/SourceSelector/CSS；未改仓库、运行测试/浏览器或操作数据库。唯一写入本报告。原 `/tmp/a219-browser-visual-review.md` 保留。

## 结论

针对脚本 SHA-256 `2615547e05f42218f756d4e252d8109f7da569091afbde188f1b8f4d6f3e1167`，本次截图滚动改动未发现阻断 P1/P2。它使用真实元素的正常 `scrollIntoViewIfNeeded()`，没有改 DOM 内容/样式、隐藏列、强制点击或用静态图替换业务画面；七个数量表头/单元格的横向完整可见断言与所选滚动容器一致。

此为静态复核，尚未查看新版本运行截图。最终 PNG 仍需独立视觉确认实际文字、值、查询单号和遮挡情况，不能仅凭 boundingBox 或 innerText 宣称像素验收完成。

## 核对依据

1. 脚本 803–805 行保留原七项真实显示值断言，并收集其 cell：订单数量 100、订单净已入库 90、可继续入库 10、累计入库 100、已审核退货 10、实际净入库 90、历史待复核退货 0。每项仍按唯一表头的实际 cellIndex 获取相同唯一来源行，不重算业务额度。
2. 第 806 行仅对最后一项“历史待复核退货”的真实单元格调用正常 `scrollIntoViewIfNeeded()`。该数量列组连续，配置宽度合计约 820px，小于此 viewport 下约 1450px 的表格 frame；表格最后仍有金额/备注列，所以没有把“单个末列可见”等同于“全部数量可见”。
3. 第 807–812 行读取 `purchase-in-source-selector-table-core` 的 frame boundingBox，随后对七项每个 header 和 cell 分别读取 box，要求左右边缘完整落入 frame（仅 1px 边框容差）。如果任何前面的数量列在滚动后仍被裁切，脚本会明确失败，不能继续把该截图登记成完整数量证据。
4. `TableCoreFrame.vue` 将该 testid 绑定在 `.table-core-frame` 本体；`base.css:1987–2003` 定义其 width/max-width=100%、overflow-x=scroll。内部 TableCore 按列总宽扩展，而 header/body 同在这个 frame 内。因此比较的是可滚动视口边界，不是横向超宽的 table 内容边界；同时核对 header 和 body 也可发现未同步位置。
5. 查询框位于 SourceSelectorDialog toolbar，在 table frame 外。此前真实填写的 `order.billNo` 并未被本次滚动或 capture 修改，查询 GET 仍按原单号返回唯一来源行；所以水平滚动表格不会滚走或清空顶部查询单号。单号在表格左侧的列可能离开视口，但顶部查询单号会保留，最终 PNG 应据此核对原单身份。
6. `capture` 仍在同阶段重读订单详情/列表，保存专属数量状态和完整快照 hash，拍摄前后要求业务完整相等。七列检查完成后、勾选左侧 checkbox 之前就调用 capture；之后 checkbox 操作可能使表格滚回左侧，但不会改变已经采集的截图。
7. `capture` 中间的 `orderFacts` 为 API/数据库只读观察，不会操作浏览器表格滚动。截图之后的正常选源保存/审核、来源 UUID、数量和清理断言保持。反审 testid 窄改由另一位审查者负责，本报告未扩大为全部后续按钮接口复审。

## 验收限制与保留

- boundingBox 仅证明横向几何条件，不能单独证明文字可读、无遮挡、纵向布局合格；新 PNG 仍须实际 view。
- 第二轮原 FAIL、14 断言/1 图，以及原第一图数量列不可见的视觉结论保持，不能追溯改写。root 通报该轮子清理、父八项和锁释放通过；本审查未执行收尾。
- 本改动只补下次必要专项的同阶段截图采集，没有重做业务状态、修改产品 CSS或提高等待时间。

## SHA-256

| 文件 | SHA-256 |
| --- | --- |
| scripts/a219-purchase-return-replenishment-regression.mjs | 2615547e05f42218f756d4e252d8109f7da569091afbde188f1b8f4d6f3e1167 |
| frontend/src/components/table/TableCore.vue | 2460ebab2a1da57b25971494f7ace12d0dc9693917b77fb925ec216d3d85cf48 |
| frontend/src/components/table/TableCoreFrame.vue | 80aec635bfbe4135f6c8ccf31c23972f86bd04f1942a145faf703b8de35fc960 |
| frontend/src/components/SourceSelectorDialog.vue | ff414193853df12d91435f59471e327d97ab9c7469bf4e1c91ab3169a6a7e535 |
| frontend/src/styles/base.css | dd0e8c07b7cce8b1fc5341c82172512bab3b6b1abbfc9ea2392a6c487d31ba65 |
