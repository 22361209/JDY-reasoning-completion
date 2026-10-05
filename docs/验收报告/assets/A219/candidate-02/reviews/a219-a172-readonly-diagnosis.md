# A219 / A172 只读诊断及 A176 窄改独立审查

日期：2026-10-05。范围：仅文件读取、只读 Git diff / diff --check 与本报告写入；未启动回归、API、数据库、Docker，未写仓库、未操作原业务数据。基线：608a9bf1e5ca3dcec99b51ab8bed6b86fb79fdc6。活动包仍 A219。

## 结论

1. **未发现具体 A219 diff 导致 A172 本次等待屏障失败的证据。** A172 脚本、采购订单 audit 及申请头/行锁链、采购申请 reverse、父 runner、请求排空机制和 Docker shim 相对激活基线均未改变。不能把“脚本未改”升级为“已证明旧问题”；实际触发原因仍未证实。
2. **两秒定时锁存在可由源码证明的观察竞态。** 3 秒观察超时不会延长 2 秒持锁；同步 SQL 观察开销及 Node 事件循环阻塞可能压缩或错过审核锁等待窗口。现有归档没有单次 SQL 时间、holder 起止时刻或该 audit 的最终返回值，不能确认本次正是 shim 延迟造成。
3. **父级异步资源收束可证明，业务逐单清理不可证明。** 本次成功父请求 fence 会排空已进入后端的请求，Docker 60/60 completed、pending 0、完整封存与父进程闭合涵盖 holder。不能把脚本未 await 的 audit/holder 等同于仍在后台执行；也不能把父收尾当作 A172 单据已删除或强制胜者断言通过。
4. **允许在重新冻结来源 SHA 后，仅继续 A176、A186、A198 三项。** 没有发现由 A172 遗留并发写者阻止续跑的证据；已知业务 seed 留在既定自有隔离环境内，不要求本轮物理删除。A172 仍保留 FAIL 和必要覆盖缺口，不混入下一三项冒充通过。A176 已由 root 窄改对齐 A219 的下游引用合同，本次独立审查无 P1/P2 阻断。

## 本次运行事实

来源：verification/a219/area-followup13-01/parent-result.json。

- runId：a1353ad93ef44f87a61a2cfec5b33752；2026-10-05T12:45:23.919Z 至 13:06:55.309Z。
- 10 项执行、9 PASS、A172 FAIL、3 未执行；continueOnFailure=false。统计见第 40–45 行。
- A172：13:05:34.573Z 至 13:06:35.922Z，61349 ms；失败点为脚本第 304 行，错误为 `timed out waiting for purchase-order audit waiting behind the source-line lock`，sharedStateInvariantError=null。条目始于第 1139 行。
- A172 Docker invocation 摘要第 630–657 行：available=true、sealed=true、partial=false、intent=active=completed=60、aborted=pending=0；spawn intent=spawned=1、failed=pending=0。这里 active 是事件计数，不是当前仍活动的进程数。
- 父辅助 fixture closed=true（360–361 行）、processOwnership.complete=true（363–365 行）、dockerLeaseClosure.complete=true（366–367 行）。
- executionIntegrity.complete=true、strictClean=false（661–665 行）：证明本次来源冻结完整，不代表工作区干净。suiteLock.releasePrepared/releaseCommitted=true（666–669 行）。
- suiteIdentity.cleanup：ok/runtimeAccessCleaned/closed/retainedDisabled/reusableTombstone=true，cleaned/principalDeleted=false，errorCount=0、diagnostics=[]（670–686 行）。这是禁用墓碑与运行权限收束，不是业务表删空。
- secretScan.ok/residueFree=true，未终止，postflight.ok=true（688–700 行）。
- A172 当前 SHA 与本次 intent.sourcePins 一致：39818b3e55a1c29d047929548b449057eea05e7aa7b47ba94319618e1d687658。A186、A198也仍匹配。A176 在 root 窄修后已与该旧 intent 不同，下一次必须使用新的冻结记录。

## 时序与审核锁链

### 可以从源码证明的竞态机制

`scripts/a172-purchase-planning-concurrency-regression.mjs`：

- 29–34 行：sqlText 通过 execFileSync 同步执行 docker/psql，调用完成前占用 Node 主线程。
- 41–49 行：waitForSql 默认 3000 ms；predicate 为同步调用，只有每轮 predicate 后才 await 25 ms。deadline 仅在轮次开头判断，单次同步调用可以吃掉窗口甚至跨过 deadline，没有“连续观察 3 秒”的保证。
- 52–64 行：holder 先锁申请行，再 pg_sleep(2)，随后 COMMIT 自动释放；并非收到明确释放信号后才解锁。
- 86–97 行：先经一次同步 SQL 看见 application_name 对应的 PgSleep，才返回 holder.done。数据库看到 PgSleep 时距两秒结束还有多少时间，没有记录；SQL 观察返回及 shim 收尾仍可能耗时。
- 302–304 行：看到 holder 后才发 audit，随后立刻同步查询 pg_stat_activity。fetch 的网络进展/响应处理仍需事件循环调度，紧随其后的同步执行可能继续压缩有效窗口。
- 304–312 行：只要求同库某 active 查询的 wait_event_type=Lock、query 同时包含申请行及 FOR UPDATE；没有绑定本次 audit 的 PID/申请 UUID/请求 ID。它可以漏掉已经结束的短暂等待，也有其他同型等待造成假阳性的潜在缺口。本次没有证据显示发生假阳性。

受控 shim 对每次调用会检查执行完整性、记录 Docker intent、通过包装器执行、记录完成并再次验证完整性：`scripts/helpers/regression-child-process-guard.mjs:1859–1897,2190–2224`。这些步骤说明 SQL 调用不只是数据库内部执行时间，但没有时间量测可以归因到哪一步；不能仅凭它存在就宣称 shim 有 bug 或修改超时。

### 当前业务审核链仍满足脚本想观察的锁顺序

`backend/src/main/java/com/jdy/erp/purchase/application/PurchaseOrderAppService.java`：

- 350–358 行：audit 是事务；先锁订单头、能力和正数量检查，再取并锁申请来源。
- 663–673 行：订单头 FOR UPDATE 并要求 DRAFT。
- 735–756 行：申请按 UUID 顺序锁头，锁后检查身份与 AUDITED 状态。
- 763–775 行：再按 id 锁申请行；SQL 文本仍包含脚本谓词所需的 `FROM purchase_requisition_line`、`FOR UPDATE`。
- 358–373 行：守卫数量、占用来源并转 AUDITED 位于同一事务。

`PurchaseRequisitionAppService.java:426–446`：reverse 先锁申请头、行，再查已审核采购订单占用。因此若 audit 先持申请头并等待 holder 行锁，随后 reverse 会排在 audit 后，并读取其已提交占用；本次失败在安排 reverse 的第 313 行之前，未实际到该业务验证。

### 与 A219 diff 的关系

经只读 `git diff 608a9bf1 -- <相关路径>` 比较：

- A172 脚本、PurchaseRequisitionAppService、PurchaseOrder.audit / lockPurchaseRequisitionSources、runner、regression-auth、child guard/bootstrap、docker lease 及后端 request tracker/filter 均无该基线以来相关修改。
- A219 对 PurchaseOrder 的修改在 detail/选源净收货读量、saveDraft 下游引用守卫（当前 309–311 行）、订单 reverse 使用更强下游引用守卫（380 行）、以及 helper 从 AUDITED 改成非 VOID（692–703 行）。A172 此处调用的是采购申请 reverse，尚未到本次强制场景的 reverse，不能混为一谈。
- BillLifecycleService 新增采购入库数量分支精确要求来源 purchase_order/purchase_order_line 与下游 purchase_in/purchase_in_line（当前 670–674 行）；A172 订单 audit 不调用该入库守卫。没有可见路径将新净收货计算插入上述申请行锁等待前。
- 新 saveDraft guard 在创建 forcedWinnerOrder 时已返回后才启动 holder；它不在两秒锁持有期间运行。整体运行负载、已有数据量等间接影响未测量，不作排除性保证。

因此可报告“未发现当前 diff 的直接因果证据，屏障设计存在时间窗口”，不可报告“已知旧失败”“业务并发已坏”或“只需把超时调大”。

## 未 await 路径与父收尾证据

A172 第 304 行抛错后：

- 313 行的 forcedWinnerReversePromise 不会创建。
- 314–318 行的 Promise.all 不会执行，forcedWinnerAuditPromise 和 forcedWinnerLineLock.done 未由该段等待；脚本没有全局 finally。
- request 的 AbortSignal 为 10 秒（140–147 行）；客户端超时或进程退出本身并不证明服务器事务已结束。
- holder.done 在 75–85 行有异常观察以免未处理 rejection，但这不是清理证明。
- 319–335 行最终数量/状态断言和 440–441 行结果写入不执行。即使旧通用 a172 JSON 存在，也不能拿它充作当前 run 结果。前面检查已走过可由控制流推断，但没有本次最终完整 evidence，不将其单独算 A172 PASS。

父机制并不只依赖客户端退出：

1. `scripts/run-regression-tier.mjs:598–640` 先关闭子进程组、取得 Docker watchdog closure、恢复子 fixture ledger；`1994–2038` 使用持久进程身份关停并验证退出；`3376–3413` 验证 sealed Docker ACK 与精确 intent 集合。本次全部对应安全字段为真，A172 60 个调用均完成，没有活动 holder 的剩余执行证据。
2. runner 477–495 行创建本 run fixture 并明确打开请求 fence；870–875 行正常调用 suiteFixture.cleanup，本次结果无 fallbackRecovery、无 error/diagnostic。
3. `scripts/helpers/regression-auth.mjs:2548–2600` 正常 cleanup 必须先 closeAndDrainRequestFence；2480–2491 行调用 CLOSE_AND_DRAIN；398–402 行只接受 CLOSED 且 activeCount=0。
4. `SessionAuthInterceptor.java:50–63` 将已认证本 run fixture 请求按身份/代际登记；`RegressionActiveRequestTracker.java:57–65,189–231` 在 CLOSE_AND_DRAIN 下先阻断新请求、再等 activeCount 归零；`RegressionRequestCompletionFilter.java:15–17,49–60` 直到外层请求与 Redis session 保存完成才释放追踪。因此已到达后端的 audit 不能在成功 drain 之后继续同一受追踪请求。
5. `run-regression-tier.mjs:989–1019,1077–1085` 在父 ledger 排空和所有条件满足后才准备释放 suite lock。本次 committed=true。

**证据能覆盖“活动写者已收束”，不能覆盖“audit 是 200/409/其他、是否提交、最终订单和申请累计多少、所有已知业务 seed 已逐单删除”。** 原脚本从未实现这些失败路径业务 receipt/删除；本轮不伪造，不触碰原业务数据，不把单据物理删除作为后续三项的附加要求。

## A176 root 窄改独立 review

发现的确定问题：旧第 43 行只检查 `requireNoAuditedPurchaseIn` 名称，而 A219 已将函数改成 `requireNoActivePurchaseIn` 并加强到任何非 VOID 引用；原样跑会在该静态条件处失败。这是 A219 可定位的静态合同适配遗漏，与 A172 的实际根因独立。

已审 root 当前 diff：`scripts/a176-purchase-plan-order-closure-regression.mjs:43–46` 提取 reverse 方法段和非作废引用 guard 方法段，同时检查 reverse 中实际调用以及 `purchase_in.status <> 'VOID'`。目标源码段存在，边界正确（订单 reverse 377–397，helper 692–703）；AUDITED 在非 VOID 集合中，保留旧拒绝要求并覆盖当前更强范围。只替换旧单条断言，其余迁移、计划占用、来源和 UI 合同不变，无产品改动。`git diff --check -- <该脚本>` 通过。

**review 结论：没有 P1/P2 阻断，可以进入一次所选三项门禁。** 这仍是静态源码合同检查，不声称替代真实业务审核/反审测试。本代理没有执行 A176 或其他门禁。

## 仅三项续跑的安全范围与最小下一步

- A176：第 15–30 行只读本地源码，末尾写自己的 verification 结果；不访问 A172 业务单据。
- A186：第 15–20 行随机 run 标识；360–367 行模拟保存业务单据，489–494 行只放行 GET/HEAD、阻断意外真实业务写入；不复用 A172 单号。
- A198：第 16–18 行独立随机前缀和 UUID 的 605 条自有物料；51–63 行按 UUID/code/name 核验并删除；135–157 行先排空请求再清业务夹具。查询按自身前缀，不依赖 A172 采购单状态。
- A172 现有业务记录的来源范围可由脚本唯一 batch（第 13 行）与 O/R/W 单号构造界定，父 writer 已关闭；这里只作既定自有隔离环境内继续执行判断，不声称已独立读库核对实际最终行值。

最小下一步：root 将 A176 窄改和新 SHA 纳入续跑 intent，只运行原未执行的 A176/A186/A198；冻结其运行源码，逐项检查新的收尾结果。A172 原 FAIL 保持，单列尚未归因的观察屏障缺口，后续需要实际归属受控的运行时间/请求完成/holder 证据才决定是否独立依赖包修复；本报告不提出或实施 A172 改锁/改超时/重跑。不要重跑已有 9 PASS、其他已过集合或提前启动唯一 full。
