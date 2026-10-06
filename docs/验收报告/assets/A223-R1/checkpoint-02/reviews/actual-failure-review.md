# A223-R1 launcher02 实际失败独立复核

结论：**确认真实业务失败，普通身份恢复未闭合；R1 未验收，不能安全续行。** 本次实际执行 1 个 A58 child，0 PASS / 1 FAIL / 0 未执行，父 exit 1、99.693569 秒。父十项闭合为真，但 `childCleanupProven:false`、`safeToContinue:false`、`allPassed:false`；不得以父闭合替代普通 UI 身份恢复。本报告不是 PASS 或恢复执行许可。

仅读取公开安全证据、现有源文件及 Git；未读 private / 原始流日志、未运行 API/DB/浏览器/进程/Docker/服务/测试或恢复动作。普通身份归属与恢复由 root 继续独立核证。

## 精确绑定

| 对象 | 身份 / SHA-256 |
| --- | --- |
| HEAD | `3ac1c49796315465a22ac6931541a287e2111f48` |
| parent run | `86343145e1e444538d63a7a996265d85` |
| child run | `a47b73f9bfdf4bdbafd886dac30bb450` |
| frozen-plan.json | `7663f7bcc76d4d988d10e115ceb8b29936d75c00ff2af0398677fd25656c48d2` |
| executed-wrapper.py | `fee1ba839a56dba5447a9eb99497b01d4490dc91ce62347b91495ca7e1723e7a` |
| frozen-task.md | `ffe3e31e3163dbd7d364d50625aea6a63305b04add8bc921b2a546448965c100` |
| intent.json | `934231268f203df1104a78bb9176c899819650bc057a06ec6eaa857410777236` |
| terminal.json | `ffe8ca15b1378d4eff0633736a3fe4034a2b2c383f5d0ffa9748f090f44cbe22` |
| runner-completion.json | `979a19b8da5f907da45ade0e3e5140bfa9eca773bc700b4f3e95a73e72488992` |
| parent-result.json | `afb62e424d42dd1eddc400569c41b251d805d39e400b50f4fac71c53d83facd5` |
| closure-review.json | `7da173c28808270273d39e67345f44dc25bc8a51a1ae73342e1930bbe6b7cb9e` |
| verification/a58/a47b73f9bfdf4bdbafd886dac30bb450/result.json | `50791c1a6645b4fed2d623475f7e4a2a57b61c81ae835f3bf9cf0ed02d368c5e` |

公开父资产均位于 `verification/a223-r1/targeted-a58-02/`。本次 1044 个 frozen sourcePins 与当前文件逐项一致，Git HEAD 匹配且 status 空；wrapper、plan、task 摘要与 intent/plan 相互匹配。没有把后续实现差异或旧运行结果混入本次结论。

## 终态、选择器与父闭合

- intent 为 launcherAttempt 2、此前实际 child 0、本次 firstActualChildBudget 1；精确命令 `node scripts/run-regression-tier.mjs full --only scripts/a58-user-management-regression.mjs`。formal 保持 selected 精确单脚本、expectedTotal/total 1、badCount/scriptBadCount 1、skipped 0、continueOnFailure false；setup 成功、terminationSignal null。
- parent PID 44858；process 启动 `14:30:38.424455Z`，terminal `14:32:18.116186Z`。terminal 与 completion 的 PID、exit、结束时间及耗时完全一致。formal `14:30:40.216Z—14:32:17.159Z`；entry `14:31:34.091Z—14:31:56.402Z`，22311 ms；child `14:31:36.041Z—14:31:53.495Z`。各窗口依次包含，closure 记录在终态之后。
- latestBefore 不存在；新 selected latest 的实际 SHA 与归档 parent、completion.latestAfter、closure.parentResultSha256 全部一致。entry stdout 唯一安全 observation 精确绑定此 child 的 run/path、2 条断言、create-user 失败阶段与 cleanup false。invocationEvidence 绑定本次父 run/script，sealed true、partial false、Docker/spawn pending 0。completion 记录 1 条诊断，closure 保留 rawChildStatus 1 / formalStatus 1 / redacted-tail；未以诊断代替正式状态，也未读取私有诊断。
- 已直接核 formal 的 preflight、postflight、auxiliaryFixtures、processOwnership、dockerLeaseClosure、executionIntegrity、suiteLock、suiteIdentity、secretScan、perEntryOriginalState，十项与 closure 一致均为真；strictClean true。closure 记录 parentPIDAbsent/canonicalLockAbsent，completion 同时记录 canonicalLockAbsent；本 reviewer 没有另发运行态探针。
- runtime-before/after 安全回执分别 SHA `0d8c7e366ddfd4c61ad62066b5eaddab487c3c8753226a40512339efdfd10cd3` / `e5fbd6e44676ef9b869decff6c2ae8317e72b6afe7db0ecd6d464558a4093dde`：原 8 容器、11 卷、注册监听与 fingerprint 保持，均绑定既有 runtime transition SHA `746e327038e5b8d69c7f75cb5ac709c26f07b629581ea225ddb3faea43c3f199`。这是执行方已生成回执的核对，不是新的 health/容器检查。

## 新普通身份失败与保全边界

child 的两条实际断言只覆盖 creator 的精确正式登录，以及创建 POST 的完整 HTTP 200、精确路径/用户名/凭据/WAREHOUSE 匹配。准备阶段 emptyBefore true；11 条公开 requests 均 settled，unknownWrite false，clientsClosed/adminDrained true，originalOperations pending/rejected 均 0。这些事实支持请求已观察到终态，**不能证明普通身份已恢复或不存在**。

公开结果停在 `failedPhase:create-user`，没有成功返回的 `creation`、initialLogin/reset/resetSession 或 businessComplete；没有普通身份 `cleanup.identity` 或 creator `cleanup.creator`。因此创建身份的采纳未获证明，后续业务也未获证明。root 通知具体为 adoptCreation 失败；公开结果与其相容，但只给出通用安全错误，本 review 不从私有缺失材料推断具体抛错原因，也不把 HTTP 200 当作已完成全图 ownership/CAS 验证。公开 recovery 元数据仅有 7 个快照登记，包括 create-http-observed 和最终 observation；未打开其私有内容。

`cleanup.failures:[]` 仅表示没有汇入该数组的执行异常，不能代替被前置条件阻止/未完成的身份与 creator 清理。child 实际 `cleanup.ok:false`、`recoveryRequired:true`，父 closure 正确保持 childCleanupProven/safeToContinue false。不得声称 Redis/DB 会话清零、普通身份删除、wrong-row 负向通过或 creator 已独立闭合。

唯一 artifact 是新 run 的 `failure.png` / `failure-dom.txt`，实际文件摘要分别匹配 `198ed4982d47e0a1c406dc8d77da92e9a709995c5ffcbc15d2798dd8951be1e1` / `042839aae2dd2d54122b9d3b6bd9c5a4bd75ada4772cff0cbf952a93be44841a`。本次只核绑定，未新增视觉结论；没有四张成功阶段图，不得承接首次 WAREHOUSE 登录、403/菜单拒绝、重置及重置后登录成功。

## 额度与后续限制

本次实际 child 额度已使用，必须保留该 FAIL 和 recoveryRequired；不自动重跑、恢复或宣称安全续行。旧 launcher01 仍是预检拒绝/实际 child0，不能与本次混写。R1 标准 full 0/0、主 A220 full 1/1、原 full 50 PASS / A58 FAIL / 121 未执行及必要 97/97 保持；本次 targeted 失败不改写旧证据，不增加主包通过数，A223-R1 与 A220 均未完成。
