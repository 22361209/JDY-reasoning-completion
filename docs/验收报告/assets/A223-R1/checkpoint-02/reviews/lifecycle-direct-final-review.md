# A223-R1 请求生命周期实施与直接合同终审

结论：当前三文件实施与已审候选逐字一致，两次实际直接合同验收 PASS，无阻断。结论仅覆盖本次 request 生命周期修复及离线合同；不是 A58 业务 PASS，也不是 R1/主 A220 最终验收。launcher02 原真实 FAIL、closureFailed 和后续精确恢复证据须保持；恢复终审由另一 reviewer 负责，本报告不冒领其结论。

本 reviewer 未执行任何测试/候选/DB/API/浏览器/进程操作，未读取 private 原文、未改 repo/verification；只读源码比较、指定安全执行回执及文件 SHA，唯一输出本报告。

## 实施绑定

冻结 HEAD：`3ac1c49796315465a22ac6931541a287e2111f48`。以下当前 repo 字节与 `/tmp/a223-r1-lifecycle-source-candidate/` 同名已审候选完全相同：

| 源码 | 当前/已审候选共同 SHA-256 |
| --- | --- |
| scripts/a58-user-management-regression.mjs | 44396b436dd5bafe6aab078e11be34df595a199e4bea42402f236c2c4cc072b6 |
| scripts/helpers/a58-owned-user-fixture.mjs | 51cf534ec50867df013c3ff0c6708fc9424d4681f382669b62428f75930ff63d |
| scripts/a58-owned-user-fixture-contract.mjs | 2111ad29eb9dcf3c8e2596daedb360c8d7f238b23db691b8fa9a01f831f8e2cc |

因此承接 `/tmp/a223-r1-lifecycle-source-review.md`（SHA `aa76b74f651737059a29286a3169a99030e0b326b1d7f2182d8e1854e3dce672`）的窄范围源码结论：request 同步纳入 tracker；原 response.finished/body 独立持有；失败幂等、不消除 failed/unknownWrite；原10秒/最终settled断言、UI、SQL/CAS/密码规则不变；新增公开 closureFailed 仅为布尔。helper 原31,071字节完整前缀保持，新增纯方法无共享准入放宽。

## 两次实际直接合同

安全目录：`verification/a223-r1/lifecycle-direct-01`。executed-wrapper 只启动以下两个精确 node 合同一次，随后 wait 终态，未启动标准 runner 或 A58 业务。两合同并行，总记录耗时 **1.3979089159984142 秒**；不把两份重叠 elapsed 相加。

| 合同 | 公开 process / terminal | 实际结果 |
| --- | --- | --- |
| scripts/regression-admin-credential-contract.mjs | PID64587；2026-10-06T14:41:11.952416Z→14:41:13.321172Z；exit0；记录1.3688064999878407秒 | ok=true；实际172 manifest入口、141 mainCredentialScripts、7既有隔离例外、23 audited helper、新16独立受限负例 |
| scripts/a58-owned-user-fixture-contract.mjs | PID64588；2026-10-06T14:41:11.954055Z→14:41:13.321672Z；exit0；记录1.3676236249739304秒 | ok=true/count10：原5组+新增5组全部通过 |

owned 新5组实际覆盖 request已发/response延迟、body未完成、无response的重复requestfailed、requestfailed后仍持有原body、同步throw/Promise rejection/transport-error/HTTP409、drain期间动态新请求。第四组 sync-throw 已存在于本次实际执行的冻结源码中，不能误称只是事后补测试。原5组操作原始Promise/拒绝/动态work/未知cleanup/错误create receipt约束完整保留。

admin `adversarialCases=266` 是程序聚合口径，含前述已知重复计数，不作为266个去重负例。新A58独立负例仍是9+2+5=16；本次没有为计数修改代码或重跑。

## 来源与终态证据

frozen-source started `2026-10-06T14:41:11.949931Z`，实际 **1041** pins（不是猜测1037）。wrapper 对这些来源做执行前冻结/执行后逐项 SHA 检查；reviewer 当前只读再比对1041文件，差异0，包含上面3个已审候选来源。

result-safe finished `2026-10-06T14:41:13.349024Z`，ok/sourcePinsUnchanged/canonicalLockAbsent=true，actualA58Executed=false、standardFullRunsUsed=0。canonical absent 是 wrapper 前后实际断言的安全回执，本 reviewer 未另探运行态。

两 stderr SHA 均为 SHA-256 空流值。按各合同真实输出格式从公开 result 重建 stdout 后，其 hash 与 terminal 一致：

- admin 紧凑 JSON+换行：`a47366b410af7eed25e133b4799bc21692c4e89a6670050a409821af24a54bf0`。
- owned 两空格缩进 JSON+换行：`92aaefb4ce296f114a2c2e5ff50bfdfbd47764b6835bb14f3717d9e6cf7eeeec`。

没有读取私有原流。owned 完整result文件恰与原stdout字节相同；admin安全文件重排缩进，因此安全文件SHA不同，但重建原格式后精确相符。两合同 exit0 取得于整个模块正常结束之后，不是仅取一条中间 ok。离线合同无实际业务清理，也不套用标准父十闭包。

| 安全文件（上述目录内） | SHA-256 |
| --- | --- |
| frozen-source.json | 9357b586e7fd1b299dae6aa9248e3869eed21ee50d9cd88790f66c2fd3a3fd14 |
| executed-wrapper.py | 009d1d26d84310bcea419dc994fc4f6c1be042fd85a6f1ea6941ae53132c5c8c |
| admin-contract-process.json | 82bc11a42392d304dc7df2ac658737022ca94b4da8b2c6ed4bb6415914171f87 |
| admin-contract-terminal.json | 875b72bb6c1e57c68e199ef021309cca4a34900bcb536a7904d38eeb5c8f7f36 |
| admin-contract-result.json | 267b5e7bc714611ee4b93fe2a539e623009487a031c44fac859a2b589c21f98d |
| owned-user-contract-process.json | fabcab5aef5dbd874a72973c14d306bdf199ad5f3045b6446b2b9790f5781961 |
| owned-user-contract-terminal.json | aefe3e6e3a5eff5b1d0bdc8eac1ad003628e8fa912fa94cec79901fd9da5fe76 |
| owned-user-contract-result.json | 92aaefb4ce296f114a2c2e5ff50bfdfbd47764b6835bb14f3717d9e6cf7eeeec |
| result-safe.json | 7a2d2c04f19ccb5ea414b25b295927e7a417487c45b4c10df30149134ae7e505 |

本次源修复与直接验收可以纳入 root 的第4/10纠正检查点。后续 launcher03 必须绑定新提交/新冻结来源、当前精确恢复已验收和更新后的单次执行合同；本报告不提前审查或运行 launcher03，不自动增加标准 full，不把有变更后的专项安排写成原失败重试成功。原 A220 full 50PASS/A58 FAIL/121未执行、full1/1保持。
