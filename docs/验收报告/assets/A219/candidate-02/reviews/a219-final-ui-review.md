# A219 最终 UI 窄审查

结论：本次限定 diff 未发现 P1/P2 或可直接预见的显示回归。可继续第五轮实际截图核验；此结论不是像素验收或整轮回归通过。

审查范围：只读 `PurchaseReturnReplenishmentDialog.vue` 的当前 diff/组件及 `scripts/a219-purchase-return-replenishment-regression.mjs` 的 `visiblePreview` 与紧邻调用。不改仓库，不运行浏览器、数据库或测试。

- 组件第 13、21 行将 `remainingBefore` 标为“当前可入”，与此前已核实的后端实时剩余额度语义一致。
- 第 13、22 行使用同一 `preview.canConfirm` 条件显示“复核后可入”的表头和单元格；第 25 行空态 colspan 同步为 8/7，非待复核状态不会留下错位空列。条件来自服务端预览资格，不受前端说明输入是否为空影响。
- 第 74 行为首列恢复正常空白处理及任意长串换行，直接覆盖原长物料编码跨列溢出路径；第 75 行使用明确数量 class，隐藏 after 列后不会再把状态列按数量右对齐/禁止换行。
- 脚本第 925–929 行检查“当前可入”表头、复核后列及单元格的对应存在性，并保留当前值 0/10 和待复核 after=10 的数值断言；第 917 行 API 断言未被错误改成历史快照口径。

证据 SHA-256：

- `frontend/src/modules/purchase/purchase-return/PurchaseReturnReplenishmentDialog.vue`：`7432be76d7e5df6a639151bb32b6d3a5c708125657d92b72a6781e94dcce8b4c`，与 root 提供候选一致。
- `scripts/a219-purchase-return-replenishment-regression.mjs`：`9533c681d68c0ed74f71ac227d644e9352f176952e2f15e1f7f2de010e0542de`。

限制：未独立重跑构建；root 提供构建 PASS。实际长编码折行后的像素可读性、来源链接不重叠及关键数量可见性待第五轮 PNG 核验；静态断言本身不证明这些像素结果，也不证明 HTTP、数据库或清理。
