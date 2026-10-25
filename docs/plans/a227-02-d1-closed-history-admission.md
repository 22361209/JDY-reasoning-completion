---
taskKind: governance
roadmapItemIds: []
roadmapGateId: null
taskId: A227-02-D1
timeBudgetMinutes: unbounded
goalTokenBudget: 15000000
maxCommits: 10
maxConcurrentSubagents: 3
maxTotalSubagents: unbounded
maxFullGateRuns: 0
outOfScopePolicy: record-and-stop
---
# A227-02-D1 设备号变化后的终态历史只读准入

状态implementation_accepted；Git保全交接待本包提交后执行。详见[验收报告](../验收报告/验收报告-A227-02-D1终态历史准入-20261026.md)。2026-10-26 上海，main基线e4097b7c。A227-02首次db:a86在旧root的ROOT_IDENTITY_CHANGED处、业务与资源创建前失败。本包是全测试耗时Goal所需的独立入口依赖修复；A227-02等待本包验收，当前只激活D1。

## 已核事实与有限修复

148个既有运行根均只有设备号16777230→16777231变化，inode/uid/kind及路径保持；created登记/state/result身份一致，清理148 PASS；业务81 PASS、49 FAIL、18 NOT_RUN原样保留。旧文件/树资源均已缺失，196 process/63 tree/80 file/10 container为终态；根仅含允许的普通单链接最小回执。系统重启后的设备号重新分配是有证据支持的推断，历史未记录卷UUID，不能当已证明原因。

1. 保持当前资源sameIdentity/assertRoot、恢复及删除路径不变。新增仅用于启动前审阅历史的只读准入；不返回RunResources或任何清理能力。
2. 仅对本次准确148个历史run兼容，冻结其原始state/result/可选deletion回执及对应journal记录的摘要、原根身份和业务/清理结果。只允许device变化；inode/uid/kind、准确路径、登记/文件内容、根内条目等不符合时继续阻断。
3. 同时核资源终态、错误空、账本/state/result一致、普通单链接回执、原文件/树目标lstat缺失。未纳入或未完成run仍走原严格load。现有活动租约不允许属于历史run。不得仅凭cleanup字段跳过旧root。
4. 现有历史文件不改写、不删除。6个旧合同lease-created没有匹配release-event，不能追改历史或冒称完整；本包只使用经独审的准确终态事实及其冻结摘要。
5. future终态跨重启的正式归档协议仍须在A227后续包治理，列为未完成义务；本包的148项有限兼容不能称已覆盖以后新增run。不会为了恢复测试而放宽所有device检查。

允许路径：本包/总计划、docs/09/12、最小报告/索引；config/layered-closed-history.json、config/test-execution-policy.json；scripts/helpers/layered-closed-history.mjs、scripts/tests/layered-closed-history.test.mjs；scripts/run-layered-regression.mjs只接历史准入；scripts/helpers/layered-regression-inputs.mjs只补新helper/config来源绑定。业务代码、manifest执行成员、历史回执与矩阵不改。

## 预算、门禁与资源

墙钟/累计子代理unbounded；Goal规划15,000,000持续累计（工具仍blocked，不能冒称本轮计量已恢复）；最多10提交、目标1，并发3子代理，无历史委派，full0。主代理唯一写docs/config/共享接线；单独helper/tests若委派明确唯一写者。AGENTS停止条件保持。

门禁：一次纯历史准入正负合同（内存注入，不创建fixture目录）；一次真实148项只读准入核验；一次现有fast代表入口（已有32方法，数据库不创建）证明接线/当前来源绑定/进程与清理；一次新增登记及manifest/list兼容；一次独立review，具体问题修复后仅复验受影响部分。既有2236文档缺链复用证据，只验本包链接/索引/元数据。

临时资源意图：唯一真实fast运行复用已有verification/runs/A226/<UUID>精确账本；凭据、构建、日志及临时文件在该根，按现有保护正常清理，仅保留最小脱敏回执。合成测试在内存。Docker已获用户授权启动；D1不创建容器、不操作原服务、不触及原数据。

A227-02的11个准确路径（8已跟踪修改、3新增）已保全在Git stash commit `b9915c886435e31c6953ec63262cdff16e6c8135`，创建后main干净。本包独立commit后由主代理按此准确身份恢复，核对源/文档/配置完整后仅移除此stash引用。stash不含verification历史或用户原数据；父包意图计数“12”是笔误，实际路径清单与Git对象为准，恢复时更正。

明确不做：A86业务执行、full、旧历史清理/重写、原服务/数据变更、通用恢复重构、静默重新认领资源、A225、push或部署。

配置冻结：148准确run、396份回执、19,016,267字节，SHA-256 `01bb83609e2e9caa08d2ba454e5d34b4b071b9472e4de3087a85352103c6bae2`。生产调用必须传入此预期摘要；源绑定另覆盖helper/config，不能以捕获改后配置替代固定批准摘要。journal逐run摘要严格使用原始非空行顺序拼接并保留末尾LF，禁止JSON重序列化。不同checkout没有这些旧run时可正常启动，不能因配置原绝对路径拒绝全新工作区；复制同runId到不同root则拒绝。

首轮纯合同29/29 PASS（74.226ms）；首次真实148准入检查在CLOSED_HISTORY_INVALID_JOURNAL处失败，未执行业务或创建本包run。原因是19条旧无runId旁系租约行（5 lease-intent/4 lease-created/10 lease-released）被新代码误拒，属于当前diff兼容缺口。修复仅允许已知精确旧形态，它们不作为任何当前run释放凭据；逐run原始摘要不变。独审另发现第二轮回执读取期间根目录变化检测窗口，按本次入场/返回前完整stat及最后条目复核修正，不将历史创建mtime用于当前root判定。修正后仅新增/受影响纯用例及首次失败的真实148核验复验。
