# A220-R12 事故恢复执行器独立只读审查

结论：STATIC ACCEPTED WITH PRECONDITIONS。已针对最终执行器字节SHA `2307c85077c477d845ee0c7dcb4e2734fa8f81baa213a4866d5231492227ad9c` 完成窄复核，前述四项及其提交前异常分支均关闭，未发现本轮范围内剩余具体阻断。候选仍未执行，实际恢复成功须由运行终态/回执/读回证明。

A220_R12_INCIDENT_EXECUTOR_ACCEPTED_WITH_PRECONDITIONS


只读读取执行器、生成器、安全plan及SuiteClaim/既有dev启动停止入口的直接源码；没有读取私有snapshot/raw SQL目录、凭据或原始日志，没有运行生成器/执行器、测试、DB/API、浏览器、Docker/进程检查，也未修改repo/verification。仅写本报告。

## 最终2307c850来源绑定补充

执行器最终SHA256：`2307c85077c477d845ee0c7dcb4e2734fa8f81baa213a4866d5231492227ad9c`。本轮按字节排除新增第22行后，剩余SHA精确等于已审8dc5d6ea版，确认唯一增量为执行前独立review/派生来源绑定，没有事务或异常流程变化。

新增22行要求本报告含实际wrapper SHA、具体plan review含实际plan SHA，以及builder/inspector字节等于safe plan冻结值；位于停应用/claim/mutation前。接受该收紧，最终接受标记仅对应本段最终wrapper SHA和上述精确plan，8dc5d6ea为审查历史版本。

## 最终8dc5d6ea增量确认

- readsql:78–86、no_clients:88–95每次先令sql_terminal=false，实际受控psql命令成功返回才记录其物理终态；超时、返回非0、私有回执保存失败、JSON错误或其他client数量异常均进入unknown=true。即使psql本身已终结而JSON/数量不合，unknown latch也足以阻止up/release，未把读取失败当作无事发生。
- :136–144的每次实际dev-up前，无论此前是否尝试COMMIT，都先核runtime/sourcePins/原Docker资源和no_clients。pre-up-proof任何异常设unknown，保留claim；该检查已不再局限于成功COMMIT路径。
- :141在claim内核恢复后的listeners/health/fingerprint/runtime/source/原容器卷，完成才runtime_verified=true；:145–149最后按unknown/app_unknown/sql_terminal/runtime_verified条件释放。应用可能已启动但后验失败时保留claim，不伪称安全交接。
- :134失败证据已改为commitTransportTerminalReceived；最终summary:153区分transport/commitReceiptVerified/completeRecoveryVerified/runtimeVerified，避免rc0冒充完整恢复。原固定32hex claim、Popen后原child等待、wrong/rollback错误闭锁及commit缺证闭锁均保留。

本接受最终绑定2307c850段列出的执行器SHA（本节8dc5d6ea为其直接已审前版），以及既有safe plan SHA `1af8d1741a17506232fb49ae419f7fe02c5739f375c8f7f7613e0abe79d6354e` / builder SHA `e82c125cde39bf00afe3f62a34ed88b3003513524155c1782639fcfcf2dc826c`。具体plan已有另一代理有条件接受由root提供；本报告不替代其私有图归属审查。运行前必须实际通过候选固定SQL hash/bytes、canonical独占、精确注册进程/原环境、105表fresh图与metadata、creator DB/Redis零会话、其他DB clients0及全部CAS前置；缺一拒绝，不绕过。未知COMMIT/回执/读回保留claim与证据，不自动再写或启动。仅一次原候选事务流程，主A2209/10/full2/2与历史FAIL不变。

以下保留前两版发现和关闭轨迹；其中BLOCKED及原行号只描述当时版本，不能据旧段落将已关闭问题重开。

## 历史：8633fd9c 修订增量（剩余项已由最终版关闭）

已关闭：固定32hex claim；Popen至metadata/wait/terminal纳入同一try，异常保留原child并等待或标app_unknown；commit transport/receipt/after三阶段拆开，commit尝试但未完成恢复proof及wrong/rollback异常均闭锁；恢复成功路径在claim内完成runtime/health/source证明再释放。

剩余同一异常恢复分支：执行器:122允许 `not commit_attempted` 时进入dev-up，但:115的预启动source/runtime/docker检查仅在成功COMMIT路径。:111 runtime state/source前置失败、fresh只读超时或no_clients读取终态未知，可在phase=down、unknown=false、sql_terminal=true情况下自动启动。最小收口：将sourcePins/runtime/docker_unchanged检查放在每次实际dev-up的Popen之前；无法证明fresh/no_clients等远端只读调用已物理终结时保留claim、不up，不能把“尚未尝试COMMIT”推成“全部调用者已闭合”。无需改事务SQL或新增门禁。

附带事实字段：failure-safe仍叫commitConfirmed但值只是committed即transport rc0；建议与summary一致命名commitTransportTerminalReceived，并另列receipt/recovery布尔，避免失败回执被误读。

## 来源

- /tmp/a220-r12-execute-incident-recovery.py：SHA256 `5b49c43c3720fc73d44f0271104edaec8c0824aaefa2bd56936da825a9ccafe1`。
- /tmp/a220-r12-build-incident-plan.py：SHA256 `e82c125cde39bf00afe3f62a34ed88b3003513524155c1782639fcfcf2dc826c`，与安全plan.builderSha256一致。
- /tmp/a220-r12-incident-concrete-plan-safe.json：SHA256 `1af8d1741a17506232fb49ae419f7fe02c5739f375c8f7f7613e0abe79d6354e`，与给定SHA及执行器:19的硬绑定一致。
- 安全plan绑定旧child b9cb4447-2668-45e1-abf3-681af58f7c68、父5c16e44b2f09466f99f10de69cb26e61与已审child/parent/closure SHA；54行=25订单+26订单行+1通知+1通知行+1原RESERVE事实。目标库存onHand不变、reserved883→875、available337678→337686、version1135→1136。此方案是停应用后事务补偿，不是假称正常API已反审核，也未生成第二次RELEASE。

## 历史：首次阻断及最小关闭方式（已关闭）

### R1：SuiteClaim operationId格式不合法，当前必然在执行前拒绝

执行器:56传 `a220-r12-b9cb4447-recovery`。实际复用 `scripts/prepare-isolated-capability-fixtures.py:239–241` 的构造器要求operation_id严格为32位hex；当前值会抛 Invalid claim operation，且位于D/intent建立之前。修改候选调用方为本次固定32位hex operationId，另用owner.kind/label表达R12；不要改共享SuiteClaim规则。现有类的原子exclusive rename、owner/inode校验与unknown keep保护可直接保留。

### R2：COMMIT返回码0被提前当作已证明恢复，回执/读回失败仍自动启动

sql():82在returncode0时即committed=True，:86才解析/比对事务后receipt。JSON不合法、回执缺失/字段不符，或:85 no_clients拒绝，均可能抛出但不设置unknown。:99–100的commit后完整图/余额读回失败同样只进入failure，unknown仍false。finally:105只看down/unknown/app_unknown/sql_terminal，仍会dev-up并释放claim。这不符合“未知写入或恢复结果未证，留claim且不自动启动”的本包要求。

至少区分：commitAttempted、psqlTerminal、commitReceiptValidated、afterImageVerified、recoveryVerified。rc0只能证明本地psql命令终结，不能提前证明精确提交回执及恢复后置条件。commit已尝试而receipt或after任一未完成时，一律阻止自动up/claim release；可区分“提交未知”与“提交已知但恢复状态验证失败”，不要为了布尔简化谎称事务必未提交。只有完整匹配的transactionCompleted/terminalCOMMIT和fresh after的context/metadata/105protected/owned0/精确balance，以及其他DB clients0全部成立，才允许恢复服务。

readsql():67–68的超时/输出失败也必须进入上述状态控制：尤其commit后的read-only查询丢失结果不能被当作业务恢复已证。subprocess.run timeout可能只终止本地docker客户端，不能推定远端SQL会话终结；该路径应保留claim、不启动，不自动补跑COMMIT。

### R3：Popen后元数据写入在wait保护之外，异常可留下未等待的应用管理进程

app_command():63把Popen、save(process)、print放在同一条且在:64的try之前。Popen已成功，但save或stdout输出失败时，child.wait完全不会执行，app_unknown仍false。down调用尚未return也不会把down设true，finally可以释放claim；随后原dev-down仍可能运行。这是实际可达的I/O异常路径。

将“已创建child”的归属立即登记，所有后续metadata/print/终态保存异常都归入同一try/finally；即使证据输出失败，仍须尝试等待原child有界终结并保留原错误，超时/中断不能推定已终结或启动另一dev-up。app终态的rc/已知停止范围应在证据保存失败前进入内存状态；无法证明状态则retain claim，不能以down=False误解为从未停过应用。

### R4：claim提前释放，source/runtime/health验证在排它保护之外

:108–112先release，:113–116才验证sourcePins、isolated runtime、listeners/health/fingerprint/原容器卷。健康或来源失败时claim已经丢失；其他suite可能开始，且source漂移直到启动完成后才发现。

在调用dev-up前检查本次冻结源码/运行状态/原资源仍一致，避免执行已漂移的启动代码；恢复应用后保持claim内完成new listener身份、health/fingerprint、原8容器11卷及sourcepins后验证。全部成立后最后释放精确owner/inode claim并确认absent，生成公开终结摘要。若post-up验证失败，保留claim、公开“应用已启动但恢复验证未完成”，不谎称尚未启动/完全恢复，也不自动启动或清理第二遍。

## 已确认保留的设计

- 一次性D/P目录拒绝重试；计划固定SHA、SQL字节/hash上限和stdin方式。commit约698467bytes，使用psql -f - stdin避免argv长参数，不把私有SQL打印到公共输出。
- 源HEAD272d、当前R12合同、原full parent PID不存在、原application-state和isolated runtime硬SHA、精确旧listeners PID/cwd都作前置。原daemon、完整容器清单/identity/mounts、11卷身份保留。dev-down --isolated只调用既有注册应用停止入口，未改Compose或重置库/卷。
- 声明的SQL构造器:69–79在105表ACCESS EXCLUSIVE锁后验证完整context/owned/balance/protected/metadata，再只补偿8和删除固定五表UUID；每项影响行数严格相等，after再次验证保护集合、余额及元数据和owned不存在。wrong只改同一CAS内预期balance.version1135→1136；correct ROLLBACK与COMMIT共享同一主体。回执SELECT明确位于事务COMMIT/ROLLBACK之后，设计顺序正确。
- :88–100意图上要求注册进程/端口终结、原creator DB/Redis会话0、其他数据库客户端0、停止后fresh graph等于候选，随后wrong拒绝后fresh原样、正确ROLLBACK后fresh原样，再一次COMMIT与独立读回；不是根据prefix或时间段批量清理。
- 生成器没有把旧余额version/updated_at冒充原样恢复；保留账套/产品/仓库/数量/来源/原actor/时间联合归属。other original rows及numbering不回滚；只删除本run原RESERVE，不清除其他库存历史。安全plan仍safeToExecute=false/mutationExecuted=false作为历史候选事实，执行器不应改写它们。
- SQL超时路径已有unknown=True/sql_terminal=False；未匹配wrong拒绝或事务非0也设unknown。这些保护应保留，并扩展覆盖R2列出的后续证据失败路径，不能因现有部分保护就认定整个异常闭合完成。

## 本审查的证据边界

私有快照、实际raw SQL与其运行结果均未读取；本报告只核生成源码和safe plan的可见一致性。SQL实际文件hash/私有before图、105表拓扑与归属原始证明须由root及独立具体计划review承担，并在执行前freshCAS实际验证；本报告不能补造这些事实。父十项或原safeToContinue不证明业务残留已安全清理。

关闭上述四点后只做增量静态确认，不需要重审R1/R2/R3或重跑历史门禁。原主A220 9/10、full2/2、R12 full0保持。本候选未执行，本报告不增加full或提交额度。
