# A220 第四标准 full 包装器增量静态审查

A220_FOURTH_FULL_WRAPPER_STATIC_ACCEPTED

结论：最终候选字节零阻断，接受相对已运行第三轮包装器的静态增量。此结论不接受尚待独立审查的具体 plan/readiness，不证明当前运行身份新鲜，不表示第四 full 已启动或通过。未执行 wrapper、门禁、测试、API、DB、浏览器或运行态命令，未读取任何私有文件；唯一写入为本报告。

## 精确来源

| 文件 | SHA-256 |
| --- | --- |
| /tmp/a220-run-fourth-full-04.py | 15e8eb0aede839450823792a610b0c1f347fc87859cd9ab9d6fc8d03c317df3e |
| /tmp/a220-close-fourth-full-04.py | d4f83ef3799d085757f33b95d281b7d50112c96bfbdb692f698329b963c45cd5 |
| /tmp/a220-run-third-full-03.py（比较基线） | f73b81e283d5f72607a51e3d02d89c8435873ea5d5a4ff9f86d28a548cbb648c |
| /tmp/a220-close-third-full-03.py（比较基线） | b4e4ab7fbb2472bbe5bf5b1c0a31717e5a20dc54d7cbecb5be68614e787e7416 |
| docs/12-当前批次验收清单.md | b19291f5a798054af46af309c246bcfa0c2c784f645591ada98831471d522d04 |
| docs/plans/erp-remediation-20261007-fourth-full-authorization.md | 4adc6923c6877fdfbc06a7bf3b0319952d5d8c879cbe0725010ea58cd7e6c5ff |
| /tmp/a220-fourth-final-acceptance-obligation-prep.md | 18dc32362f839b3e2df0783341444c49855cb588895b004df90fb2a0c55cfdf4 |

只读确认 HEAD be77ba297f564a83d191c8c8a0f28c7e551a8325、工作树干净。未使用先前准备时的 run SHA 95d0…作为审查对象。

## 启动增量与拒绝条件

- run:3—5 使用独立 verification/a220/final-full-04、/tmp/a220-final-full-private-04、fourth-full-plan/readiness，close:3 使用同一公共目录。不存在旧 private03 路径残留。run:51 对输出目录/私有目录/canonical 已存在均拒绝；结果写入仍 x/xb，未增加覆盖或重试路径。
- run:4、60—71 固定标准 node scripts/run-regression-tier.mjs full，原 manifest.full 与 plan 有序列表必须完全相同且172唯一、count172；没有 selector/continue。可执行 node 仍精确路径和 SHA；NODE_OPTIONS/NODE_PATH 仍拒绝。
- run:54—70 新绑定 A220 的第四授权、无第五、maxCommits11、主已用10、唯一终态保存用途和无第12；plan/readiness 的 fullAttempt4、已用3/允许4、主10/11、用途相等。原97前置集合与 plan/readiness、task SHA、HEAD/strictClean、来源 pins、证据/review pins、两 wrapper SHA 继续检查；具体字段/路径是否正确须由下一步具体计划独立审查成立。
- run:78—82 启动意图记录第四额度及“父启动才消费”，只执行一次 Popen。元数据采集、原进程身份和 print 保持在受控 try 内，BaseException 保全私有错误并在 finally 等待原 child，不能因元数据采集拒绝自动另启或重跑。后续 metadata 不完整会令 close 拒绝。
- run:20—41 的运行守卫与第三轮逐字一致：冻结私有 baseline hash、Docker daemon/全部原容器完整身份与挂载/原卷、公开 transition 与 app/runtime state SHA、plan 的监听 PID/cwd/lstart、HTTP 状态及 fingerprint。这里仅确认原8容器11卷等保护逻辑未削弱，没有读取该私有 baseline 或实际核运行态；新监听和恢复来源由具体 plan 绑定、root 启动时新鲜验证。

## 原始终态、最新结果与父闭合

run:89—109 保持等待原 child 后保存原 terminal，再私有保全 latest-after 原字节并验证其新 run/resultTier/原172 selector，最后才解析 diagnostic、复核来源/runtime、写 completion；启动前 intent/冻结输入/原 latest 已保存。业务运行期间元数据/日志仍只进入私有目录，没有新增手工公开 verification 写入。未发布新 formal、来源漂移、诊断格式异常或 runtime 不成立时，保留失败并要求观察，不自动清理或重试。

close:6—35 保持 canonical 不存在、原父 PID 已消失、latest 等于私有 after 原字节/公开 hash，并先保存本次 parent-result 后作后续断言。正式结果必须是原172最小执行前缀，失败最多一项且只能位于末项，skipped=172-实际执行数，scriptBadCount 等于实际失败数；原命令、manifest、父身份/时间、task/plan/readiness/wrapper/source/证据及未修改工作树精确绑定。strictClean 必须实际为 true。

父十项仍为 preflight、postflight、auxiliaryFixtures、processOwnership、dockerLeaseClosure、executionIntegrity、suiteLock、suiteIdentity、secretScan、perEntryOriginalState；没有仅凭 exit0 或 wrapper completion 替代父正式闭合。diagnostic 必须属于本父各实际 entry，仅为 pending-closure 诊断，secret 未完整时无 stream、完整时仅接收 redacted-tail 的原规则保持。

## A58/A112：必须是第四轮本次 child

close:57—90 按 script 名查找实际 entry，无机械沿用固定索引。原 stdout 中必须唯一匹配 summary，精确 run 格式/结果路径/child 身份/时间窗及 sealed available nonpartial invocation 绑定本父；不引用 R3、R12或第三 full child。

A58 保持13断言、4张同目录 PNG/DOM 原 hash、ordinary identity 删除/负CAS/residue0、creator 物理闭合、known-write/client/operations/adminRedis 各自回执。A112 保持真实 runnerRunId=null、run-scoped 身份、27CREATE/26AUDIT、两个精确 POST acquire settled200、无未知写入/未决意图/未决锁、CLOSED0、原和最终 operations0、独立 actor/quote 清理，以及固定9 scene/本次batch UUID/1366×710 PNG。

A112 receipt 仍要求 COMMIT58=56业务+2自有锁、解除预留8、protectedTables105；原锁 count/hash 取本 child.fixtureBaseline.protectedBefore.doc_edit_lock，恢复整数限制为0..本次count，并要求原105后验成功。没有硬编码旧37或第三轮恢复数量，也不从旧专项补齐本次证据。

## 保守失败与最终验收责任

close:88—96 对 A58/A112 证据绑定或合同异常标 unknown/cleanupProven=false，不把缺少证据当作成功。其他失败入口的 failedEntryBusinessClosureProven 保持 null，safeToContinue 为 false；父十项不能升级未知业务收尾。本次 allPassed 要求172正式全过、父十项和本次两个专用 child 全部成立，无自动第五。

新增 summary.boundary 明确 full allPassed 不是主业务/可见验收。该 wrapper 不检查最后 A220 岗位 child 的28组合/46图与DOM、8列表CSV/8整单CSV/8实际PDF弹窗、22来源和自有账套完整清理；这些由已读职责准备及后续独立实际审查承担，不能因 wrapper exit0/allPassed 自动关闭 A220、A210 或升级F095。主第11仅保存真实最终验收或失败检查点；原三 full FAIL 保留。

## 后续前置

root 需先取得具体第四 plan/readiness 独立审查、准确绑定本报告及上述两 wrapper SHA，再一次 finalize readiness 和新鲜运行前守卫。静态通过不是 READY，也没有运行/结果可报告；没有额外源修改、门禁重跑、第五 full 或主第12授权。
