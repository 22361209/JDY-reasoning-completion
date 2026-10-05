# A219-R2 / A186 异步屏障与失败证据独立审查

最终复核时间：2026-10-05T13:46:38.939941+00:00。基线：A219检查点9faa7f08。唯一活动A219-R2；最终冻结A186 SHA-256：`6ee0e1be515731f2cc4843af5a5c27ed480e1a00f3a097bd7f41b26c45f7f639`。初审曾对71adabd5af902fcabdb9ecbd0503eac4a7f2b10cafbf9f91b6bf717653e3e8b2及51e915988dc4b9a33ad96b609f6c06c582e5cf91aca07609bb2eb701a7812c3d候选指出两项P2；root已窄修，以下保存发现及关闭依据。历史发现段的行号对应初审版本，关闭说明使用最终版本。

范围：只读docs/09、docs/12、A186 diff/直接前端代码及本地Playwright1.62.1实现；另有只读子审查核对Playwright完成语义。只写本/tmp报告，未改仓库，未运行语法测试、浏览器、API、DB、Docker或任何门禁。

## 结论

**最终冻结版本两项P2均已关闭，未发现剩余P1/P2；静态审查通过，可进入本包既定真实验证。** 竞争顺序、四项业务断言及真实写禁令未被削弱；本地Playwright响应完成等待没有route回调自锁或已发现的假PASS路径。新等待只读取响应与DOM，不能据静态审查宣布产品已修复，也不能倒推原A186失败根因。实际成败仍须本run业务、失败/成功证据及父八收尾证明；旧FAIL保留。

## P2-01 已关闭：初版失败诊断可阻断finally，且部分产物丢失登记

位置：`scripts/a186-selector-bom-regression.mjs:1141-1148`。

新增catch首先直接await page.evaluate，但这个调用没有独立截止时间，并且在finally释放活跃mock gates和browser.close之前。若页面失败表现为JS主线程不再响应，主断言/等待已经失败后，这个诊断evaluate仍可能一直悬挂，使原先会进入的资源收束无法到达；locator ariaSnapshot与screenshot各自的5秒选项不能约束前面的evaluate。

同一try还把实际行、DOM文件和PNG串成全有或全无：DOM/写文件失败会跳过PNG，PNG失败时已写出的DOM又因failureArtifacts在最后赋值而没有结果引用。此包明确要求失败实际值/DOM/PNG和收尾，因此建议三步分别执行、有界等待、独立收集diagnosticErrors；每个成功产物立即登记。即便一种诊断失败，仍应尝试其他采集并进入finally；原primaryError必须保留。

最终关闭依据：最终A186:1141-1163已改为四个原生inputValue({timeout:1500})并行allSettled，逐字段保留值或null及对应diagnosticErrors。DOM ariaSnapshot与PNG各自5000ms、独立try，成功立即写入failureArtifacts；前一个诊断失败不阻止后一个尝试，原primaryError不被覆盖。新增无时限page.evaluate已移除。此项P2关闭。

## P2-02 已关闭：初版关闭前快照漏掉晚到观察错误与仓库阶段

位置：`scripts/a186-selector-bom-regression.mjs:111-123,1154-1168`。

completeObservedResponse把错误保存在gate.completionError。当前finally只在browser.close之前读取gate状态；新仓库observer newerPasteWarehouse也不在该列表中。若被观察的仓库请求在响应头后失败，本地Playwright的finished不会被requestFailed事件settle；外层10秒观察超时先进入catch，browser.close随后才令finished抛TargetClosedError并由helper写completionError。当前结果因此只保留一个超时，丢失仓库是否started/是否settled及晚到的helper错误。bulk/product同样可能发生关闭后才出现completionError而最终快照仍为null。

建议保留beforeClose快照，同时在关闭后记录最终观察状态，包含无需release的warehouse observer；不得把completed/settled本身标成response success。要保存原网络失败原因，应记录确切被观察Request并取其failure().errorText，或关联该请求的requestfailed；只在await finished之后取failure无法覆盖这个不settle分支。只需要安全错误文本/阶段，不能输出完整请求头或认证信息。

最终关闭依据：最终A186:1167-1184在固定gate集合加入newerPasteWarehouse，并分别保存beforeClose与afterClose的started、responseObservationSettled、completionError、requestFailure、releaseRequested；只对有release的对象resolve。111-125的helper在finally取当前精确Request.failure().errorText并settle观察。bulk/product等待body仍指向正确路由，单条sales-price未被误接。browser.close失败独立保存browserCloseError且令evidence.ok=false，主错误仍保留。afterClose字段记录实际观察状态，不假定close能把一切改成成功。此项P2关闭；真实异常/网络路径最终仍以运行输出为准。

## 已通过的静态范围

1. 竞争顺序保持：older bulk请求先被gate挂起；newer paste已开始且product gate仍挂起后，先释放older bulk；等其body完成后才释放newer paste产品响应。CK-002、qty2、price66及原product四断言在766-769行完整保留，mock返回值未按期待值改造。此前/后续选择器和BOM断言保持。
2. 新body等待只对本场景的bulk/product/warehouse对象启用waitForBrowserBody；其余gate仍保持原fulfill后的完成语义。waitForObserved只被动观察，10秒到时抛错，timer在finally清理，不重发请求、不补写表单。原started.promise等待仍沿用未设独立上限的旧路径；这不是当前diff新增回归，本次未扩展该旧机制。
3. warehouse绑定可从直接前端链证明：masterCandidateApi.ts:153先await精确product，163随后精确warehouse code；当前mock只在GET warehouse-master-selector且columnFilters.code.operator为等于、value为CK-002时记观察开始（A186:554-561）。它不会被setup的CK-001或普通包含候选直接满足。产品响应完成后再等该仓库body、再精确观察product/warehouse/qty/price，最后仍执行原四断言。DOM轮询不写值；它只允许异步结果稳定，不能绕过未达到的期待值。
4. useDocumentModule.ts:1058-1083仍使用原paste代际/行身份及解析、应用逻辑；本diff没改业务。body finished只证明网络结束，不等价于前端已应用，新增精确DOM等待对此补充，但不是产品修复证明。
5. finally释放当前五类确实具有release的mock gates：product/salesPrice/bulk/outsourcing/BOM。warehouse observer没有release.promise，不是遗漏一个阻塞gate；但它的观察状态应按P2-02记录。关闭前释放只继续既有mock GET响应，未删除路由或改成真实业务写入。API路由保持两个明确POST mock、其他非GET/HEAD abort；列表路由非GET abort。未见新退出路径可放行真实业务写。
6. primaryError仍保留且最终AggregateError包含primary/closeError；新增browserClosed/browserCloseError没有以清理成功覆盖业务FAIL。failurePhase及实际四输入字段读取方向正确。页面非sales阶段可能读到null，这是阶段上下文限制，不应假称每个模块完整行快照。

## 本地Playwright实现核对

Playwright1.62.1，`node_modules/playwright-core/lib/coreBundle.js`：

- 36289附近在fulfill内部发送Chromium Fetch.fulfillRequest；63525附近事件分发不await异步route handler。因此route.fulfill返回后，在同一回调等待request.response()/response.finished不要求回调先返回，没有该形式的自锁。
- 61939-61949的requestFinished将response._finishedPromise resolve(null)；59637-59638的finished竞争该Promise与目标关闭。正常成功返回null，脚本assert(!failure)兼容。
- 61932-61938的requestFailed只保存request._failureText并发事件，不resolve finished。响应前失败可令request.response返回null；响应头后失败会等待外层10秒或关闭。两者均不能直接使本脚本PASS，但说明为什么需要P2-02的最终失败阶段保全。
- helper catch在finally signal.resolve之前先写completionError；三处消费者均检查错误后才写成功证据，因此没有signal先成功而错误尚未写入的竞争。字段应称observationSettled而非body成功，最终responseObservationSettled及before/afterClose符合此边界。

## 同来源离线证据与通过范围

只读核对`verification/a219-r2/a186-offline-02/result.json`：ok=true、sourceSha256与最终冻结源码完全一致，7项记录涵盖fulfill后body仍未完成、body完成、缺response、body失败、既完成signal、声明时限及timer清除，以及原88个assert调用逐一原样保留。该文件SHA-256：`6d501453f11c945b279107ff12d8caa2c322f2d07792e47040f822ce9fdf9740`。这些由root执行，本审查未重跑；纯离线证据不替代真实Playwright/HTTP/界面或父收尾。

通过范围仅为冻结A186脚本的异步观察/失败证据/收束改动；root可进入既定标准真实门禁。若实际等待后仍不能达到CK-002/2/66/原物料，应保留实际行/DOM/PNG与阶段，再判断独立产品修复范围，不能在本验证包改mock/跳断言造PASS。本审查未证明原失败是旧bug，未关闭A219主包或A210/R17，未运行full。
