# A219 浏览器脚本选择器与实际交互静态审查

审查范围：`/Users/linzhenyue/Projects/JDY 推理补完` 当前工作区。仅阅读源码；未启动浏览器、未访问数据库、未运行测试/构建、未写仓库文件。第二轮 token `1f881f160c8e5eb2` 的父收尾由 root 管理，本审查未干预。

结论：发现两处确定的脚本接口不匹配，第一处已由 root 修正；第二处“来源入库”跳转等待对象仍须修正。另外确认一个实际产品标题问题。其余脚本使用的 getByTestId、字段索引、关闭/确认状态、原订单跳转和延迟关闭换单的 DOM 合同均已逐项核对，未发现其他确定不匹配。以下为静态结论，不代表后续真实运行已通过。

审查末次读取的脚本 SHA256：`2615547e05f42218f756d4e252d8109f7da569091afbde188f1b8f4d6f3e1167`。该版本已含 root 的 `reverse-document` 修正及七列像素可见性断言。本文脚本行号对应此版本。

## 必须处理的脚本问题

### 1. 反审按钮 ID 不存在——root 已修

- 失败版本调用 `openRiskyActionDialog(page, 'reverse-sales-order')`，实际无此 ID。
- 当前脚本 `scripts/a219-purchase-return-replenishment-regression.mjs:833` 已改为 `reverse-document`，正确。
- 证据：`frontend/src/components/actions/documentActionRules.ts:69` 的 reverse 使用 registry 默认值；`actionRegistry.ts:22` 明确 `testId: "reverse-document"`；`ActionBar.vue:9` 直接绑定 `action.testId`。
- 真实组件链为 `DocumentForm → StandardDocument → ActionBar → documentActionRules/actionRegistry`，仓库没有 `ActionToolbar.vue`。保存/审核 ID 仍为共享历史名字 `save-sales-order`、`audit-sales-order`（documentActionRules.ts:67–68），不要顺手把这两个正确 ID 改成按采购前缀猜测的值。
- 退货表单的事件连接正确：`PurchaseReturnForm.vue:68` 调用 `document.openRiskyAction('reverse')`；`DocumentDialogs.vue:94,117–118` 的 `risky-action-dialog/cancel/confirm` 与 helper 一致。

### 2. 来源入库在 popup 打开，脚本等待父页入库表单——尚须修

- 当前脚本 `:965` 点击 `purchase-return-replenishment-source-in-1` 后调用 `waitValue('purchase-in-bill-no', sourceIn.billNo)`；此 helper `:484` 只查主 `page`，因此无法等到目标。
- `PurchaseReturnReplenishmentDialog.vue:17` 发出 `{ type:'purchaseIn', billNo:sourceInNo, sourceLineNo:sourceInLineNo }`。
- `PurchaseReturnForm.vue:200–203` 先关闭复核弹窗，再发出 `requestOpenDocument`；`App.vue:627` 接到 `openDocumentFromModule`。
- `App.vue:2537–2549` 明确将“当前采购退货页 → purchaseIn”走来源追溯特殊分支：GET 真实入库详情后调用 `openSourceTraceWindow`，不会切换父页内部采购入库表单。
- `App.vue:2607–2621` 调用 `window.open('', '_blank')` 并写静态 HTML。popup 的 DOM 是 `h1`、`.meta`、`table tbody tr`，目标行使用 `tr.active`；popup 和父页都不会因此产生 `purchase-in-bill-no`。

准确修法：在点击之前为主 page 注册 `waitForEvent('popup')`，同时用现有 `browserRead` 捕获 `/api/purchase-ins/{sourceIn.billNo}` 的真实 GET。随后在返回的 popup 上等待 h1/表格，核对返回详情单据 UUID/单号/来源行号、popup 中的单号、唯一 `tbody tr.active` 的行号 1、物料编码/名称、入库数量 100。保留完整业务快照不变断言；`finally` 关闭该 popup；父 page 保持原采购退货单，不应重新赋值全局 `page`。

popup 确切正文与行索引（App.vue:2613–2615）：

| 定位 | 预期 |
| --- | --- |
| `h1` 与 `page.title()` | R1 修后均为 `采购入库单 ${sourceIn.billNo}`；当前冻结源码错误为“销售订单”前缀 |
| `.meta > div` 索引 0 | `日期：${detail.document.billDate}` |
| `.meta > div` 索引 1 | `状态：AUDITED`（后端原始状态，无中文转换） |
| `.meta > div` 索引 2 | `部门：${detail.document.department ?? ''}` |
| `.meta > div` 索引 3 | `往来：${detail.document.supplier ?? ''}` |
| `thead th` | 精确六列：行号、物料编码、物料名称、数量、剩余、备注 |
| `tbody tr` | 本夹具唯一一行；源行 1 会有 `class="active"` |
| `tbody tr.active td` 索引 0 | `1` |
| 同上索引 1、2 | `fixture.product.code`、`fixture.product.name` |
| 同上索引 3 | 入库数量 100；用现有 decimal 比较，不依赖小数零格式 |
| 同上索引 4 | 空文本；purchaseIn detail 没有 remainingQty，不应猜测为100或90 |
| 同上索引 5 | `detail.lines[0].lineRemark` |

真实 GET 详情可精确检查 `document.id/billNo/status/supplierCode` 以及单行 `lineNo=1`、`productId`、`sourceOrderNo=order.billNo`、`sourceLineNo=1`、`qty=100`。`PurchaseInAppService.java:108–159` 没有返回入库分录 UUID，也没有 remainingQty；不要新增 `detail.lines[0].id` 或 remainingQty 的不存在字段断言。入库分录 UUID 继续由脚本已有持久化 full-row 来源事实核验。

建议结构（须由脚本负责人据当前风格落地，非已执行代码）：

```js
const popupPromise = page.waitForEvent('popup', { timeout: 20000 });
popupPromise.catch(() => {});
const detailReceipt = await browserRead(`${types.in.api}/${sourceIn.billNo}`,
  () => page.getByTestId('purchase-return-replenishment-source-in-1').click());
const sourcePage = await popupPromise;
try {
  await sourcePage.locator('h1').waitFor();
  assert.equal(detailReceipt.data.document.id, sourceIn.id);
  assert.equal(detailReceipt.data.document.billNo, sourceIn.billNo);
  assert((await sourcePage.locator('h1').innerText()).includes(sourceIn.billNo));
  const active = sourcePage.locator('tbody tr.active');
  await active.waitFor();
  assert.equal(await active.count(), 1);
  // 精确核对六列中的行号、物料编码、物料名称、数量及真实详情来源。
} finally {
  await sourcePage.close();
}
await waitValue('purchase-return-bill-no', returned.billNo);
await drainClients();
```

不要仅删除等待，或用 API 再查代替 popup 可见核对。新页应成为明确的浏览器对象，验证后关闭。

## 另见：来源入库 popup 的产品标题错误

`App.vue:2608,2615` 以 `sourceTraceTitle(type)` 同时生成 document title 和 h1；`:2624–2634` 只处理 salesQuote、purchaseOrder、deliveryNotice，其余一律返回“销售订单”。因此上面的 `purchaseIn` popup 会显示“销售订单 {采购入库单号}”。这是当前源码可确定的可见问题，不能把“销售订单”写成采购入库测试的正确预期。

最小产品修法为给 `sourceTraceTitle` 增加 `purchaseIn → 采购入库单` 分支，保留既有 popup 路由。该标题错误为静态确认的待修旧依赖；root 已核实该函数相对基线未变，并决定先保存 A219 未验收检查点，再单独激活 A219-R1 修标题和真实页面验证。本代理没有修改产品。A219 恢复后，popup 的 h1/title 应断言“采购入库单”，不能接受错误“销售订单”标签作为成功。

## 全量选择器和字段核对表

| 脚本使用项 | 实际 DOM / 绑定证据 | 结论 |
| --- | --- | --- |
| `module-采购管理`，`entry-${form}`，`query-${form}` | App.vue:14,44,53；三表单 tab 常量 :1077–1084 | 正确 |
| `tab-${form}-list`，`tab-${form}` dirty class | App.vue:129,132；脚本 types :504–506 与表单 ID 一致 | 正确 |
| `content-area` | App.vue:152 | 正确 |
| `list-keyword`，`list-query` | components/list/ListQueryBar.vue:8,43 | 正确 |
| `open-document-${billNo}` | DataListPage.vue:262–266，单号列生成按钮 | 正确 |
| `purchase-bill-no`，`purchase-in-bill-no`，`purchase-return-bill-no` | 三表单 test-prefix 分别 `purchase`、`purchase-in`、`purchase-return`（各文件:13）；DocumentForm.vue:562 生成 `${testPrefix}-bill-no` | 正确；来源入库 popup 不属于此路径 |
| `purchase-in-party-code/name` | DocumentForm.vue:535,542；FieldRenderer.vue:21 | 正确 |
| 供应商输入父节点 `.master-lookup-menu`、按钮 strong/span | FieldRenderer.vue:15–54,197–200；输入和菜单同属 master-lookup-control；strong=编码/span=名称 | 当前脚本 :785–792 正确 |
| `purchase-in-line-qty`，`purchase-return-line-qty` | useEntryTableTestIds.ts:4–5,24–25；第一行没有 `-1` 后缀；EntryTable.vue:232–239 始终是 input，审核后只是 disabled | 正确 |
| `saveDocument(page)` 默认 ID/文案 | helper:13–21；documentActionRules.ts:67；useDocumentModule.ts:2077 的成功文案含“草稿已保存” | 正确 |
| `auditDocument(page)` 默认 ID/文案 | helper:24–32；documentActionRules.ts:68；useDocumentModule.ts:678,685 为“审核成功” | 正确 |
| `reverse-document` → `risky-action-dialog` → `risky-action-confirm` | 见问题 1；useDocumentModule.ts:705–716 在请求前清空 pending，故弹窗关闭等待正确 | root 修后正确 |
| `form-message` 包含拒绝原因 | StandardDocument.vue:13；useDocumentModule.ts:730；documentApi.ts:552–553 优先 reason；后端 PurchaseReceiptQuantityService.java:161 含“额度不足…先反审核补货入库单” | 脚本 :839–841 的正则/页面等待正确 |
| `purchase-order-quantity-details`、`summary`、`quantity-line-1`、`quantity-note` | PurchaseOrderForm.vue:129–140 | 正确 |
| 订单数量详情 td 索引 1–6 | PurchaseOrderForm.vue:135–140 顺序为累计入、退货、实际净入、待复核、订单净已入、可继续入 | 脚本 :779–780 映射正确 |
| `purchase-in-open-source-selector` | PurchaseInForm.vue:36,73,297–306；先要求已选供应商，脚本已满足 | 正确 |
| `purchase-in-source-selector-dialog/search/query/ok` | SourceSelectorDialog.vue:2,9,15,112，PurchaseInForm.vue:124 给 prefix | 正确 |
| `purchase-in-source-selector-table-core` | SourceSelectorDialog.vue:26 | 正确；像素几何由视觉代理复核 |
| source tbody tr、row checkbox | SourceSelectorDialog.vue:34–38,66–73；TableCore 真实表格行与复选框 | 正确 |
| 七列标题：订单数量、订单净已入库、可继续入库、累计入库、已审核退货、实际净入库、历史待复核退货 | PurchaseInForm.vue:211–217 全部 visible:true；SourceSelectorDialog.vue:43–64；TableCoreHeaderCell.vue:9 实际标题 | 正确；当前标题集合无 hasText 子串二义性 |
| 选源后隐藏且第一行 qty=10 | PurchaseInForm.vue:328–358：写供应商、按剩余量构造行、close；空 starter 被替换 | 正确 |
| `purchase-return-replenishment-open` | PurchaseReturnForm.vue:38–41,75；usePurchaseReturnDocument.ts:58–60,104–113 | 正确；有单号、权限、无忙碌/锁时可点击 |
| `purchase-return-replenishment-dialog`、`preview-status` | PurchaseReturnReplenishmentDialog.vue:2,10 | 正确 |
| `purchase-return-replenishment-credit/before/after-1` | 同文件:15,20–22，以 returnLineNo 拼接 | 正确 |
| `source-in-1/source-order-1` 文本 `${billNo} / #1` | 同文件:17–18 | 文本/ID 正确；入库跳转对象错误见问题 2 |
| `purchase-return-replenishment-reason` | 同文件:34–36；仅 LEGACY_PENDING 或已有 reason 时显示；maxlength=500 | 正确；本 run 生成说明小于500字 |
| `purchase-return-replenishment-confirm`：无理由 disabled、填理由 enabled、复核后 count=0 | 同文件:42；usePurchaseReturnDocument.ts:61–65,124–137；状态 LEGACY_REVIEWED 后按钮 v-if 不成立 | 正确 |
| `purchase-return-replenishment-cancel`：文字“关闭” | 同文件:40；它表示关闭弹窗，不是单据生命周期关闭；submitting 才 disabled | 正确；脚本不依赖按钮文字 |
| `purchase-return-replenishment-review-record` | 同文件:29–31，reviewedBy/At/reason 原文渲染 | 正确 |
| `purchase-return-replenishment-status`、`record-summary` | PurchaseReturnForm.vue:108,111；replenishmentStatusLabel 在服务文件:82–84 | 正确 |

## 确认、关闭、跳转和延迟响应流程核对

- 历史预览先打开弹窗再请求，`openPreview` 监听 GET `/api/purchase-returns/{billNo}/replenishment-preview` 与真实 API :41–42,57 匹配。服务端未确认 before=0/after=10、已确认 before=10/after=10（PurchaseReceiptQuantityService.java:256–266），与脚本 :900,907 匹配。
- 取消/关闭时 `closeReplenishment` 会增加 requestSeq、abort 当前 preview、清 busy 并关闭（usePurchaseReturnDocument.ts:116–122）。故脚本 :923 等 hidden 正确；不会误触单据 `close-document`。
- 确认请求发送 expectedVersion/snapshotToken/trim(reason)（同文件:136–138），脚本理由无首尾空白，与 :932–934 的请求体精确比较一致。
- 确认成功会再次读取真实详情，applyDetail 后关闭弹窗（同文件:147–158）。所以 :935 等 hidden 正确，不能因名称含“记录”而改成留在弹窗里等待。
- 重新打开已确认记录后，status 为 LEGACY_REVIEWED，确认按钮消失，复核记录显示原时间/用户名/理由。脚本 :959–963 与组件匹配。
- “原采购订单”按钮 type=purchaseOrder；在当前退货表单下不符合 App.vue:2537–2541 的特殊 popup 分支，走 :2572–2595 的内部页签与 applyDetail，因此脚本 :968 等父页 `purchase-bill-no` 正确。
- 延迟场景 :1002–1014 的 close 按钮在 previewBusy 时仍可用，因为只禁用 submitting；关闭会中止旧 GET。随后 query/list 换单导致原 PurchaseReturnForm 因 App.vue 的 v-else-if 卸载（:611–612），onBeforeUnmount 会 disposed/resetContext（usePurchaseReturnDocument.ts:211）。新退货单的 preview 状态 REVERSED 对应“已撤回恢复额度”（purchaseReturnReplenishmentApi.ts:84）。`record-summary` v-if reviewedAt 为空，count=0 正确。
- 延迟逻辑注册的是旧单专有 GET path，新单 preview 不会被同一 route 卡住。脚本已明确处理关闭后旧 GET 取消，并在释放前避免 drain，DOM 合同无额外不匹配。此仅静态确认，实际 Abort/route.fulfill 时序仍归真实第三轮证据。

本报告建议在第三轮之前先完成来源 popup 的脚本修正，并由 root 处理/登记来源入库标题错误。未建议更改其他已匹配选择器、共享 helper 或产品路由。
