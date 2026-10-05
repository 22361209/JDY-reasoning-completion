# A220 shell/list/source 独立只读 review

最终状态：本次发现的 4 项 P2 均已由 root 窄修并经本审查者静态复核关闭；限定范围内无剩余 P1/P2。此结论是源码审查，不是运行验收 PASS。

## 来源与边界

- 基线变更使用 root 提供的实际 diff `/tmp/a220-shell-list-source.diff`。其后的 4 项窄修按 root 冻结消息读取最终工作树；下方列最终来源 SHA256。未自行执行 Git。
- 审查 App.vue、DataListPage.vue、documentApi lock-status、catalog、sales metadata、sales/materialScrap report definitions、sourceSelectorLifecycle 和该 diff 中的 10 个 wrapper；补充 useReportQuery 与 A220 source-selector contract。
- 其余权限 helper/useDocumentModule/DocumentForm/StandardDocument/action rules 属另一审查者范围；这里只读取过 useDocumentModule/useSalesOutDocument 的直接会话/编辑条件来判断 wrapper 接线，不对其实现出重复整体验收。另一个 reviewer 的材料报废 preview-busy P1 由其负责，本报告不替代该复核。
- 未运行任何测试、构建、服务、API、数据库、Docker、浏览器或 Git；未读实际凭据/环境；仅写此 /tmp 报告。root 告知的已有 138/13 项 PASS 不当作此后窄修的运行证据。新的 source-selector 测试源码静态计数为 16 场景，未由本审查者执行。

## 发现与关闭证据

### P2-1 已关闭：材料报废过期 acquire 丢失释放补偿

原路径：App 的材料报废专用锁函数被通用函数替代时，删除旧 `lock.ok` 后过期响应 release；打开 B 的 acquire 已送出，权限变化/后续打开使响应失效，成功回包被直接丢弃，服务端本人锁仍留存。

最终 App.vue:2768–2785：记录真实 session + account Id||Code 的 ownerContext、owner/type/bill 对应 acquireSerial；只有原请求 writable、成功且非 readOnly、仍同 ownerContext、且没有更新 acquire 的过期结果才补偿 release。status GET 不释放；新会话/新账套/更新请求不被旧响应释放。材料报废仍通过2799–2801接此函数。旧 restoreReleasedMaterialScrapLock 与替换失败恢复路径保留。

边界：这证明恢复了同一可证明身份下的过期成功 acquire 补偿，未声称 UI 能对已切走账套的锁发起安全跨账套清理，也未声称已经真实验证并发网络顺序。

### P2-2 已关闭：三个改为 R 的通用列表报表未接撤权失效

原路径：purchase-summary-report / kit-analysis-list / task-track-report 从 catalog 放行后进入 DataListPage，不经过 registered report 的 useReportQuery；它们既不在 App 的 document type map，也不在 DataList 的 document map，R 撤销后行仍可见，已发出的 CSV 晚返回仍可下载。

最终 App.vue:1297–1302 对三键独立加入只读判断；DataListPage.vue:748–759 用 readOnlyDocumentListTypes 只管理读取，1344–1355 同步递增 revision/reloadSerial/exportSerial、清空行/选择并重新拒绝读取。它们未加入动作权限/业务能力映射；finance 例外仍为756–757的 finance.report.view OR finance.settle。导出回包仍核 context、serial 和 canRead，所以撤权及 ABA 旧响应不能通过。

### P2-3 已关闭：SalesOut wrapper 的选择器未观察真实会话/账套

原路径：SalesOutForm 的 selector canUse 只有 canEdit/locked，contextKey 只有 billNo/partyCode/sourceOrderNo；其独立 composable 在 session变化时增加内部 epoch，但 canEdit 保持 DRAFT && R+C。字段不变、组件仍挂载的用户/账套 A→B→A 后，wrapper 旧来源响应仍能展示/追加。原13场景只把 tenant 放进人工 context ref，未证明真实 wrapper 接线。

最终 sourceSelectorLifecycle.ts:29,41–46 直接读取实际 session store，同步观察 masterDataSessionKey 和 accountSetId||accountSetCode；任一变化立即 close、清空 rows/selection，并改变请求/选择 revision。99–101 回包检查 seq/open，47–52 的 captureContext 亦依赖这些 revision，所以即使 SalesOut canEdit 和单据字段始终相同，真实 session/tenant ABA 也失效。

测试源码 scripts/a220-source-selector-permission-contract.mjs:36–38 加载实际 session/helper/lifecycle；52–57 初始化实际 session，94–109 新增 session/loginEpoch、accountId、accountCode 的 ABA。该测试仍是合成 transport + 实际 Vue/reactivity，没有挂载 wrapper/template，没有网络/浏览器覆盖；不宣称完整页面验收。

### P2-4 已关闭：领料下推产品入库的晚响应跨新上下文改 UI/emit

原路径：MaterialIssueForm 的动作入口虽改为源 R + 目标 R+C，但 await pushDownMaterialIssueProductIn 后没有捕获上下文检查；源单或用户/账套切换后返回旧草稿，直接改 message 并 emit，App 在收到 emit 后才捕获新上下文，无法识别旧响应。这是本轮 A220 明确的在途权限验收缺口，原异步函数结构既存；root确认纳入窄修。

最终 MaterialIssueForm.vue:270–277 使用真实 session、account Id||Code、JSON permissions、源 billNo 的同步 revision，并在卸载失活；444–451 捕获 revision/billNo 后发请求，回包先检查 active/revision/canPush，之后才改 message/emit（452–462）。服务端已创建草稿没有被撤销。材料报废 eligibility watcher 同时接 revision（279–306），每次同步变更清 false 并更换 request id，旧资格回包不会复活按钮。

## 其余限定检查

- R/C/A/V/D：App 打开、创建、源单追溯和异步详情应用有对应权限/上下文守卫；列表审核与状态为 A、反审为 V、删除/作废为 D，pending confirm 及直接批量 handler 再检查当前状态/权限，结果应用前核 context。只读角色取锁状态 GET，有写动作才 acquire；没有为鉴权扩展生命周期/输出能力。
- 财务：catalog.ts:63–71 保留收付款 finance.report.view OR finance.settle 与财务报表 finance.report.view；DataListPage:756–757保留列表只读专门码；未把财务录单拆到四业务五码。
- useReportQuery.ts:15/49–55/113–143/162–195/233–241：实际 permission、session、Id||Code 同步撤销响应，request serial + AbortController；已有 rows/totals 随 response=null 清空，晚返回和导出不能覆盖新上下文。它仅覆盖 registered reports；三项 DataList 报表已由 P2-2 独立关闭。
- 旧 A219 操作日志默认预设：DataListPage 的同步查询 revision watcher 仍在1229–1231；loadOperationLogPresets 1675–1707仍先核请求serial/context，再仅在 query revision未变时应用默认预设。新单据权限 watcher 不把 operation-log-list 当单据列表，未加入二次fill或自动覆盖用户输入的逻辑。
- 10 个 wrapper 的新 can-create/can-edit/output、固定用途选源入口和确认守卫已在 diff 中核对。MaterialIssue 的异步 preview 使用 selector captureContext；同步确认先保存本次所选数组再改表头，helper的同步清选择不破坏该局部数组。销售出库 can-output 最终为 canRead && Boolean(billNo)，不引用不存在的 canOutput。
- 此次只有只读源码判断；实际角色页面、直接接口拒绝、真实租户与网络并发及 PNG 可见结果仍属 root 的后续验收，不由离线 contract 或本报告代替。

## 最终源码 pins

以下只列本范围，避免把其他代理改动误归本审查。diff快照 SHA256：`c52ccb74030b497a47644f2f89088d99e9736e83fbce1d962610b9bd261cb671`。

| 文件 | SHA256 |
| --- | --- |
| `frontend/src/app/App.vue` | `7c1b9fb9103e28e95125a6ff7ace3af4efe762713ac7383ccdad9df509c7de21` |
| `frontend/src/app/sourceSelectorLifecycle.ts` | `171ebf5c89a8cc6f58b0beaf77eeb1c24230f24d29fda3c233c873897a20013b` |
| `frontend/src/components/DataListPage.vue` | `76c361841e90b996ce701a45f89e766abbba6508e72a310dc44807168da361da` |
| `frontend/src/components/report/useReportQuery.ts` | `765b46edb62acd76ecec02003e27a18c2fc834825f7ab1ef74ca90de7941078a` |
| `frontend/src/modules/catalog.ts` | `1e8352bed85867bb48204c2a5d13e75ecc24531c42e11fb2344e0032bc0ac6b8` |
| `frontend/src/modules/metadata/bills/sales.ts` | `b6658dbe86707bf3604b4a89aa243cdd95f934e1c027bcc88c5acde665d65f63` |
| `frontend/src/modules/production/material-issue/MaterialIssueForm.vue` | `98147c3cf060fa239ba8f89c11648d5a9a1441d01cddc359eac6e602c45912ca` |
| `frontend/src/modules/production/material-return/MaterialReturnForm.vue` | `a556d9794ace07755dea109e1fe856b33d4d7cc070359fa10e2c22872d7b7c21` |
| `frontend/src/modules/production/product-in/ProductInForm.vue` | `b3836b5722c97e1144e1de7af946bdbaeb04fa9230085a6442cb728b02752d3e` |
| `frontend/src/modules/purchase/purchase-in/PurchaseInForm.vue` | `2fa30779a960c1c6dbb3d7a26a28779ec11273cb578cc7ca9977058049361ea0` |
| `frontend/src/modules/purchase/purchase-order/PurchaseOrderForm.vue` | `d4f3161e526b691f72799e50312470d26311b86d62451ca4c259c69c1e8d3eb3` |
| `frontend/src/modules/purchase/purchase-return/PurchaseReturnForm.vue` | `216116574ab7b0d2a1bd1bb3ea3986836654a0f66389c3183d2cc8d4d41293c6` |
| `frontend/src/modules/reports/materialScrapReport.ts` | `f18323949221e02878d8372c620f02599aa20b4fcbe48a26a5628eeb9be8b635` |
| `frontend/src/modules/reports/salesReports.ts` | `c66610b36004981445e182bc6307def59b9e1e663fff02f088d39cb2cc8a1278` |
| `frontend/src/modules/sales/delivery-notice/DeliveryNoticeForm.vue` | `9b9aeee2e6ce20020392c6d1b784fbfa9decb3d1f84a054f21d2c3e4268b167e` |
| `frontend/src/modules/sales/sales-order/SalesOrderForm.vue` | `b42e19691946e10f58a88cc8a0973d6253b6892706cdea4404c3b13aa8f21298` |
| `frontend/src/modules/sales/sales-out/SalesOutForm.vue` | `2b0650697723aa170c3ba591a529b67c3664216799189a57408be347e723c7be` |
| `frontend/src/modules/sales/sales-return/SalesReturnForm.vue` | `fcc8c21c76d959aa4e5645439ae053b786fb19983c34a1d6ef620a7f06a4920f` |
| `frontend/src/services/documentApi.ts` | `28ffa187d8c3385da4d19dae3d7ed9ffdbda45a4068eb7c3344099b6bde7450b` |
| `scripts/a220-source-selector-permission-contract.mjs` | `2d0241889a87b63531236ea7377454ce40adb03e2be2b15cd6aa2f1fce8812c4` |
