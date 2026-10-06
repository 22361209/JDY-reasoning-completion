# A220-R12 selected-02 recovery-02 实际闭合独立审查

A220_R12_SELECTED_02_RECOVERY_ACTUAL_CLOSURE_REVIEW_PASS

结论：本次具体事故恢复实际闭合证据充分，0 个阻断。父 `36e0a47620884609a4520ac055dce932`、child `108b6ed6-8a53-4926-a5ad-37840464459e`；continuation结果ok=true、27.295秒，唯一目标COMMIT已确认，58自有业务/锁行归零、37条原过期锁恢复、8预留补偿、actor物理清理、应用和原资源恢复、完整读回及canonical迁移闭合成立。此PASS仅指该事故恢复，不是原selected02、R12或A220验收。

只读公开safe结果、冻结executed-wrapper及两review、必要现有启动源码和公开应用注册状态。未读private/原SQL/凭据/原双流，未执行DB/API/测试/进程/服务/浏览器，未改repo。

## 实际来源与关键证据

以下均为 `verification/a220-r12/selected-02/recovery-02/` 中实际字节SHA-256：

| 文件 | SHA-256 |
| --- | --- |
| executed-wrapper.mjs | `dcbfd768b9a88f26f867629c82f4d4fddba547eb10617b3442ea550f3b8a800c` |
| executor-review.md | `268595f30cd98df6bd5c16af03bd1a6a2f8032fafe8ef134d0f7d14e6b5bbd98` |
| plan-review.md | `b519ea57b1f31aa28f8630228ccea45b127f79f46be64cdf552e77f5f67495ad` |
| recovery-intent.json | `2b84b0a2b199bff889babd18c74e3e606a273c119bfa8aeb33fa14ba0426713b` |
| recovery-quiescence-safe.json | `e98a70f21a6b5d12669702feb95a86c9d0aa79174ac7c44e3cc7abaf9681f311` |
| recovery-sql-wrong-terminal.json | `5d8d09dc70e641d2911f283ea438447d851b3819610a4572694fdaf6fd29644f` |
| recovery-sql-rollback-terminal.json | `00c6ef3f71e7f431c4cbb376f231990146faf379ca2d68ed4e0eb7b5c39fbe70` |
| recovery-rollback-receipt-safe.json | `4cceac432dced9dc97b482380c7a635cc8e98ddd7677dcf13b2e017a89d3a4b6` |
| recovery-commit-intent.json | `a26edf7fc97f62500592be74bfd8de156727f3b41b444ff7bdcb7151cce1383a` |
| recovery-sql-commit-terminal.json | `f608a8f25cd77f33a2b10d007cc4d439cd6bacddb2ccc9b17e1e28167a4a5cfc` |
| recovery-commit-receipt-safe.json | `6b25f0f63e18e554c21757dbc864f9f50fc03cfc21c160fbc67580a28121f5f7` |
| recovery-business-after-safe.json | `6b6545f7e35fe25c89279cd3bd39c4e19c4b82d0ae28abe6f261e3bf603f5f6f` |
| recovery-actor-closure-safe.json | `b90464261def4de6eff291187c9abce4f8835e01c04e9243ec0afcd0b7218242` |
| recovery-runtime-after-safe.json | `35ab713e1fc1f44d92487599f79d4ac944837c9abd90951f406361c5e241afca` |
| recovery-canonical-release-safe.json | `63da193dd600fbe07e77e8dfa118370823e2afb4e04e8937091099570ab7bb92` |
| recovery-result-safe.json | `6b8cc601c799bc4895e07cc71a06bb21ffe213e9e70d158d32792d221a99b7fa` |

intent准确绑定已审plan `3164705f1f8df88c94b08f764e0443af9fe7c33120a79962394d8f35345555b6` 和当前执行器dcbfd…；复制的plan review与本代理先前冻结报告一致，executor review明确接受该continuation同一SHA。原helper/SQL方案未改变。执行器启动核具体plan、builder/helper、inspection SQL、snapshot/state、三SQL字节与独立review，并在关键阶段校验原HEAD `c017e68dc7fdf712177b6e60a10042254c8b61d8`、strict-clean、1048来源与原owner不变；本轮不重复扫描全仓库或打开原private输入。

## 实际wrong、ROLLBACK、唯一COMMIT

quiescence回执确认已停注册应用、DB other clients0、完整fresh snapshot一致、actor DB/Redis会话零、来源保持。continuation沿首次已停状态验证，不重复dev-down。SQL启动前均保全各自intent，所用SHA与已审三SQL完全一致：wrong55ea51c9…、rollbackf2abf462…、commit819c2695…。

- wrong调用3103于18:46:22.420Z code1/signalnull/physical terminal，stdout为空；执行源码26行只在stderr首行精确为 `ERROR:  A112_CONTEXT_CAS_REFUSAL` 且完整fresh snapshot（仅排除观测at）等于before时继续。随后after-wrong读调用3105 code0，终态18:46:22.949Z。这里由精确源码和后续成功路径共同核拒绝marker，本代理未读取private stderr。
- rollback调用3114于18:46:23.492Z code0/signalnull，完整ROLLBACK receipt58/56/2/37/8/105；after-rollback读调用3115于18:46:24.028Z code0。执行器要求整个current snapshot（仅at除外）等于before，因此该回执是演练动作，不是已提交58行清理或37行恢复。
- commit intent于18:46:24.055Z唯一设置commitAttempted=true；调用3116于18:46:24.562Z code0/signalnull，完整COMMIT receipt精确58自有行、56业务、2自有锁、37原过期锁、8预留、105保护表。after-commit调用3117于18:46:25.100Z code0，随后才保存business-after。三类循环各一次，没有第二目标COMMIT或对首次拒绝的事务重放。

全部30份公开子命令terminal均physicalChildTerminal=true、signal=null；仅两次“确认端口无listener”的lsof及预期wrong-CAS为code1，其他均code0。执行代码没有在未知transport/receipt后继续该成功路径，实际末态commitVerified/graphVerified/sqlPhysicalTerminal均true。

## 业务、原锁及身份保护的实际边界

business-after记录56业务行+2自有锁归零、37原锁原摘要恢复、8补偿、当前105保护CAS和号码保持、余额metadata前进。对应执行器after-commit断言是：8类owned图全空、context/号码/actorLogs保持，protected完整对象仅doc_edit_lock替换为原child基线37/`4c760d438e4a51075b4216477014b30116e97ec9843b9c6b66a268cf29e80b08`，其余104项维持当前冻结值；余额完整after等于原baseline数量及当前version+1/新transaction timestamp。已审SQL本身在COMMIT前同样执行完整after-CAS，不能只凭business-safe布尔理解为事后补标。

这不等于原child初始105表全都从未变化：101直接原摘要匹配，37过期原锁经独立确证后恢复；父tombstone/辅助actor生命周期造成的users/roles/grants差异按先前计划明确保留。当前父tombstone仍在protected范围内，没有回滚其正常cleanup，也没有重造已删actor日志。余额version/time按补偿前进，不声称回到未知历史metadata。

业务图验证之后才调用原signed-ledger准确actor的既有恢复函数。actor-safe为closed/cleaned/runtimeAccessCleaned/principalDeleted均true，retainedDisabled=false、forcedRedisSessionCount0、errorCount0；随后after-actor调用3184于18:46:26.866Z code0。执行器要求该actor在fullRows.sys_user不存在、owned图全零、原protected（含37锁）及号码/context保持。actor当前物理删除不是之前父quarantine结果的改写。

## 原资源、注册应用与canonical闭合

before、pre-app-restore、after三份资源回执均8容器/11卷/原完整身份不变；恢复应用前还核DB其他client0。唯一dev-up调用3240于18:46:47.358Z code0/无signal。公开application-state当前SHA `9772b7e4610194a998d92dc1749de661541f72169d9daa8347e6d1967575a3c7` 与runtime-safe一致，isolated-runtime SHA仍 `38e9612503d5141378f4864e18819d5d246ec62621ef80a80704c15ef0ed0d3d`。

应用marker的backend4572/frontend4999是注册Python supervisor/进程组leader，不应误写为监听进程PID。已只读确认实际dev-up.sh在set-e下调用两个 `isolated-app-process.py verify`；该verify核真实marker身份、监听进程属于注册group及cwd，然后包装器又核监听cwd和四个HTTP200、直接/代理system health UP及指纹 `1123fefb5b7d54a5c0fbd684b9aec349f4309479926cd98333f9e7d850504505`。本代理没有运行新的进程探测。

应用恢复后再次执行完整snapshot读调用5250，于18:46:48.198Z code0。其内容除at外必须与afterActor逐项相同才会写runtime-safe，因此原37锁、业务图、号码、余额和metadata恢复后的保持有实际读回支撑，不只是health通过。

只有这些证明全部成立才进入canonical迁移：原owner完整JSON及字节不改、原dev/inode、已死父/childPid0、本次claim全JSON及live PID/fingerprint、原latest字节都在原子validate中核对，迁移后立即记录released。公开release确认canonicalAbsent、原owner字节不变、失败ledger私有保全及旧latest不变；是精确保全迁移，不是清空旧失败记录。

## 原失败与首次拒绝均保留

首次恢复因dev-down生成精确pyc而在目标SQL前strict-clean拒绝，2.104秒。公开首refusal SHA仍 `3e3d946a889ae5eb4f3b1caccfef44af9184c533d3fb35a3472acbfeb853e403`，首result SHA仍 `c95bfbc0eb0a776818a48969d9b45e7dbee55536f93e25fa55cd12daacf19eb9`：wrong/rollback/commit全未尝试、commitAttempted=false、应用已停/claim保留；新intent明确绑定该refusal。continuation设置PYTHONDONTWRITEBYTECODE、重新核已停/新鲜图并进入第一次目标事务，没有覆盖首次FAIL。

原selected02 child SHA仍 `91a4abc5abe93644bf6aba2db847317935498effe1cad7d3cdeb09a342a6e9ea`，ok=false、unknown=true、commitAttempted=false/cleaned=false；这些是原运行事实，不被外部恢复改成成功。当前标准latest仍为selected01旧父 `9aa37365600b45cd9c9435f1aa1bd18e` / SHA `3709515928b2c6a9c9aa53c49f90d3e35cc4995ff801fccc33f603b1a285a1e4`，没有为selected02造正式父PASS或倒填锁响应body。

可承接本次事故已安全闭合，后续仅继续独立review后的R12窄修准备。恢复37条原已过期锁并未解决未来document-lock API的全表cleanupExpired副作用；本报告不直接批准新suite或重跑。R12当前3/10仍未验收，主A2209/10/full2/2、原两轮full FAIL及12/18保持，无新增full额度。
