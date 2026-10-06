# A220-R8 preflight 登记增量审查

范围仅为相对 HEAD 的 `scripts/helpers/regression-preflight.mjs` 和 `scripts/regression-admin-credential-contract.mjs` 两文件 diff。未运行测试、HTTP、DB 或进程操作；未改仓库，未重复 helper/迁移实现审查。

结论：生产登记是必要的精确白名单补全，没有放宽其他入口或跳过原扫描。首次发现的一处新增合同反例计数重复已由 root 修复，并在指定位置静态读回确认；当前无剩余 actionable finding。

- preflight 仅增加 helper 的一个完整相对路径及一个 restricted importer：`scripts/a196-password-migration-regression.mjs`，没有前缀、正则或目录通配放行。
- 原 `approvedRegressionLocalModuleForImporter` 仍同时要求 approved path 与 importer 集合精确命中。AST 分析对 import 与 export 均调用此条件；query/hash、绝对路径/URL、runtime loader 等拒绝规则均未修改。
- 新 helper 因加入 approved 集合自动进入 `auditedRegressionLocalDependencyPaths`，由实际 loader 读取，再进入原 `classifyRunScopedAdminUsage`。preflight 原 manifest 扫描、helper 依赖扫描、violations 抛错分支均保留，未新增 bypass 或跳过该文件。
- 合同正向读取并分类当前真实 A196 entry 与真实 helper 全文，未使用删节源码。四个反向 importer 覆盖同系列另一业务脚本、copy 名称、未知脚本和已获其他隔离能力的 A153 entry；转导出案例使用另一个 helper。五个反例均通过真实分类器并要求当前 script 的指定 audited-module 违规原因，不会仅凭其他错误当通过。

## 已修复的新增反例计数重复

`assertA208Blocked` 自身在当前 `scripts/regression-admin-credential-contract.mjs:726` 执行 `adversarialCases += 1`。新增四个错 importer 循环内 `:964` 与转导出之后 `:968` 又执行相同递增，因此 5 个新增反例会使总计增加 10。

已静态读回确认 root 仅删除本 diff 引入的两处手动递增；四个错 importer 和一个转导出拒绝断言全部保留，各由 assertA208Blocked 计一次，共 5 个。历史相邻代码未清理。生产精确 helper 登记与唯一 A196 migration importer 再次读回保持。此为证据计数修复，不改扫描安全边界。

首次 actual-01 的失败情况仅来自 root 通知，本审查未重新读取运行产物或确认 canonical 释放；本报告只对上述 diff 的静态行为负责。

root 报告计数修复前 01 合同 PASS（scanned 172 / audited 21，原 239 计数结果保留），计数修复后 02 正在执行以保存最终 234 计数来源；本审查未重复运行或独立确认这些运行结果。
