---
taskKind: governance
roadmapItemIds: []
roadmapGateId: null
taskId: A227-01
timeBudgetMinutes: unbounded
goalTokenBudget: 15000000
maxCommits: 10
maxConcurrentSubagents: 3
maxTotalSubagents: unbounded
maxFullGateRuns: 0
outOfScopePolicy: record-and-stop
---
# A227-01 全测试入口与时间治理基线

状态 accepted。实现及限定门禁通过，独审3项P2已关闭，详见[本包验收](../验收报告/验收报告-A227-01全测试入口与时间基线-20261026.md)。2026-10-25 上海开始，main 基线 `af8c1ff2`，工作区原干净。授权 `user_authorized_20261025_all_tests_time_governance`：用户批准方案且要求覆盖全部现有及未来测试。主执行者负责集成与 docs/config；独立模块写者在委派中明确。详见[全范围合同](a227-all-tests-time-governance.md)。

## 有限范围与交付

- 盘点当前 Git checkout 的 Java/Node/Python/shell/浏览器测试、合同、静态/构建/CI门禁；区分当前入口、测试支持与历史冻结副本。新增文件也纳入校验；未知不默认为豁免。回归执行归属仍只认原 regression-manifest；新登记只管理全测试入口的分类、时间与适用性，不建立冲突的 full 清单。
- 增加可读、可校验的分类时间合同、完整性检查及 CI 准入；基线未测如实列出，不生成虚假性能数据。已有历史回执仅作历史观察，不替代当前实测。
- 统一 CLAUDE、docs/11、执行规范和 AGENTS 对后续新任务的风险选档：唯一去重执行集合、已证覆盖才替代、必要高风险集成与任务约定 full 保留。历史规则标注适用期，不改旧报告。
- 提供单调时钟阶段计时 helper，校验重叠/无效阶段及未完成结果，不记录秘密；本包只完成计时基础，旧 runner 真实接线/性能结论单独登记为待做，避免以新 helper 冒称已有全链实测。

允许路径：本包/总计划、docs/09、docs/12、docs/11、docs/guides/test-execution-policy.md、docs/guides/codex-execution-policy.md、CLAUDE.md、AGENTS.md、config/test-execution-policy.json、scripts/test-execution-policy.mjs、scripts/helpers/test-inventory.mjs、scripts/helpers/test-stage-timing.mjs、scripts/tests/test-inventory.test.mjs、scripts/tests/test-stage-timing.test.mjs、scripts/tests/test-execution-policy.test.mjs、.github/workflows/project-gates.yml、本包最小验收报告与索引。原 regression-manifest 成员/来源矩阵不改。

明确不做：产品实现、A225、旧测试业务断言改写、删除测试换速度、共享服务启停/原数据库读写、真实 smoke/area/full、Docker 资源创建、全机扫描/清理、历史保留项删除、push、部署。执行范围与交付状态真相源不改。

## 预算、门禁和资源

墙钟 unbounded；Goal 规划预算 15,000,000，累计数持续记录（用户未给新的数值上限）；提交最多10，目标1；子代理并发3、累计unbounded；full0。70%有限预算、3个范围外问题或10提交等停止条件按AGENTS，不继承A207—A224专属例外。

门禁：一次本包纯 Node 合同组合（合成输入在内存，不创环境）、一次真实 checkout 只读登记检查、一次原 manifest/list 兼容检查（只列举，不计业务）、一次 docs governance；当前 diff 失败修复后只复验受影响集。一次独立综合 review，按具体问题修正后定点复核。历史29文件2236缺链单列，不修历史或为其反复全量运行。

本包资源意图：不创建容器、后台进程、浏览器或数据库连接。命令均前台有界退出；测试合成输入以内存为主。如需日志证据，仅 `verification/runs/A227-01/<run-id>/`，先登记父/根身份和用途再写入，清理由主执行者负责；不在/tmp散落。正常交付仅保留最小脱敏报告、来源/计数/时间及清理结论。若无临时资源，按实际登记“无新增需清理资源”，不能声称全项目历史清理完成。

验收必须分别报告：清单覆盖、规则/计时合同结果、未实测时间/未治理入口、兼容性、清理状态、耗时和Goal用量。不得把首包通过称为所有测试达到时间目标。
