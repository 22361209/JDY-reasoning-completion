---
taskKind: governance
roadmapItemIds: []
roadmapGateId: null
taskState: in_progress
taskId: A223-R1
title: 用户管理验证身份与阶段诊断
timeBudgetMinutes: unbounded
goalTokenBudget: unbounded
goalTokenAuthorization: user_authorized_20261003_unbounded_tokens_agents
maxCommits: 10
commitThresholdPolicy: report-without-stop
commitThresholdAuthorization: user_authorized_20261006_commit_threshold_continuation
maxConcurrentSubagents: 3
maxTotalSubagents: unbounded
maxFullGateRuns: 0
outOfScopePolicy: record-and-package
outOfScopeAuthorization: user_authorized_20261003_out_of_scope_continuation
---

# A223-R1 用户管理验证身份与阶段诊断

## 当前状态与来源

2026-10-06激活唯一依赖包。主A220必要97/97、唯一full实际50PASS/A58 FAIL/121未执行、full1/1，未验收；主A220失败检查点已本地提交`7a7d6df7`，计9/10。原18包12/18。A220主包合同已保存`docs/archive/2026-10-06-A220-必要97与唯一全量失败检查点-任务包.md`；本包不增加18包完成计数，也不提前激活A223认证部署/恢复主包。

本包源码完成静态review与三处窄修复复核，离线5项原操作跟踪/拒绝反例一次通过；仍未运行修后真实A58，未验收。旧身份来源等强证明经独立审查认可为限定推断，缺失CREATE/RESET回执继续保留；具体恢复候选已独立review并实际执行成功，缺失旧CREATE/RESET回执仍不补造。源码已提交`08035ce1`（第1/10）；旧身份精确恢复实际PASS：26.296秒，注册旧应用4PID终结、105表新鲜图与DB/Redis无会话、wrong-row真实拒绝/正确ROLLBACK/一次COMMIT/其他原行不变/精确图零，原8容器11卷保持、匹配应用已恢复。首次targeted launcher01被静态导入预检拒绝，47.451秒/exit1、实际A58 child0；第3/10检查点9f8dbfda保留拒绝与安全收尾。A223-R2已完成精确审核登记/原纯detector迁移，172源码/23helper/16负例及原artifact合同一次PASS、独立review通过；其本地验收提交后，本包恢复为唯一活动包，尚未验收。

实际full run feed1155f5d743b3abf9b5a45310daaa已终结，十项父级收尾通过；只读发现A58新用户候选仍存在，前缀/时间不足以证明删除权。最终重置密码登录失败根因未知，旧脚本无安全响应诊断与自有身份清理。此问题真实阻断后续验证的安全与A220最终收口，按必要依赖连续授权单独处理。

## 目标与冻结范围

JDY仅作业务术语参考；本包验证当前ERP安全与身份恢复规范，不因参考产品扩展业务。

1. 先只读核验原隔离容器/账套与进程身份、审计因果、所有引用/授权/会话关系；保存完整私有0700/0600快照。只有完整自有身份与请求终结、无外部引用、精确CAS/事务回滚合同经独立review成立，才恢复这次A58创建的身份。保留未能证明的写入，不能凭用户名或时间批量删除。
2. A58保留原真实UI创建、WAREHOUSE首次登录、managed-users 403/菜单拒绝、管理员重置与重置密码登录断言。使用GUID运行身份与实际响应/会话身份诊断，POST重置目标和凭据匹配只公开布尔/状态，不保存明文密码、cookie、hash值或完整响应。
3. 成败都保存独立run结果及安全脱敏DOM/关键页面，finally按已有请求围栏/自有身份规范精确恢复用户/关联/会话/审计；未终结请求或CAS冲突保留现场并标失败。不改原共享角色/原用户，不扩大权限、不降低断言、不加重试或放宽超时。
4. 完成尚未实际执行的一次A58真实用例：首次launcher01在预检拒绝、实际child0/无formal结果，不将其改为PASS。必要依赖R2变更并验收后，以新frozen来源/全新launcher02证据路径完成第一次实际A58业务；最多新增这一次launch，不自动重试。manifest只归full的现存入口，使用明确`node scripts/run-regression-tier.mjs full --only scripts/a58-user-management-regression.mjs`选择单项。这是targeted-only，不是新增标准full，不计主A220最终172通过、不重置其full1/1。若共享安全helper需要改动，先分独立依赖，不在本diff猜测改认证机制。
5. 新自有身份合同以独立反例验证CAS/外部引用/请求未知拒绝；适用时一次离线直接合同，实际一次选择入口收尾/身份/日志/工作区保护及独立review。敏感数据私有不入Git，新增证据一次完整性/敏感扫描，报告/索引/治理和本地commit。

## 允许路径与负责人

root是repo、docs/config、Git、DB/运行和清理唯一写入负责人。允许`scripts/a58-user-management-regression.mjs`及必要独立helper`scripts/helpers/a58-owned-user-fixture.mjs`、一次离线直接合同`scripts/a58-owned-user-fixture-contract.mjs`；先查复用点再决定是否新增。R2唯一import路径迁移与预检登记为已验收依赖；普通owned-helper实现、生产认证/auth/runner/manifest未改。允许本包docs/archive/plans/报告/证据及准确索引，不改生产认证源码、共享guard、迁移、catalog、manifest或范围。共享文件确有必要先拆包。两现有代理只读当前证据或新diff，可写指定/tmp报告，禁止同时suite/API/DB/浏览器运行。运行前固定全部来源，至实际cleanup结束不写tracked/verification手工进度。

## 验收

完成精确自有身份恢复与安全阶段诊断、一次针对性A58实际运行、必要离线安全反例、独立review及证据归档；原full失败与未执行保持。无法证明归属或请求终结时保留现场并明确未验收，不降低安全合同。

## 时间、预算与停止条件

预计1—2小时、低置信，主要不确定是旧A58请求诊断缺口、现有自有身份恢复helper适配和能否确认历史残留归属。墙钟不设上限；Goal token不限沿`user_authorized_20261003_unbounded_tokens_agents`；上下文压缩不限沿`user_authorized_20261003_unbounded_compactions`。本包当前提交3/10；累计代理不限，同时主代理外最多3槽；full0/0，不运行无选择器full、不push。提交70%按`user_authorized_20261006_commit_threshold_continuation`报告继续，10次与安全边界保持。沿`user_authorized_20261003_out_of_scope_continuation`必要范围外问题先留证分包连续处理，不因3个问题停止；新的业务取舍、原数据破坏、发布仍单独确认。

## 明确不做

不猜测修改生产认证/密码校验、默认用户/角色、缓存或前端会话；不放宽超时/增加重试、不删除原业务数据、不清扫所有a58前缀、不把父级资源安全当用户已清零；不重跑A220无变化97项、无选择器full或未获授权额度。不提前称A220/A210/整轮完成。A221待办业务问题仍待用户答复。


## 本次恢复冻结

新launcher02 only选择精确A58，first actual child预算1，R1此前launcher01仅预检拒绝。原普通用户清理helper23278f33、auth7bd31929、runner4ef2e291、manifest a3a9367f保持；A58只承接R2已审核纯detector import。旧精确身份已恢复，registered app PID19870/20178、fingerprint1123fefb、原8容器11卷保持；运行前仍由root核真实身份/新source、strictclean、无canonical。运行到cleanup结束不手工写tracked/verification进度。新业务/未知写入保留原安全规则，原主A220标准full1/1不增加。
