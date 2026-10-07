# A220-R19 单脚本粘贴合同准备（只读，未实施）

结论：test-only 路线成立。当前产品的 ≤500 大小写兼容与 >500 明确拒绝是同一既有合同；R19 可只改 `scripts/a210-material-capability-regression.mjs` 的真实动作观察、拒绝证明及成功断言，不必改产品、增加测试钩子或缩小候选域。本稿不是源码接受、运行准备接受或实际 PASS。

本次只读当前 docs09/docs12、直接表单/候选源码与既有直接合同。docs12 当前为 idle，R18 第2检查点收束，R19 尚未激活；主 11/11、full 4/4、原18包12/18及原 FAIL 不变。未执行测试、Git、DB/API、浏览器或运行态操作。

## 1. 已有实际源码合同

- A210 `formCases:268–275` 恰好12表单；`verifyDocumentForm:289–293` 目前无条件要求两行小写粘贴成功，是需对齐之处。原完整选择器、精确输入、能力/未审核/禁用/缺失负例及后续生产选择器、字典、部门和 HTTP 单据守卫全部保留。
- `masterCandidateApi.ts:85–107` 每次列表查询都先校状态/分页/total，再在 `total > 500` 拒绝。`115–139` casefold 扫描明确禁止关键词、code/name/spec 缩窄，须完整 eligible 域且唯一后再按原编码回查。`142–174` 先物料后仓库，逐行执行且 exact 请求有缓存；并非每次动作必然发出两类请求，更不是固定每行相同请求数。
- `useDocumentModule.ts:1160–1220` 与独立销售出库 `useSalesOutDocument.ts:915–970` 都先 await 实际 candidates；失败只赋 message 后 return，成功才 splice/push 原 form.lines 并显示 `已粘贴 2 行分录`。因此可以同时验证真实拒绝提示和完整分录不变，不需要调用 composable 或改其状态。
- `StandardDocument.vue:12–13` 暴露现有 `data-testid="form-message"`。不得把任意 toast、timeout 或仅含“500”的错误当作合格拒绝。

## 2. 本次真实请求观察的最小接线

在完成原精确选择、稳定基线后，于真正 `paste()` 之前安装页面 request/response/requestfailed 观察器，分配本地 actionId。仅观察本次新发出的 Request 对象；不是响应到达时间落入窗口便接纳旧请求。实际浏览器 fetch 是 `listApi.ts:137–160` 的相对 URL，exact origin 应为当前页面且等于冻结 frontend origin，不应误用独立 API 客户端的 8080 origin。

固定路径仅 `/api/lists/product-master-list` 与 `/api/lists/warehouse-master-selector`。同步 request 事件校验 GET、精确 origin/path、无请求 body、查询参数唯一且形状正确，登记该原 Request 及一个有界终态 promise，并立即经既有 `observeResponse()` 加入 `pendingResponses`、观察拒绝。response 必须关联这个 Request；其原 `finished()` 与完整 body 读取也属于同一受控操作。同步 throw、requestfailed、body 拒绝、非200、坏 JSON、超时都失败，不改为“限流拒绝”。只给真实请求建任务，不预先等待可能不存在的 product/warehouse response。

继续使用现有15秒动作上限；动作失败时不能遗留一个永远等不存在事件的 deferred。实际请求待到 response/body 完成或 requestfailed；期限到达保存失败并走原 finally/browser关闭及已登记操作收束。监听器不能在首个 response 后移除。最终 drain 必须循环看到没有新登记及没有未终结任务，不能只对第一批 Set 快照做一次 Promise.all；动作终点还必须由真实 form-message/完整分录目标判定。不能只靠 HTTP headers 或某个“空闲毫秒数”宣布业务回调结束。

每个响应读取完整 body，在内存校验并生成安全摘要：listKey、actionId、本动作请求序号、status、page/pageSize、total、行数/ID去重、mandatory filters、是否 casefold scan、bodyComplete。无需保存全部外部候选行、Cookie/headers、原异常正文；public 只存固定字段和必要摘要/hash。

**精确识别 scan：** keyword 必须为空字符串，pageSize=100、sortField=code、sortOrder=asc；columnFilters 精确等于当前用途的 mandatory 集合，禁止多余 code/name/spec/其它缩窄。物料要求 status=启用、auditStatus=已审核及 selection 对应 isSale/isPurchase/isInventory/isProduce=是；仓库只要求启用/审核，没有产品能力条件。顶层 status 也必须启用。exact lookup 请求允许当前粘贴原值对应的 code/name 等于条件，不能把 exact 子集 total 当作全域阈值。

**>500 分支强证：** 本次确有相同 Request 的 HTTP200 完整 body、合法安全整数 total>500、page=1/pageSize=100、正确 eligibility/no narrowing，以及与该 total 完全一致的既有错误全文。按真实顺序，若物料先拒绝，无仓库请求是有效未到达事实；不能伪造仓库观察。其它状态、分页漂移、缺响应、冲突或坏结构均不能落入该分支。可以额外验证返回 rows 的 eligibility、唯一ID及完整第一页，而不改变服务器阈值合同。

**≤500 分支：** 不 catch timeout 然后转 exact 重试；没有被证明的 over-limit 就仍须两行小写成功，完整扫描各页/total一致、唯一匹配及 canonical exact 回查可由本动作请求序列核对。product 与 warehouse 的阈值独立：物料≤500但仓库>500仍是后者明确拒绝；不得把产品总数单独当作整个动作能成功的充分条件。

## 3. 只读获取12表单真实全行的方法

12个业务 Form 都在模板第12行把 `document.form` 直接传入 DocumentForm；第13行传当前 testPrefix。`DocumentForm.vue:265–279` 声明 form.lines；`142–144` 再把同一数组传给 EntryTable。无需业务 wrapper 的 defineExpose，也不依赖 script-setup 的 setupState 解包细节。

从当前唯一、可见 `${prefix}-line-product` 输入取得只读 ElementHandle/JSHandle，沿实际 DOM 节点 `__vueParentComponent` 的 `.parent` 链查找拥有匹配 `props.testPrefix`、`props.form` 和数组 `props.form.lines` 的 DocumentForm 实例，并核实它与 EntryTable `props.lines` 为同一数组。可将实际 type.__name/uid 作为附加定位证明；不得只靠第一个带 lines 的对象。若 dev/runtime 不暴露该内部实例或关系不唯一，明确失败，不能退化为只查 DOM 两个输入，也不能注入属性/调用组件方法来获得数据。此可达关系已有源码依据，实际内部暴露仍由未来本次浏览器动作确认。

将只读 JSHandle 保留为测试侧引用，可在拒绝后核同一 component uid/form、同一 lines 数组和逐行对象引用、相同行序/行数；无须向 window/Vue 写入任何缓存。只序列化 `form.lines` 自有数据，不遍历整个组件、context 或会话。应完整遍历实际行的 own keys，以稳定递归规范化保存所有值，保留 undefined/缺字段、数组顺序/空位及数字类型的区别；不采用 JSON.stringify 丢 undefined 的弱快照、不用固定列白名单。异常类型/循环等未建模值 fail closed，不静默删除。

尤其 `app/documentModel.ts:28–90` 的真实 OrderLineForm 比 `EntryLine` 更完整：lineId、productId、来源订单/行/计划身份、数量单价税额、重量、执行/库存量、盘点 pending/error/baseline 等都必须包含。EntryTable 的 WeakMap row key（907–915）不是持久行 UUID，不能当成数据身份，更不能调用其生成函数制造“只读”证据。草稿缺少 lineId 本身允许，但前后缺失状态和已有身份均须相同。

**基线时点不能过早：** 盘点 `useStockCountDocument.ts:206–282` 会在选择后120ms调度账面量读取并更新 lineId/baseline/执行量。在本次 paste 前等待该真实 pending=false 且无 error、原精确选择后已有操作终结，再读全行；不能把旧选择的迟到更新误算为本次拒绝修改，也不能从快照中删掉这些字段。这里只观察既有状态，不主动调用刷新接口或改行。

拒绝判定必须同时满足：完整请求强证、精确可见错误及组件 message 一致、没有本动作成功回执、前后全部行数据/身份/行数严格相等。错误出现后仍完成本动作请求/body drain，再复核当前 message/快照，避免仅截取一个中间画面。若动作前恰有旧 `已粘贴` 提示，应记录其旧值和后续变化而不是修改 message；当前流程第一次 paste 前通常尚无该成功提示，不能把假定当证据。

## 4. 拒绝后的精确成功及 native 记录

仅在上述 >500 拒绝全部成立后，执行第二个独立 actionId 的真实原大小写两行粘贴：late420/warehouse/2/10 与 late419/warehouse/3/11。不得 fill 或直接赋 form.lines 代替粘贴。它也须完整请求观察并校 exact 返回唯一自有 UUID。最终真实模型与可见 UI 同时要求两商品 canonical code/精确 productId、两行 warehouse、qty=[2,3]、unitPrice=[10,11]，以及准确 `已粘贴 2 行分录`；当前可见输入支持哪些列便核哪些，隐藏价格以同一真实行模型核验，不强开产品布局配置。

所有12项、原顺序和原后续负例不变：sales-quote、sales-order、sales-out、delivery-notice、purchase-order、purchase-in、other-in、other-out、stock-transfer、stock-count、material-issue、product-in。对应 prefix 为 sales-quote/sales/sales-out/delivery-notice/purchase/purchase-in/other-stock-in/other-stock-out/stock-transfer/stock-count/material-issue/product-in。stock-count 取实际 count variant 的 config.testPrefix（StockCountForm:217–234），不能误定位 gain/loss。

native.browser 每个完整表单记录真实 mode：`lowercase-success` 或 `lowercase-limit-refused-then-canonical-success`，分别记录 lowerAction/canonicalAction 的请求摘要、实际 cap listKey/total、before/after fullRows count/hash、identity保持、拒绝message及无成功回执、最终两行强值。成功表单才 push completed case，失败 partial 另明确记录；不能继续统一声称 `pasteInputCase:lowercase` 已成功。必须保留真实截图/原生唯一结果/source/run 时间及原 cleanup 证明。

## 5. 最小验收和不扩大范围

现有 `scripts/tests/a210-master-candidates.test.mjs:88–168` 已直接转译真实 masterCandidateApi/entryPaste（仅 list fetch 模型），覆盖阈内全分页、620>500拒绝后精确成功、跨页歧义/漂移及两行小写商品+仓库与2/3、10/11。产品来源未变，可按冻结证据做一次适用性承接；缺失可信实际记录时按任务合同首次针对性执行，不能声称本稿执行过。它不能替代新增浏览器观察接线、Vue模型关系及实际12表单验证。

R19允许源限 A210 脚本；测试观察器可局部实现，不改 shared runtime/auth/manifest、候选产品 API、Vue组件或500上限，不 mock 真浏览器。激活时声明 full0、commit10 及一次实际 A210 selected；通过并安全闭合后才按后续冻结计划补原余10，不重跑41/119、不授第五full/MAIN12、不关闭A210主包旧责任。新增观察接口不可达、真实响应形状异常、分录漂移或任一原断言失败必须保持 FAIL 并精确记录。

## 当前直接来源 SHA-256

| 路径 | SHA-256 |
| --- | --- |
| scripts/a210-material-capability-regression.mjs | 3b30579035d6ce0115cc5cb99c493df037f4be39730f19d92adae3e1a628dbb6 |
| frontend/src/services/masterCandidateApi.ts | 821db9d18d091decea67f5095fe0f27566657a1c5d7f4fc2cffa818e8d661f57 |
| frontend/src/modules/documents/useDocumentModule.ts | a1ab22053f503cf69c6b9746f60fef0a891c3bfcffb68727e4d68b5b80dcf0c2 |
| frontend/src/modules/sales/sales-out/useSalesOutDocument.ts | 15a664d55b6ab7ab489cd5ab91f00526bd8d7679e87b08744123b147ab1b9627 |
| frontend/src/components/DocumentForm.vue | 2d785a9a1c549cb9e9fa2b25939bf8c4d54870788a185d394b016d0fce18acf5 |
| frontend/src/components/EntryTable.vue | a14018b5db008346000032afc53df4b27a4541aa27a91809c20be23f02306c67 |
| frontend/src/app/documentModel.ts | d60797511e48b06133b966b6b9606ebaa25f7ce65524d7d112f563382417005a |
| frontend/src/components/entry-table/types.ts | 036e03e368e59493885e707487e0ab34feb491942b3f6cc64f7f05014dbfd091 |
| scripts/tests/a210-master-candidates.test.mjs | 0ec3a2745330ef4ae8d968ef6d3f028c4072a05d18c0cc5a4eda63e94791b29d |

只读准备完成；未实施、未运行、未确认 R19 或 A210 实际 PASS。
