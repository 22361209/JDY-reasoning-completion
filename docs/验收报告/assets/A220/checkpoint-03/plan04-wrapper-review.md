# A220 plan04 包装脚本独立只读复核

结论：当前 plan04 与两份 v4 包装脚本没有启动前阻断，可以由 root 在其已证明的干净主 A220 HEAD 和运行现场执行首批 01d。此结论仅为静态启动复核，不是实际回归、清理或 A220 验收通过。

## 复核范围与身份

- 只读仓库、docs/09、docs/12、AGENTS、CLAUDE、标准 runner/selection/integrity 相关源码及公开既有结果结构；仅写本 /tmp 报告。
- 未运行任何 regression、DB、API、浏览器、服务或进程操作；未执行 Git，当前 HEAD/工作区干净与运行现场由 root 证明，包装脚本启动时再次自行断言。
- plan04: verification/a220/resume-area-plan-04.json
- plan SHA256: e0b5c83fffc29e62714729d27857079958375481a8a92b9633c88db808de452e
- 冻结 HEAD: 748d9c0200141ff772f64ae29891931742f03a06
- runner: /tmp/a220-run-remaining-batch-v4.py
- runner SHA256: e3a11776c871a25fb9e1c52e2dbf7904befe11a5e6b827dde02b8224257126f5
- close: /tmp/a220-close-remaining-batch-v4.py
- close SHA256: e1bdc7fba5291807da2cd8e6d03247b633c8264f933a220e34d4eef2c80f004d
- 两份 Python 源码均已使用 ast.parse 静态解析成功；没有执行包装脚本。

## 已确认

1. 新 plan 保留 41 项既有必要覆盖，差集精确为 56，互不相交、无重复，合并精确等于 97 项必要集合；与 /tmp/a220-resume-after-r9-credit-review.json 的差集一致。归档 credit-review.json 与该 /tmp 文件逐字节相同。
2. 01d 顺序是 A200、A202，随后 02—08 数量为 11/9/13/14/2/2/3；每批命令都是标准 node scripts/run-regression-tier.mjs area:<area> 加每项独立 --only，当前所有 tier/argv 均无 continue 别名。每批脚本次序精确符合标准 runner 按 smoke+area 去重后过滤的执行次序。
3. 全部 172 个 currentScriptPins、867 个 sharedSourcePins、10 个 evidencePins 在本次只读复核时匹配当前字节。共享 pins 包含 runner、script-selection、execution-integrity、child-process-guard、auth 等直接执行输入。docs/12 的冻结 hash 匹配且 frontmatter 为 taskId A220 / taskState in_progress。
4. 新启动器要求无 canonical suite 锁、干净工作区、冻结新 HEAD、task/manifest/三组 pins 相符；串行前置要求前批 allPassed 与 safeToContinue，并绑定同一 planSha256。新运行输出目录 exclusive create，避免复用原失败目录。
5. close-v4 相对旧 close 的直接阻断已修正：输出 planSha256；复验三组 pins/当前 plan/冻结 task/clean HEAD；核对固定 selected 路径、精确父 runId、tier、continueOnFailure=false、两份 selection 列表、时间窗、同 runId/childScript 的 entry invocationEvidence、total/expected/skipped；保留完整公开父结果副本。
6. 清理检查继续要求 pre/postflight、辅助夹具、进程归属、Docker lease、执行完整性、锁两阶段释放、suite 身份关闭及 runtimeAccessCleaned、secret scan 与每项共享状态不变量。业务失败或跳过即 allPassed=false，close 退出非零；即使 safeToContinue=true，下一批仍被启动器拒绝。
7. 标准 runner 的区域执行 executionIntegrity.strictClean=false 属于现有合同；v4 显式 clean HEAD 检查与 runner 的执行输入不变检查共同承担本轮保证，不能因为该结果字段为 false 就误判区域失败。
8. finalFull 保留完整 manifest 172 项，命令严格为 node scripts/run-regression-tier.mjs full，无 --only，仍只在最终验收执行一次；本包装脚本不会调度它。

## 边界

- 本结论只覆盖上述 hash 的实际 plan04/v4 文件。后续修改 plan 或包装脚本应保存新 hash，不将本次复核作为更改后文件的证明。
- 若首批/后续批次失败，保留真实失败及未执行差集；需要由 root 检查当前清理再按任务边界另行处理，不能复用旧 continue-on-failure 路径。
- 原01c exit130、历史FAIL和缺失子结果仍保留；41项承接不构成当前全输入freshness，更不等同最终172项full或主包完成。
- 原两份脚本初审指出的旧 close 缺 planSha256、漏共享/证据 pins、按 safeToContinue 返回0的问题，已由新 close-v4 全部关闭；无待修阻断项。
