# A219-R1 独立静态审查：采购入库来源窗口标题

2026-10-05；审查者 a219_browser_review。已读当前 docs/09、docs/12 和直接相关 App.vue。仅只读源码/diff/SHA，唯一写入本 `/tmp` 报告；未修改仓库、运行测试/浏览器或操作 DB/API。

## 结论

**未发现未闭合 P1/P2。** 相对冻结基线 `4f87485f11ac4e1547c1ef140572751b17013016`，唯一产品代码变化为 `frontend/src/app/App.vue:2631–2633` 新增 purchaseIn→“采购入库单”的三行映射，符合 A219-R1 范围。原其他标题、真实来源路由、窗口构造、HTML 转义、明细/高亮、权限和接口均未变。

当前 App.vue SHA-256：`e4f38e0c18059497f911c25434ecb2a0427005676e8c2fa3fef2e9e223147eaa`。本结论只适用于该内容；不表示已完成整条 ERP 来源业务验收。

## 差异证据

- `git diff 4f87485f -- frontend/src/app/App.vue` 只有 `sourceTraceTitle` 内三行新增：`if (type === "purchaseIn") { return "采购入库单"; }`。
- `git diff --numstat 4f87485f -- frontend backend scripts config` 仅 App.vue `3 / 0`，没有其他产品文件变化。当前其他差异为 root 管理的任务/交接/总表及未跟踪归档文档，不是业务实现变化。
- 只读把当前 App.vue 的新增 2631–2633 三行从文本流移除后，SHA 精确等于基线文件 `2c2c4f5ef81fc928df3f871ed63b3bac3c0c1cf816d4b4063020cd4090c2bb3d`。因此不是仅依赖 diff 摘要判断，除该映射外文件逐字节保持。

## 行为核对

| type | 原行为 | 当前行为 |
| --- | --- | --- |
| salesQuote | 销售报价单 | 保持 |
| purchaseOrder | 采购订单 | 保持 |
| purchaseIn | 错误落入默认“销售订单” | 采购入库单 |
| deliveryNotice | 发货通知单 | 保持 |
| salesOrder 及原默认分支 | 销售订单 | 保持 |

`openDocumentFromModule` 中采购退货当前页签 + purchaseIn 的现有条件仍先调用 `fetchDocumentDetail(payload.type,payload.billNo)`，成功后把原 type、真实 detail 和 sourceLineNo 传给 `openSourceTraceWindow`。分支、参数、请求失败处理及其他 document target 路由未改，不新增接口调用或绕过权限。

`openSourceTraceWindow` 仍把 `sourceTraceTitle(type)` 用于 HTML `<title>` 和页面 `<h1>`；这两个实际标题位置都会获得“采购入库单”。日期/状态/部门/往来，以及明细行号、物料编码/名称、数量、剩余、备注仍取原 detail；原行高亮仍以真实 lineNo 与 sourceLineNo 匹配。没有改变金额、数量、生命周期或来源定位。

`escapeTraceHtml` 及所有调用位置未变，仍转义 `& < > " '`；窗口仍使用原 `window.open("", "_blank")` 和原 HTML 写入路径。新映射只返回固定静态字符串，不处理用户输入、不改授权逻辑。

## 验收边界

root 的一次前端构建和另一代理从真实函数提取的无网络渲染核查由各自证据证明，本报告没有执行或提前将其标为 PASS。无网络自造样例可核对标题、HTML 和高亮，但不能替代恢复 A219 后的真实 ERP 来源点击/数据链路。

A219 主包仍未验收。A219-OUT-01/02 不在本次范围，没有修改、重跑或闭合它们；本报告不主张 full、区域、push 或上线完成。
