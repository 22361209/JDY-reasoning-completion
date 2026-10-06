# A220-R12 修后第二 PG 包装器增量静态审查

A220_R12_PG_WRAPPER_STATIC_ACCEPTED

结论：第二候选静态接受，0 个剩余阻断。只接受 root 在当前 R12 合同及包装器全部新鲜前置成立后执行下列候选一次；不是第二 PG 实测 PASS、标准 selected/full 验收或新增预算授权。本次未执行测试、DB/API、Docker/进程或候选，未读取 private/原 owner/原日志。

## 当前冻结对象

| 对象 | SHA-256 |
| --- | --- |
| /tmp/a220-r12-run-pg-contract-02.py | `21e1ac46de880b56297496ebfb66efd5e1961ac190323eb518e3f1e4ef1d66f8` |
| scripts/a112-owned-fixture-pg-contract.mjs | `c95d221a001985af24a5bf4f691cd461713b50b8b7efd5724a37da3d3b738e8a` |
| scripts/helpers/a112-owned-fixture.mjs | `9a25187b8645dbfc777415ce158bb69c80a174477638ccf0b64b199022efdc52` |
| scripts/a112-table-core-scroll-regression.mjs | `1f8ec364f3a4fd86fbdb12edcd39f27b27f731c5f087158b44304cea8fc68724` |
| /tmp/a220-r12-pg-contract-review.md | `9bade9cb9f601a4fb84657de09e9e156932fc217f2cbedb04759723b04741367` |

只读 Git HEAD 为 `827b3235d8694de9f2c020f4945c50ccb2a97858`。新 run 固定 `72b653d6bac14b7487db6773085462b4`，私有目录固定 /tmp/a220-r12-pg-wrapper-private-02；仅读代码中的路径，没有打开该目录。

## 窄差异与守卫承接

对比原 wrapper `8bc7bab6546c2880b56033ca22fc0080c6d5e914808f2be5141d7782c052cf0a`，唯一差异是声明行的新 run ID 和 private-01→02。启动、守卫、assessment、异常、release 路径逐字保持。原 review `527726c9b31fcc04f4bb51bc2d684af011f2d1f920ef765ff020c4137d9b6ec5` 已核仍原样存在于首次 run 的 executed-sources/a220-r12-pg-wrapper-review.md；本次只更新 /tmp，不改历史原件。

当前 PG 对比首次已执行源码 b3583853，唯一差异是固定 psql -c 负向期望 status 3→1，并将 stderr 子串匹配收紧为首行严格等于 `ERROR:  ${expected}`。signal=null、各精确 marker、完整 fresh capture/deepEqual、ROLLBACK、目标清理 COMMIT 和 RESTRICT teardown 均未改；helper/main SHA 保持。具体 PG 独立 review 已接受当前完整 SHA，本次不重复全部生成器审计。

原已审守卫继续成立：输出目录存在即拒绝；单个原始 Popen/child 句柄，无自动重试；精确 Node SHA、SuiteClaim 源 SHA、HEAD、脚本/helper/main 等 source pins 和两份 review pins 在 Popen 紧邻再次比较，argv 使用冻结 pins。SuiteClaim operationId/run、kind、workspace、parent PID 与子端核对保持一致。未知或失败保留真实 child PID/原终态、claim 和 private 证据，不重放 SQL；先保存原 child 终态再 assessment。release 后证据异常按真实 held 状态记录，不重获或伪称仍持锁。

运行态前置保持原 daemon/PG CID、8 容器11卷完整身份、app-state/runtime SHA、公有恢复 proof `977c9454064dbf74dda1201e465f5e39683eda325088b6804d1cdd6cc87774b2`，精确 backend94725/frontend95049 的 cwd/startedAt，system fingerprint 和 actuator UP；运行后再次比较既定来源/资源。本代理核代码约束及已有 safe 回执，新鲜运行态仍由 root/本包装器执行时验证。

## 首次失败现场的实际收束证据

本次只读首次 run 1407385bb11742e485766c83f302fe3d 的公开文件：

| 文件 | SHA-256 |
| --- | --- |
| failure-closure-intent.json | `d219725c4241baac6ae25c3fdcf973752108d9b657cfb7b24bae1d47884c1d9b` |
| failure-closure-terminal.json | `537fe8804630d6452156511a864c92060546a4a6e104bf575ed30cfa5fff8d9f` |
| failure-closure-release.json | `758629031ccdcf087c8e9a1912979d834aa4f52fdee1500e32190e6160509b3b` |
| failure-closure-drop-receipt.json | `aaf4656979d2d33335207e195fe524369ca8ef45a3e19df747d5382e5459ea3d` |

intent 精确绑定已接受 plan `37fceab3344cd356219d743c23a9be5c27a48b7b7191e016cde87a083f77445f`、收束 wrapper `99687b4b994647ea18f71e5abb419b7bd97926f55a6a871549574ff0075e42ac`、review `9cb0663ce5ddaf7f5dc0b1ad15ceae048320e16a5d7540e3bbcc4eba35924a05`，记录原 child28755/parent28708 已终结、原 owner 未改写。terminal 记录 1.954655834 秒、12 测试表/schema 已删除、105 原表行/metadata 保持、远端 SQL 终结和 DROP COMMIT receipt 已核、原目标清理 COMMIT 未尝试、原资源与应用保持；drop receipt 确认 removed=true/tables=12，release 确认 canonicalAbsent=true。

这些实际 safe 回执与已审精确 CAS/RESTRICT 收束路径一致，支持旧现场闭合前提。未把首次 PG FAIL/unknown 改成 PASS，未将本次 schema 删除当业务清理 COMMIT 重放。

## 执行和验收边界

当前 docs12:56 已明确首次失败保留、精确收束后仅修本 diff 退出码判断并运行一次修后 PG。新 wrapper 启动时仍须通过全部原守卫，目录占用/claim/来源/runtime 失败不得绕过。本次静态接受不宣称新 run 已启动或 8 项已通过。

本 PG 只验证新随机 schema 的真实 SQL 生成器，不替代25订单/通知/报价真实 API、原全部 UI、独立 actor 清理或标准父十项收尾；目标清理 COMMIT 一次不等于整个建模合同只含一次事务。主 A2209/10、full2/2、原两轮 full FAIL、原18包12/18保持；无第三 full，不能据此称 A220/R12 已验收。
