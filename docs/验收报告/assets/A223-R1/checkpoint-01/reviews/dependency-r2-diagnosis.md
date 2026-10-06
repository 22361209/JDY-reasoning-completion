# A223-R2 导入登记缺口只读诊断

结论：这是 A223-R1 新增 A58 导入与现有预检登记不一致导致的安全拒绝；尚无本次 A58 业务执行结果，不能据此诊断密码重置业务根因。应先保留本次 launcher exit 1 和“入口执行 0”的事实，再独立声明 A223-R2 必要依赖。当前 R1 合同明确禁止共享 guard / manifest 修改，不能在 R1 顺手修登记。

本审查仅读取源码、当前任务合同及 SHA，未执行测试、wrapper、API、DB、Docker、进程检查或浏览器，也未读取私有日志/凭据。实际 381 字节 stderr、无新 selected latest / child 诊断是 root 提供的现场事实；下文资源阶段判断来自当前源码，不冒充现场清理实测。

## 当前来源绑定

HEAD：`0b101682ed725d2b234afe5d29b6a5a6a06e8de7`。

| 文件 | SHA-256 |
| --- | --- |
| scripts/helpers/regression-preflight.mjs | 1d1977c83184e081e64b9de93ed7b8fe676fb904936c44850da64e8a3eeb6c7f |
| scripts/regression-admin-credential-contract.mjs | 01aa4d62a0e1416a14d87ca39dee229f004d31fbb5c23546d535c68077bc4fa6 |
| scripts/validate-regression-manifest.mjs | cfc646464e7303d7fc649dabf915f51c9f4a0df38dfc64c20b1f88a79665be79 |
| scripts/run-regression-tier.mjs | 4ef2e291f0b20df394bb74c92fa922f456f03d49c840d78095914983750b7d89 |
| scripts/a58-user-management-regression.mjs | 7bff8b3dc77b1bcb4790a10ad5d39390c5fa5e3e8c5c5fa84de5412ac2428533 |
| scripts/helpers/a58-owned-user-fixture.mjs | 23278f335bc5ed416f1b6effa252857de6e5b9f74d3f41ceffd110264145b2f5 |
| scripts/helpers/regression-artifact-safety.mjs | 7a1e6dbe83b6029db4f284f3f99559bd6be7133d4ee72df6edfb022a38ca7214 |
| scripts/regression-artifact-safety-contract.mjs | 7df330c7df24cf597a19e323127bee52d1794c75861f4a9384070fdfd825c3c8 |
| config/regression-manifest.json | a3a9367fec560d838551e2bf69d214f3a4062f24afabe76d33a10d4c06bd703e |

## 两条实际拒绝对应三个导入缺口

1. A58 第 7–8 行的 auth named import 新增 `captureUserSessionInvariant`。预检第 163–168 行 `regressionAuthRestrictedManifestExports` 只允许精确的 A62 user-unlock 与 A196 password-security 路径；A58 不在其中。第 801–804 行据此累计未批准导出，第 206 行输出 `auth helper imports must use the reviewed manifest export set`。其余当前 A58 auth 导出已存在于第 152–161 行通用 reviewed 集合，不应扩大全局集合。
2. A58 第 9 行导入 `./helpers/regression-artifact-safety.mjs`，第 10 行导入 `./helpers/a58-owned-user-fixture.mjs`。两者均未在预检第 55–80 行 `approvedRegressionLocalModulePaths` 登记。第 783–788 行对两个静态 import 分别累计，第 290–291 行只产生一条 `local module dependencies must use the audited static regression module set`。因此“实际两条 violation”不等于只缺一个本地模块。
3. `restrictedRegressionLocalModuleImporters` 第 81–107 行及 `approvedRegressionLocalModuleForImporter` 第 108–112 行已提供精确路径登记机制；第 119–140 行递归读取 audited helper 源码，运行预检第 1625–1628 行再用同一规则审计整个 helper 闭包。不存在需要更改 manifest 入口/area/full 归属的证据。

重要后续阻断：不能把整个 `regression-artifact-safety.mjs` 直接加进 audited helper 集合作为完成修复。它的第 638 行会调用 `/usr/bin/python3`，第 774 行调用 `git`；当前预检第 631–681 行没有该模块的 Python 授权，Git 也只给精确 A153。递归源码审计将继续因 unsafe child_process 拒绝。该模块还具有 artifact 恢复/删除等父级能力；为一个纯检测调用放行整个模块或新增 Python/Git 豁免不是最窄修复。此后续拒绝是静态控制流推导，未运行模拟门禁。

## 最小依赖包范围建议

R1 当前 docs/12 第 38、43 行要求共享 helper 改动先拆包。建议 R2 只处理以下范围，并在 R2 合同明示新增纯函数模块的必要性：

- `regression-preflight.mjs`：仅在既有 `captureUserSessionInvariant` 的 restricted importer 集合追加精确 A58 路径；登记 `a58-owned-user-fixture.mjs`，其 importer 仅 A58；登记下述纯检测 helper，manifest importer 仅精确 A58。保留原集合、所有原拒绝条件和递归审计。
- 从 `regression-artifact-safety.mjs:445–455` 抽出原 `regressionArtifactPayloadContainsSecret` 及必要纯函数依赖（`secretVariants` 第 818–825 行、`unique` 第 828–830 行）到一个无 I/O / process / auth 能力的纯模块。现有 artifact-safety 使用同一个实现并保持原导出，扫描器第 378 行的变体语义也保持一致。不改正则、编码、长度阈值、扫描/恢复/删除逻辑。
- A58 仅将第 9 行 import 指向该纯检测模块；业务断言、请求追踪、精确 CAS 清理及 helper 实现保持原样。
- 直接测试复用现有 `regression-admin-credential-contract.mjs` 和 `regression-artifact-safety-contract.mjs`，加本次登记/纯函数迁移的必要正负例。
- 除上述必要源码与合同、任务治理/证据外，不改 runner、auth、child-process guard、生产认证、manifest、迁移或权限归属。普通自有用户 helper 仅作为本次登记对象和源码审计对象，不因登记再改实现。

这不是建议豁免 A58 的审计，更不是把所有 A58 前缀/复制脚本纳入准入。不要通过删 import、停用 secret 检查、放宽 AST 规则或跳过 helper 审计消除报错。

## 现成测试复用与一次门禁范围

`regression-admin-credential-contract.mjs` 第 7–18 行直接调用生产 `classifyRunScopedAdminUsage`；第 902–914 行已有 A62/A196 精确 session export 允许及伪路径拒绝模板；第 915–921 行已有 A119 精确 helper / re-export 拒绝模板；第 954–966 行已有 helper 实际源码闭包审计模板。第 1051–1068 行读取 manifest 全部实际源码作静态审计，并保持 7 个已有隔离例外；这不是运行 full 业务入口。

建议本阶段各直接合同一次，覆盖：

1. 当前完整 A58 源码通过、当前自有用户 helper 和纯检测 helper 真正出现在 audited dependency closure 且全部通过同一 classifier；不能只测 import 字符串或只检查 A208 三个 helper。
2. A58 copy / other / 未知 entry 不能导入 restricted session export、自有用户 helper 或新纯 helper；经其他 helper 转导也拒绝。动态 import / require、query/hash 路径和 privileged guard import 继续拒绝；旧负例全保留。
3. A58 仍不可导入整个 artifact-safety 或任意新本地 helper；原全量 manifest 172 入口归属及已有 7 个隔离例外保持。
4. 纯检测迁移对原明文、base64、base64url、URL encoding、普通 SESSION / Redis/session-token 形态及安全负例行为一致；原有公开 artifact-safety 导出仍指向同一实现。`regression-artifact-safety-contract.mjs:205–220` 已覆盖发现泄露导致失败并清除生成物，第 232 行之后保留 digest 漂移检查，适合追加纯检测直接断言，保持原完整合同。

本审查没有执行上述门禁。R2 独立审查、验收和提交后，再由 root 按更新后的任务合同处理尚未真正执行的 A58 selected 门禁；不能擅自增加标准 full 额度，不重跑 A220 无变化 97 项。本次 launcher 拒绝事实永久保留，不能改成 A58 PASS 或认作原 A58 业务根因已复现。

## 拒绝阶段：不是 canonical 前拒绝

精确调用顺序如下：

- `validate-regression-manifest.mjs:7–79` 只读 manifest、发现入口并校验结构/归属，没有调用此 credential / local-module 审计。runner 第 158 行的 `loadRegressionManifest` 不是本次错误来源。
- runner 第 285 行 `acquireSuiteLock`。该函数第 2523 行使用 `/tmp/jdy-erp-regression-suite.lock`，第 2557–2558 行将 provisional owner 原子 rename 到 canonical。因此本次抛错前已经取得 canonical。
- runner 第 291–292 行已执行 Docker ownership 捕获与 closed-receipt scavenging；第 299–315 行建立并发布 artifact baseline；第 320–328 行已创建私有目录、parent fixture ledger，并写入 preflight owner 状态。
- runner 第 330 行调用 `runRegressionPreflight`；后者第 1603–1621 行完成 Redis target 配置校验、full strictClean 与选中源码分类后，于第 1623 行抛出 root 给出的 exact 字符串。
- 该抛错早于第 1632 行 direct health、1677 行 shared baseline；真正创建/登录 preflight admin fixture 位于 `readSharedRegressionBaseline:1900–1907`，这条正常路径未抵达。也早于 runner 第 477 行 suiteFixture、515 行 child fixture ledger、524 行 child detached ledger 和537 行 `runScript`。所以 A58 子进程及其 ordinary user 创建/重置/清理未执行，新的 child Docker lease/watchdog 路径也未进入。
- 但不能写成“所有 Docker 代码未触达”：父 ownership/scavenging 已发生。也不能仅据抛错写成“没有 DB/API 调用或完全无恢复动作”：runner catch 第 360–395 行会关闭 parent ledger，并执行允许 identity-never-created 的精确 recovery。
- catch 第 396–407 行需 cleanup closed + ledger closed + execution integrity 才准备 release；第 456–468 行尝试释放。第 471 行统一输出 `Regression preflight failed: ...` 并 exit 1，匹配现场前缀。本分支构造第 419 行内存 summary，但未发布 selected latest，也没有正常父结果十项闭包。

因此安全续行最小证据不是“假定资源未创建”：root 需要保全 terminal + exact stderr 摘要、原 latest 未变/无 child 执行、canonical/私有父 ledger 实际释放、来源未变及现有 runtime/Docker 身份保持的公开安全回执。不要补造正常父十项全 true。本报告不额外要求重跑完整验证，也不独立进行任何现场探测；已有 exact closure 证据可直接绑定。
