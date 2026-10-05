# A217 最终独立证据审查

审查时间：2026-10-05T02:58:11.495754+00:00

结论：六条冻结业务合同的已执行证据充分，后端 46/46、真实浏览器 12/12 与 4 图、必要覆盖 39/39（14 本轮新跑、25 既有 PASS 承接）成立，无新增业务阻断。本次只核对证据及当前文件哈希，没有重审实现、运行测试或操作 DB/API/Git。归档索引注意事项见末尾；本结论不表示 full、发布或提交已完成。

## 六条合同与证据映射

合同来源：当前 docs/12-当前批次验收清单.md“目标与业务规则”1—6；未扩大为实际耗用或全部完工节料。

| 冻结合同 | 后端/其他直接证据 | 真实浏览器证据 | 结论与覆盖边界 |
|---|---|---|---|
| 1. 领 10、完 4、退 2；草稿不动账、原仓库存 +2、净领 8、剩余可完工 4 | `tenIssuedFourCompletedTwoReturnedLeavesFourCompletableAndExactTrace` PASS；既有退料正常正逆与 trace 用例 PASS。 | 真实断言 1—4、6—10、12。已读取同 run 完整观察：保存后任务净领10/完工4、原料90/成品4；审核后净领8、原料92/成品4；最终反审恢复净领10/原料90。候选实际完整响应为任务10/已领套数8/已完工4/可完工4，remainingProductQty仍6。 | PASS；A200、A216及生产多型号等受影响入口本轮新跑。 |
| 2. 冻结需求按 4 位向上保留；UUID来源与任务双额度、不合并重复物料 | `sixIsExactReturnBoundaryAndDraftCompletionDoesNotReserveIt`、`multipleIssueSourcesShareOneTaskQuotaWithoutAllocatingCompletionToEitherIssue`、`differentMaterialRatiosAndRepeatedProductSparseLinesRemainSeparate`、`fractionalRetentionRoundsUpAndDefaultCompletionRoundsDown`、`largeLegalQuantitiesKeepSqlRetentionEqualToExactCeiling`、`tinyMaterialAndFrozenLossRequirementsNeverUseTheLiveBom` 均 PASS。 | 真实断言4—9：来源可退6，输入6.0001拒绝；退2后来源未退8、任务净领8、最低保留4、任务/最终可退4。依据图明确区分成品单位与材料PCS，提示共享任务额度不能逐行相加。 | PASS；不同来源、非1:1、精度与重复物料主要由真实后端专项覆盖，不用单行页面冒称全矩阵。 |
| 3. 同一服务端口径；草稿不占量、陈旧/并发审核重读、整单拒绝、满额无余量 | `draftsAreRevalidatedAfterASeparateCompletionAudit`、`exactRatiosRejectRoundedTaskSetsAndTruncateRecurringDefaultQuantity`、`fullyCompletedTaskHasNoTheoreticalSurplus`及5个真实任务锁等待用例均 PASS；原并发双草稿、同单审核幂等测试 PASS。 | 真实断言5保留6.0001可纠正输入并收到409，业务完整行不变，仅追加1条精确失败审计；随后原表单改2成功。保存、审核、重开和完工候选都有同run响应与观察。 | PASS；5次实际 pg_blocking_pids 等待是并发依据；不把普通连续UI操作称为锁等待。 |
| 4. 退料反审恢复、再领/缺库原子拒绝；完工/红字逆向、关闭/冻结守卫 | `returnReverseRestoresNetIssueButReissueAndStockShortageAreAtomicRejections`、`completionReverseReleasesRetentionAndRedReverseRechecksItsRestoration`、`issueRedReverseCannotRestoreMoreThanFrozenRequirementAfterReissue`、`closedAndFrozenTasksRequireLifecycleRecoveryForEveryQuantityMutation`均 PASS。 | 真实断言11—12：正式关闭后候选排除、退料反审409且业务不变；正式反关闭后反审成功。退料单version 0→1→2，任务关闭/反关闭version 1→2→3；恢复流水精确指向原审核流水。 | PASS；A53/A64红字、A116b来源链、A167多型号等本轮新跑。 |
| 5. 来源UUID/行号/物料/仓/价格、tenant/权限/日志/精确库存、原有互斥与缺失来源拒绝 | `historicalNullBomReferenceWorksButMissingOrMismatchedSnapshotIsNeverInvented`、`voidHistoricalReturnKeepsSnapshotAfterSourceLineReplacement`、`identicalTenantNumbersDoNotExposeOrConsumeForeignSourceUuids`、旧退料伪造/重复/非法数量、来源保护/报废互斥/红字来源、tenant/能力/控制器锁及trace测试均 PASS。 | 真实断言2、6、8、11—12绑定原issue UUID/lineNo/原仓/价格，9只读字段不入payload，4条正式库存trace为EXACT，2条拒绝审计精确绑定身份/账套/路径/时间/原因；A200本轮24条断言含匿名拒绝及财务角色403。 | PASS；A147 trace、A151/A152 scrap、A200 return为本轮新跑；原父FAIL中的子PASS承接不改写父结论。 |
| 6. 实际页面可理解的依据、选择/保存/重开/审核、超退拒绝、反审恢复与关闭提示 | 前端构建exit0、6个构建源码pin匹配；后端提供已执行数量边界依据。 | targeted03 child A217-2eb5cb22fa6ee26c：12条实际断言全部通过，4张同run PNG及4份DOM哈希匹配。独立实际查看basis和closed两图；UI超退409后可改2保存、审核重开、反审恢复均为实际脚本执行。 | PASS；存在已说明的图像横向可见范围与共享绿色消息样式限制，见下。 |

五个已通过的真实任务锁等待：`completionFirstMakesWaitingReturnReReadTheCommittedCompletion`、`returnFirstMakesWaitingCompletionReReadTheCommittedNetIssue`、`redCompletionReverseFirstMakesWaitingReturnRetainRestoredCompletion`、`returnFirstMakesWaitingRedCompletionReverseRejectRestoration`、`distinctSourceIssuesActuallyWaitOnTheSharedTaskQuota`。此处依赖先前同次静态审查已确认的会话/pid/pg_blocking_pids检查及本次46条实际PASS结果；未再次运行。

## 实际执行与当前输入绑定

- 后端：`verification/a217/backend-01/result.json`，46个唯一case均PASS，FAIL/ERROR/SKIP全0，22个新用例+24个直接回归。15个源码/测试/运行入口pin重新散列全部匹配；私有原始日志SHA也匹配。
- 构建：`verification/a217/frontend-build-01/result.json`，exitCode0；6个pin当前匹配。
- 专项父：`2469f29a973f48309ecac671238d5939`，`verification/a217/targeted-03/parent-result.json`，1/1，脚本及父结果均成功。wrapper code0、publishedCurrent=true、staleLatest=false。
- 专项子：`verification/a217/2eb5cb22fa6ee26c/result.json`，12断言/4PNG，23个sourcePins当前全部匹配，脚本SHA `774318384eefd5038f0297fcf0ee5d121eb784c4821a18d5e0071c22f96f7ffb`。
- 其余生产父：`8781ee8c9db54e10aed88aa801544b7a`，`verification/a217/production-remaining-01/parent-result.json`，13/13且无跳过；wrapper code0、publishedCurrent=true、staleLatest=false。
- 两个成功父均preflight/postflight PASS、auxiliaryFixtures closed、processOwnership/executionIntegrity/dockerLeaseClosure complete、suiteLock releasePrepared/releaseCommitted true、secretScan ok；suite身份按规范保留disabled tombstone，不冒称principal已物理删除。

独立读取专项最终私有观察文件，文件SHA与子结果绑定一致；42条带完整文本的响应记录均可解析为其保存data（含浏览器不同封装层记录，非42次独立请求）。实际product-in候选的两条完整响应均为10/8/4/4及remainingProductQty6；同run DOM也包含对应表头/值。过量和关闭拒绝各1条正式失败审计，浏览器响应层重复记录不被计为额外审计。

## 图像检查与明确限制

- 已独立打开 `return-two-audited-basis.png`：可退依据弹窗无裁切；来源单SOUT000001、第1行、原仓CK-001；任务10/审核完工4；材料PCS来源领10/已退2/来源未退8/净已领8/最低保留4/任务可退4/最终可退4，层次和单位清楚。
- 已独立打开 `closed-task-return-reverse-blocked.png`：SCTL000001保持已审核，退料数量2、可退4；可读提示“来源生产任务未审核、已关闭或冻结，请先反关闭或解冻后操作”。错误沿用共享绿色form-message，颜色可能被理解为成功；这是已知共享视觉限制，本包不扩改共享组件，不掩盖409与阻断结果。
- 产品入库候选图的footer有可完工合计4，但右侧已完工/可完工列横向未同时出图；四列10/8/4/4由同run DOM、完整响应和实际断言证明，不能宣称PNG四列同屏。
- 4张PNG及各自DOM的8个哈希均匹配result.artifacts；图像都绑定本次token `2eb5cb22fa6ee26c`。

## 39项覆盖与承接核对

14个本轮实际成功script与冻结newRunRequired集合完全相等；25个承接script唯一且与本轮集合不相交；并集等于all39，无遗漏或重复。25条的当前scriptSHA、原始父rawSHA、受控归档SHA全部重新校验；逐条重读其父结果索引确认父runId、原父ok值和对应子status0/ok=true。87条直接输入pin及127个迁移输入pin重新散列无漂移。承接理由仍为同次review已确认的相关路由/直接读取/迁移输入未受本包影响，不依赖“刚跑过”。

| 脚本 | 本轮/承接 | 绑定父run |
|---|---|---|
| `scripts/a59-formal-login-regression.mjs` | 承接子 PASS；原父PASS | `b2ee530abca94183a3aa89ffca2361b3` |
| `scripts/a90-numbering-regression.mjs` | 承接子 PASS；原父FAIL保留 | `93603076d7584a5b866ea4d28415ddcd` |
| `scripts/a85-finance-posting-regression.mjs` | 承接子 PASS；原父FAIL保留 | `93603076d7584a5b866ea4d28415ddcd` |
| `scripts/a86-other-stock-in-regression.mjs` | 承接子 PASS；原父FAIL保留 | `93603076d7584a5b866ea4d28415ddcd` |
| `scripts/a87-other-stock-out-regression.mjs` | 承接子 PASS；原父FAIL保留 | `93603076d7584a5b866ea4d28415ddcd` |
| `scripts/a93-sales-out-source-selection-regression.mjs` | 承接子 PASS；原父FAIL保留 | `93603076d7584a5b866ea4d28415ddcd` |
| `scripts/a94-tax-amount-regression.mjs` | 承接子 PASS；原父FAIL保留 | `93603076d7584a5b866ea4d28415ddcd` |
| `scripts/a105-bill-lifecycle-regression.mjs` | 承接子 PASS；原父FAIL保留 | `93603076d7584a5b866ea4d28415ddcd` |
| `scripts/a108-delivery-notice-reservation-regression.mjs` | 承接子 PASS；原父FAIL保留 | `93603076d7584a5b866ea4d28415ddcd` |
| `scripts/a110-table-display-brand-regression.mjs` | 承接子 PASS；原父FAIL保留 | `93603076d7584a5b866ea4d28415ddcd` |
| `scripts/a176-uat-defects-regression.mjs` | 承接子 PASS；原父FAIL保留 | `93603076d7584a5b866ea4d28415ddcd` |
| `scripts/a179-warehouse-selector-regression.mjs` | 承接子 PASS；原父FAIL保留 | `93603076d7584a5b866ea4d28415ddcd` |
| `scripts/a180-warehouse-selector-initial-filter-regression.mjs` | 承接子 PASS；原父FAIL保留 | `93603076d7584a5b866ea4d28415ddcd` |
| `scripts/a147-inventory-source-trace-migration-regression.mjs` | 承接子 PASS；原父FAIL保留 | `93603076d7584a5b866ea4d28415ddcd` |
| `scripts/a184-a166-usability-regression.mjs` | 承接子 PASS；原父FAIL保留 | `93603076d7584a5b866ea4d28415ddcd` |
| `scripts/a186-selector-bom-regression.mjs` | 承接子 PASS；原父FAIL保留 | `93603076d7584a5b866ea4d28415ddcd` |
| `scripts/a198-database-pagination-regression.mjs` | 承接子 PASS；原父FAIL保留 | `93603076d7584a5b866ea4d28415ddcd` |
| `scripts/a151-material-scrap-migration-regression.mjs` | 承接子 PASS；原父PASS | `c20aa5f00129450bb4da8df727aaf85d` |
| `scripts/a40-production-document-pdf-regression.mjs` | 本轮 PASS | `8781ee8c9db54e10aed88aa801544b7a` |
| `scripts/a46-document-print-template-regression.mjs` | 本轮 PASS | `8781ee8c9db54e10aed88aa801544b7a` |
| `scripts/a53-production-red-source-print-regression.mjs` | 本轮 PASS | `8781ee8c9db54e10aed88aa801544b7a` |
| `scripts/a64-production-red-source-ui-regression.mjs` | 本轮 PASS | `8781ee8c9db54e10aed88aa801544b7a` |
| `scripts/a114-production-plan-snapshot-regression.mjs` | 承接子 PASS；原父FAIL保留 | `ecb62332584c40659f67e3f90ec66fab` |
| `scripts/a116-production-plan-pushdown-regression.mjs` | 承接子 PASS；原父FAIL保留 | `ecb62332584c40659f67e3f90ec66fab` |
| `scripts/a116b-production-source-chain-regression.mjs` | 本轮 PASS | `8781ee8c9db54e10aed88aa801544b7a` |
| `scripts/a118-outsourcing-chain-regression.mjs` | 承接子 PASS；原父FAIL保留 | `ecb62332584c40659f67e3f90ec66fab` |
| `scripts/a147-inventory-source-trace-regression.mjs` | 本轮 PASS | `8781ee8c9db54e10aed88aa801544b7a` |
| `scripts/a151-material-scrap-backend-regression.mjs` | 本轮 PASS | `8781ee8c9db54e10aed88aa801544b7a` |
| `scripts/a152-material-scrap-ui-regression.mjs` | 本轮 PASS | `8781ee8c9db54e10aed88aa801544b7a` |
| `scripts/a167-production-plan-multi-line-migration-regression.mjs` | 承接子 PASS；原父FAIL保留 | `ecb62332584c40659f67e3f90ec66fab` |
| `scripts/a167-production-multi-model-chain-regression.mjs` | 本轮 PASS | `8781ee8c9db54e10aed88aa801544b7a` |
| `scripts/a168-production-plan-entry-ux-regression.mjs` | 承接子 PASS；原父FAIL保留 | `ecb62332584c40659f67e3f90ec66fab` |
| `scripts/a170-multilevel-production-procurement-regression.mjs` | 承接子 PASS；原父FAIL保留 | `ecb62332584c40659f67e3f90ec66fab` |
| `scripts/a186-production-output-regression.mjs` | 本轮 PASS | `8781ee8c9db54e10aed88aa801544b7a` |
| `scripts/a188-production-line-remark-regression.mjs` | 本轮 PASS | `8781ee8c9db54e10aed88aa801544b7a` |
| `scripts/a197-kit-analysis-regression.mjs` | 承接子 PASS；原父PASS | `a97491564513477ea59c082bbbb03ace` |
| `scripts/a200-material-return-regression.mjs` | 本轮 PASS | `8781ee8c9db54e10aed88aa801544b7a` |
| `scripts/a216-selective-issue-task-quantity-regression.mjs` | 本轮 PASS | `8781ee8c9db54e10aed88aa801544b7a` |
| `scripts/a217-partial-completion-material-return-regression.mjs` | 本轮 PASS | `2469f29a973f48309ecac671238d5939` |

## 收尾与原失败留存

专项子cleanup包含20个完整行CAS表；documentLocksReleased=true（1条自有编辑锁释放）、loggedOut/drained/businessRemoved/identitiesClosed/schemaRemoved全true、errors空；controller两名注册actor均drained/closed，其他账套/共享admin未变，业务结束及最终protected checks相等，unknownWrite=false/recoveryFailed=false。这些是已执行证据，不是本次review直接执行清理。原专项01恢复由另一个只读审计者负责，本review未复审该恢复。

原专项01在 `/tmp/a217-targeted01-preserved` 保留：旧7c8脚本、child/result.json、wrapper/result.json、wrapper/run.log四项与manifest哈希一致。child `A217-0c1059249e85eda7`仍ok=false，父 `d3183f5b41324780afd1a69ced0c95ad` wrapper code1且publishedCurrent=false。该FAIL没有变成PASS。离线夹具mock首次FAIL `verification/a217/owned-fixture-contract-01-failure.json`也仍ok=false/exitCode1。专项02完整wrapper保留在 `/var/folders/97/7tqts6sx2hl16hrmyjjzmy6m0000gn/T/a217-targeted-02-gate-HglCEb/`。已读result与完整151字节run.log：result为ok=false/code1/observedRunId=null/publishedCurrent=false；日志明确 `Regression preflight rejected before suite-lock ownership: stale regression recovery did not close: tracked execution roster changed during regression`。因此是取得suite锁前的恢复/源码基线拒绝，未形成业务子run，不能计为业务执行PASS或业务回归失败。intent绑定7743脚本。result SHA `5e43e4c4f20b37ab03342586d31876fef66afa6f4245010307d8ee6010037a87`；run.log SHA `0e2adcaff58049889b499b5f388a499be126823ed579894c6b5e2427b64e0549`。

## 审查时索引注意事项

`verification/a217/coverage-plan.json`仍保留执行前A217脚本7c8 pin，原计划保持历史属性；targeted03真实结果绑定当前7743，13个其他新跑脚本pin无漂移。root已确认最终归档coverage.json会单独记录7743实际执行输入、窄修原因及两次失败链接；旧coverage-plan保留7c8历史输入。该归档动作尚由root完成，本报告不提前宣称归档已落盘。这是证据索引收口，不是重新跑业务的理由。当前独立业务与覆盖结论为PASS；发布、文档归档、最终索引和本地commit/干净确认仍由root完成。

## 关键证据SHA256

| 文件 | SHA256 |
|---|---|
| `docs/12-当前批次验收清单.md` | `dd770369eef3dfec28a677b2029b802a3097114b96b2f1733e7e38339db728f4` |
| `verification/a217/backend-01/result.json` | `a4678e186ed2c094392a11b469bcf0217e5a5f5dbac0e5ab418eb9fa2ea98554` |
| `verification/a217/frontend-build-01/result.json` | `b0beb3679ae1243ea77da70e602d30b4028d922d6b05a59fe23a76025896b12c` |
| `verification/a217/targeted-03/parent-result.json` | `a25718f87542bc49614c4e73fc6b710274e531f06553ee25caf7862799f92ce0` |
| `verification/a217/2eb5cb22fa6ee26c/result.json` | `a375cbce063b4fe6cbb79434dd8da1ebd52e455c15eff78203b474ffb1fb2469` |
| `verification/a217/production-remaining-01/parent-result.json` | `ce87fd15e1707e1aea74ea970628821508cb57e915f36972e92f4458161a6a33` |
| `verification/a217/coverage-plan.json` | `9ddda9afa2ce8296cf9856bf24bee9a9c70ec6466d71b0e8160b5acd4c94ba9b` |
