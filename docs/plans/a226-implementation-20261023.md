---
taskKind: governance
roadmapItemIds: []
roadmapGateId: null
taskId: A226
timeBudgetMinutes: unbounded
goalTokenBudget: 100000000
goalTokenAuthorization: user_authorized_20261023_a226_100m_tokens
maxCommits: 10
maxConcurrentSubagents: 3
maxTotalSubagents: unbounded
maxFullGateRuns: 0
outOfScopePolicy: record-and-stop
---
# A226 实施包：易运行的分层回归

唯一负责人：本会话主执行者；docs/config/共享 helper 均由其写入。2026-10-23 17:38（上海）开始。原 main 原地实施，基线 `397555bdd2818710171189b55d16dc8e35494b3a`，起始工作区干净。顺序 A226 → A225；不继承旧 A225 前置。时间不设上限，预计首轮代表样本及保护矩阵 1–2 小时；实际耗时以回执为准。Goal 100,000,000，最多 10 提交，并发子代理最多 3、累计 unbounded；仅一次无历史只读独审委派，其余串行。full 0，不运行 full、不 push、不部署。

用户于本会话明确“tokens 消耗上限改为 1 亿”，授权 `user_authorized_20261023_a226_100m_tokens`，只调整 A226 token 上限；其他有限额度及边界保持。

## 产品目标及有限范围

复用 `scripts/backend-test.sh`、Maven/JUnit 及现有业务测试，沿用旧 `run-regression-tier.mjs` 的 smoke/area/full 归属与断言。增加可独立启动的快速规则层和真实隔离 DB 层，避免轻量测试触发整套 UI/共享认证准备。不创建通用大框架，不一次替换旧驱动。

先选库存单据审核→流水/余额→反审核短链，先用无外部服务的过账/金额/权限检查及本地合成文件/进程证明运行契约，再接入原 `InventoryFormalPostingTraceIntegrationTest#formalInventoryDocumentsPersistExactSourceFieldsAndReversalLinks`。随后按风险接入已有 TenantInventory/PurchaseChain/SalesChain/ProductionChainIsolationTest 的主链方法；原断言不删改。代表流程的具体选择、源码及覆盖边界记录在同一 regression manifest。旧浏览器层保持原入口，只做适用性映射，不声称新入口已替代完整浏览器或 release 验收。

允许修改：`scripts/run-regression-tier.mjs` 的新层分派、`scripts/run-layered-regression.mjs`、`scripts/helpers/layered-regression-*`、`scripts/layered-regression-contract.mjs`、`scripts/validate-regression-manifest.mjs`、`config/regression-manifest.json`、本任务方案/使用指南/验收报告及索引、`docs/09`、`docs/12`、`CLAUDE.md` 的入口说明。必要 Maven 输出路径适配可改 `backend/pom.xml`，不改产品代码/业务测试断言。临时证据只在下述任务根。

用户 1 亿 token 后续授权所需的定点治理适配：允许修改 `scripts/docs-governance-check.mjs` 与 `docs/guides/codex-execution-policy.md`，仅识别 A226 的准确授权及有限 100,000,000，不放宽其他任务。

明确不做：A225 功能、A224 前置/A153/ERP full 重跑、历史失败和 UNKNOWN 改判、A126 F021、原 7 个历史目录/244 个顶层临时文件清理、共享 PG/Redis/原数据/权限变更、关闭鉴权、Docker 重启、自动恢复和小时汇报、迁移/租户模型/产品业务变更、全机扫描/打包/恢复演练。

## 资源准入及结束契约（先登记后创建）

任务根意图：`verification/runs/A226/`（任务所有者本会话），每次运行独立 UUID 子根，拒绝复用已存在 run ID；根/祖先不得是符号链接。根内仅清单、最小 JSON 回执、集中诊断和一次性 data/private/build/tmp。创建任何叶资源前，将类型、相对位置、用途、所有者/清理责任写入持久清单；创建后补 dev/inode/uid/mtime/size，进程补 PID/启动身份，Docker 补完整 ID/镜像/挂载/启动身份。无身份的创建窗口视为 UNKNOWN，不按名称补删。

阶段一允许：本任务根的合成文件、受控 Node 子进程、Maven/JUnit 子进程（复用现有依赖与源码，输出/Java temp 指向本轮根）。不访问共享服务、不使用凭据。成功/失败/SIGINT/SIGTERM/超时均先正常关闭本轮进程、核身份及占用，再逐叶清理；禁止强杀或递归按前缀删除。SIGKILL 只用于受控合成父进程模拟异常退出，不作用于服务。下次进入先依据清单识别孤儿；存活/身份不明的所有者禁止恢复删除。

阶段二只在阶段一合同通过后准入：最多一个本轮专属 PostgreSQL 容器（已有本地镜像、禁止隐式 pull），随机 loopback 端口、随机数据库口令受限 private 文件、PGDATA 使用专属 tmpfs、不建卷或网络、不触碰现有服务。创建前冻结镜像 ID/准确 create 参数意图；创建成功登记完整容器 ID 后再 start，正常认证；Maven 只接此地址，保持现有安全配置。结束先关闭 JVM/连接，核完整 ID/镜像/挂载/身份和并发状态，正常 stop 后 exact ID remove；不使用 force/prune。创建结果不明时保留并报告，不按名字删除或重复创建。运行前只读冻结原 PG/Redis 的准确 ID/启动状态，结束只核这些身份。

文件删除同时核根边界、祖先/叶身份、同属者、封存快照、无写入及未占用；复用 fd-relative 删除原语。归属不符、inode 变化、并发写入、占用、根越界、symlink/hardlink 均拒绝；未知成员不自动接纳。清理单独记 `CLEANUP_PENDING`，即便业务 PASS 整项也非 PASS。首个业务失败、恢复错误、清理错误分别落盘，不互相覆盖。

保留策略：成功仅保留清单、源码/构建 hash、原断言结果计数、阶段时间及释放回执；失败只在本 run 的 diagnostics 中保留脱敏首错及必要定位。private/原始日志和一次性构建均精确移除。必要回执保留至任务验收归档；失败受保护资源必须列准确位置/ID、原因、负责人本会话及次日复核时间，未经身份条件满足不删。凭据不得进入 Git/长期报告。测试负例先证明拒绝，再由测试所有者恢复其主动制造的变更后按同合同清理。

## 阶段门禁及停止条件

1. 一次针对性资源合同门禁：成功、业务失败、业务＋清理双错、SIGINT/SIGTERM/超时、异常父退出/孤儿识别和受保护负例；可重复只限 diff 修复后受影响失败。
2. 一次快速层执行：原 PostingPipelineTest、TaxAmountCalculatorTest、BillLifecyclePermissionIntegrationTest；保持原断言，记录冷/暖构建限制，不重复无变化成功项。
3. 一次真实隔离 DB 代表短链；通过后一次串行接入上述四模块 tenant 主链（不跑整个旧 area）。只验当前改动的启动/隔离/准确结果/清理，无新增 ERP full。
4. 一次无历史子代理只读独审；manifest 校验、变更文档链接定向检查、`git diff --check`、一次 docs governance（已知历史 29 文件/2236 缺链单独报告，不扩修）。验收报告与最小脱敏证据进入版本控制，本地 commit。

预算 70%（Goal/提交）或 10 提交停止实现并报告；full 禁止，不能把 0 配额理解为已消费阈值。3 个范围外失败停止扩展、保留检查点；当前 diff 失败可定点修复后只复验受影响项。身份/未知写入/清理异常先收束；不因墙钟或压缩次数停止。仅一个正式活动包。

## 实施结果

本包按有限范围接纳增量分层基线，业务/清理分栏通过；一次独审的6个P2已定点修正及补验，不重复扩审。真实门禁、累计合同来源、已知失败和预算实绩见[验收报告](../验收报告/验收报告-A226分层回归入口-20261023.md)。A225尚未启动，旧完整browser/area/full合同未被代表层替代。
