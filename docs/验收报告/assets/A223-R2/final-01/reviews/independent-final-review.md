# A223-R2 独立源码与直接合同审查

最终结论：源码及两次实际直接合同验收 PASS，无安全阻断。A223-R2 本次技术验收成立，root 可按任务合同归档和本地提交。根包 full 0/0；本结论不等于 A58 业务通过或 A220 完成，也不增加 full 次数。

本次仅核 R2 增量、当前任务合同和后续指定安全门禁证据，不重审旧恢复或全部历史。审查者未执行任何门禁、DB/API、Docker/进程/浏览器动作，未读取私有值；仅写本报告。

## 来源与范围

审查基线 HEAD：`9f8dbfdac744a70197c31e1bbff001d19ce9050c`（R1 第三检查点）。docs/12 当前唯一活动 A223-R2，full 0/0；当前六个源码文件均在已声明窄范围内，原 ordinary owned-helper 只读。新增纯模块审查时为 untracked，最终提交必须包含它。

| 当前文件 | SHA-256 |
| --- | --- |
| scripts/a58-user-management-regression.mjs | c1d035e1bcc1130a54c9d4028ad3dead4301356c8e250ddda70ad246b47d60ac |
| scripts/helpers/regression-artifact-secret-detection.mjs | 22ac4e14a9b9927d0b33ba5f186d83c40ce316d0a6b83c8f2a0fae3f3d7e8676 |
| scripts/helpers/regression-artifact-safety.mjs | 5a31ec39a06bd9ae59f7fa4beedfad2869729aa0a3877a8ee12226f6b934f6f5 |
| scripts/helpers/regression-preflight.mjs | c1aca5da7dbfcaf7b0e9f73b3b95f0598e74a2dcaaeafb969bcde10fa4f86e47 |
| scripts/regression-admin-credential-contract.mjs | 6ff9d9ee092b5e3a35084172526ce5686f19466d55447da64e51ad3442c63698 |
| scripts/regression-artifact-safety-contract.mjs | 75087d9d0be6a3fb7d150a2cde3b3bc6f810f215dcf80ba7976bb630a01298bd |

未改源 pins：

| 文件 | SHA-256 |
| --- | --- |
| scripts/helpers/regression-auth.mjs | 7bd3192921e5b2723d2099a4cf60e08fd7e4a1e4b48e6e22befc01dc44cfa1de |
| scripts/run-regression-tier.mjs | 4ef2e291f0b20df394bb74c92fa922f456f03d49c840d78095914983750b7d89 |
| config/regression-manifest.json | a3a9367fec560d838551e2bf69d214f3a4062f24afabe76d33a10d4c06bd703e |
| scripts/helpers/a58-owned-user-fixture.mjs | 23278f335bc5ed416f1b6effa252857de6e5b9f74d3f41ceffd110264145b2f5 |

## 源码结论

1. 精确登记正确。`regression-preflight.mjs:56–87` 仅追加两个模块，ordinary owned-helper importer 仅精确 A58，pure detector importer 仅精确 A58 与原 artifact-safety；第 169–174 行只在既有受限 `captureUserSessionInvariant` 集合加 A58，通用 auth 导出集合不扩。查验 diff：没有修改 AST 拒绝、child_process/动态执行/凭据传递规则，也未放行 artifact-safety、Python 或 Git。
2. 原实现保持。对 HEAD 原 artifact-safety 与新模块作只读文本比较：payload detector 完整函数逐字相同；secretVariants 仅增 `export`，函数正文逐字相同；unique 正文逐字相同。新模块只有上述纯函数，无 import、I/O、auth 或 process 能力。
3. 父子使用同一 detector。`regression-artifact-safety.mjs:1` 引入新纯模块，`:446` 保留原公开导出，`:379` 扫描器复用同一 secretVariants，`:701` 内部 payload 检查仍调用同一 detector。原扫描去重函数保留且同原实现；没有改编码、正则、阈值、清理或恢复流程。
4. A58 第 9 行只有 import 路径切换；其余业务流程、断言、pending 操作追踪、凭据安全注册、自有用户恢复均未改。本次不能因此宣称旧 reset/login 根因已解决。
5. manifest 文本 SHA 未变，静态读取 full 恰为 172；auth/runner/owned-helper 均无 diff，生产认证没有变化。共享修改限于 R2 合同所列依赖登记、纯函数搬迁和直接测试。

## 直接合同的覆盖核对

- `regression-admin-credential-contract.mjs:918–919` 分类真实完整 A58 源码；`:920–945` 新增 3 个伪入口 × 3 项导入 = 9，其他 helper 的 2 个转导，以及父级 artifact-safety / query / hash / dynamic import / require 的 5 个拒绝，总计 16 个独立负例。真实 A58 成功路径覆盖所需全部 named imports，不只是一个合成 import。
- 同合同 `:1084–1101` 沿用全部实际 manifest 源码分类和既有 7 个隔离例外约束，未删旧例；`:1102–1109` 核两个 A58 helper 真正进入依赖闭包、整个 audited helper 集合执行同一 classifier，且 artifact-safety 不在此闭包。比只测 A208 子集更直接覆盖本次新增模块。
- `regression-artifact-safety-contract.mjs:25–40` 核原公开导出与纯模块函数引用严格相同、原四变体去重后相同，并用文本/Buffer 与 password/exactSecrets 分支验证，另覆盖 SESSION / Redis / token 正例及安全负例。旧 artifact baseline、扫描、删除拒绝、同长度同 mtime 漂移、symlink 等合同未删改。无需新增 full 或独立业务测试来证明本次纯函数迁移。

非阻断统计说明：`assertA208Blocked:721–727` 已增加 adversarialCases，新增 16 个调用后又分别增加一次，因此本次使该聚合变量增加 32。新字段 `a58RestrictedNegativeCases:16` 与实际 9+2+5 的独立 case 数一致。门禁报告应将 adversarialCases 标成程序聚合计数，不当作去重测试数；这不跳过断言，也不影响失败退出。无需为了这一统计标签重复本次门禁。

## 实际门禁绑定与结果验收

安全证据目录：`verification/a223-r2/direct-contracts-01`。读取了 frozen-source、executed-wrapper、两个 process/terminal/result 和 result-safe，没有读取其指向的私有日志。

- frozen-source 的 baseHead 与审查基线一致，冻结开始 `2026-10-06T14:22:55.780409Z`；共 1041 个来源 pins，包含六个修订文件及新纯模块。wrapper 退出前逐一复核；本 reviewer 再次仅做文件 SHA 比对，1041 个均与冻结值匹配，差异 0。
- wrapper 精确启动一次 `node scripts/regression-admin-credential-contract.mjs` 和一次 `node scripts/regression-artifact-safety-contract.mjs`，两直接合同并行，随后逐一 wait。没有标准 runner、A58 业务或浏览器/API/DB 测试入口。总记录耗时 `1.4288813750026748` 秒，不把两份重叠 elapsed 相加。
- admin PID 36985：start `14:22:55.783127Z`，terminal `14:22:57.178599Z`，exit 0，记录 elapsed `1.39549091598019` 秒。实际 result：ok true、scannedScripts 172、mainCredentialScripts 141、isolatedBackendExclusions 7、auditedLocalDependencies **23**（不是 24）、a58RestrictedNegativeCases 16。adversarialCases 266 是既有聚合口径，含本次双计数，不宣称 266 个去重负例；a136AdversarialCases 48 原约束保留。
- artifact PID 36986：start `14:22:55.784650Z`，terminal `14:22:57.178930Z`，exit 0，记录 elapsed `1.3942967919865623` 秒。实际 result：同一 detector 函数引用和原 secret 变体语义均 true；remediatedSecretArtifacts 4、purgedOnIncompleteSidecar 1；best-effort、classification failure、unreadable directory continuation、hardlink containment、digest baseline、persisted baseline round-trip、root identity escape、baseline deletion fail-closed、empty-directory residue 各项 true。
- artifact 合同末尾 `finally` 对 contractRoot/externalRoot/refusalWorkspace/baselineLockRoot 四个临时目录的 `await rm` 没有吞错。终态 exit 0 在整个模块执行完成后取得，证明该 finally 正常结束；这不是只有 console ok 的提前取证。未另做 DB/Redis/ERP 清理声明，也不套用 standard 父十项闭包。
- 两 stderr SHA 均为 SHA-256 空流值。公开 result 经 wrapper JSON 解析后缩进保存，所以文件 SHA 与原 stdout 字节 SHA 不同；按源码 `JSON.stringify` 的紧凑 JSON + 换行从安全 result 重建，两者分别精确匹配 terminal 的 stdout SHA（如下），无需读取私有流。
- result-safe 最终 `ok/sourcePinsUnchanged/canonicalLockAbsent = true`，`actualA58Executed = false`、`standardFullRunsUsed = 0`，finished `2026-10-06T14:22:57.210526Z`。canonical absent 来自执行 wrapper 的启动前/结束后断言；reviewer 未另做运行态探测。

| 安全证据文件（均在上述目录） | SHA-256 |
| --- | --- |
| frozen-source.json | 6f9d89bed7651fc6b2ad3312c38f004f229bb07e22decd99e4f3c1c9e15f3e84 |
| executed-wrapper.py | 1de4f495cce01a72dfdce71fbea2bde25fa90c2926e24899dcdc7b524aa01695 |
| admin-contract-process.json | 1a9e4ed3dae1a24827f405ea477a2653a141230606d64492fc66f80ab76028c1 |
| admin-contract-terminal.json | 60822af39c703f5a34440b970faafd9796edc4b11565bb17a39a365c24d07332 |
| admin-contract-result.json | 267b5e7bc714611ee4b93fe2a539e623009487a031c44fac859a2b589c21f98d |
| artifact-contract-process.json | 36ae0108559eee7ac907aedde4998dff2524a4a4f6db590d77402555dba15e0d |
| artifact-contract-terminal.json | 77c6c3ce1db372dacbb626d1958dc6e682e5d4e34e19dd3529ef8ca534f6f817 |
| artifact-contract-result.json | a3301ee8fe771ae5f1ac550dd3a5ceed963004db8b8a48b75f45a5b7229de542 |
| result-safe.json | d09b8d14f676320f9418f71cdf2386a382e76c7cde3525020f7de309dc2945c1 |

正式 admin stdout SHA：`a47366b410af7eed25e133b4799bc21692c4e89a6670050a409821af24a54bf0`。
正式 artifact stdout SHA：`9e395185308dc7301efa262aba0277558fca58010284c1b050ab424f85ce236d`。

源码和实际证据满足 R2 精确登记、纯函数迁移、旧行为兼容及原安全拒绝继续有效的技术验收范围。没有阻断、没有为计数问题请求改代码或重跑。R1 原预检拒绝、A220 原 50 PASS / A58 FAIL / 121 未执行与 full 1/1 保持；真实 A58 尚未执行，业务根因与验收仍留给恢复后的 R1，不计原 18 主包完成数。
