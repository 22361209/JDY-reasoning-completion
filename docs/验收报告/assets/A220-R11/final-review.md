# A220-R11 最终证据独立审查

结论：**R11 的源码、离线行为合同和唯一一次真实 selected A200 验收证据相互一致，未见未解决的实现或运行闭合阻断项。** 本次证据证明安全诊断出口及标准 runner 接线成立；最终新增归档完整性/敏感检查、现行文档状态刷新、治理与本地提交仍由 root 完成。

本审查只读当前 docs09/docs12、指定安全证据/测试日志、独立源码审查稿、相关生产代码及只读 postcheck 源码，并查看指定 return.png、核算文件 SHA。没有读取其他 private/context/raw logs/credentials，没有执行 suite、API、DB、恢复、测试或 Git 操作。唯一输出为本文件。

## 范围与来源

当前唯一活动包 R11，激活提交 `86e6bc92`，被测实现 HEAD `f6c55ce3f568413df0a05bd60225bc7bc4c1da49`。实现限 runner 的 pending-closure 诊断、直接秘密变体清洗收紧及外层阶段中立文案，加直接行为测试；未改 ERP/A200 业务代码、生命周期、auth/collector/guard/ledger/恢复协议或 manifest。

| 来源 | 已核 SHA256 |
| --- | --- |
| scripts/run-regression-tier.mjs | `4ef2e291f0b20df394bb74c92fa922f456f03d49c840d78095914983750b7d89` |
| scripts/tests/a220-child-result-diagnostics.test.mjs | `cc54926899276bc396a427b3a9d80c26dd5296dcd967d023b4f05cb87d002432` |
| 独立源码审查稿 | `bb667d08358ebbcc93ce8f69ba0a2138bed9970e099f04c2d89ec4d8cb2f2ac5` |
| A200 原业务脚本 | `5d912ab3d4569b4eb93d4cb6e21f6d22bba6b9172812ed28f75884d2f42d2b24` |

源码 review findings 0，所列两个候选 SHA 与当前实际源码及本次 intent 的 reviewSha 一致。intent 冻结 1041 个 source pins；completion/observation 报告冻结输入保持，actualWorkingTreeCleanVerified true。runner 的 `executionIntegrity.strictClean:false` 是 selected/非 full 模式开关，pre/postflight cleanWorktree null 也不是脏树证明；不能忽略 wrapper 独立的实际干净断言而把 false/null 改写为“带脏树运行”。

## 离线门禁与生产接线

- `/tmp/a220-r11-diagnostics-01.log`：22 tests / 22 pass / 0 fail，无 skip/cancel。SHA `9cc9da1f7e4f2f6b54c93cdeab9c9cef55c233ecc6ee691d022b5d63891e0821`。
- `/tmp/a220-r11-suite-lock-contract-01.log`：ok true，14 项现有 suite-lock 合同均 true。SHA `ca622500bea2051c00336bebab192522b95af679ab57a4b7349282b22c63cc55`。
- 行为合同覆盖 status 0/1/137 仍 diagnosticOnly/pending-closure；非严格 true 的秘密通道完整性不读取 stream/派生秘密；父/当前及历史 child 的支持编码秘密、JSON 转义、多行 PEM、重叠前缀、双 stream 与跨截尾边界；构造/输出异常只给固定兜底且不阻止原收尾。
- 已读真实生产调用位置：原 integrity 核验和敏感值合并先执行，新事件在第一项父收尾前输出；正式 results 入列和父闭合逻辑保持。helper 白名单输出、完整通道才清洗双 stream、先清洗再 tail/JSON，异常不传播原 message/stack。`childStatus` 仅表示 runScript 归一化结果，不代表新增 OS exit/signal 采集。
- 失败收尾行为由离线真实生产片段合同验证；本次没有人为制造真实父收尾故障。真实运行成功不能单独证明所有失败场景，二者证据职责明确。

## 唯一一次真实 selected 验收

冻结命令：`node scripts/run-regression-tier.mjs area:security --only scripts/a200-material-return-regression.mjs`。requested/scripts 均只有 A200，expectedEntries/expectedTotal 均 1，continueOnFailure false，没有 A202 或 full。

父 run `bdf406bbc2574e3ca20fab28f0ef385f`，A200 run `A200-bc98c7ae1dad`。wrapper PID 56690，exit 0；开始 2026-10-06T04:54:35.936624Z，结束 04:56:50.326437Z，耗时 134.388521 秒。A200 子项归一化 status 0、durationMs 64330；父正式结果 ok true、1/1、badCount/scriptBadCount/skipped 均 0。

| 核心证据 | SHA256 |
| --- | --- |
| intent.json | `171e30413e129bae3e3ddc90f3614d4f5dc3413c309c2391fcee1f2399e53b18` |
| terminal.json | `7dd4566ae755b06b5d13317d80fed2b1c9a70613c276f7f4e7991cd704233fbf` |
| completion.json | `bd620f7ee2825960e645b9abfff47d419ddb3828f9a3f228271990a4ccbc67f2` |
| observation-safe.json | `c9fb26305f2f55899a978d791d3328f848af825e7e6264011a85a95a4b891a1b` |
| diagnostic-event-safe.json | `8eedbd0c5ed45f5017a9de69fc6ee687c1d07ca892441741023d4c1c6800237d` |
| parent-result-safe.json | `0bc1fe683e9e7244f7058d54b0c911881d202b5d27dc85b14554035872236f0f` |
| a200-summary-safe.json | `536bb0944200e8f35ab99e0884c3f245fe6b821be7ab592b0630a57d5fdd3496` |
| postcheck-safe.json | `75e216ab9c7d831c3843ad7a5ca08396dc9420c69b93b38428f5c6b4bc6ca16d` |

intent 的目标 latest 原先不存在；completion 中 latestAfter 的 runId、33045 bytes 和 SHA 与实际 parent-result-safe 文件一致，排除旧 latest 冒充本次结果。observation 的正式发布/调用绑定、parentPIDAbsent 和 canonicalAbsent 均 true。

诊断只出现一条，invalidEvents 0。事件精确绑定父 run/script，childStatus 0、secretReportComplete true、outputPolicy redacted-tail、diagnosticOnly true、acceptance pending-closure。安全 stdoutTail 保留本次 A200 结果，stderrTail 空；该事件没有被作为正式 entry/PASS，正式 1/1 来自后续父收尾完成后的独立结果。

## 父闭合、资源与现场恢复

正式结果和安全 observation 一致：preflight/postflight、auxiliaryFixtures、processOwnership、Docker lease、executionIntegrity、suite lock releasePrepared/releaseCommitted、suite identity、secret scan、per-entry shared-state 条件全部成立。suite 专属身份按原合同 retainedDisabled/reusableTombstone，runtimeAccessCleaned/closed true，不误写为 principalDeleted。

调用证据 sealed true、partial false；87 个 Docker intent/active/completed 全部对应，pending/aborted 0，其中 psql 61、redis-cli 26，createdb/dropdb/pg_dump 0。spawn intent/spawned 1，failed/pending 0。secretScan 8 件变化产物，residueFree true，无暴露/分类/清理错误。

运行前旧 A200 业务与引用为 0；runtime-before 与 runtime-after 均报告原 8 容器、11 卷、listener 和 fingerprint 保持，四 HTTP 全 200。正式 preflight 直接/代理 fingerprint 均为 `2daf7c07f7c6369039e1614f705a03b85b76667a672bd720d238b60ac535c726`，与前段恢复证据相同。没有以本审查名义另行请求服务或扫描 DB。

独立 postcheck 源码只读取已完成本 run 的 result/fixture/response，核其 SHA 与真实 run，提取原 A200 businessSnapshotSql，并在 REPEATABLE READ READ ONLY 事务中读取。最终 13 类计数（12 业务集合加 locks）均 0；所有 reserved A200 UI/finance 前缀用户、锁、操作日志只读计数均 0。前缀只用于读计数，不用于删除；程序没有 SQL mutation。canonical 不存在。

root 已披露首次 postcheck 因 VM context 缺少 code 在构造 SQL 前失败；最终源码已明确绑定 `code:fixture.run` 并断言 exact run，安全 postcheck 成功。该前置诊断错误应在最终报告保留，不得写成第二次 A200/suite 执行或业务失败；本代理未读取禁止的原始失败日志。

## A200 与视觉证据的适当结论

A200 safe summary 的 24 条断言完整，涵盖匿名/财务拒绝、审核扣库、固定来源、草稿不动账、退 3 后库存 43/净已领 7/3.5 套、重复审核不重复过账、来源 UUID/分录精确流水、CSV/PDF、可退数量刷新、追溯/列表、反审核及三种审计记录、业务与锁清理。clientsClosed/requestsDrained/cleanup true、recoveryRequired false，且独立 result 已实际形成，和旧 01d 缺失 result 的情况不同。

已实际查看 `verification/a200/A200-bc98c7ae1dad/return.png`，文件 SHA `ac0b6168be22aa70268f0ab9851e4c2be9c282fe6ad0efa0964c32fcc9b27ae0` 与 postcheck 一致。画面为本次已审核生产退料单 SCTL000008、来源 SOUT000083、退料数量 3、可退数量 7、来源行 #1 和本 run 物料，未见影响这些关键状态判读的遮挡。单图只证明该已审核状态，不宣称反审核截图、全页面视觉验收或任何 UI 修复；反审核结论来自上述真实断言与完整回执。

## 接受范围与收口限制

R11 安全诊断改动的验证和唯一真实接线验收可接受，现场已安全收束；这次真实 A200 1/1 可供主 A220 按来源适用性正式承接。该事实不意味着 R11 修改或修好了 A200 业务，不证明旧父 `2d2054e2bfc14a0395faa54ab70472ce` 首次子失败原因，也不反推 R9 缺陷。旧 01d FAIL、缺失结果和未知根因必须继续保留。

本审查不直接更新覆盖：主 A220 仍 **41/97**、full **0/1**、原 18 包 **12/18**；R11 full **0/0**，只使用允许的 1 次 selected。所见现行 docs09/docs12 仍有“尚未启动/下一保存”等过程检查点，root 最终交付须刷新到真实已执行与当前提交计数，保留历史事实，再完成既定新增证据检查、治理及本地提交。未获得本审查范围外的 push/发布授权。

R11_FINAL_EVIDENCE_REVIEW_PASSED
