# A223-R1 当前失败身份实际恢复验收

A223_R1_CURRENT_RECOVERY_OUTCOME_REVIEW_PASS

结论：**本次固定三行的精确恢复 PASS，0 个恢复验收阻断项。** 实际执行器确认一次 COMMIT、非 unknown、runtimeRestored true；计时 25.848559 秒。认可仅适用于这次独立恢复，不是原 A58 业务通过或 R1 最终验收，不授权追加实际 A58 / full。原失败和中间 closureFailed 保持。

本次只读 `verification/a223-r1/current-recovery-01/` 的公开安全回执、已审执行器/计划绑定，以及冻结 HEAD 的源文件摘要；没有读取 private SQL/行/日志，没有 API、DB、浏览器、进程、Docker、服务或测试动作。

## 执行来源与结果绑定

| 对象 | SHA-256 |
| --- | --- |
| executed-wrapper.py | `54296714448e12d9c8fe8496b95a9b51866619613d5c4badb6ed74a73d32e961` |
| intent.json | `555d07dea471433051f5cb17ccaf09e194bd48dc9d7c9f7dfa20cba9895bce0e` |
| before-safe.json | `d08849a7622c22182487829cf58b5dbff237700df5207e592438fa433d587453` |
| quiescence-safe.json | `60f3b4b1b9b4879c800f2de6060f2a7b45247d828695eca3097ae8a05f8acb4b` |
| wrong-terminal-safe.json | `8d0f6147f6b91f2f57e8877a00031d9ef0d948f241e35075e0e2d317c7fef21c` |
| rollback-terminal-safe.json | `4221230827675ad55a2f4f055e991b936c73dbecc9f568e20035799fa0d9d2ce` |
| commit-terminal-safe.json | `b69f4465548dce9c4b01893cca490b44dc2212fcc8e4af3a6bb1c0c778be5557` |
| recovery-safe.json | `929764335e5f8bb084168f96a0cec7d7aa8e313d739b4b52f3bd800cdabd731b` |
| runtime-after-safe.json | `752e8b58cfa1ca1942e68346ed67455cd5c84d2444716e6ff7b83fe0665b08a7` |
| result-safe.json | `d56bbce2a2f28979354018be34f08f253554b0687940d83b178b78b23163fc3e` |

执行器与前次批准字节完全一致。intent 绑定 concrete plan `567887c190ac9683c1c6c6894e7922345790613507dc7c5e8b4f1c264657dded`、review `259b5537ee0efd2c7672986f3bb22ed0131a5d98c294d61f54c89c87cc77cb41`、binding `f3f38ec768c2b1601120fbcf6636dc278c0e0abcc3f7fb873ebc6b069cf7ad36`，均与对应实际公开文件相符。wrong/rollback/commit 回执的 SQL SHA 分别与具体 plan 中原批准值一致。

冻结 HEAD 为 `3ac1c49796315465a22ac6931541a287e2111f48`；intent 的 10 个 sourcePins 与该 HEAD 的 Git blob 逐一相符。runtime-after 的 sourcePinsUnchanged 是执行终态已完成比较的事实。后续三文件生命周期候选不在本次恢复验收中，也不要求它们的当前工作区字节仍等于旧 pin；没有追溯改写原回执。

## 实际恢复顺序与原行保护

- intent `14:40:02.580384Z`；down 进程 61721 执行精确 `dev-down.sh --isolated`，`14:40:03.879006Z` exit0。quiescence `14:40:04.758361Z` 明确旧注册/监听 PID **19715、19870、20147、20178 全部不存在**，8080/5173 无监听，原 8 容器/11 卷保持。
- 同一 quiescence 回执确认 freshCompleteGraphMatches、105 reference/protected tables、外部引用0，以及 mutation 前 scope0、DB active session 空、Redis primary/related/expiration 全0。此证明发生在应用停下后；没有把“普通用户未登录”替代 Redis 检查。
- wrong attempt `14:40:04.921917Z`，terminal `14:40:04.995416Z` **exit3 / expectedExactOwnershipRefusal true**；正确 rollback `14:40:05.345098Z—14:40:05.793494Z` exit0；唯一 commit `14:40:06.144562Z—14:40:06.592043Z` exit0。各有一次 attempt 和 terminal，错误不是超时/transport 失败，rollback/commit stdout、stderr 摘要为空流摘要。承接已审执行器的真实分支，wrong 后及 rollback 后均完整图和保护值相等才可继续。
- 目标在 plan、intent、recovery 三者完全一致：UUID `f2bfcd05-f3d6-4bd4-8304-44b7b44cad54`、username `a58_a47b73f9bfdf4bdbafd886dac30bb450`；仅 1 user、1 user-role 关联、1 grant，logs0/scopes0。grant ID `a68de2c6-c9d1-4f31-98db-6f48202b88b4`，role ID `b0257eb6-2763-4685-a4fe-2267797eb3b7`。这不是删除共享 sys_role，也没有新增日志清扫。
- `14:40:06.933503Z` 的 recovery-safe 记录 negativeCASRefusedWithoutChanges、correctDryRunRolledBackWithoutChanges、exactOneCommittedTransaction、identityGraphAbsent、protectedOriginalRowsUnchanged 均 true，外部引用0、105表。前后保护摘要同为 `e37992f60d8f3d0bf72de3b9d3cd54cf0b5f5fd29e92dc04c05194e57f9b3f3e`。已审 SQL 在 COMMIT 前核保护值/图零，已审执行器再读回图零和保护值后才写此成功回执；review 未打开私有完整行。

## 应用恢复与终态

recovery-safe 保存后，up 进程 61849 于 `14:40:06.937948Z` 执行一次 `dev-up.sh --isolated`，`14:40:28.758506Z` exit0。runtime-after 在其后确认 backend listener **63349** / frontend listener **63655**，分别为本仓库 backend/frontend cwd；启动时间均处于本次 up 窗口，四个既定 HTTP 检查200，fingerprint 保持 `1123fefb5b7d54a5c0fbd684b9aec349f4309479926cd98333f9e7d850504505`。

isolated runtime SHA 保持 `38e9612503d5141378f4864e18819d5d246ec62621ef80a80704c15ef0ed0d3d`；新的 application-state 只以安全摘要 `574c4fa5330621beaf1ceed3998faf2fc22c174f0a9281466ef03f5bd091a6aa` 记录，没有读取其原文。原 daemon/8 容器/11 卷/挂载保持，canonical absent。上述是已完成安全回执的绑定核对，没有另发现场探针。

result `14:40:29.063659Z` 为 ok / commitConfirmed / commitAttempted / remotePsqlTerminalConfirmed / runtimeRestored / oldAppProcessesTerminated 全 true，outcomeUnknown false。目录仅有一次执行对应的17个公开文件，无 failure/unknown 回执。操作计时 25.848559 秒；intent 到 result 为26.483275秒，差额来自执行器在单调计时前保存/检查 before 的边界，不混称两个计时相同。完整公开事件时间顺序正确。

## 保留的失败边界

原 selected parent SHA `afb62e424d42dd1eddc400569c41b251d805d39e400b50f4fac71c53d83facd5`、原 closure SHA `7da173c28808270273d39e67345f44dc25bc8a51a1ae73342e1930bbe6b7cb9e`、原 child SHA `50791c1a6645b4fed2d623475f7e4a2a57b61c81ae835f3bf9cf0ed02d368c5e` 本次重新核对全部不变。原业务 FAIL、cleanup false/recoveryRequired true、safeToContinue false 和中间 closureFailed 是历史实际结果；这次独立恢复成功应新增记录，不能把它们原地改成成功。

本报告只关闭当前三行残留恢复事项；后续生命周期源码与门禁须另验。A223-R1 尚不因此完成，原 A220 必要97/97、唯一 full 50 PASS / 1 FAIL / 121未执行、full1/1 及原 launcher01 预检拒绝保持，不增加任何重跑额度。
