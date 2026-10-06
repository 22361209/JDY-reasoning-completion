# A223-R3 targeted launcher 窄改审查

A223_R3_TARGETED_LAUNCHER_STATIC_REVIEW_PASS

**结论：STATIC PASS，0 个窄改阻断项。** 候选符合新任务的一次精确 selected A58 合同。此结论不等于当前已 ready 或实际运行通过：root须先完成本次direct/build结果验收与干净源码提交，再按新HEAD启动一次；本review未执行候选、测试或任何运行态动作。

只读对照已审R1 launcher03/close03、本次R3合同及已验收reset-recovery安全回执；未读private、未改repo。批准字节如下：

| 文件 | SHA-256 |
| --- | --- |
| /tmp/a223-r3-run-targeted-a58-01.py | `c0415f85b6167111ea37109da42dd2edc74c5e49220da622526ccd683782be62` |
| /tmp/a223-r3-close-targeted-a58-01.py | `2f9d1a729db10c7a9e8360ac47a71e518357dadc99a1de99817f12ab9e53e93d` |
| 已审R1 run03基线 | `a8cf4cff81bcd5d7b739af68560d0be4908c8f12bc99f8270d40bf9e13cb9fc9` |
| 已审R1 close03基线 | `b477d5b556d8bcdfab43aa85abc48a10bd0c4d29a59ed445923ce11fddea4b2e` |

1. 实际diff只换R3公开/私有目录、taskId、launcherAttempt1、priorActualR1ChildCount2、reset-recovery路径和相应文字；correctiveActualChildBudget仍1。命令保持 `node scripts/run-regression-tier.mjs full --only scripts/a58-user-management-regression.mjs`，唯一script/count1，无continue、无自动重试。两个新证据目录必须不存在；本wrapper的targetedAttemptsUsed1与此前R1两次actual明确分开，标准full仍0、主A220仍1。
2. 新前置读取 `verification/a223-r1/reset-recovery-01/result-safe.json`，要求ok/commitConfirmed/runtimeRestored且非unknown；当前该文件SHA `b7cae00852a431b82358eb626ea69facf55cddf49474adfcd899c3244239d7ab`。runtime transition改为同目录runtime-after，当前已验收SHA `6ff6cb44d6c270cb2945f915786149fc287d4fad89b171ec1118194a0341bc73`；启动时进入PLAN，再由前后runtime检查复核该摘要。它绑定listener95769/96076、原fingerprint `1123fefb5b7d54a5c0fbd684b9aec349f4309479926cd98333f9e7d850504505`、application/runtime状态摘要。原私有Docker baseline的固定SHA、daemon/全部8容器/11卷/挂载保持检查未变，没有改写原baseline。
3. launcher要求当前docs12 taskId R3/full0、干净Git、无canonical、无NODE_OPTIONS/NODE_PATH；在启动时重新捕获新HEAD、全tracked入口/共享源及依赖pins、任务/wrapper摘要，不复用旧R1 HEAD或旧来源通过。前后verify检查同HEAD、同pins和干净状态。命令tier仍full，现有runner的strictClean由`tier === "full"`硬性启用；无strict-clean豁免。前端单行变更由新sourcepins保护，backend runtime仍需与已验收指纹匹配。
4. stdout/stderr继续写0700私有目录，process metadata异常保全且仍等待唯一child。原exit/time/PID先保存terminal，再读并保存latest-after私有原字节，后做new-run/选择器/诊断/来源/runtime检查；无新formal时失败保留、不借旧latest。diagnostic只作pending-closure观察，withheld/redacted-tail规则不变，不拿rawChildStatus代替正式验收。
5. close只换目录/taskId；仍要求parent/canonical终结、latest原字节与保全副本一致、plan/intent/wrapper/task/HEAD/pins绑定、父时间/选择器/invocation/诊断匹配。十项父闭合逐项保持。唯一child必须从当前entry的唯一安全stdout observation绑定run/path/hash/时间及PNG/DOM；成功还需业务完成、4图、ordinary identityRemoved/negativeCASRefusedWithoutChanges/residue0、creator.closed、recoveryRequired false。safeToContinue继续同时要求父十项和childCleanupProven；父成功不能掩盖普通身份残留。

当前docs12只激活R3，明确16项direct一次、frontend build一次、新来源干净HEAD后一次selected，R1原FAIL保留。实际门禁进行期间本review没有查看其私有输出或写verification。运行前root还须确认两份已验收reset回执保持上述字节、direct/build真实终态及新提交；运行至cleanup结束不手工改tracked/verification。若未来执行失败，保持原exit/FAIL/恢复欠项、不自动续跑或恢复。本次静态批准不关闭R1/A220，不增加标准full、提交或发布授权。
