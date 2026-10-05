# A219 前端独立静态 review

- 审查时间：2026-10-05（Asia/Shanghai）。
- 审查人：a219_backend_design；未审查本人后端实现。
- 基线 HEAD：`608a9bf1e5ca3dcec99b51ab8bed6b86fb79fdc6`。
- 范围：本包 12 个前端文件（10 个 tracked diff、2 个新文件）；同时只读核对 DocumentForm/StandardDocument、App 导航和账号切换、通用详情标准化、列表单元格的直接调用路径。
- 限制：仅静态阅读及 diff/源码 hash；没有编辑项目，没有执行构建、测试、浏览器或数据库。下面是可按步骤验证的静态缺陷，不声称已运行复现。

## 结论

最终静态复核：P2-FE-01 已由 root 精确修复并经独立差异复核闭合，当前未发现未闭合 P1/P2。其余新增复核、身份防迟到、数量字段与权限路径未发现额外阻断。此结论不代替 root 的构建和真实页面门禁；root 通报前端 build01 已 PASS、窄修后补一次 build02，本审查者没有运行构建。

## P2-FE-01（已闭合）：审核/反审核后的详情刷新失败会清空整张退货单明细

以下为初审源码 `e4474df3101fbc3dc7b83d9e712c770ca496b65bd2319e3fb7c8de60c9fd0fb0` 的发现记录；最终修复证据见本节末。

- 新触发位置：`frontend/src/modules/purchase/purchase-return/usePurchaseReturnDocument.ts:28`，新增 `reloadAfterLifecycle: true`。
- 直接调用位置：`frontend/src/modules/documents/useDocumentModule.ts:678`、`:726` 在采购退货审核/反审核 POST 成功后调用该模块词法作用域内的 `loadByBillNo`。
- 缺陷位置：同文件 `:467` 在 GET 前执行 `if (!usesStockCountProtocol) form.lines = []`；`:473-476` 在 GET 失败时只写 message、直接返回 false。采购退货的 wrapper `loadByBillNo` 不会接管这里的词法调用。
- 静态复现步骤：打开一张有明细的采购退货草稿；让审核 POST 成功、紧接的详情 GET 返回 500 或断网；页面保留此前 DRAFT 状态，但明细已全部清空。反审核 POST 成功而详情 GET 失败也同样发生。此前采购退货没有生命周期 reload，该新增开关把旧 loader 的破坏性预清空带进本包生命周期链路。
- 影响：服务端已经完成审核/反审核，UI 却丢失可核对的原明细，且只显示泛化详情错误；不符合本包拒绝/失败保持输入与明确已执行结果的交互合同。该问题不是服务端数量回滚失败。
- 建议最小修复：精确 purchaseReturn 在加载完成前保留当前表单；生命周期写入成功后的刷新失败要明确区分“动作已成功、详情未刷新”，避免显示成动作失败。不改其他单据的既有行为。
- 建议验收：退货 audit/reverse 两条路径分别让 POST 成功后 GET 失败，证明原明细/输入仍在、提示不否认已成功动作；随后重新打开可取得真实状态。补一条加载期间切换单据/新增后旧 GET 不覆盖新单。

### 窄修复核闭合证据

- `useDocumentModule.ts:468` 改为仅 `!protectsResponseContext` 时预清空；保护集合仍严格是原 stockCount 系列加本包 purchaseReturn，因此其他单据路径与修复前一致。
- `:681-684` 在采购退货 audit POST 成功且当前请求身份有效之后，同步本地 AUDITED 并清 dirty，再取详情。
- `:733-736` 在采购退货 reverse POST 成功且当前请求身份有效之后，同步本地 DRAFT 并清 dirty，再取详情。
- `:475-478` 采购退货有已成功动作消息但详情 GET 失败时，保留所有原明细和已确认状态，显示“动作成功；单据详情刷新失败：…”，没有把成功动作伪装成失败。
- 延迟 GET 的 revision/session/完整 form/disposed 检查保留；新增、另单 applyDetail、会话切换或卸载仍使旧响应失效。外层历史复核 hook 的 status watch 只重置预览状态，不会改变 base load 捕获的 form 内容，因此没有发现此次先同步 status 引入新的覆盖竞态。
- 最终共享文件 SHA-256：`4836004269643fc15d6cd33304b3b6e176257f381f392c6221075605cffcaebd`。

## 已核对的行为

1. **历史明确复核。** 页面独立按钮及弹窗包含来源入库/原订单行、恢复前后额度、原因、已复核记录；`canConfirm` 同时要求服务端可确认、LEGACY_PENDING、token、已审核、无 dirty、有审核权限且没有编辑锁。新审核/历史待复核/已复核/不适用/撤回/无效来源有独立状态文案。
2. **复核失败保留。** POST 失败保留 `reason` 和当前预览，设置 `needsPreview`，确认按钮停用且要求重新预览；预览 GET 失败保留 reason、清掉不可用预览并提供重试。成功 POST 后详情 GET 失败保留复核记录与原因，并明确“复核已完成并记录”。这些分支不把额度计算搬到前端。
3. **复核请求身份。** API 请求使用编码后的 billNo，回包核验同 billNo、非空 billId、合法安全整数 version。hook 使用 accountSetId + 登录 session key、contextRevision、单号/版本/状态/关闭/冻结以及请求序号；切换上下文、卸载、另一次预览会使旧响应无效，预览 GET 另有 AbortController。
4. **watch/加载链。** public applyDetail/startNew 递增上下文；public load 使用 loadSeq/session，加载阶段抑制预览，应用详情后 nextTick 再取预览。复核成功应用新详情引发 watch 后，旧确认的尾部 refresh 通过 context 比较退出。没有发现该复核成功链重复写额度或旧 token 再次可确认的问题。
5. **共享防迟到范围。** `protectsResponseContext` 只增加精确 purchaseReturn；save/audit/reverse 和 base detail reload 复用会话、revision、完整当前 form 和 disposed 检查。未扩展 stockCount 的文档身份协议、mutation 请求体或其他模块行为。生命周期失败清空已按 P2-FE-01 窄修并静态闭合。
6. **数量与失败边界。** 新 API 和弹窗使用服务端十进制字符串，只移除尾随零；订单展开表/入库来源新四字段也保留字符串，列表单元格直接显示服务端值。累计入库、全部审核退货、实际净入库、历史待复核退货、净履约与可继续入库均有各自字段/文案；无客户端额度运算或新增字段回写保存 payload。
7. **权限与锁。** 按当前前后端冻结合同，按钮和确认均检查 `purchase.return.audit`，确认另检查编辑锁；POST 期间表单只读、弹窗关闭和来源链接停用。账号切换在 App 已执行整页 reload，不能把未按账套分键的既有一般单据缓存直接认定为本包可达跨账套漏洞。
8. **来源导航。** 新弹窗按实际 sourceInNo/sourceInLineNo 与 sourceOrderNo/sourceOrderLineNo 发出既有 `requestOpenDocument`；来源为空时不产生链接。源码链路能携带行定位，不拼造单据身份。

## 既有行为/验证限制（未列入本包新缺陷）

- 采购入库选源原有 `sourceQty/receivedQty/remainingQty` 仍调用通用 `formatQty`，其小数格式为两位；订单表单原有 executedQty/remainingQty 先转 Number。新四数量字段和复核弹窗没有此转换。本次没有把该既有 formatter 扩为通用精度整改，也没有把新 UI 的字符串展示误报为丢精度。
- App 已有采购退货→采购入库来源新窗口复用 trace 标题 fallback；相关通用导航不在本包 diff，未顺手改造。
- 仅静态确认前端权限门控，服务端权限和 CAS 的独立证明由 root/另一后端审查代理负责。
- 新表格宽度/滚动与弹窗焦点、屏幕效果没有浏览器验证；由本包真实页面门禁验证。

## 审查源码 SHA-256

| 文件（相对仓库） | SHA-256 |
|---|---|
| frontend/src/app/documentModel.ts | d60797511e48b06133b966b6b9606ebaa25f7ce65524d7d112f563382417005a |
| frontend/src/components/list/useDataListDefinition.ts | 0d263970572207059cd3d3561b6b1ab3e39460b1086f2508e1441cbb6e77e130 |
| frontend/src/modules/documents/useDocumentModule.ts | 4836004269643fc15d6cd33304b3b6e176257f381f392c6221075605cffcaebd |
| frontend/src/modules/purchase/purchase-in/PurchaseInForm.vue | 6186b9d5b27705be375d66442c1a7ba1460bb342cbd2ef48310e941d4660795e |
| frontend/src/modules/purchase/purchase-order/PurchaseOrderForm.vue | f6cab8821cb3c65964055b466c1e6fe39e93f87358a147ed610516fa96874e35 |
| frontend/src/modules/purchase/purchase-order/usePurchaseOrderDocument.ts | 853e77eb63dfe5ec469ed83e9c6ad168ee27671f32ed11b25b9fc9cdb6e31cd6 |
| frontend/src/modules/purchase/purchase-return/PurchaseReturnForm.vue | f37412f9f64ef4681503c312a38d8df2fa984b4f2253854c5870eedd970fa981 |
| frontend/src/modules/purchase/purchase-return/usePurchaseReturnDocument.ts | ddfcf5c60d3c10c49395d1ecda68c7d9232feb1815f8654bf050a59c7188ed85 |
| frontend/src/modules/purchase/purchase-return/PurchaseReturnReplenishmentDialog.vue | 0cf361f3b1102cf055cd58317d5733e1596d21d9aee71494313c34a0a3d41904 |
| frontend/src/services/documentApi.ts | a821d6ae90406e778c38014732114742dfcf2d67a2ba6e7778c3e53419c72944 |
| frontend/src/services/purchaseOrderApi.ts | d675ff5f04a9fa359458f2d887bbcc2e929e1fb3a247b9312a5db28b91f901b6 |
| frontend/src/services/purchaseReturnReplenishmentApi.ts | f6a85824036d1be7dbc6431aa778dbb7b482e582cd45cd94542bae80a40e5f09 |


## 可执行临时 harness 方案（仅提出，尚未执行）

依赖已在本项目安装：Vue 3.5、TypeScript 5.9、esbuild（Vite 现有依赖）。不安装测试框架、不写仓库、不启浏览器/HTTP 服务、不连接数据库。

1. 在 `/tmp` 创建 TS 入口，直接 import 仓库真实 `useDocumentModule.ts`、`useSessionStore` 及 Vue。使用现有 esbuild 将真实模块及依赖 bundle 到 `/tmp` 的 ESM 文件；不改源码、不复制业务实现。
2. 用 Vue `createRenderer` 的内存 host 挂载调用真实 composable 的 setup，保留真实 mounted/unmount/watch/nextTick 生命周期。测试只替换 `globalThis.fetch` 为严格匹配 URL/method 的可控 deferred 响应，所有未声明请求直接失败，禁止实际网络。
3. 一次跑 6 个行为场景：audit POST 成功/GET 500；reverse POST 成功/GET 网络失败；GET 延迟时 startNew；GET 延迟时 applyDetail 到另一单；POST 延迟时账套/登录会话变化；卸载后迟到响应。
4. 断言真实返回的 form、status、lines、message、clearDirty 调用及请求路径/次数。失败保留断言比较事前/事后明细深拷贝；迟到断言比较新单/另单当前 form，不做源码文本匹配。
5. 输出每例 PASS/FAIL、源码 SHA、临时 harness SHA、运行日志到 `/tmp`，由 root 归档。该隔离组件级行为验证不代替真实服务/页面门禁。
