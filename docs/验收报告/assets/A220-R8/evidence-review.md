# A220-R8 最终证据只读核对

结论：PASS。本次未发现阻断 R8 验收的证据不一致。该结论只覆盖 R8 请求关闭修复、相关合同及标准 selected A196 迁移和资源收尾，不代表主 A220、18 包整体或 full 通过。

本次核对没有重跑 suite、HTTP、数据库、Docker、服务或既有门禁；仅解析既有文件、读取对应源码、比较 SHA/字节数和文件存在性。唯一写入为此 `/tmp` 报告。私有 recovery 只输出完整性摘要和布尔投影，未输出 marker、密码 hash 或 credential 原值。

## 当前证据身份与来源

- 执行 HEAD 与当前只读 `git rev-parse HEAD` 均为 `c5d70af2c5bc830870f8650e566876bc1de3bb78`。
- 父结果：`verification/regression-tier-area-security-only-a196-password-migration-regression-latest.json`，runId `e17583dfab204114a98426800868c627`，`mode=selected`，唯一目标 `scripts/a196-password-migration-regression.mjs`。`ok=true`、`total=expectedTotal=1`、`badCount=scriptBadCount=skipped=0`。该条 child 退出码 0、耗时 58,996 ms、`sharedStateInvariantError=null`。
- 本次唯一 child 结果：`verification/a196-migration/1b7d0f1549c4/result.json`，token `1b7d0f1549c4`，`ok=true`、16 assertions、2 migration passes、空 failures、`recoveryRequired=false`。
- wrapper：`verification/a220-r8/actual-02/{intent,runner-completion}.json`，退出 0，2026-10-06 03:20:54.533421—03:23:02.060684 UTC，实际 127.527263 秒，`pinnedSourceChanges=[]`。11 个 pins 与当前文件逐项 SHA 相符，包括任务包、manifest、A196、health helper、过程/完整性/guard/preflight helpers 和两项合同源码。
- child 的 137 文件 source manifest 摘要为 `15b976ea439f4c2318468f8a5d7fe1d54389184fcbbacb88fa3c3ac7a2298316`。只读核对 private snapshot 内 manifest：自身摘要可重建、全部文件字节数/SHA 与当前源码相符，并与公开 child source 身份相符。
- A196 SHA 为 `443f8c39c5df8e6a0e81655b9941b14993069049ea3ae7c6acc901dd48179da0`；health helper SHA 为 `99475895e77957e701b78b73ffc95cdc51a2d3f8657bbcd7b42ecb5d2cb8c5ec`。两者与模型、HTTP 输出及 wrapper pins 一致。
- `/tmp/a220-r8-actual-check.json` 中的 PASS、run/token/HEAD、耗时、计数、canonical absent、pins 不变与本次独立文件核对相符；报告结论不只依赖该汇总。

## 迁移业务与健康关闭

两轮均通过真实 `spring-boot:run / classpath:db/migration` 启动，历史各 129 条（128 SQL、1 JDBC），每条成功；实际 head 为 V131。V124 为 `db.migration.V124__secure_user_passwords`、JDBC、成功且 published checksum 为 `124196001`。两轮完整历史对象相等。

16 条公开断言明确包含：全部源码迁移及类型/head 对应、V124 checksum、历史 warehouse 密码为 v1 hash、旧密码仍可验证、两次进程完整关闭、第二轮全部用户 identity/hash/session generation/version 不变。额外只读比较两份 private migration snapshot 得到完整 users 数组相等，且分别重算的摘要与各轮公开 userSnapshotSha256 相符；两轮 userCount 均为 3。这里没有输出密码或 hash，也没有重新执行密码验证或 SQL。

两轮健康证据均为 `status=UP`、`service=jdy-erp`、`bodyBytes=283`、`bodyConsumed=true`、`transportClosed=true`，fingerprint 与对应已注册进程记录一致。两进程均 `registered=true`、`healthy=true`、`stopped=true`、`forcedKill=false`，每轮 `processStopped=true`。这些是本次运行保存的结果，不能据此声称本审查新发起了 HTTP 或进程探测。

## child 与父资源收尾

child 记录 `cleanup=true`，创建确认/耐久证明/marker 确认均为真，创建与删除 outcome uncertainty 均为假；已尝试自有库删除且 `databaseRemoved=true`。`processUncertain=false`、`healthUncertain=false`、`pendingHealth=0`、`allProcessesStopped=true`、`recoveryFailed=false`。两份 private snapshot 的 sessions 均为 `active=0, scopes=0`；两个精确自有 Redis namespace 的 observed/deleted/remaining 均为 0，failures 均为空。private final-state 对数据库已移除、全部进程注册且停止、无 creation/drop/health/process/recovery uncertainty 的布尔读回全部成立。

父收尾全部为成功记录：

- `auxiliaryFixtures.closed=true`、`processOwnership.complete=true`、`dockerLeaseClosure.complete=true`、`executionIntegrity.complete=true`。
- Docker invocation evidence 已 sealed、非 partial：45 intent / 45 active / 45 completed，0 aborted / 0 pending；其中 psql 37、redis-cli 6、createdb 1、dropdb 1。spawn 1 intent / 1 spawned、0 failed / 0 pending。
- `suiteLock.releasePrepared=true`、`releaseCommitted=true`。只读文件存在性核对确认 `os.tmpdir()/jdy-erp-regression-suite.lock` 不存在。
- `suiteIdentity.cleanup.ok=true`、`runtimeAccessCleaned=true`、`closed=true`、`errorCount=0`。同时真实记录为 `cleaned=false`、`principalDeleted=false`、`retainedDisabled=true`、`reusableTombstone=true`：父管理员主体按墓碑合同保留，不能写成全部 principal 已删除。
- `secretScan.ok=true`、`residueFree=true`，exposed/remediated/classificationErrors/cleanupErrors/residueFiles 为空；postflight `ok=true`，终止信号为空。

父结果 `executionIntegrity.strictClean=false`、preflight/postflight cleanWorktree 未提供真值，不能把父字段改述为 strict-clean PASS。执行来源干净的结论由冻结 HEAD、wrapper pins 及 root 已保存的 cleanWorktree 检查承担。

21 个列明 private artifacts 全部存在，字节数和 SHA 与 child 清单逐项相符。未发现缺失或改写迹象。

## 已有针对性合同

只读读取并核实最终输出，没有重跑：

1. `/tmp/a220-r8-r14-contract-02.json`：`ok=true`、94 cases，75 faultProofs 均 hitCount > 0。driver、current-migration-head helper 及 health helper 的来源摘要与当前文件一致。覆盖已闭合启动超时/拒绝后重试、未知关闭及 signal 组合阻断清理、独立 240 次上限与 360 秒截止、状态/JSON/身份/正文失败、原精确资源保护。这里外部系统为模型，不把 94 组称为 94 次真实迁移。
2. `/tmp/a220-r8-health-request-contract-01.log`：末尾 JSON 为 17/17 PASS、0 failed、0 unhandled rejection，实际 helper 摘要正确。正常、头前 1 秒、截断/挂起正文、持续分块、外部/预先 abort、redirect、错误状态/JSON/身份透传、64 KiB、非法 URL、连接拒绝覆盖齐全。客户端 close 在 fixture teardown 前断言。17 项中含一项 URL 前置拒绝和两项明确标注的模拟事件/时钟合同；预 abort 也明确无请求，不能统称为 17 次真实网络请求。
3. `/tmp/a220-r8-preflight-contract-02.json`：`ok=true`、scannedScripts=172、auditedLocalDependencies=21、mainCredentialScripts=141、isolatedBackendExclusions=7。`adversarialCases=234` 仅保留原计数字段，未宣称 234 个互异反例。此输出自身无 source SHA；适用性由 actual-02 的 preflight/credential-contract SHA pins 与当前源码相符，以及最终增量 review 绑定，不把无 SHA 的输出说成自带来源证明。

既有代码/合同/preflight review 均记录初次发现已修复、无未关闭 actionable finding；最终 94 组模型和 234 计数输出已补足这些 review 当时的“等待执行”状态。本次不重复源码审查。

## 保留的失败与验收边界

- `verification/a196-password-migration-regression.json` 仍为旧 token `56c328181c06`，generatedAt 为 2026-10-04T01:25:16.570Z。它虽然 `ok=true`，不属于本次证据，不能替换 run-specific child 结果。
- actual-01 wrapper 仍为 exit 1、43.87853 秒；`/tmp/a220-r8-migration-actual-01.log` 保留精确静态依赖登记拒绝。该次 preflight 拒绝没有被改成 PASS，不计作当前迁移业务成功。
- `/tmp/a220-r8-original-failure-projection.json` 保留旧 `82bd86548147`：0 assertions、migration-1-start FAIL、health-fetch AbortError、healthUncertain=true、cleanup=false、recoveryRequired=true。旧日志中的 129 项迁移/Tomcat 启动仍不足以证明旧请求健康验收，不能被新通过覆盖。
- 本次是 `area:security --only A196`，不计 full，不提高原 full 配额。本包没有产品 UI 变更，无需像素或可见页面验收；也未在本次声称完成 UI 验收。
- child 自述限制继续保留：dropdb 名称删除与此前 OID/owner/marker 观察不是数据库端原子 OID CAS；隔离还依赖父独占租约与随机库名。run/source fingerprint echo 也不单独证明任意已编译 class 等价。

可据当前证据完成 R8 的归档/治理及本地提交；本报告不授予 push、上线或主包完成状态。
