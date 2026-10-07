# A220-R19 真实粘贴合同源码独立审查

A220_R19_SOURCE_STATIC_ACCEPTED

结论：当前最终字节未发现阻断；可进入本包约定的直接门禁、干净来源冻结及单项真实补验。此结论仅为静态源码接受，不是 A210/R19 实际 PASS、运行 ready 或主包验收。

最终受审源码：`scripts/a210-material-capability-regression.mjs`

SHA-256：`55f9a0905222245359fa3e2fef860387e3eeebc3203d9c59c9122b3a08d1e176`

本次只读当前 docs09、docs12、R19计划、该脚本实际 diff 及直接生产源码。未执行测试/门禁、DB/API、浏览器、运行态或 Git 变更；未读私有凭据；仅写本报告。审查中源从 c0a9cd2b 经 825595ce 更新为上述冻结字节；已核最后两项增量，结论不绑定中间来源。

## 具体核对

1. **范围与12表单保留。** 实际 diff 仅在原 paste 帮助函数后追加观察/快照/合同函数，替换原无条件小写粘贴块及 native 字段。480–486 保留原12项及顺序；488–519 保留完整选择器、精确选择自有 lateSecond UUID、能力/未审核/禁用/缺失候选等负例。738–747 仍完整执行12表单、3生产选择器、字典、同名部门、HTTP单据守卫及浏览器错误断言。seed、所有权持久化、业务清理和身份闭合代码未被此 diff 改写。

2. **真实请求与过滤合同。** 343–412 在 paste 前安装 request listener，只给实际出现的产品/仓库 Request 创建任务。请求开始时登记，而非接受动作前旧请求的迟到 response；372–376 将 response/finished/body 绑定原 Request。355–371 核 frontend origin、GET、无 body、唯一且固定 query keys、空 keyword、100/page、code升序及启用状态；物料按 selection 核能力/审核/启用，仓库按 all 核审核/启用。casefold 的 columnFilters 必须完整等于 mandatory，不能追加任何缩窄；exact 仅允许本次两物料/仓库编码及其小写对应的 code/name 等于条件。377–387 核完整 JSON、页号、total、实际页长、ID唯一和行 eligibility，公开保留摘要、body hash及行ID，不输出原 response headers/Cookie。

3. **不会等待不存在的仓库事件。** 真实 Request 的异步 task 当场加入既有 pendingResponses，并立即观察拒绝。没有预建两个 waitForResponse 去等可能不发生的 product/warehouse 请求。网络失败通过 request.response 无有效响应或 finished/body 拒绝失败；403/其它状态、形状/JSON错误不会变成限额通过。395–408 动态检查新增任务、完成全部现有任务并传播失败，用同一动作15000ms deadline；超时没有丢弃原 task，其仍由全局 pendingResponses 保留。异常路径最终先关浏览器、再收束已登记 promises，并保持原 client/fence CLOSED0/业务/身份清理次序（755–772）。`pendingResponsesSettled` 的意义仍是 settled，不能在实际报告里泛化为每个失败请求均成功读完 body。

4. **完整实际模型与身份。** 271–302 从现有输入 Vue parent 链按 prefix 核唯一 DocumentForm 与 EntryTable，并核 form.lines 与 props.lines 同一数组；无产品 hook、属性赋值、组件业务函数调用或虚构 window 数据。304–333 对实际全部 own keys 递归带类型编码，保留 undefined、缺字段、数组 length/空位/行序和 -0；未知 prototype、accessor、symbol、非有限值或循环明确失败，不静默删列。lineId、productId、来源和盘点字段随实际行整体覆盖，未用 EntryLine 接口白名单缩减。拒绝时核 form、lines、逐行对象引用、uid及完整编码相等，成功时允许 splice/push 后新行身份并强核两实际 product UUID。

5. **盘点旧操作稳定。** 299–300 等待已有行的 stockCountBookQuantityPending 不为 true，并拒绝任何 bookQuantityError 后才取得 before 编码。当前 `useStockCountDocument.ts:206–282,295–316` 是先置 pending=true 再120ms调度并在写回时清除；没有为等待而触发新查询或删去行字段。成功新粘贴的盘点账面查询是既有后续行为，当前强值证明只声称商品/仓库/qty/price和粘贴成功，不应把此瞬间截图另称完整盘点审核验收。

6. **>500 拒绝不能吞掉别的失败。** 438–449 只有精确成功提示或既有完整限额提示能成为动作终点；随后先 drain。进入拒绝分支必须恰有一个实际 casefold scan/page1/total>500，且真实 UI、组件 message 与该 total 错误全文一致。完整全行编码、行数/身份不变和 no-success 观察同时必需。timeout、歧义、分页漂移、坏响应或其它错误不会进入 canonical 重试，直接保留 FAIL。没有以环境条数预判/跳过操作，也没有靠旧547截图当本次事实。

7. **两种成功模式与强值。** 拒绝证明后才执行独立 canonical 动作，并要求实际请求均为 code exact/total1（454–460）；≤500分支仍对原小写实际粘贴要求成功，检查每轮 scan 的全部页、total一致及跨页ID唯一（465–473）。414–424 同时核可见两行商品、仓库、qty2/3及真实模型 productId/code/warehouse/qty/unitPrice10/11，组件与可见成功提示一致。native 用真实 mode、lowerAction/canonicalAction、before/after及实际响应摘要替换旧统一 `pasteInputCase:lowercase`，没有把 canonical 成功伪称小写成功。

8. **最后修订有效。** 283–294 的 MutationObserver 只观察已有 DOM/当前 message 与旧文本值，消息数组和 observer 保存在测试侧 handle，不更改 Vue 状态；449 明确拒绝观察到粘贴成功提示。427–478 已把 baseline snapshot/断言置于 try 内，lower 使用可选 stop，前置失败也执行 observer disconnect 与 handle dispose；documentRows 自身的等待失败另有同样释放。最终源相较中间版只补这些测试观察/释放动作，没有扩生产执行面。

## 仍须由真实补验确认的边界

- `__vueParentComponent` 是现有 Vue 运行时内部入口，源码给出了 props 关系；本报告没有执行浏览器，不能预先声称12种实际渲染均可达。缺失/歧义会明确 FAIL，代码没有降级为只看两个 DOM 值。
- onRequest 对本动作窗口同路径请求严格拒绝非 paste 的 page20/其它查询。原选择后焦点移动会发仓库内联查询，但当前接线先完成选择/获取模型后才安装 listener；本报告不拿静态推理冒充本次浏览器时序证明。如果真实出现晚发的内联请求，现代码会安全失败，须按记录定位，不能把条件改成忽略不符合预期的请求。
- DOM observer 证明的是实际 DOM/message 观察，不等于监视每一次从未渲染的 Vue 赋值；此处与完整模型不变和固定源失败即 return 一起用于拒绝证明。不能由其声称所有应用提示或其它页面行为都经过验证。
- 直接候选模型合同只能证明原产品模块的阈值/解析合同，不能替代新增 request/真实 Vue 接线。实际 selected 必须核12完整case、8API及原其它UI/HTTP守卫、唯一原生结果和本轮图片，以及原完整自有清理与父十项；不能仅以 process exit0 或父十项升级业务。

当前没有要求扩大源码路径或提高超时的具体阻断。不修改产品500规则，不 mock，不降低原单据/生命周期/权限断言。R19尚未验收，原R18 FAIL/10未执行、主11/11/full4/4和18包12/18保持；无第五full/MAIN12授权。

## 直接生产及任务来源

| 路径 | SHA-256 |
| --- | --- |
| docs/12-当前批次验收清单.md | 58ce652fc2b8ae728381a8b6fe868c1256b07a8420bc5876d05efa9363e715da |
| docs/plans/erp-remediation-a220-r19.md | 647159c76c5c2d6887829f48cb966f04d5a49a935348936b0118fbbbb0728382 |
| frontend/src/services/masterCandidateApi.ts | 821db9d18d091decea67f5095fe0f27566657a1c5d7f4fc2cffa818e8d661f57 |
| frontend/src/modules/documents/useDocumentModule.ts | a1ab22053f503cf69c6b9746f60fef0a891c3bfcffb68727e4d68b5b80dcf0c2 |
| frontend/src/modules/sales/sales-out/useSalesOutDocument.ts | 15a664d55b6ab7ab489cd5ab91f00526bd8d7679e87b08744123b147ab1b9627 |
| frontend/src/components/DocumentForm.vue | 2d785a9a1c549cb9e9fa2b25939bf8c4d54870788a185d394b016d0fce18acf5 |
| frontend/src/components/EntryTable.vue | a14018b5db008346000032afc53df4b27a4541aa27a91809c20be23f02306c67 |
| frontend/src/modules/inventory/stock-count/useStockCountDocument.ts | 4a85e6cd550b5dd4b8cceafabb3aad190818297e64364b0b452b60b69aa41ad3 |

实际门禁结果、本轮单项执行和清理终态不在本静态报告中预写 PASS。
