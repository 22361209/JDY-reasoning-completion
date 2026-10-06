# A220-R12 selected-02 失败与安全收束只读诊断

结论：本次必须保留 FAIL，业务清理与父闭合尚不能判通过。公开 child 与当前主脚本直接证明：UI 主流程未记录异常，随后因浏览器两条单据锁 POST 被一律记为 unknown write，finally 在清理前拒绝；没有执行本 child 的业务 cleanup COMMIT，也没有进入 actor.cleanup。两个 POST 的 HTTP200/settled 不能单独证明锁的完整归属，更不能授权删除锁或残留业务图。

本报告仅诊断及列出直接收束前置，不批准恢复写入、不提出新运行计划、不放宽 guard。当前没有第二次 selected 的新正式 latest，不能借首次 selected 的旧正式结果补本次父身份、十闭合或 PASS。

## 已读取的本次公开证据

| 文件 | 实际 SHA-256 |
| --- | --- |
| `verification/a112-108b6ed6-8a53-4926-a5ad-37840464459e-result.json` | `91a4abc5abe93644bf6aba2db847317935498effe1cad7d3cdeb09a342a6e9ea` |
| `verification/a220-r12/selected-02/terminal.json` | `6ca4d16e9fff937056e7224a08d0ea22772b94dc1a4752c4a315e9f63eee7153` |
| `verification/a220-r12/selected-02/wrapper-failure-safe.json` | `6bff6d4fe1452a6b6200722559c8e178b29ec1a9bee3cf75301b55c1aa1abd21` |
| 当前 `scripts/a112-table-core-scroll-regression.mjs` | `2da87b0730b82f3963ae27daa97d1ae121fc7b4eb74f7e6935d1888cbc52e02d` |

terminal 明确 parentPid=59764、exitCode=1、耗时 170.095173 秒、终态时间 `2026-10-06T18:25:33.978150+00:00`、标准 full 已用2。wrapper failure 是 stage=terminal、childStarted=true、requiresObservation=true；目录没有 runner-completion.json，不能伪造后验证完整通过。terminal 记录的是原 Popen 已返回终态；本代理没有查询 PID 现场。

child UUID 为 `108b6ed6-8a53-4926-a5ad-37840464459e`，起止 `18:23:40.698Z`—`18:25:08.092Z`，子结果窗口 87.394 秒；batch=`20261006182340-108b6ed6-8a53-4926-a5ad-37840464459e`。runnerRunId 真实 null，runnerIdentity 是公开 run-scoped suite 身份；child 自有业务 actorId=`ca2891a3-4413-4ece-9746-652b4f71504f`，与 suite identity 是不同角色，不能混用。

## 直接失败因果

公开 child 没有顶层 `error`；唯一 cleanupError 为 `A112 unknown mutation outcome prevents teardown`，位置主脚本 `:638`。结果记录：

- fixture 登记 27 个 created、26 个 audited、unresolvedIntents=0。
- fixture.unknown=true、commitAttempted=false、cleaned=false。
- operationClosure pending=0/rejected=0；requestFence CLOSED/activeCount=0。
- fixtureCleanup、quoteCleanup、actorCleanup、originalStateClosure 四个字段均未产生，ok=false。
- browserRequests 共24条，全部 status200、settled=true；只有以下两条 method 不是 GET/HEAD：
  - `POST /api/document-locks/salesOrder/XSDD000842/acquire`。
  - `POST /api/document-locks/deliveryNotice/FHTZD000426/acquire`。

主脚本 `:371–379` 在浏览器 request 事件中，先对任何本机 `/api/` 下非 GET/HEAD 方法直接设 `unknownWrite=true; fixture.markUnknown()`，随后才登记 request 生命周期。它没有为已知的自有单据锁获取做完整意图/回执绑定；后来的200和settled也不会解除这个标记。因此，上述两条实际已记录 POST 足以触发本次拒绝，不需要假设别的隐藏 UI 写入或 HTTP 错误。

finally `:622–635` 依次 drain、关闭 browser、再次 drain、关闭并排空 actor fence；`:637–638` 在调用 fixture.cleanup 之前先拒绝物理闭合异常或 unknown write。该 child 只记录 unknown guard 的错误，操作与 fence 公共摘要也已终结；但公开结果没有独立 browserClosed 字段，浏览器物理终结仍应由 root 的安全观察进一步绑定。`:640` 的业务清理、`:645` 的 actor.cleanup 和后续原105表验证均因638行抛错而未进入。这是“清理未尝试”，不是未知 COMMIT；public commitAttempted=false 与执行顺序相符。

本次已证的是 R12 主脚本新请求分类缺口与保守拒绝路径，不能归为生产页面、单据锁服务、库存历史 guard 或权限的故障。也不能直接把 unknown 改回 false 后重放 cleanup：公开请求证据仅有 method/path/status/settled，没有锁响应正文、锁行身份、锁 owner/generation/version 等归属证明，恢复应从新鲜精确图和既有完整私有回执另行建立。

## UI 与九图的实际范围

child 保存15组 checks，且没有主流程 error；代码已走过末尾 UI 断言再进入 finally。可保留为“该失败运行中的部分 UI/响应实测证据”，不能拆出来冒领一个正式 selected PASS。

其中直接可读的事实包括：报价精确查询 `keyword=XSBJ000005/view=header`、HTTP200/total1/row1，返回已登记 UUID `344b9fdd-eca0-4156-b577-48388fd3e2a6`；订单精确查询 `keyword=XSDD000842` 同为200/total1/row1。稀疏列表1行、密集列表25行，dense body clientHeight388/scrollHeight801；列宽150→194而客户列仍200；切回订单仍为同一单号与 CP-001；新行 product/warehouse 为空、qty/unitPrice为0；filterRightGapDelta=0。它们支持原等待器的精确匹配与表格断言确实走到这一步，不支持业务已清理。

child 记录9个互异截图路径，全部使用本次 batch 后缀，其固定截图名与对应范围为：

| 固定截图名（统一 `verification/playwright/a112-<name>-<batch>.png`） | 对应范围 |
| --- | --- |
| `quote-tab-own-fixture-isolation` | 报价/订单 tab 数据隔离、精确自有报价 |
| `a112b-header-sparse-fill` | 单行稀疏列表填满表体及分页位置 |
| `a112b-header-deterministic-row-scroll` | 25行夹具触发确定性垂直溢出 |
| `a112b-header-independent-column-resize` | 单据编号列独立缩放 |
| `a112b-tab-state-preserved` | 切换后恢复订单/物料状态 |
| `a112b-new-line-blank` | 新行不继承原物料/仓库 |
| `list-filter-alignment-no-seq` | 列表筛选位置/无序号表现 |
| `entry-stock-columns-horizontal-scroll` | 录单库存列与水平滚动 |
| `entry-filter-alignment-seq-kept` | 录单筛选对齐/保留序号 |

本次范围是读取 child 的路径与测量结果，未打开9张图片或逐图重新计算文件 SHA；不能写成“独立逐张视觉验收已通过”。root 后续保全图像原字节/逐图 SHA 并做可见审查时，应继续关联本 UUID/batch，不借旧 canonical 图。即使9图真实完整，child.ok=false 和未完成收尾仍不变。

## 当前能承接和不能承接的证明

可以承接：这个唯一 child 的公开身份/时间/hash、已登记创建/审核数量、精确列表响应、测量结果和本次截图路径；公开105表基线存在（fixtureBaseline.tables=105、protectedBefore有105项）；pending0/fence CLOSED 的子层级摘要；原 terminal exit1；此前已审源码和 PG 模型合同作为恢复设计参考。

不能承接：不能从“有 before 基线”推出105表当前或恢复后不变；不能从27登记推定当前精确56业务行/2锁/8预留仍与原私有图相同；不能从两个200认领全部锁；不能从缺少 actorCleanup 推定 actor 当前仍 enabled 或已删除；不能将已审 PG 合同当成本次实际业务事务；不能把另一个运行的正式父或旧十闭合移给本次。

root 当前提供的父 run `36e0a47620884609a4520ac055dce932`、canonical仍保留、auxiliaryFixturesClosed=false、A112 actor在disabled quarantine，以及其他 owner diagnostic 项为 true，属于 root 的现场观察；本代理尚未读取该观察的公开安全投影。尤其不能将它们写成“正式父十项全部闭合”。源冻结、完整 invocation sealed/nonpartial、父子精确归属、其他 owned 调用者全部物理终结等，仍须 root 输出本次安全观察回执后才能独立确认。

root 说明官方 selected latest 仍是首次 `9aa37365600b45cd9c9435f1aa1bd18e`。本报告未拿它作本次 formal，也不改写或补造新 latest。wrapper 公共失败回执仅说明 terminal 阶段后验证失败；若需精确定位其哪条断言触发，须 root 从保全原异常提供固定安全字段，不从该通用回执猜测细节。

## 下一步仅限直接风险的收束证据

1. **固定本次归属与终态。** root 保存公开安全投影，绑定 parent run/PID/terminal SHA、当前 child SHA、原执行来源/plan/wrapper SHA、完整 source pins 前后结果、原 stdout child UUID/path/identity、invocation 的 run/script/available/sealed/partial 和实际 owned 进程终结事实；保留 canonical owner/各诊断项的真实状态及旧 latest 身份。不要泄露原能力、cookies 或 ledger 原文。
2. **把未知浏览器写入具体化。** 用已保全的两个完整 HTTP 请求/响应和新鲜 DB 全行，证明其确为本次已登记订单/通知的锁获取，核锁的完整主键、document type/目标、owner/caller/generation/版本及当前值；任何缺失字段如实保留缺口。核其余22请求、原 promise、browser、fence 和调用者终态；HTTP200本身不补齐这些证据。
3. **冻结事故当前精确图。** root 以27个完整创建/审核回执、actor与marker/来源关系认领该 run，而非单号区间或前缀。新鲜确认实际头/行/唯一库存RESERVE、余额8预留、两锁、actor授权/日志及外部FK/UUID/单号/actor引用，和已保全私有终态一一比较；将 parent正常cleanup/quarantine引起的已证安全行变化单独解释，不能静默放过105表基线差异。合法编号递增保留，余额版本/时间按补偿前进，不伪称还原未知旧值。
4. **具体恢复事务另审后才写。** 在已注册应用和相关调用者按原恢复合同静止、DB/Redis归属与会话/客户端前置成立后，绑定完整metadata/行/CAS与105其他行保护。精确owned锁和业务图的范围需在新计划中明列；错误CAS拒绝、正确ROLLBACK不变、一次COMMIT完整receipt与新鲜after均须落证。不能直接绕过 helper.unknown、复用旧run SQL，或放松生产库存历史守卫。未知COMMIT/调用者未终结时保留claim，不自动重放。
5. **业务先闭合，再精确身份与claim收尾。** 删除权限依赖私有ledger/完整row与当前隔离状态，不能由前缀或disabled状态产生。证明该业务图/锁归零、8预留补偿及105其他行保持后，再按具体计划处理actor残留/DB-Redis运行访问；最后核原资源/应用来源健康及canonical释放。实际收束即使成功也只修复本次残留，不把原FAIL改PASS，不增加standard full或自动启动新 selected。

当前 root 尚在保全与只读取证，未有本报告批准的恢复写入或新plan。主9/10/full2/2、R12未验收和原失败均保持。本代理未执行测试、DB/API、浏览器、进程/runtime、cleanup；未读private；仅写本 `/tmp` 报告，未改 repo/verification。
