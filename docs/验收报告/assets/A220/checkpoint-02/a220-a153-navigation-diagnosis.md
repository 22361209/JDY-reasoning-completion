# A220：A153 首次导航超时只读诊断

结论：已定位失败边界为首次管理员页面的 `page.goto(..., waitUntil: "domcontentloaded")`；不能从现有证据唯一确诊性能根因。标准保护下同一 Node 事件循环内的同步进程监测，是有完整源码调用链支持的优先候选；Vite 首次模块处理/资源图加载、浏览器执行及其他机器负载仍未排除。五处 A220 权限元数据适配没有进入失败前的权限断言路径，未发现它直接造成这次导航失败的依据。建议保留 FAIL，列为 A153 验证基础设施的独立诊断/最小修复依赖；不在运行中的 A220 父任务内试改或重试。

本报告仅文件读取、字节/SHA 比较，不调用当前运行、canonical owner、DB、API、Docker、浏览器或测试。父 run `554e500eaa3b48348f084105176db0b7` 的仍在运行状态来自 root 交接；本报告不读取其运行状态，也不预记父收尾或整体验收。

## 1. 本次确证事实

子 run `25177a38fdb979ce8a711596536b47b0`，直接唯一结果 `verification/logs/a208-25177a38fdb979ce8a711596536b47b0-formal-result.json`，SHA256 `3c364ec2927dd9afaf01e6ecfb25896f9744936c616441acabe37d0f8cb9e4d8`。

| 观察 | 实际证据与边界 |
| --- | --- |
| 首次页面 | admin、1366×768；只有一条 navigationDiagnostics |
| 开始 | 2026-10-06T01:32:12.020Z |
| HTML | 01:32:22.363Z 收到主文档响应事件，status=200；间隔 10.343 秒 |
| 失败 | 01:32:34.751Z，TimeoutError：page.goto Timeout 20000ms exceeded，等待 domcontentloaded；记录墙钟 22.731 秒 |
| 生命周期 | domContentLoadedAt、gotoResponseStatus、completedAt 均 null；不能把 HTML 200 当成 goto 成功 |
| 待完成资源 | 12 个 GET，未截断；全为前端 CSS/模块，非业务 API |
| 代理最终累计 | assetRequests=68、apiRequests=2、hmrConnections=1、rejectedRequests=0、upstreamErrors=0；计数是 finally 收尾后的累计，不是失败瞬间统计 |
| 未进入覆盖 | catalogCounts=[]，七类 monetary report run 均 0；还未执行页面权限/报表业务断言 |

12 个 pending pathname 为 base.css、Vite chunk-PXG64RU4.js、featureScope.ts、documentModel.ts、catalog.ts、DataListPage.vue、useMasterDataMaintenance.ts、ReportQueryPage.vue、fieldOptions.ts、OtherStockInForm.vue、OtherStockOutForm.vue、StockCountForm.vue。`pending` 只证明在 Node 已收到 request 但尚未收到 requestfinished/requestfailed 事件；没有逐资源 response headers/end 时间，不能认定这 12 个都卡在 Vite、都已成功返回或都直接阻塞 DOMContentLoaded。

2 个 API 不能解读为本轮报表已通：`browser.cleanup.logouts[0]` 为 cleanup-api、wasAuthenticated=false、authenticated=false、status=null、sessionStatus=200。helper:669–681 在未登录上下文清理时确实先后请求两次 session；与总数 2 一致。没有逐请求 trace，故这里只给来源一致性，不虚构 API 逐条实测清单。

fault 结果 SHA256 `45c39b42edf35af64e611fb396115a23b96a08fe1a495f4d9c2032b443f52406`：01:17:11.094Z→01:24:28.707Z（437.613 秒），injectionReached=true，唯一错误为预定 after-fixture 注入，cleanup.ok=true。formal 开始 01:24:28.708Z，到导航前 463.312 秒；这是整个建夹具/后端启动/seed/浏览器准备耗时，**没有 seed 独立耗时证据**，不能把全段都称 SQL seed 耗时。root 交接的 Node 约 99% CPU 是辅助现场观察，本报告没有本次采样栈或 CPU 时间线，不据此确诊。

清理仅引用子结果，不重审运行：browserClosed/proxyClosed=true，contexts 1/1，profile removed=true、temporaryFilesRemaining=0；transport observed/closed=149/149、pending=0，唯一 drain started/completed=1/1。formal cleanup 的 database/redis/sessions/processes/residue 全 0，explicitSessionClosureVerified/ok=true。正常 6 contexts、22 图/28 下载尚未形成，不能把失败路径安全退出写成正常业务 PASS。

## 2. 精确源码调用链

路径均相对仓库 `/Users/linzhenyue/Projects/JDY 推理补完`。

1. `scripts/helpers/a208-current-browser.mjs:763–791` 创建上下文、限制同源请求、建立 page，再以 `page.setDefaultTimeout(20_000)` 执行首次导航。`:704–740` 注册有限元数据监听，`:729` 保留 DOMContentLoaded 标准，catch 保存 pending 并原样抛出错误；没有自动重试或放宽等待。`:815–817` 必须先完成 contextFor 才调用 loginAs，故本次在登录之前。
2. 同文件 `:166–242` 透明 HTTP 代理：`:195–197` 请求计数/转发，`:215–216` 响应头/流转发；`:223–225` 为上游 socket 30 秒超时，不是 goto 的 20 秒期限。两者起算条件不同；导航先超时而 upstreamErrors=0 没有矛盾。`:293–305` 代理在同一个 A153 Node 进程中，独立 agent 保留全局连接复用设置。HMR `:245–289` 仅允许 root vite-hmr；本次握手 1 次，没有错误证据。
3. `scripts/a153-6e-closure-regression.mjs:1206–1209` 已明确注释同步监测可能饿死资源响应，当前为 `pollIntervalMs:1000`；`:1247` 后端创建后注册监测，浏览器运行期间未暂停。这个注释证明设计已知风险，**不是本次性能实测**。
4. `scripts/helpers/regression-process-tree.mjs:561–570` setInterval 调用 refresh；`:517–527` refresh 调 takeSnapshot；`:428–431` 默认同步 adapter；`:324–328` 最终 `execFileSync("ps", ...)`。
5. `scripts/helpers/regression-child-process-guard.mjs:2218–2252` 对该 execFileSync 前后分别执行完整性校验（`:2220`、`:2251`）。`scripts/helpers/regression-execution-integrity.mjs:376–414` 每次检查 HEAD/index/执行源清单，并循环所有 tracked baseline entry；`:98–143` 打开、读取、重算 SHA、复验 inode/元信息。**这是同步、全 tracked 文件扫描，不只是本结果中的 1041 个应用 source selector 文件。** 每个定时进程快照包含两遍完整性检查，实际每遍耗时未知。
6. 相比之下 `regression-child-process-guard.mjs:1998–2033` 的 HTTP request/get 包装只做参数快照和运输边界检查，TCP 同样检查目标/禁止直连 DB；没有逐 HTTP 请求调用 assertExecutionIntegrity。不能宣称 68 个 asset 各做全源码扫描。高成本候选是定时同步进程调用和同事件循环之间的耦合。
7. A153 `:1327–1339` 以 runId 独立 `wx` 保存当前 phase 诊断；`:1572–1576` fault 完成后才 formal，formal 完成后才验证并发布 bundle。本次未到 bundle 发布，不能借历史固定路径的 PASS 或 22 张图填补。

## 3. 归因置信度与证据缺口

- **高置信**：失败点、20 秒等待契约、登录前、资源未全部完成、代理没有记录传输错误、故障夹具与 formal 失败路径均安全清理。
- **高置信源码事实**：同步 ps 的 guard 前后全树扫描与浏览器代理同线程共存；1000ms 定时值不意味着监测只占少量 CPU，也不能保证下一次监测前留足资源响应时间。
- **中等候选、尚未确诊**：监测扫描占用事件循环导致代理转发/Playwright 消息延迟；HTML 回调 10.343 秒、超时回调约超出名义窗口 2.731 秒，与此相容，但慢 Vite/浏览器/调度也可能形成类似现象。
- **尚未证明**：每次快照/扫描耗时、导航窗口内扫描次数与忙碌占比、Node event-loop delay、请求到达代理/开始转发/上游 headers/end/下游 finish 的单调时间线、浏览器实际 DOM 事件与 Node 接收时间差、Vite transform 开始/结束。现有 proxyTrace 仅保存错误时的离散事件，正常慢请求没有时序；navigationDiagnostics 是 Node 侧接收时刻。故不能把 HTML 200 归为前端完成，也不能把 0 upstreamErrors 归为上游无延迟。
- **不成立的推论**：从 CPU99%、长 seed 总阶段或 pending 文件名字推出权限逻辑死循环、数据库卡死、代理协议错误，均缺证；更不能据此重启服务或放松所有 timeout。

## 4. 与当前 A220 diff 的关系及 pins

当前 helper 五个 permission 字符串（`:12–17`，sales 三处、production 两处）由 audit→read。把这五处逆变换后，**整文件字节等于 HEAD 版本**：

- 当前 helper SHA `c66c783e216784bafacefc032655b3fe447653f3606ea70bbddc87a0960e5180`；HEAD `e1ecd9b3446ee065b137a7aabc5fc010f0b4f28c879b383c6e06f898a593ed34`。
- A153 入口 SHA `e456263d2aa157806bfd73af2273d946dd8265b162515833492b624f65347580`。
- 两者匹配 `verification/a220/resume-area-plan-03.json` 的当前 pin（plan SHA `33ce8528b8d174733b4b41758854c5051208d313fdda0cd91f25a6a90a949495`）。
- 当前 A153/fixture/browser/bundle 四文件按 guard 的名称排序 JSON 重算 runnerSha256=`6d78096368b22a8e963e19d134ad298c49c469335ccdb8d9b93e2dbeb051cbac`，与本 formal 结果完全相等。
- guard 当前 SHA `9778b8f404a7eaa890460c433ce214060bcd9eb011b7deeced4d35e4a20c953e`；execution-integrity `7f438b3d8c56a96f322f12e85074a8c43ab8c50458f0485d6506de12f6169da7`；process-tree `e794914cf3d77d7fea7b6280e189e223e5884e0f4e6a41953910aaf1fb0e63d2`。

五个 permission 只在 entry 期望/后续权限矩阵使用，没有改路由、agent、计时、监测、页面资源加载或 seed 输入；首次 contextFor 尚未到读取它们作权限判断的位置。因此不能把导航超时归为这五处适配直接引入。当前 A220 其他产品/源码规模变化是否使既有性能余量不足，本次未证明或排除；不得扩大成“整个 A220 绝不相关”。这是现有导航/执行环境可靠性的独立依赖，不是恢复旧 audit 元数据的理由。

## 5. 最小后续依赖与必要验证建议（未激活、未实施）

1. 先冻结一个窄的 A153 首导航可靠性诊断/修复包。保留本 FAIL、所有原页面/金额/CSV/双视口/低权/tenant/清理断言和原超时，优先给该入口现有导航/代理/进程监测添加有限、安全元数据：monitor 单次开始/结束/耗时，导航窗口内 event-loop 延迟，asset request→upstream headers/end→downstream finish 的时间与字节计数。仅 method/path/status/耗时/计数，不记录 query、header/cookie、请求体或响应体；失败原 error 优先，监听/计时器须 finally 回收。
2. 若实测证实监测扫描挤占事件循环，最小修复应落在 A153 的监测调度/代理与监测的执行耦合；不改产品权限、不绕 child guard、不缓存或跳过源码校验，不把 pollInterval 设 0。不要直接选一个更大的轮询数字：必须证明 root 退出后的后代发现、身份稳定/PID 重用/跨组 drift 拒绝与清理仍成立。若现有共享控制器无法在不降低观察能力下提供足够 I/O 时间，再单列其最小改动及安全合同；不先造通用性能框架。
3. 若时序指向 Vite transform 或浏览器模块执行，针对实际慢点调查，保留当前来源身份。不能用预先暖缓存、页面刷新或改成 `waitUntil:"commit"` 把失败掩盖；只有测得合理上界后才讨论单独首次导航预算，不统一增加 action/API/cleanup 超时。
4. 复用已有必要验证入口：`scripts/tests/a208-current-browser.test.mjs:278–350` 验证成功/失败导航原参数、原错误、有限 pending 与监听移除；`:431–1047` 中相关 transport 完成/失败/关闭合同按真实改动选择；`scripts/tests/a208-process-tree.test.mjs:52` 的真实后代发现/leader 退出清理及现有 process-tree 负向身份合同用于监测变化。源码读审不能替代这些后续实际验证，也不要求无变化合同无差别重跑。
5. 依赖修复冻结后，按批准计划一次标准 A153 入口保留 fault→formal，要求原 22 页面/双视口、28 monetary runs/下载、50 API 与24 browser权限、tenant、无调整接口、清理及 source/parent 全闭包真正成立；新诊断证明导航等待仍完整。当前父还在跑后续入口，不启动第二个入口、不改 tracked 或运行时。

当前准备结论仅支持“有确切失败边界、可优先验证的同步监测候选和最小依赖范围”，不支持宣称根因已实测、A153通过或主 A220 已验收。历史缺图与已有 FAIL 保持。
