---
status: current
owner: project-governance
---

# Codex 执行预算与范围控制

## 目的

项目已完成 JDY 复刻骨架，后续工作以当前 ERP 的产品完整性为主。此规则防止一个批次因全历史上下文、多代理重复验证、无关回归夹具或反复 full 门禁而扩张成无上限工作。

本文件约束执行方式，不替代 `CLAUDE.md` 的业务铁律，也不改变 `effective scope`、交付状态或回归清单的职责。

## 每个任务包必须声明

`docs/12-当前批次验收清单.md` 的 frontmatter 或任务摘要必须包含：

| 字段 | 默认上限 | 说明 |
| --- | ---: | --- |
| `timeBudgetMinutes` | `unbounded` | 墙钟时间不设上限 |
| `goalTokenBudget` | 15000000 | 启用 Goal 模式时使用；不把 cached/raw 计数当成新的工作量。用户明确取消上限时可为 `unbounded`，并声明 `goalTokenAuthorization: user_authorized_*`，正文精确记录授权 token 与范围 |
| `maxCommits` | 10 | 超过后必须先复盘范围 |
| `maxConcurrentSubagents` | 3 | 受 `.codex/config.toml` 同时限制 |
| `maxTotalSubagents` | `unbounded` | 累计数不设上限；仍受同时并发槽位约束 |
| `maxFullGateRuns` | 1 | 默认一次；只有用户明确授权并在任务包记录范围、原因和不重复规则时才可提高或设为 `unbounded`。若首轮已经执行脚本，第二次还必须结构化绑定首轮 runId、执行数、窄收口 scope 与“无新授权不跑第三次”合同 |
| `outOfScopePolicy` | `record-and-stop` | 范围外失败只登记，不顺手修复 |

任务还必须写明业务目标、允许路径、明确不做事项、目标门禁和停止条件。墙钟时间与累计子代理不再作为停止预算；其他预算需要提高时，先给出原因、已用量和替代方案，由用户确认。

用户主动明确取消token/子代理数量限制即构成对应授权，无需重复确认。2026-10-03 A206—A224连续整改获得`user_authorized_20261003_unbounded_tokens_agents`：全局Goal token和累计子代理无上限；并发只受当前运行时硬上限约束（当前主代理外3槽）。全局Goal用量不因任务包切换而清零。该授权不取消提交、full额度、范围外失败、数据安全或push边界，也不改变其他任务默认预算。

2026-10-03用户进一步明确“取消上下文压缩次数限制”，记为`user_authorized_20261003_unbounded_compactions`；上下文压缩仅记录进度和恢复信息，不再构成停止条件。该授权适用于本轮A208—A224及后续执行，不取消其他范围、验收、提交和发布边界。

2026-10-03用户进一步要求“取消要求遇到 3 个范围外失败停止并等待决定以保证更顺畅地执行本任务”，记为`user_authorized_20261003_out_of_scope_continuation`。仅本轮ERP整改A207—A224及其依赖修复使用`outOfScopePolicy: record-and-package`、`outOfScopeAuthorization: user_authorized_20261003_out_of_scope_continuation`：必要范围外失败先登记根因和影响、冻结当前检查点，再拆成独立包按依赖连续实施，不再因失败数量停等用户。仍只激活一包、逐包review/验收/本地commit，不能静默改验收期望或混入无关功能。新的业务取舍、破坏原数据、push/上线仍需相应明确授权；其他任务及提交/full等有限预算沿用默认规则。下文“停止/用户确认范围扩张”对这轮必要依赖修复按此授权处理，不能据此扩大最终业务目标。

## 并行与上下文

2026-10-06 A220已保存第7/10次提交后，用户明确“取消这个阈值继续执行”，授权`user_authorized_20261006_commit_threshold_continuation`。本轮ERP整改A207—A224及其依赖修复取消“提交预算达到70%停止并等待决定”，改为报告进度并连续执行；每包10个提交上限、既定full额度、一次只激活一包、独立review/验收和原数据/发布边界保持。此授权不增加full重跑次数，不取消其他任务的默认阈值；当前Goal的同一等待条件已经解除。

1. 只为互不写入同一文件/数据库/迁移拓扑的工作并行。
2. 默认一个主执行者；子代理优先用于只读审计、目标测试或独立 review。
3. 委派使用最小上下文：无历史或最近 2–3 轮，加上任务摘要、相关路径和验收标准。禁止完整历史 fork。
4. 共享 registry、catalog、权限、migration、docs/config 由主执行者串行合并。
5. 子代理完成一次交付后即收束；不得用轮询、重复 follow-up 或二次 review 代替明确的验收标准。

## 测试与范围外失败

- 回归按 `CLAUDE.md` 和下方用户授权的风险分层选择；每包保留针对性验证和直接受影响集成，高风险及时执行必要区域及强不变量，不机械为低风险小包重复整区。
- 每阶段默认最多一次目标门禁；最终验收默认最多一次 full。只有用户在看到已用配额与完整失败证据后明确授权，并由活动任务包绑定首轮 runId/执行数、窄收口范围和不重复规则，才允许例外第二次；因代码未变而失败的同一门禁不得反复重跑。
- 当前 diff 未引入的历史夹具失败，记录复现证据、影响和建议归属后停止扩展该修复；本轮获授权的A207—A224按下节在确认安全收尾后继续剩余项，必要修复独立分包，不因旧失败机械停等，也不在当前包顺手清仓。
- 只有用户确认的范围扩张，才能修改任务包、允许路径、预算和验收矩阵。

## 本轮风险分层验收与受控续跑

2026-10-04用户在侧对话明确要求调整主线程执行安排，授权 `user_authorized_20261004_risk_based_acceptance`，适用于 A207—A224 从当前 A213 起的执行方式；不改变业务目标、原数据、push/上线或已约定 full 额度。A212既有验收与提交保留，不为提效重跑或改写历史。

1. 每包保留功能针对性后端/前端验证、直接受影响的必要集成、一次独立 review 与本地提交。只激活一个正式包；归档作一次完整性和敏感信息检查，不机械多层重复 review 或整轮业务验收。
2. 同区域相邻低风险包可合并区域节点，通常最多2—3包。执行前在总表列出成员、累积改动、覆盖范围及明确收口节点；分别报告实现/专项/区域状态。区域未验收保持待验收，不以专项通过冒充完成；最终整体验收不得遗漏。
3. 权限、tenant/账套隔离、数据库迁移、库存/金额过账及共享生命周期按实际影响及时保留必要区域和强不变量。高风险不能为凑批次延后；也不自动扩大到无关区域。A213第9类导入按当前包具体冻结迁移、tenant与导入覆盖。
4. 页面仅核对关键变化状态；纯后端或文档不机械截图。历史证据须核对源码适用性后引用；具体新缺陷才触发对应补验。
5. 普通用例断言失败，确认该项安全收尾后保留失败并继续剩余项；未知写入、身份/权限/数据不变量或清理异常立即先收束。修复后只验失败及必要受影响项，不重复已通过无变化的部分。
6. 剩余用例优先共用一次标准 suite 准备并串行完成，保留每项选择、来源与关闭证据。先复用现有 runner；若缺受控多项选择/续跑，仅补最小支持并验证选择完整性、证据归属和异常清理，不削弱守卫或扩建长期基础设施。不能仅凭非零退出码当成普通断言失败而忽略未知/清理错误。

## 用户授权的发布批次模式

默认仍是“一个任务包最多一次 final full”。当用户明确要求减少小任务之间的重复 full，并授权按发布批次累计时，可以使用以下更窄合同：

1. 每个成员任务仍有独立任务包、允许路径、targeted/必要 area、独立 review、验收报告、归档和本地提交；不得把多个任务混成一个无法审计的大 diff。
2. 成员任务 frontmatter 必须声明 `releaseBatchId`、`releaseBatchRole: member`、批次序号、目标规模、full 所有者和 push 策略，并使用 `maxFullGateRuns: 0`。正文必须明确“不运行 full、不 push”。
3. 发布批次建议累计 2–4 个独立任务或约 10–20 个提交后关闭；migration、权限、tenant、库存、资金或共享核心风险可以触发提前关闭，不为凑数量拖延门禁。
4. 只有专门的闭包任务可以获得该批次的一次 full。它必须冻结全部成员任务与被测 HEAD，先完成各任务 targeted/必要 area、独立 review、治理检查和干净工作树，再执行一次 full。
5. 闭包 full 失败不自动获得第二次。先归因：由批次 diff 引入的失败必须回到对应成员或独立修复任务，只有已证明与批次无关的既有失败才按范围外规则登记；无论归因如何，第二次 full 都仍需用户看到完整失败事实后另行授权。
6. push 只在闭包 full、证据、完整 outbound 审计、fast-forward 条件和用户发布授权全部通过后执行。成员任务即使定向全绿也不能单独 push 或宣称整个批次可发布。

成员任务必须声明完整字段集：`releaseBatchId`、`releaseBatchAuthorization: user_authorized_*`、`releaseBatchRole: member`、`releaseBatchOrdinal`、`releaseBatchMinTasks`、`releaseBatchMaxTasks`、`releaseBatchMaxCommits`、`releaseBatchFullGateOwner: closure_task`、`releaseBatchPushPolicy: explicit_user_authorization_only`，并使用 `maxFullGateRuns: 0`。正文须精确记录 batch ID、授权 token、“不运行 full”“不 push”“独立 review”和“本地 commit”。

闭包任务使用相同的 batch ID、授权、目标规模与 push policy，并声明 `releaseBatchRole: closure`、`releaseBatchFullGateOwner: current_task`、`maxFullGateRuns: 1`、唯一的 `releaseBatchMemberTaskIds`、一一对应且唯一的 `releaseBatchMemberCommitShas`、`releaseBatchCumulativeCommits`、`releaseBatchTestedHead` 与 `releaseBatchPushAuthorization`（未获发布授权时写 `pending`）。成员数必须落在批次 min/max 内，闭包序号必须紧随最后一个成员，累计提交不得超过 `releaseBatchMaxCommits`；正文逐项冻结这些 token。少于最小成员数的风险提前闭包必须先向用户申请新的结构化授权和治理规则，不得用重复任务 ID 或 SHA 绕过。

未声明上述结构化字段的任务仍按默认每任务一次 full 上限处理；发布批次模式不放宽 Goal token、提交、范围外失败或 destructive-data 边界。

## 强制停止与汇报

出现任一条件时停止继续实现：

- Goal token、提交或 full 任一有限预算达到 70%；本轮A207—A224的提交70%停等按`user_authorized_20261006_commit_threshold_continuation`豁免，仍报告实际用量；
- 出现 3 个范围外失败；
- 已产生 10 个提交。

汇报必须包含：完成项、未完成项、实际耗时和预算、工作区/提交状态、门禁结果、范围外失败及推荐决定。用户确认后才可扩大范围或开启下一批。

## 证据保存与文档治理

- `verification/` 是本地、ignored 的运行产物目录；它可以辅助复现，但不能单独作为已交付的唯一证据。
- 每个关闭任务在 `docs/验收报告/` 留下受版本控制的结论：范围、关键门禁、已知范围外事项和最终结论。需要长期保留的截图必须使用稳定路径，并且不包含凭据、会话原值或敏感业务数据。
- 历史任务包进入 `docs/archive/`；不要为修复现行链接或措辞批量改写历史报告、历史合同或临时产物。
- 新增、删除或重命名验收报告时，同一提交必须更新 `docs/验收报告/README.md` 的数量和文件名 hash，并运行 `node scripts/docs-governance-check.mjs`。
- 该检查只验证现行文档治理，不能替代业务、迁移、浏览器、权限或 full 回归；任务包须按改动类型选择对应门禁。

## 验收

- `AGENTS.md`、本文件和当前任务包的预算一致。
- 项目 `.codex/config.toml` 的并发槽位仍尊重当前运行时硬限制；累计子代理数不设上限。
- 每次交付都有独立 review、相关门禁和干净工作区。
- 历史报告与生成物保持可追溯；不因执行治理而批量重写历史。
- `node scripts/docs-governance-check.mjs` 对现行链接、当前任务/交接一致性、预算、顶层编号、历史方案标记和报告索引保持 fail-closed。


2026-10-07用户回复“批准”，明确追加A220一次全部原172项最终标准full，记为`user_authorized_20261007_a220_second_full`，累计上限2、无自动第三次；首轮已执行51且FAIL原样保存，绑定runId/summarySHA/窄scope见[实际授权](../plans/erp-remediation-20261007-authorization.md)。此授权不提高其他包full额度或每包10提交上限。A221推荐待办口径同时批准，不提前计验收完成。


2026-10-07用户再次直接回复“确认”，授权`user_authorized_20261007_a220_third_full`仅本次A220恰好第三次全部原有序172标准full，累计上限2→3、启动父即消费、无自动重试或第四次。前两轮50PASS/A58FAIL/121未执行、97PASS/A112FAIL/74未执行与run/executed/SHA保持，第三窄scope仅R12已验收修复；[实际授权](../plans/erp-remediation-20261007-third-full-authorization.md)冻结完整绑定。R13治理源码独立验收，用户确认R12第8仅纯治理授权交接，主A220仍9/10、最后第10真实终态。此为本次精确例外，不改变其他包默认额度、提交10上限或业务/原数据/push边界。

## 本次A220第四全量与第11终态保存精确例外

2026-10-07用户本会话直接“确认追加”，授权user_authorized_20261007_a220_fourth_full及user_authorized_20261007_a220_terminal_commit_11：仅A220完整原有序172项标准full累计3→4及恰好一次主终态保存10→11。原三FAIL保持，第11只能实际最终验收或失败检查点，不能继续功能实现，无自动第五full/第12主提交。R15校验26字段和唯一正文区块；默认其他任务cap不变，R14仅在其原包内纯治理交接，不转移主成本。详情见[实际授权](../plans/erp-remediation-20261007-fourth-full-authorization.md)。
