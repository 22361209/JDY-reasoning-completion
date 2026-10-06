# A220 plan06 05a 启动失败独立窄审

结论：这是 artifact baseline 发布前的启动 FAIL；本次没有 A151 子脚本执行结果，不能记作 A151 业务 FAIL/PASS，也没有 standard 父十项闭包。公开回执支持原环境与源码保持、父进程已以 exit 1 终结、canonical 已不在；最小后续是保留本次 FAIL，消除 suite 期间 verification 进度并发写入，以同 HEAD 新 plan07 的独立 05a2 再执行唯一 A151。承接 82 与尚未执行的剩余 15 均不变。无需改 guard 或产品。

## 回执绑定

目录：`verification/a220/remaining-v6-batch-05a/`。

| 文件 | SHA-256 |
| --- | --- |
| intent.json | `4b853f14a6cc02022a4cc2a02f3c92ca45cc410f1863c8b7f77e77120a1f6e56` |
| terminal.json | `125af11be5353ce810617464803816de72228a6d40d2f6ece0ca713984f6a3f3` |
| runner-completion.json | `41b402dc92c3d1e8c0bf3efcbc3b674c2c013e68d8d762c7918523140a064765` |
| runtime-before-safe.json | `1b0d092bcbf42b4b215ff6fef90791487f0fa839c4dfc6e4ca49b83b43be3504` |
| runtime-after-safe.json | `0c4ac1c4dbeaad5842816369c39efff263aab88ccd91a141540c01b9deecddd5` |

intent、terminal、completion 一致绑定 HEAD `4030eeec3a5e56f8f2e6e252bb3c4bbaa907994d`、plan06 SHA `29e13278c0d732cb6feb757e28d161288f4a5ad84d87e6def66bad645f7c9054`、已审 run v6 SHA `9b69f5a2b9f4a7fe8f051fe3c0bd69e50bf2b535e9f8d9be33dd647d2e16bd66`，命令仅选择 `scripts/a151-material-scrap-migration-regression.mjs`。

- 启动 `2026-10-06T06:32:22.329189Z`，终态 `2026-10-06T06:32:54.429982Z`，32.100317 秒，parentPid 91778，exitCode 1，processMetadataComplete true。
- completion：inputPinsUnchanged true；canonicalPresent false；selected latest 前后均不存在；diagnosticEvents 0、invalidEvents 0。没有本次正式 selected-latest 可交给标准 close 接受。
- stdout hash 为 SHA-256 空内容值 `e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855`，与 root 已确认 stdout 0 bytes 一致。stderr 仅绑定 hash `edf4ca4e7a9e77d3d54ac8b0e1a066b4cd64f9a058e98e0dcd300c8063fa2a48`；本审查未读取 raw/private。
- 前后 runtime-safe 均 ok true：原 8 容器、11 卷、监听和 fingerprint 保持，四个既有健康端点均 200；后回执检查时间 `2026-10-06T06:32:55.382138Z`。这是既有回执事实，本审查没有另发 API/DB/进程检查。
- 本次只读 Git 核对 HEAD 仍相同，工作区干净，plan06 SHA 未变。

## 直接源码与已证范围

当前源码 SHA：runner `4ef2e291f0b20df394bb74c92fa922f456f03d49c840d78095914983750b7d89`；artifact safety helper `7a1e6dbe83b6029db4f284f3f99559bd6be7133d4ee72df6edfb022a38ca7214`。

1. `scripts/run-regression-tier.mjs:299–309` 先 snapshot 整个 verification baseline，持久化描述，再复制 private baseline backup；直到 310–315 行更新 owner 为 baseline-ready 后才置 `artifactBaselinePublished=true`。
2. `scripts/helpers/regression-artifact-safety.mjs:30–59` 对非可变服务日志的普通文件记录 size、mtime、SHA。180–196 行逐文件使用原 metadata 读取，188–192 行安全读取失败标签以及 194–195 行长度/hash 不符均可产生相同无路径错误。该错误说明备份时未满足原 baseline 读取/一致性合同，不能仅凭错误文本定位具体文件或具体校验项。
3. ledger 初始化在 runner 322 行，`runRegressionPreflight` 在 330 行，均晚于 publication；本错误路径没有进入它们，更没有进入 A151 子执行。预发布 catch 仍会尝试隔离身份恢复及 release-ready（355–408 行）；不能据“未执行 child”声称 runner 完全没有锁/恢复类动作。
4. runner 419–438 行虽构造 total0/expected1/skipped1 的失败 summary，但 440–454 行在未 publication 时走专门分支：准备充分则 releaseSync，随后打印 pre-baseline 错误并 exit1。此分支没有标准结果发布。这解释 completion 中无 latest、无 child diagnostic，且不应制造 standard 父十项闭包或 child status。

root 提供并已确认唯一 stderr 原文为：

> Regression preflight failed before artifact-baseline publication: regression artifact changed before private baseline backup

本次只读 stat 核实 `verification/a220/remaining-progress.md` mtime 为 `1791268372033802711 ns`（`2026-10-06T06:32:52.033803Z`，微秒显示），处于上述 start/end 区间；root 已承认在该次运行中写入此文件。故并发写 verification 是已证操作冲突，符合该 guard 防范的问题。当前错误不带路径，也没有逐文件 baseline 时序证据，本审查不把 remaining-progress.md 宣称为精确唯一触发源，不把 guard 判为误报。

## 最小安全后续

1. 保留 plan06、05a 五项回执及其日志 hash、无 latest/无 diagnostic 的原状；旧 plan05 A151 FAIL 仍原样保留。本次单独记为 `artifact-baseline publication 前启动 FAIL / child 未执行`，不计入新正式 PASS 或业务 FAIL。
2. suite 活跃期间不再由 root/旁路任务更新 verification 进度或整理既有 verification 证据。进度通知留在对话；需要保存工作笔记时使用 `/tmp`，待 suite 终态且 canonical 不在后再更新正式进度。保留原 artifact guard 与合法 runner 行为，不扩大 mutable-file 豁免。
3. 以相同 HEAD/源码和 manifest 新建 plan07，首批独立 ID 为 05a2、仍仅 A151，并使用新的输出目录和计划 SHA，避免覆盖 05a。新计划应绑定本次启动失败安全回执，继续保留旧 05 safe true/allPassed false、offline22/PG29 的已接受前置；不可通过把“无 latest”当成标准 PASS 来绕过原 close 规则。
4. 82 个 credit、15 项精确剩余集合保持；顺序仍为 A151 单项、原 7 未执行、life2、print2、system3。当前 15 项在 plan06 没有 child 执行；不重跑已承接 82、不补业务回滚、不消耗 full 门禁。
5. 公开 completion 的 canonical absent、进程 exit 终态、pins unchanged 与前后 runtime-safe 是此启动失败续跑的现有安全证据；本报告不虚构 standard 父十项闭包。实际启动仍由已审包装器按既定规则检查新 plan、HEAD、源 pins、环境与串行前置。root 提供 plan07/包装增量后再做约定的窄绑定即可，不增加无关重复验证。

本次仅阅读指定公开回执及直接源码、只读 Git 和进度文件 stat/hash，唯一写入本报告；未读私有文件/原始日志，未执行 tests、suite、API、DB、进程或服务操作，也未修改仓库。
