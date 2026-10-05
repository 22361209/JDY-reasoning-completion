# A219 来源入库 popup 脚本窄复核

结论：当前 popup 脚本修正与真实 GET、事件路由及 DOM 合同一致，未发现新增阻断问题。严格标题断言仍会在当前产品源码上失败，这是已确认、待 A219-R1 修复的旧依赖，不能标为当前运行 PASS。可以作为 A219 未验收检查点保存；待独立 R1 修复后再进行真实页面验收。

只读范围：`scripts/a219-purchase-return-replenishment-regression.mjs:965–988`，对应 App.vue 来源追溯路由/HTML，采购入库详情字段，以及退货来源跳转事件。未运行测试、浏览器、DB 或构建；未写仓库。

脚本 SHA256：`846fc3095727fa587e0eb59b315d5e34913b6b1ac8609a123d34188f5ec4cc66`。

| 核对项 | 当前代码与证据 | 判断 |
| --- | --- | --- |
| 点击前注册 popup | 脚本 :965 先 `page.waitForEvent('popup', { timeout:20000 })`，:969 才点击；另加 rejection handler 防悬空拒绝 | 正确 |
| 真实详情响应 | :968 通过 browserRead 捕获 `/api/purchase-ins/${sourceIn.billNo}`；App.vue:2542 真实 fetchDocumentDetail，:2547 用该详情写 popup | 正确 |
| 源单身份 | :971 精确比较 document.id/sourceIn.id 与 billNo；PurchaseInAppService.java:108–109 确实返回此字段 | 正确 |
| 真实分录字段 | :972–975 检查唯一行、lineNo=1、productId、sourceOrderNo、sourceLineNo=1、qty；后端 :141–152 均存在 | 正确 |
| 不存在字段 | 已不读取 `sourceLine.id`；后端不返回此字段。result.sourceTrace.sourceLineId 取既有持久化夹具的 sourceIn.lineId，而非虚构 API 字段 | 正确 |
| popup 对象与等待 | :970 获取独立 sourcePage 并等待 h1；未替换主 page | 正确 |
| title/h1 严格校验 | :976–977 都精确期待 `采购入库单 ${sourceIn.billNo}` | 测试合同正确；产品待 R1 修复 |
| 唯一高亮行 | :978 等待并要求唯一 `tbody tr.active`；App.vue:2611–2613 按 sourceLineNo 生成 active | 正确 |
| popup 列索引 | :979–981 的 0/1/2/3 对应行号/编码/名称/数量；App.vue:2613 的六 td 顺序相同 | 正确 |
| 真实可见数量 | 第3列取 innerText，再用 decimal 与 sourceIn.qty 比较，兼容数值小数表示 | 正确 |
| 证据记录 | :982–983 记录单据/持久化行身份、真实响应摘要、已验证高亮行；仅在全部断言之后记录 | 正确 |
| finally 关闭 | :984 对已取得 sourcePage 在 finally 中关闭；标题或行断言失败也会关闭 popup | 正确 |
| 父页仍为退货 | :985 继续等待主 page `purchase-return-bill-no=returned.billNo`；PurchaseReturnForm.vue:200–203 只关闭弹窗后发来源事件；App.vue:2537–2549 的特殊 popup 分支不切内部表单 | 正确 |
| 业务状态保持 | :986 仍执行完整业务快照不变验证 | 正确 |
| 后续原订单跳转 | :987 重新打开退货复核，:988 点击source-order并等待父 page purchase-bill-no；此类型走 App.vue:2572–2595 的内部表单分支 | 正确 |

异常收尾边界：若 `browserRead` 在 :968–969 因 GET/解析/取证失败而抛出，sourcePage 可能尚未赋值，局部 finally 无法关闭已出现但尚未接收的 popup；现有脚本顶层 finally 会关闭整个 browser，包含全部页签。已知标题失败发生在 :976，此时 sourcePage 已赋值，局部 finally 可关闭。本次窄修没有引入未知业务写入或绕过父收尾，不需要为正常标题修复路径再扩共享逻辑。

产品待修合同：App.vue:2608,2615 将 sourceTraceTitle 同时用于浏览器标题和 h1；:2624–2634 仍遗漏 purchaseIn，返回“销售订单”。root 已核实此函数相对基线未变，归独立 A219-R1。R1 的最小改动应增加 purchaseIn → 采购入库单，并保留真实 popup 行为。不得把脚本预期降为错误“销售订单”，也不得以静态检查结果宣称 A219/R1 页面已通过。

其他脚本的 scroll 可见性和反审 ID 改动仍由此前专门审查结论覆盖，本次未执行新的门禁。
