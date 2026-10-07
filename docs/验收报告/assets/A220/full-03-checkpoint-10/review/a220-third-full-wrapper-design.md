# A220 第三次完整 full 包装器最小改动设计

本稿只准备具体差异，不批准候选、不生成或运行wrapper，不预填新run/结果。当前唯一活动为A220-R13；须先R13收口，再完成已批准的R12第8次纯治理交接并恢复唯一A220（主9/10），从届时最终clean HEAD冻结plan/readiness，才可使用新增恰好一次完整172门禁。用户本轮“确认”绑定 `user_authorized_20261007_a220_third_full`；R12第7验收已保存376371e30aa0356f383192827d54d881972e69cc，不能用旧第二次授权代替本次确认。

本代理只读指定源码、当前docs09/12、公开结果和字段/哈希，无测试/DB/API/runtime/进程/private读取；仅写本/tmp设计文件。

## 复用来源

| 对象 | 实读SHA-256 |
| --- | --- |
| /tmp/a220-run-second-full-02.py | `caedcb36aaad720b913cd239f268e7ced2799185b639776e0384a393763da66f` |
| /tmp/a220-close-second-full-02.py | `e0646e9a69989df714dd3c70ea5d440dfc385d022be9660ad10adb1c43bb5bd1` |
| /tmp/a220-r12-run-selected-04.py | `c4eb71ca75a1bfc0d11d92ddeb93d18b7502e702de3fd21727ee8fa6230302cc` |
| /tmp/a220-r12-close-selected-04.py | `d3352453331d8816db52bc21e1e478c4748e7a02e9546a08f6c37488bfc75a7b` |

第三版仅适配下面几处。保留原runner/manifest/业务helper，不建立通用全child结果框架。

## 1. 新目录、授权与额度

run/close使用唯一新 `verification/a220/final-full-03` 和相应03私有双流目录；新plan/readiness各用第三次命名，不覆盖02。目录存在即拒绝，父child仅一个Popen，无retry/continue-on-failure/续跑/拆分。

| 字段 | 第三次启动前/启动后的真实值 |
| --- | --- |
| fullAttempt | 3 |
| fullGateRunsUsedBefore | 2 |
| fullGateRunsAllowed / maxFullGateRuns | 3 |
| readiness.fullGateRunsUsed | 2（尚未启动） |
| process/terminal/completion/closure.standardFullRunsUsed | 3（原child实际启动后） |
| targetedOnly | false |
| authorization | user_authorized_20261007_a220_third_full |
| 不自动重复 | no_fourth_full_without_new_authorization |

启动仍要求当前taskId=A220，第三授权及最终R13规范的精确字段通过，不可在R13/R12 task下启动。保持首轮/第二轮原字段与历史nonrepeat规则；新增第三授权是“没有新授权不得第三次”的本次满足，不删除旧记录。固定第二轮实际run5c16e44b2f09466f99f10de69cb26e61、executed98、parentSHA8c414b227b7c2e2ebca1539c9f998fad5bf86bf344b4900c37b1c5e4af566d1d及第三窄修scope，以最终获审任务包为准，不把当前R13尚未收口的候选视作可启动。

额度在唯一原child成功启动时消费至3/3；即使预检失败/没有业务entry，也保留该实际尝试，不自动第四次。启动前拒绝不伪称已运行，但目录/原回执保留，不能通过删除目录自动重试。新父run ID只接受实际正式结果返回，计划不预造。

## 2. 完整172与冻结来源

COMMAND保持 `node scripts/run-regression-tier.mjs full`，无--only、无--continue-on-failure。SCRIPTS严格等于当时manifest.full及原有序172，唯一数=172；本次只读确认第二plan有序数组目前仍等于manifest。正式结果tier/resultTier都为full，selection必须 `{mode:'tier',requestedScripts:[],scripts:SCRIPTS}`，suffix为空，latest继续 `verification/regression-tier-full-latest.json`。

plan/readiness从R13及R12治理交接之后的新clean HEAD重建：当前task bytes、完整tracked selector sourcePins、原97 necessary精确集合及其同源适用性、原两次full、R12已验收selected04/78离线/PG13/独立review、R13治理合同和本次直接授权各pin明确。不要把第二full的97个PASS前缀当原必要97集合；必要覆盖承接与本次172执行是两条记录。source数量按新HEAD实数生成，不硬写第二轮1045或R12的1048。

新run/close自身SHA和具体review SHA进入readiness，启动接受显式plan/readiness SHA；Popen前与终态后保持原全来源/HEAD/clean/evidence比较。运行期root不手写tracked或verification进度，仅commentary或/tmp；允许runner及其已冻结包装器写自身结果。R12已接受selected04只证明修复/启动前置适用性，绝不能作为full3的A112子结果。

## 3. runtime只换应用过渡绑定，原资源基线保持

把run02固定的A223 reset-recovery旧路径及 `newApplicationStateSha256`/`t.listeners`/`t.fingerprint`取法，换成selected04已经实际使用的runtime接口：

- PLAN.runtimeTransitionPath = verification/a220-r12/selected-02/recovery-02/recovery-runtime-after-safe.json，SHA `35ab713e1fc1f44d92487599f79d4ac944837c9abd90951f406361c5e241afca`。
- 真实proof字段为applicationStateSha256=`9772b7e4610194a998d92dc1749de661541f72169d9daa8347e6d1967575a3c7`、isolatedRuntimeStateSha256=`38e9612503d5141378f4864e18819d5d246ec62621ef80a80704c15ef0ed0d3d`。
- PLAN.runtimeListeners承接已审恢复后监听身份：backend4725/8080/本repo backend/Oct7 02:46:37；frontend5030/5173/本repo frontend/Oct7 02:46:45。逐项核唯一listener、cwd和startedAt，不混同注册supervisor PID。
- PLAN.runtimeFingerprint=`1123fefb5b7d54a5c0fbd684b9aec349f4309479926cd98333f9e7d850504505`，直接/代理health与actuator/frontend四HTTP仍按既有runtime代码核验。

原Docker baseline文件及SHA `fcd903261cb63dcaec2dbd31e98e396695ed5b04569d33576ae6bda1edde6adf`不变，原daemon、完整8容器/11卷身份不改。这里只读了公开proof及代码，没有打开该私有baseline。所有PID/health必须由root实际启动前后新鲜验证；设计不能把旧公开PASS当新鲜探测，也不能把应用更换伪装成原基线重建。

## 4. 原始终态与正式父结果

保留私有stdout/stderr原流、原process PID/identity、terminal优先、latest-after私有原件优先于诊断/来源断言。建议直接承接selected04已审的metadata尝试后 `finally: child.wait()` 结构：run02目前的安全事件print位于wait之前，stdout异常不可使原child失去等待；不新建进程/恢复框架。wait返回即固定真实exit/time/PID，process元数据或后续publication异常不能改写exit，保留原PID待观察。

新latest必须runId不同于before，时间位于本wrapper窗口、command/172selection/entry顺序匹配；diagnostic只按原run/script/tier绑定，不能冒充正式PASS。close继续核process/terminal/completion同一PID与终态、实际PID不存在、canonical不存在、strictClean=true及十项父闭合。

若新formal尚未发布或latest仍旧，不构造172结果/父十项PASS；保存真实terminal及wrapper拒绝。若正式full失败，实际results必须是原172的精确前缀，至多一个失败且为最后entry，未执行=`172-len(entries)`，保持原failed/unexecuted区分。范围通过仍须全部172、原exit0、bad/skipped0、十父闭合和下述两个本run专项闭合；不靠旧通过补齐新full。

## 5. 在本full中独立绑定A58与A112

保持A58现有专用解析，新增A112专用解析即可。每个入口只有实际执行到时才解析；必须来自该entry原stdout唯一summary、invocation.runId=本父run、childScript精确、available/sealed且nonpartial，child路径/UUID/开始结束时间属于该entry，source属于本次冻结。读取独立child后固定path/SHA与关键summary相等，图/DOM按独立child当前run路径核hash。不能搜索latest固定结果或拿旧selected/full子件补空缺。

A58（当前有序第51项）：当前格式为verification/a58/<new-child-run>/result.json，真实13断言/4PNG+DOM。保留ok/businessComplete/完整reset200与精确新身份角色账套逻辑；ordinary identity cleanup identityRemoved、negativeCASRefusedWithoutChanges、residue0及creator.closed分别核。并核cleanup.ok、unknownWrite=false、closureFailed=false、clientsClosed、originalOperations0、adminDrained/redisEmpty及recoveryRequired=false；不得仅凭父suite身份闭合推断普通身份已删除。creator的实际forced计数如实保存，不套用旧full02计数。旧full02 A58 run83703b57628f476194f1b4109671c050仅作为格式参考，绝非第三轮证明。

A112（当前有序第98项）：当前格式为verification/a112-<new-UUIDv4>-result.json；runnerRunId仍允许实际null，依sealed invocation＋唯一summary绑定父子，不补造环境父ID。至少承接selected04真实十三项close条件及actor完整返回：

- 原operationClosure与finalOperationState均pending0/rejected0；CLOSED/activeCount0；unknown=false、unresolvedIntents/Locks0、acquiredLocks2。
- 27CREATE=1quote+25order+1notice，26AUDIT；两个POST acquire必须精确本child orderNo/noticeNo、settled200、无额外非GET请求。自己的58=56业务+2ownedlocks、8reserve补偿是当前脚本固定范围。
- 本次COMMIT回执terminal=COMMIT/58/56/2/reservation8/protected105；随后actor.closed/cleaned/runtimeAccessCleaned/principalDeleted=true、errorCount0，无retained quarantine；实际forcedRedisSessionCount保留，不能沿旧selected写固定值代替回执。
- originalStateClosure本child实际ok/105、actorLogResidue0/businessGraphResidue0，号码保持已知单调前进、余额version/time按补偿前进，不伪称倒回旧metadata。
- 九个现有scene按固定有序名称＋本child batch/UUID路径/PNG SHA核验；完整UI断言及业务结果成功，由root独立视觉查看本full新图。

**原锁必须按本full A112自己的基线处理。** 真实公开字段是 `child.fixtureBaseline.protectedBefore.doc_edit_lock`（count/sha256）；当前源码没有fixtureBaseline.originalLockBaseline这个属性。恢复数来自 `child.fixtureCleanup.receipt.originalExpiredLocksRestored`。本次基线count/hash和实际restore整数必须单独记录，restore应为非负整数且≤当次原锁count，结合未变helper的完整微秒全行归属、只允许原过期精确缺失、事务前后CAS和本child105后验成立。不能强求restore==原锁全部count，因为仍存在live/未消失原锁时不需INSERT。

旧selected04的37/4c760…只属于那次基线；full前序合法锁清理可能改变到A112时的集合。第三plan/close不硬编码37或旧SHA，也不从旧selected补证；这是启动前明确使用当前helper本run基线的验收规则，并非失败后动态调低阈值。实际基线差异如实保全并独立评审来源，不允许无依据归属或改变业务58/两锁规则。

## 6. 失败安全总结不能继承旧误推

旧close02的safeToContinue只需父十项＋A58，正是第三版必须窄改之处。建议总结分列 `parentSafe`、本次A58/A112专项证明，以及 `failedEntryBusinessClosureProven`（true/false/unknown）。没有执行的专项记notExecuted，不当失败、不借历史child补齐；执行但结果缺失/不完整记unknown并保留恢复需求。

若full失败在其它入口，父十项及A58/A112已经通过也不能证明该失败入口全部业务零残留；failedEntryBusinessClosureProven未知时safeToContinue保守false，等待具体失败入口的独立检查。若失败在A58/A112，按其本run清理事实判断安全，业务FAIL仍保留。范围PASS与资源/业务闭合分开表达。不要新建通用全child结果收集器，也不要让close去执行任何业务恢复/清锁/重跑。

即使失败经独立检查可安全继续，含义也仅是指定资源及业务范围已收束，不授权第四次full，不表示全库从运行前完全不变。成功full也只按各冻结合同实际172PASS、专项及父十项验收，不能用父十项一句话替代所有业务保护。

## 历史与最终保存

旧第一full：feed1155f5d743b3abf9b5a45310daaa，50PASS/A58 FAIL/121未执行，父SHA `7b82a931684d8e0495344fffd88c5d912447efc389504b1806829ac1f41fa038`。旧第二full：5c16e44b2f09466f99f10de69cb26e61，97PASS/A112 FAIL/74未执行，父SHA `8c414b227b7c2e2ebca1539c9f998fad5bf86bf344b4900c37b1c5e4af566d1d`。本稿已只读核这两份实际字段/SHA，原FAIL继续保存。

R12 selected04父051e3177/child6c5bb1d6、78离线和PG13仅进入前置证据及同源适用性链；第三full的新A58/A112必须重新由该full实际返回，不能抹旧三次selected FAIL或其证据限制。主A220最后第10提交留给第三full的真实终态（成功验收或失败检查点）；R13独立治理修复与R12第8纯治理交接不转移主包成本、不增业务范围。本稿不预先称A220或全部18包已验收，不push/发布。
