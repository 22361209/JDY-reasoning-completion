# A219 首次真实专项选源查询超时：只读诊断

2026-10-05；审查者 a219_browser_review。父 run `095b9c348e3e45c48d41f5e970693803`；child `A219-b542c1fc83b9a0c6`。未修改仓库、运行测试/浏览器、调用 API/DB 或干预父套件收尾。唯一写入本 `/tmp` 报告。

## 结论与归属

失败版本新增专项脚本在输入供应商后立即按 Tab，没有等待异步候选并证明供应商已完成选择。候选仍加载时 Tab 不会选择/关闭菜单，后续回包留下供应商候选浮层；该浮层高于选源弹窗，拦截查询按钮。实际失败日志和失败源码相互吻合。root 的窄修已经独立静态复核，见文末；尚未在本审查中运行修复版本。

建议只窄修新增脚本的供应商选择步骤：等待唯一精确候选、真实点击选中、核对编码和名称、等待候选菜单隐藏，然后才打开选源。无需改变业务数量、查询接口或全局 CSS。现有证据不支持将此失败归为 A219 新增数量 UI 回归；它是新脚本遗漏等待/选择步骤，触发原有浮层关闭和层级行为。原有 UI 在“候选返回前快速 Tab，再开另一弹窗”路径仍有实际交互隐患，不能称页面完全无问题；若要整改该共享行为，应另行记录范围，不能在当前脚本 diff 顺手改全局浮层。

原失败保留。是否完成全部父收尾由 root 确认，本报告不代替其收尾验收。

## 实际运行证据

恢复目录：`/var/folders/97/7tqts6sx2hl16hrmyjjzmy6m0000gn/T/jdy-a219-b542c1fc83b9a0c6`。

- `0069-before-cleanup.json`：privateFailure phase 为 real-source-replenish，TimeoutError，`purchase-in-source-selector-query` 已解析到真实“查询”按钮；按钮 visible/enabled/stable，Playwright 反复报告 `<span>A219-b542c1fc83b9a0c6供应商</span>` 来自 `.business-page.document-page` 子树，intercepts pointer events。此记录 unknown=false、recoveryFailed=false，未显示未知写入。
- `0068-browser-read-receipt.json`：打开选源时的真实 GET `/api/lists/purchase-order-source-selector` 完整回执 status=200，按该 run 供应商过滤，total=1，原订单 CGDD000001/1、sourceQty=100、receivedQty=90、remainingQty=10、gross=100、returned=10、net=90、pending=0。因此已成功进入正确原订单来源查询；失败发生于随后输入订单号后的点击，不能把它误报成采购数量或源候选 API 失败。
- `verification/a219/b542c1fc83b9a0c6/result.json`：child ok=false，失败阶段 real-source-replenish，unknownWrite=false、recoveryFailed=false，截图数量 0。开始 `2026-10-05T08:23:59.390Z`，结束 `08:28:05.907Z`。本次没有失败时截图或 DOM，不能声称已用图像观察到 Tab 当刻的候选时序；时序根因依据实际遮挡日志和以下可达源码链推导。
- 当前脚本及直接 Vue 的 SHA 与该 run sourcePins 一致，诊断针对实际失败源码。

## 可达源码链

1. `scripts/a219-purchase-return-replenishment-regression.mjs:785–790`：新建入库表单后 fill `purchase-in-party-code`，紧接 `.press('Tab')`；未等待候选请求、未点击/确认具体供应商、未核对 `purchase-in-party-name` 或菜单隐藏。然后打开选源、填写搜索词并点击查询。
2. `useDocumentModule.ts:1118–1155`：`searchMasterOptions` 同步设置 activeSelector，清空候选，再异步 fetch。候选回来只检查 requestSeq 和 activeSelector，所以输入已失焦但 activeSelector 仍保留时，候选仍会显示。
3. `useDocumentModule.ts:1187–1207`：只有 activeSelector 匹配且候选非空，Enter/Tab 才 preventDefault 并 chooseSelectorOption。候选尚空时直接 return；本次立即 Tab 可直接移动焦点，没有完成选择。
4. `FieldRenderer.vue:23–26` 发出 lookupBlur，但 `DocumentForm.vue:74–96` 没有接收 lookupBlur；所以失焦不会在该文档使用方式中清空 activeSelector。正确选择会在 `useDocumentModule.ts:1227–1236` 同时写入 partyCode、partyName 并清空 activeSelector，晚到旧候选也因身份检查不能重新打开。
5. `PurchaseInForm.vue:297–307` 打开选源只要求 partyCode 非空，不要求 partyName 已解析，也不主动关闭旧 master selector。输入代码即足以成功发出首个选源 GET。
6. `FieldRenderer.vue:39–50` 的候选名称恰渲染为按钮内的 span，位于 DocumentForm/StandardDocument 子树，与错误日志拦截元素形态、内容和祖先完全匹配。
7. `base.css:2997–2999` 的 `.master-lookup-menu` 为 absolute/z-index 80；`:4253–4259` 的 `.modal-mask` 为 fixed/z-index 30。SourceSelectorDialog 使用此 modal-mask，残留菜单可以在其上方命中鼠标；实际日志已证明本次发生了遮挡，不只是理论层级比较。

## 为什么不直接改 A219 产品 UI

只读比较 `git diff 608a9bf1 -- FieldRenderer.vue SourceSelectorDialog.vue base.css DocumentForm.vue`（使用完整仓库相对路径）无输出。这四个控制菜单渲染/blur/层级的文件相对本包激活基线未变。

PurchaseInForm 的 A219 diff 是数量说明、列、汇总名称和数量显示；openSourceSelector/供应商选择绑定没有变化。共享 useDocumentModule 的 A219 diff 为采购退货响应上下文保护与采购订单新增数量字段；此次涉及的 searchMasterOptions、handleSelectorKeydown、selectPartyOption 均未改。

没有旧版本实时像素对照，因此不声称已证明所有布局位置完全相同。但现有代码差异不能支持“新增 A219 层级逻辑破坏”的归因；在验收脚本中完成既定的真实供应商选择就是当前最小依赖修复。

## 最小修复建议（尚未由本审查执行）

在 `selectAndReceiveTen` 内将直接 Tab 改为以下真实交互序列：

1. fill 编码后，定位该 input 所在 `.master-lookup-control` 下的 `.master-lookup-menu`，等待其中包含本 run 唯一 supplier code 的候选按钮可见。
2. 断言只有一个匹配候选，其 strong 文本严格等于 supplier.code，名称 span 严格等于 supplier.name。用正常 click 选择它，让真实 `selectPartyOption` 完成编码/名称和关闭行为。
3. 用现有 waitValue 分别核对 `purchase-in-party-code`、`purchase-in-party-name`；等待该菜单 hidden，drain 相关请求，再执行原选源打开与查询逻辑。
4. 保留原来源 GET/字段、数量、正常点击和全部业务断言；不要 `force: true`、直接 dispatch/click JS、隐藏/删除 DOM、静态等待若干毫秒或修改 z-index 来绕过现有遮挡。

后续可接受证据：同一标准专项的新 run 中真实供应商 code/name 与菜单关闭先被确认，正常选源查询点击收到新 GET 200；随后原单 10 额度、保存/审核及全量清理照原合同执行。此报告没有运行该修复，旧 FAIL 不能改为 PASS。

## root 窄修最终复核

最终浏览器脚本 SHA-256：`2f9aa6bd08a3b6c3adaaaa5448aad6e18c2d34669a63a0b43db29f08afbbbb9d`。

只读复核 `selectAndReceiveTen` 的八行供应商步骤：supplierInput 父 span 恰为 FieldRenderer 的 `.master-lookup-control`；其中精确定位 `.master-lookup-menu`，等待 code+name 匹配的唯一按钮，随后分别断言 strong/span 的完整文本。正常 click 会触发原来的 `@mousedown.prevent lookupSelect`，进入正式 selectPartyOption；代码等待菜单 hidden 并核对只读 party-name 与编码后才进入原选源流程。没有使用 force、DOM 修改或固定延时，也没有放宽来源、数量、API、截图和清理断言。此次窄改与诊断一致，未发现新的 P1/P2。

root 通报 targeted-01 父套件已退出并发布当前 FAIL，八项父收尾全部 true、锁释放、该 token 的 14 表/身份/92 表 schema 已清理；本审查没有独立操作或代为验证这些收尾。root 同时将既有异步 Tab/blur 浮层行为登记为 OUT02 独立候选。原失败和恢复证据保留，后续专项运行与可见点击成功仍须由标准门禁证明。

## SHA-256

| 文件 | SHA-256 |
| --- | --- |
| scripts/a219-purchase-return-replenishment-regression.mjs（失败源码） | 8a71ead374aee5f7a9634848a37e8c3519e21710afcda28520c219c95cdc7009 |
| scripts/a219-purchase-return-replenishment-regression.mjs（窄修最终） | 2f9aa6bd08a3b6c3adaaaa5448aad6e18c2d34669a63a0b43db29f08afbbbb9d |
| frontend/src/modules/documents/useDocumentModule.ts | 4836004269643fc15d6cd33304b3b6e176257f381f392c6221075605cffcaebd |
| frontend/src/modules/purchase/purchase-in/PurchaseInForm.vue | 6186b9d5b27705be375d66442c1a7ba1460bb342cbd2ef48310e941d4660795e |
| frontend/src/components/DocumentForm.vue | 668e7d11b381d1ddc3d41aee6bc3bd631ed62a529f0098940763f25a0c5a3798 |
| frontend/src/components/SourceSelectorDialog.vue | ff414193853df12d91435f59471e327d97ab9c7469bf4e1c91ab3169a6a7e535 |
| frontend/src/components/fields/FieldRenderer.vue | e7df41c01e82d99f7a1d93ec14d668da179ad567beeca2f9cef9afdb62b14ce2 |
| frontend/src/styles/base.css | dd0e8c07b7cce8b1fc5341c82172512bab3b6b1abbfc9ea2392a6c487d31ba65 |
| private 0068-browser-read-receipt.json | bc6cb58798d9f6a41e4aef4765a7b52dead0da2ac60b1531dc728ccc010f6668 |
| private 0069-before-cleanup.json | 7b3131ed00508748b0126b564f6dd7cbe23f44c6b51bbca3a5d4f8e92f074d60 |
