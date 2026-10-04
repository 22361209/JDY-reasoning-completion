---
status: current
owner: A215
---

# A215 冻结实现协议

基线8a9e2df7，2026-10-05。A215业务目标按当前任务包，方案取代只读准备中的独立表候选；不减少任何业务/并发/tenant验收。JSONB登记只属于一个盘点单，随头行锁和版本CAS更新，避免不必要的第93张受管表及全局清理拓扑变更。代价是整块登记更新，服务端必须严格校验完整结构及唯一身份。

## 持久化与身份

V129只向public及注册独占tenant的stock_count新增可空、无默认的baseline_registry JSONB；不加表、不加索引/触发器/CHECK，不修改原92表拓扑和旧数量，不扫描备份或未注册schema。新tenant由现有列同步继承。JSON由服务端维护，客户端不能提交登记。

登记为对象，键为规范小写productId + "|" + warehouseId；值精确含lineId/productId/warehouseId/systemQty/accountSetId/inventoryScopeId/balanceId/balanceVersion/capturedAt。UUID严格校验，lineId单内唯一，systemQty及balanceVersion使用十进制字符串。UNKNOWN为所有采集metadata均NULL，保留原systemQty；确证ABSENT有采集时间/账套/scope但balanceId/version均NULL且qty=0；PRESENT上述字段齐全。缺半套、非法类型/未知字段/自然键不匹配/活动行不匹配均受控拒绝，不能当全新键重新采集。

registry为NULL的历史单在首次允许修改且锁住单头时，先将全部旧活动行导入UNKNOWN，再处理删改。普通保存保留已见键原UUID/基准；删除只删活动行，不删登记；换商品/仓库视为换键，已见键恢复登记，真正新键才采集。当前活动行同自然键重复或历史歧义不猜合并。首次新建所有键只采集一次。数量精度和成本沿现有数据库规则，不能有意制造舍入后的基准不一致。

## HTTP及页面协议

三种详情document增加id、version（文本）、expectedAccountSetId（真实当前账套UUID）；盘点另有hasDownstream。lines增加lineId；盘点行增加baselineStatus=CURRENT/CHANGED/UNKNOWN、baselineCapturedAt，systemQty/diffQty继续为已保存值。详情状态仅提示，正向写入必须在事务内重新验证。

三类DraftRequest在现有字段之外增加documentId/version/expectedAccountSetId，三类LineRequest增加lineId。Count新建无documentId/version但必须expectedAccountSetId；同号已存在409。Count更新必须三字段，在头锁内核对目标和DRAFT及版本，成功version+1。盈亏保存按数据库来源分类；来源单必须三字段、保留行UUID及source_bill_id/source_line_no；无来源手工原业务规则保留，可接受旧无并发字段请求，但传入字段则必须校验，不允许伪造来源变手工。

Count审核/反审使用请求体MutationRequest(documentId,version,expectedAccountSetId)，缺失400、版本/账套冲突409；来源盈亏也必须该请求体，无来源手工可沿旧无body调用。不要在缺失协议时替用户读取当前版本并继续写入。Java旧record构造器可保留以便编译，但不以构造器默认值绕过Count或来源单校验；直接受影响旧测试由root适配真实新协议。

GET /api/stock-counts/book-quantity增加可选billNo。已保存盘点的已见自然键返回原bookQuantity及登记lineId、baselineStatus/capturedAt，包括删后加回；新键返回当前预览值，首次保存才采集。这个GET不更新基准。前端换自然键时不能沿用原键lineId；旧请求晚返回不能覆盖当前单/当前行/当前账套。

POST /api/stock-counts/{billNo}/recount-preview，body为MutationRequest。锁头/核DRAFT版本及无任何历史下游→account协调锁→读取全部活动行真实库存；不写入、不增版本。返回documentId/billNo/version/expectedAccountSetId及lines，每行lineId/productId/productCode/productName/warehouseId/warehouseCode/oldSystemQty/oldCountedQty/oldDiffQty/oldBaselineStatus/oldCapturedAt，以及candidate对象。

candidate精确字段inventoryScopeId、balanceId、balanceVersion（文本或NULL）、systemQty（十进制文本）、state=PRESENT/ABSENT。提交POST .../recount，body为同一三字段及lines数组，每项lineId、candidate、countedQty（必填可为字符串）；完整活动集合恰一次，每项重新输入实盘，允许与旧数字相同。当前单有未保存修改时先保存再预览，不默默丢编辑。

提交同事务重取头锁/account锁，逐项比较当前真实tuple和candidate；任何变化409且整单不改。全匹配后使用服务端本次值和clock_timestamp采集时间更新登记/活动行数量及差异，version+1，记录明确重盘动作，仍DRAFT，不动库存/不启用账套。前端成功重载详情；失败不自动换基准重试，也不默认复制旧实盘/差额。

## 来源及事务

锁序为Count来源头→当前盈亏头（多个Gain先、Loss后，ID排序）→现有account协调锁→原库存锁。复用beforeStockPosting(false)，它不校验请求的expectedAccountSetId，须另核TenantContext/CurrentSession。所有锁同routed事务保持至提交。

Count审核在account锁前原子预占本次必要PY-/PK-新子头（INSERT ON CONFLICT DO NOTHING RETURNING，任一冲突409），字段与原ConversionService生成一致；避免共享upsert在account后等待已有子头或覆盖手工同号。校验全部活动基准后转AUDITED并调用原ConversionService补行；失败全部回滚。存在任意旧下游时禁止再生成、保存/重盘/反审原Count，包括VOID子单。

盈亏来源发现从持久header.source_bill_id及所有line来源字段取证，任一痕迹不可归手工。先发现来源再锁父→子，在子锁后重验来源与状态；不能先锁子再补父。正向来源必须唯一且完整，一一对应源方向的全量差异行；商品/仓库/方向/数量/源行集合不可改，允许日期/部门/人员/备注/行备注/成本维护，保留UUID与来源。来源普通保存不因库存基准陈旧而自动刷新或禁止仅改备注。

来源调整审核要求父AUDITED、精确来源及本子单涉及键基准有效，再调用原posting。全部行先校验完再逐行过账；混合源中Gain A通过不应使独立Loss B失效。来源反审保留原精确反向库存规则，不要求旧基准仍有效，不因历史metadata缺失而一律锁死；反审后的版本变化使旧基准不能再次正向使用。已存在任何库存事实的来源草稿不能结构性改写。无来源手工盈亏保持原规则，新的同号INSERT竞争不得接管刚生成的来源单。

## 文件负责人及门禁

- a215_backend唯一写inventory/application下StockCountAppService、StockCountGainAppService、StockCountLossAppService、新StockCountBaselineService，以及inventory/api三Controller；可新增inventory/application/StockCountBaselineIntegrationTest.java。不得改迁移/共享posting/conversion/lifecycle、其他测试、docs/config/Git或真实运行环境。
- a215_frontend唯一写stock-count/useStockCountDocument.ts、StockCountForm.vue，必要gain/loss composable，services/documentApi.ts、app/documentModel.ts、modules/documents/useDocumentModule.ts；共享文件只加这三类单据必要透传/重载点，不改变其他单据协议。不得改后端/docs/config/Git或启动门禁。
- 前端直接依赖追加：a215_frontend同时独占components/DocumentForm.vue、EntryTable.vue，仅增加默认false的sourceFixedQuantities开关并透传，用于来源盈亏锁商品/仓库/数量/增删复制等集合编辑而保持成本/备注可改。既有sourceLockedLines销售退货语义不变。直接验证这两个开关独立及无来源原行为，不能复用旧开关误锁成本。

- root独占V129、迁移集成测试、现有测试及脚本直接协议兼容、legacy-backup helper与两contract的V129精确列形兼容、manifest/报告/docs/config/Git/runtime与门禁。新迁移最终SHA/checksum在DDL定稿后才钉入allowlist，旧126—128合同保持；不放宽任意未来head/列差异。

新业务/源协议由一次独立review及后端targeted、前端构建、当前inventory必要区域和直接迁移/旧备份验证证明。任何实际diff引出的新必要兼容先登记；不改无关历史故障，不降低现有断言。最终源码freeze后执行真实门禁，全部tracked文件含文档同时冻结。页面只核关键变化，归档一次扫描。

## 专项脚本负责人追加

a215_frontend在七个前端文件冻结后，独占新增scripts/a215-stock-count-baseline-regression.mjs的实现。复用已验收A214标准suite与自有账套/角色/精确清理helper，保留独立per-run结果及三种真实关键页面。不得执行门禁或访问运行态、改变helper/manifest/其他脚本；root独占运行与manifest、现有脚本兼容和证据归档。

专项的直接fixture依赖由root独占：scripts/helpers/regression-owned-account-set-fixture.mjs及scripts/regression-owned-account-set-fixture-contract.mjs只新增精确a215_main标签、A215自己的证据命名，以及initialize/manual生命周期复用；a215_main明确拒绝first-formal和旧单号登记，编号表由本专项按整行CAS恢复到初始空集后才可释放账套。原A214首次正式库存与原110合同保持，新标签不能扩大到其他A215后缀。失败日志合同在A215专项本地严格证明，不放宽A214 helper允许路由。

A147静态来源合同的直接兼容由root负责：Gain/Loss从旧upsert字符串断言转为实际锁头/三字段/DRAFT/409与来源原位更新分支，保留手工历史降级、完整过账字段及原反向流水合同；不修改A147迁移脚本。新增A215专项同步登记inventory/full清单，本包full仍0。

新增专项导入自有账套helper的准入由root在scripts/helpers/regression-preflight.mjs精确追加该脚本路径；仅登记已独立审查的一个调用方，不放宽目录、任意导入或其他安全规则。由现有静态预检合同及真实父流程验证。
