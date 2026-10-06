# A220-R12：A112 自有夹具与请求终结设计只读审查

结论：应先补全自有创建登记及请求回执，再做逆序生命周期清理；仅修响应谓词不足以关闭本次夹具义务。已审核发货通知还有一个明确的生产合同约束：反审核释放预留，但保留库存流水，正常 DELETE 会拒绝物理删除。因此“全部自有夹具清零”不能承诺只靠 reverse→DELETE，需要在 R12 合同中明确受控的自有测试数据事务清理边界，或明确仍待恢复；不得修改生产守卫、吞409或把保留草稿称为零残留。

本报告仅设计，不批准任何旧残留删除或实际恢复。仅只读指定脚本、相关 helper 和服务源码；未读 private，未运行门禁、测试、API/DB、浏览器、Docker/进程或清理，未改 repo/verification，唯一写入本报告。A220 full2/2和第二full原FAIL保持；R12拟full0，不新增代理或full额度。

## 1. 当前源码缺口

- A112:90–111 当前按1366×710视口/30px安全行高产生25个销售订单。每个 draft 返回后只解析billNo，等 audit 完成才 push seededOrderNos；没有保存返回UUID、独立每单marker、draft/audit完整回执状态。若创建返回后校验或审核失败，本单甚至不在最终billNo清单。
- :113–128 创建1张引用首订单第1行的通知，qty8；仍只存noticeNo，未登记UUID及审核回执。订单本身审核不动库存，通知审核实际预留8并生成流水。
- 报价:70–89 在创建前记attempt、返回后先存id/billNo再校验，优于订单；但创建请求/完整body读取若未知，也不能用marker查到一行即补成合法归属。
- api():56–67 已await response.text，正常路径确实消费body；不足在没有attempt/headers/bodyComplete/expectedIdentity状态、没有原promise跟踪，JSON解析或网络错误后缺少可复核的写入状态。不能把“没有成功return”当作“没有提交”。
- finally:592–609 只 cleanupQuote 后关浏览器，未清25订单/通知；result.ok仅依赖failure和quoteCleanup.ok。新包须把所有自有夹具及调用终态纳入结果，不靠父十项代替业务清理。
- 页面后半:485–497 只打开新增表单/加空行，没有保存动作。浏览器不应创建第26个订单；如观察到意外业务写入，应拒绝并保全，不猜这是正常自动保存。

## 2. 可复用点与不能直接复用的边界

| 现有入口 | 可复用内容 | 本次限制 |
| --- | --- | --- |
| A112 cleanupQuote:131–160 | 创建回执UUID+billNo，GET核remark/customer/status，DELETE回执同身份，完整GET404 | 扩为按kind明确读取order/document；补请求终结、预期行/来源校验，不能只替换URL |
| a58-owned-user-fixture.mjs createA58OperationTracker:302–327 | observe保留原promise；bounded超时不丢原promise；动态有界drain；pending/rejected分开 | 名称A58且preflight:84仅许A58导入；A112不能直接新增import假定可执行。最小方案为R12局部纯helper采用同一语义并直接测真实实现，或单独声明精确导入登记；不改整个A58身份/SQL实现、不放宽共享审核 |
| 同文件 createA58RequestLifecycle:330–365 | request事件同步登记；response.finished原操作独立owned；requestfailed幂等，写入失败unknown latch | 只建立浏览器运输终结，不替代Node fetch/body完整回执，也不证明业务身份或状态；必须保留真实的原promise与未知写入 |
| regression-auth regressionAdminIdentity:320–325、installApiSession:1436–1467 | 已审核的run-scoped身份与会话入口 | 前者只给username/userId，不能自行猜generation；后者有未显式Cookie的401自动重登重发，见下文 |
| regression-auth manageRegressionRequestFence:327–405 | 当前fixture generation的CLOSE_AND_DRAIN返回CLOSED/activeCount0 | 只有真实自有身份及合法控制capability才能用；关围栏后不能以同身份继续业务清理或随意重开。父围栏在父收尾成立，不是子finally可以提前假定的事实 |
| a126-fixture-cleanup captureA126RunSnapshot / validateA126RunSnapshot / cleanupA126Run:239/274/428 | 精确快照、来源图验证、串行事务锁、snapshot digest CAS、影响行数、残留校验模式 | 该实现绑定A126的库存种子、出库/应收/marker、public表及baseline回滚；不能直接拿A112配置调用，不能复制其广泛删除集合或恢复旧库存数值 |
| regression-fixture-ledger normalizePreparedRecord:210–228 | 身份夹具的可信登记概念 | 真实schema固定username/userId/generation/registrationId，不是单据ledger；不得把销售单据塞进去或扩共享身份协议 |
| a128 removeSalesOrder:91–102 / a20 cleanupOrder:159–187 | reverse/delete/404的接口顺序参考 | 缺本次要求的完整回执与精确创建归属；尤其A20允许remark找回未知创建，不适用于R12本轮fail-closed约束，不能直接抄用 |

sales-delivery-notice-flow只创建/审核通知再创建出库，无清理登记；a208-current-fixture会建新库/Redis环境，均不是本次最小复用路径。没有发现可直接调用即安全完成A112所有单据清理的通用导出。

## 3. 最小自有登记与请求合同

为本run的27个预期记录（1报价、25订单、1通知）逐一登记：kind/index/runId/唯一marker、固定payload安全摘要、source关系、attempt、headersStatus、bodyComplete、observedId/billNo、validatedOwnership、已完成阶段及其回执。订单marker可在现listKeyword后增加唯一index，仍包含原listKeyword以保留25行查询/几何断言；不能改变数量、审核状态、行内容或视口。新runID/marker不得覆盖旧full的残留。

在请求发出前持久化attempt；完整返回后先保全所观察的id/billNo，再做UUID/编号/预期数据断言，避免assert先抛导致身份丢失。只有本run发出的billNo:null创建收到完整成功HTTP+完整JSON且精确身份成立，才能转为owned；格式不对、body未完成、传输错误、未知提交均只记observed/unknown，不能根据prefix、时间、marker查找或GET现状把它补成可删归属。marker是附加一致性校验，不是所有权来源。

每个draft确认后即GET绑定UUID/billNo/客户/日期/marker/状态及精确行集。订单detail使用order，通知/报价使用document；通知行必须精确指向本run首订单和第1行，禁止外部来源。行ID可由创建后的受控detail/快照首次捕获，以后固定；不得因查询结果漂移重写所有权。实际creator以run-scoped身份/审计为准，不把请求中的ownerName文本当作权限证明。

对audit/reverse/delete都登记发起→headers→完整body→语义接受；预期回执需同UUID/billNo且status分别AUDITED/DRAFT，delete返回同身份。任何写入未得到完整回执或语义不符都使recoveryRequired/unknownWrite或stageRejected固定为真；禁止自动重试、重复audit/reverse/delete、根据后来GET显示状态就继续破坏性操作。HTTP明确拒绝与未知提交可分开记录，但两者均不得被误算为完成。

原api依赖installApiSession的global fetch。该helper:1460–1465对无显式Cookie的401会重登并重发；R12 owned mutation应带受控显式Cookie，利用现有callerProvidedCookie分支禁用隐式业务重试。浏览器登录可能改变会话有效性，不能拿seed前旧Cookie默认为仍有效。浏览器物理关闭后，若需清理会话，按已审核登录入口单独获取/证明一次有效会话并记其阶段，然后才开始清理；不把重新登录与重发上一个业务动作混在一起，不输出cookie/token/password。

Node请求的原fetch及text/JSON整个操作必须owned；超时只是观察期限，不是取消/已提交结论。浏览器在页面创建后、导航/登录前接线request/response/requestfailed，按本run真正允许的固定route/action记录安全字段；headers可先保全，body终态另记。响应选择只收紧queryOwnedRow的GET/path+精确keyword/view，HTTP状态/total/UUID等继续原后置断言，避免隐藏真实403/坏数据。

## 4. 正常逆序生命周期与已证明的物理删除障碍

先停止发新UI动作，drain所有原API/浏览器操作，物理关闭浏览器，再drain关闭期间产生的终态；任何未终结写入/unknown都拒绝业务清理并输出恢复所需安全清单。pending0不消除既有unknown latch。浏览器关闭也不等于已证明服务端没有未知写入。记录/释放本run实际持有的精确document lock，不override其他holder；不得把父之后的身份清理先当作当前锁已释放。

在全部回执已证时，先对通知fresh GET/完整图做精确身份/行/状态检查。DeliveryNoticeAppService:208–237拒绝任何非VOID下游销售出库（:478–485），通过后AUDITED→DRAFT并releaseReservation；必须完整200同UUID/billNo/DRAFT后才记reverse完成。未知/拒绝则停止其依赖链，不能接着反审来源订单。

接着订单按登记逆序处理。SalesOrderAppService:167–188拒绝存在已审核通知的订单，成功反审AUDITED→DRAFT；:191–192调用deleteDraft。未经audit、但创建已完整确认且fresh身份完全一致的DRAFT可直接删；已审核的必须先有完整reverse回执再DELETE。每次DELETE完整同UUID回执后再读取完整404证明消失，不能把DELETE无回执但后来404视为正常完成。

关键障碍：通知audit:174–204调用reserve；reverse:223–235调用releaseReservation，二者各留下库存事实。InventoryPostingService:169–200调整reserved/available（onHand不动），version各+1，并写qty_delta=0流水；:245–285记录account/product/warehouse/sourceUUID/lineUUID/action/trace/reversal_of。BillLifecycleService.deleteDraft:165–200在删除任何行前调用assertNoPostingHistory；InventoryTraceLifecycleService:40–50只要source_bill_id有流水就409拒绝。即便通知已DRAFT、预留恢复原数量，RESERVE/RELEASE历史仍存在。不得设计“reverse后必能DELETE”的虚假成功链。

最小可实现建议：普通订单/报价仍走合法生命周期API；对已形成历史的自有通知，在R12明确冻结的测试teardown范围内，采用A126式精确图CAS事务处理通知及其本run的成对库存事实，然后证明通知/行/事务不存在，再继续订单依赖清理。此事务不是生产DELETE失败后的自动fallback，不应先机械调用必失败DELETE；实施前必须独立审查如下前置。若R12不允许此受控teardown，则应保留反审草稿/历史并记恢复未完成，不能运行后宣布夹具全清。

## 5. 受控teardown最小前置（方案，不是执行批准）

- 仅当前run已完整创建且完整audit/reverse回执的通知UUID、真实lineUUID、精确RESERVE/RELEASE事务UUID；两事务tenant/product/warehouse/source/qty_delta0/traceEXACT/reversal_of配对一致且无第三条/外部引用。未审核草稿应无任何库存历史，不能按“最多两条”宽松吸收未知事实。
- fresh完整header/line/txn/lock快照、元数据及实际FK/已知非FK引用闭包；下游sales_out_line、其他通知/采购来源、应收、outbox、外部reversal引用等出现未知关系只拒绝。不得顺手删除关联业务行；日志只能按当前run actor+目标UUID/动作/状态证明，不能凭单号前缀批删。
- 事务锁定精确图及相关引用表并重算全行摘要CAS；行数逐项严格相等，失败整笔ROLLBACK。错CAS反例证明没有部分删除；成功提交只一次，提交结果丢失也进入未知状态，不能自动再COMMIT。
- 反审核已恢复reserved/available，teardown不再扣/加数量，也不把旧库存baseline写回去以覆盖其他变化。库存原行的version/updated_at因真实reserve/release变化是独立事实，不能伪称全行原样；若包另要求精确恢复这些字段，需完整freshCAS及不覆盖其他原行的专门证据，不能直接调用A126的baseline回写。
- 保存其他原有业务行/流水不变及本run精确图零的前后证明。若不能证明并发/未知写入终结，停在保全。现有父run闭合与受控子api期间清理的时序必须实际成立；不要为teardown把围栏关后又重开。此窄设计不预先假定旧full残留具有同样所有权，旧数据需另外固定证据和恢复计划。

## 6. 一次直接合同和一次实际入口的验收建议

直接合同应覆盖：创建完整成功后audit失败仍有登记；创建已提交但body不完整/JSON坏不认owned；audit/reverse/delete缺完整回执立即拒绝后续mutation；late promise/body及动态request仍被drain持有；browser failed重复幂等而unknown不消失；错UUID/marker/行/来源/状态/新增下游拒绝；通知历史存在时不能调用普通DELETE冒充成功；teardown错CAS/错数量/外部引用整笔拒绝；响应谓词拒绝空keyword但保留原HTTP/owned断言。测试必须调用实际实现而非复制简化cleanup。

R12冻结后一次selected A112保留原25订单+1通知的业务状态、所有原表格/横纵滚动/宽度/单元格/新行断言及截图；新增完整receipt、实际cleanup总览和全部created记录终态。成功应要求businessComplete && callersClosed && !unknownWrite && !recoveryRequired && allOwnedFixturesClosed；父十项独立证明，不能互相替代。任一失败保留本run结果/原full，不自动重跑，不增第三full。本文没有实施或运行任何一项。

## 来源SHA256

- A112：6ab46f49043474190597eadbc0da889da848209fdb0c7373e7ddb13301827a04
- a58-owned-user-fixture：51cf534ec50867df013c3ff0c6708fc9424d4681f382669b62428f75930ff63d
- a126-fixture-cleanup：b3dedc29248447a976425115e97d5b1855ed6188aa261c78849882d34ce3146e
- regression-fixture-ledger：f54a4c4ac7e5a978920ff03a7b9346ee464aac88e890b221ff399ee33e6b5a26
- regression-auth：7bd3192921e5b2723d2099a4cf60e08fd7e4a1e4b48e6e22befc01dc44cfa1de
- regression-preflight：c1aca5da7dbfcaf7b0e9f73b3b95f0598e74a2dcaaeafb969bcde10fa4f86e47
- SalesOrderAppService：3291230050de949802ae95cea9d08626f99a4bbf5ac048fc2e9860a5cbfd1e90
- DeliveryNoticeAppService：0e8116e18da0a2b1ef4bcc1a741ee604b845443ae4b5f198c2e00e8d8635fd5e
- BillLifecycleService：b65c62b8505ac04197f27557b07254f719a534427d7bc013a3b4a670295a2ea0
- InventoryTraceLifecycleService：28baa8993166bda04f98287c1c4acef11d903705ac83e12cb2e3655b826bad8a
- InventoryPostingService：27d5e07ff508b0e0416e8fe82019fa2faf911e5d6fde1ffd667ab7b1ac8178e7
