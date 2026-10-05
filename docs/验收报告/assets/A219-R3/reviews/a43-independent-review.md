# A219-R3 A43 独立只读审查

- 审查对象：`/Users/linzhenyue/Projects/JDY 推理补完/scripts/a43-operation-log-export-regression.mjs`。
- 首次审查 SHA-256：`0ae4e50a88d3adb1b2a8eb1841c4342c7cdaba6741c68a6048fb0cb52d78339b`。
- 最终窄复核已实读 SHA-256：`b1612215bb942f7dfa1f4d24d1d81be3b74bde4b6773482f57b0c3acb19beaf8`。
- 差异基线：`c4e688e3` 的该入口；合同为当前 `docs/12-当前批次验收清单.md` A219-R3。
- 本审查仅读取源码、Git diff、现有安全摘要及作者离线源码/结果；未启动测试、browser、API、DB、Docker、服务，未修改仓库。本文是唯一写入物。

## 当前结论

最终窄复核：首次发现的 3 项 P2 均已关闭；此次仅核对三处修正及其直接影响，未发现新 P1/P2 阻断。承接首次完整审查中原业务断言保留、真实响应竞态链及错误证据的结论。源码独立审查已完成，可由 root 按任务合同进入冻结后的真实必要四项；本结论不代表真实 A43 或四项已通过，更不改变原 full FAIL。

原有 context.close / browser.close 以及整体业务 cleanup 没有全局期限的限制保留。本次仅证明新增 unroute 观察与 route-task drain 有明确期限，不宣称整个 finally 或脚本有界。

### 三项修正关闭依据（最终源码行号）

1. **P2-1 已关闭**：1850–1852 创建 response 观察器及立即 rejection handler，位于 1847–1848 首次 inputValue 断言之后、1853 release 之前。观察器不再消耗前置导航/fetch/fill 时间；注册时原响应仍被持有，不新增漏响应窗口。关键字仍仅 1844 一次 fill。
2. **P2-2 已关闭**：2655 声明 finalResultSummary，2711–2728 在持久化收尾后构造；2731–2745 仅成功时输出长摘要，主路径已改 runResultPath 并独立列 compatibilityResultPath。2747 无条件输出短 marker，2748 才在失败时抛原 primaryError。全文件仅这两处 console.log，短 marker 为最后一条 stdout，成功与失败均保留父尾部路径和分组 cleanup 摘要。
3. **P2-3 已关闭（新增等待范围）**：2022 使用 observeWithin(page.unroute(...), 5000, ...)；2023 仅观察成功才置 routeRemoved=true，2024 逾期/拒绝记入已有 cleanup 错误账本，随后继续 drain/close，主失败保留策略未变。Promise.race 仅限制观察期限，未把超时说成底层已取消。原关闭操作的既有限制按上文保留。

来源承接：已实读 `/tmp/a219-r3-a43-source-applicability.json`，其 currentSourceSha256 与本次直接 shasum 一致；文件记录四个实际 helper AST/body 未变、逆三处修正恢复首次审查 SHA，原 8 项离线结果适用，offlineRerun=false。此次未重复测试。下列 P2 描述及行号是首次审查的历史发现，以上关闭依据为最终状态。

## 首次发现 P2-1：响应观察窗口在放行前过早消耗（已关闭）

位置：A43 1837–1839、1841–1855。

`page.waitForResponse(..., {timeout:30000})` 在打开页面菜单、等待真实 `route.fetch`、输入并读回关键字之前启动；真实 fetch 自己允许 30 秒，释放屏障也允许 30 秒。上游耗时仍在自己的合法窗口内时，前面的 UI 操作及输入时间可以已经耗尽 response 观察器的 30 秒。结果是原响应被成功放行后，1855 仍拿到先前超时的 promise，制造脚本时序假失败。

最小修正：把响应观察器的创建及立即 `.catch` 移到 1850–1851 关键字读回断言之后、1853 `release` 之前。响应尚被屏障持有，不会因此漏事件；浏览器响应阶段保有自己的明确 30 秒窗口。

## 首次发现 P2-2：短结果 marker 不是最后一条 stdout（已关闭）

位置：A43 2710–2727、2732–2745；父 runner 711–715、3517–3518。

专属路径、`resultSaved` 与分组清理摘要虽然以短 `A43_RUN_RESULT` 输出，但成功后继续输出完整 `api/browser/cleanup` 多行 JSON；这段旧 JSON 的 `resultPath` 仍指向可被恢复的通用结果。父 runner 只保存最后 4000 字符。当前实现没有保证短 marker 位于被保留尾部，因此不能独立保证 R3 合同要求的父子结果绑定；后段输出增长或字段较长即可丢失 marker。只把长 JSON 前部路径换掉，仍不能保证前部不被裁掉。

最小修正：成功长 JSON 可以保留，但确保短 marker 最后输出（失败也输出同一短 marker）。长 JSON 的主 `resultPath` 同时改为 runResultPath，兼容路径另列。不要修改父 runner 或放宽 4000 字符规则。

## 首次发现 P2-3：新增 unroute 位于有界 drain/关闭之前但自身无期限（新增等待已关闭）

位置：A43 2021–2036。

`release` 后首先直接 await `page.unroute`；两次 5 秒 route-task drain 和关闭都在它后面。本地 Playwright 1.62.1 的 `coreBundle.js:61363–61373` 表明 unroute 最终调用 `setNetworkInterceptionPatterns(..., kNoTimeout)`，没有默认 30 秒上界。协议操作未返回时，当前新增 finally 不会进入浏览器关闭、外层业务 cleanup 或 wx 结果写入。因此现有两次有界 drain 不能证明整个路由收束有界。

最小修正：新增 unroute 用 `observeWithin` 包住，逾期作为 cleanup 错误记录后继续关闭。`context.close` / `browser.close` 底层同样没有默认期限（本地 bundle 的 close 使用 `kNoTimeout`）；它们在旧稿已有，但若本包要声明整个新 finally 有界，应一并给明确等待上界，外层 cleanup 的浏览器关闭重试也采用同一保护，避免再次卡在重试。不能把超时包装当作底层操作已取消或把关闭状态写成成功。

## 首次审查已确认符合的部分（结论承接，行号为首次基线）

1. **真实且只读的预设请求**：仅精确前端 origin 与 `/api/list-presets/operation-log-list` 路径匹配；非 GET fallback。GET 使用真实 `route.fetch({timeout:30000,maxRetries:0,maxRedirects:0})`，检查成功且存在真实默认预设，不构造响应。原 APIResponse 传给 `route.fulfill({response})`，之后比对浏览器实际 body SHA-256。Playwright 的同 connection fulfill 复用 fetchResponseUid；APIResponse 在 fulfill 后才 dispose。
2. **没有第二次 fill 掩盖**：整个 browserParityChecks 只有 1847 一次关键字 fill。1848 inputValue 读回并断言后才 release；1865–1869 等待真实 preset ID 对应的 option DOM 全集合，再在 1872–1874 断言关键字仍为真实本轮红字单号。由此，网络完成本身不被当作页面消费完成。
3. **原业务覆盖保留**：完整 diff 未改写原真实销售订单→通知→出库→红冲链、库存/应收/日志快照、API 精确列表/CSV、页面单号/操作人/日期/列筛选、列表/详情/18列CSV/下载与原截图断言。新增的相位记录和返回值临时变量不削弱断言。
4. **错误账本与主失败**：GET handler 捕获主错误并拒绝 received/completed；abort/dispose 错误另记，dispose 错误使 completed 失败。主 browser catch 的错误先保留，finally 的清理记录采用 `browserPrimaryError ||= error`。外层已有失败时把业务 cleanup 错误附在 failure.cleanup，而不覆盖 primaryError。`cleanup.errors` 与 `presetBarrier.cleanupErrors` 在结果中分开，短 stdout 也分别有 errorCount/routeErrorCount；不能把前者为零解释为路由无错。
5. **任务收束事实没有伪报**：finally 先释放屏障，随后 unroute；前后两次 Promise.allSettled 有 5 秒观察期限，后一次超时把 handlersDrained 置 false，并将拒绝任务记为 cleanup 错误。最终窄修已给新增 unroute 5 秒观察期限；原关闭操作限制保留，仍不宣称整体有界。
6. **失败证据保留与写入失败**：失败采集字段/DOM/截图失败单独记录，原截图不再删除。兼容结果先写，runId 专属结果用 `wx`；专属写失败不会覆盖已有专属文件，fallback 自己也有 try/catch。同步序列化失败与异步写失败均进入 persistenceErrors；已存在主失败不被替换。即使两个结果写入都失败，代码仍会输出 `resultSaved:false` 的短 marker，随后以原主失败退出。首次 P2-2 仅影响成功路径的父 stdout 尾部可靠绑定，现已由最终短 marker 顺序修正关闭。

## 离线证据与边界

作者提供 `/tmp/a219-r3-a43-barrier-offline-result.json`：sourceSha256 与首次审查基线一致，8 项结果为 true；经上述源码适用性记录承接至最终 SHA；实读其测试源码，仅提取实际 recordPhase/observeWithin/deferredObservation/createPresetResponseBarrier 四个函数，覆盖持有原响应、body 就绪、上游失败、无挑战默认值、释放超时、fulfill/dispose失败、重复GET、精确路径和非GET fallback。本审查未重跑，且这 8 项不覆盖 browserParityChecks 整合计时、最终 stdout 截断、unroute/close 卡住或真实 Vue 消费。

原失败安全摘要的 35 PASS/A43 FAIL/135 未执行和原 child 原生结果缺失边界维持不变；本轮源码审查不能补造原 child cleanup 成功。
