# A220-R12 selected04 实际结果与闭合独立终审

A220_R12_SELECTED_04_ACTUAL_CLOSURE_ACCEPTED

结论：本次唯一A112 selected实际结果及闭合接受，0个阻断。父run `051e3177e8e54e6a99a220d39bad86bb`，child `6c5bb1d6-d1c1-4762-ba09-df7c51083608`，实际206.108173秒、exit0、1/1 PASS。父十项和child十三项全部成立，真实actor/105 protected后验已返回，本次safeToContinue=true有完整本run证据支持。

本代理仅只读公开回执/当前源/冻结包装器/Git、文件哈希及PNG文件头与时间；未运行门禁、DB/API、进程/Docker、浏览器或private读取，未修改任何repo/verification。九图视觉内容由root独立查看，本报告只负责新run图像身份/哈希及结果范围，不冒充视觉复审。

## 精确冻结与实际证据

实读当前HEAD `5e6360dcd081dea9e6c6fdf1e8de4d03dd0b9a61`，git status --porcelain=v1 -z --untracked-files=all为空。以下均在verification/a220-r12/selected-04/。

| 文件 | SHA-256 |
| --- | --- |
| frozen-plan.json | `b0d8d52ac8256b09b45e8ac82b79ca6e4c5cfcf0e0b540898fee2ebae183a738` |
| frozen-readiness.json | `8133daf49f943fd7337501ef95cecab8b406e79a05c2f2662105a1e51ccc5af0` |
| frozen-task.md | `a004cb310c00f0b3383619f926dcc3a2cdeb8722abdf3a94fb9be9dd734457b5` |
| intent.json | `0f73394880b10a31ca78f258b004020a39018117e56d5413c4b627466273968b` |
| process.json | `95808a9191601683814c5a740460b3da558ca8e0a2cc792d8fce5d54edca5def` |
| process-identity.json | `dc39f798b7a6e4b268a5656286f6426b8a54544a20ff633b3cd1b3f10ecd6835` |
| terminal.json | `73bd3cfc3020ef78149dd85b916dc71ce42798884cf6142c7ebd58a0f7940978` |
| runner-completion.json | `2ad54258c4020568a767e55863fe1182763e2de9ec97e009f62421805759e31a` |
| parent-result.json | `5c580a4ed0600aff33df0ab9e39cdfabf0576b8c3663ecf58bef4d810dd5fb33` |
| child-result.json | `c09cc57dc6feff72db2d0e989748a2e10a98f26d0d58d14654903a46f7088471` |
| closure-review.json | `00c7fd9f22a82e731d24de42866620c2f8baa088f5547e68967341d23e3d9275` |
| runtime-before-safe.json | `d83d3bfbd92b82b7cc176a35e89e7fb3ac4ba9af3473266a54cee5da23c906dc` |
| runtime-after-safe.json | `d1121f1cb4286a8d85a0f5d743d9c55ed7723c487a7a947e79a38d1bed5f9527` |
| executed-wrapper.py | `c4eb71ca75a1bfc0d11d92ddeb93d18b7502e702de3fd21727ee8fa6230302cc` |

冻结close04实际SHA `d3352453331d8816db52bc21e1e478c4748e7a02e9546a08f6c37488bfc75a7b`匹配readiness/plan；executed-wrapper逐字匹配intent/plan的run wrapper。task SHA与plan.currentTaskSha256一致；readiness精确pin当前plan及独立具体计划review `025618284ad8f909d06ea196bc6ea75b31c9d550c2c71e3aae521311e9133574`。13个evidencePins和这一review实际文件逐一核SHA全部匹配。

## 父子唯一绑定、终态与范围

命令明确为node scripts/run-regression-tier.mjs full --only scripts/a112-table-core-scroll-regression.mjs，无continue-on-failure；正式结果scriptSelection.mode=selected、requestedScripts/scripts均唯一A112、expectedTotal=total=1、badCount/scriptBadCount/skipped=0、唯一entry status0/ok=true。虽然tier字段为full，本次resultTier是full-only-a112-table-core-scroll-regression，不能计第三次标准full；manifest原full172保持。

intent.latestBefore为selected03父be7414a104ce4843bf44ca7e58748488/SHA810cd7a1766d7737db6b8f4d87605077409601dafd81011fecbf4a63b70855ed；completion.latestAfter为本次051e3177且SHA等于保存parent和当前正式单项latest，32572bytes，已排除旧结果。原child路径verification/a112-6c5bb1d6-d1c1-4762-ba09-df7c51083608-result.json与保存child SHA完全相等。

entry.stdoutTail是完整唯一JSON：child UUIDv4、resultPath、runnerIdentity、quoteFixture/quoteCleanup和有序九图均与独立child逐字段相等。runnerRunId真实null保持，没有事后伪造被auth消费的父环境字段。entry invocation与parent dockerLeaseClosure对应项完全一致，精确父run/入口、available=true/sealed=true/partial=false，证据SHA `9c485396f2a6332058a66483d7185654fe21d23cf10452e6d9263ffb6c69b86d`；149 Docker intent/active/completed、pending0/aborted0，1个spawn已生成/pending0。这里只读取公开封存摘要，未读取原私有invocation。

UTC时间链严格嵌套：intent19:27:12.433869→父19:27:14.304→entry19:28:09.516→child19:28:11.427—19:30:12.886→entry结束19:30:16.199→父结束19:30:37.416→原terminal19:30:38.542220。entry耗时126683ms，wrapper全程206.108173秒，不能混用。process/terminal/completion均绑定parentPID78920，原exit0和结束时间/耗时一致，processMetadataComplete=true；close核原PID不存在后才发布parentPIDAbsent=true。原terminal先于latest/diagnostic/source assessment保存。

completion记录1个diagnostic事件；已审且冻结wrapper把事件绑定同run/script/diagnosticOnly，close核一entry/一事件对应。接受来自正式父终态和child，未以pending-closure诊断代替正式结果。

## 本次真实child闭合

- 原operationClosure与新增finalOperationState均精确pending0/rejected0；24个浏览器请求全部settled200、无failed，unknown=false、unresolvedIntents0/unresolvedLocks0、acquiredLocks2。
- 两个非GET请求只有POST /api/document-locks/salesOrder/XSDD000892/acquire及deliveryNotice/FHTZD000428/acquire，均与该child回传单号绑定；requestFence严格CLOSED/activeCount0。27个CREATE完整登记（1报价、25订单、1通知），26个AUDIT完成。
- 本次真实COMMIT回执精确58=56业务＋2自有锁，originalExpiredLocksRestored37、reservationReleased8、protectedTables105。fixture.cleaned=true、ownedGraphAbsent/originalRowsProtected/numberingPreserved/actorLogsPreserved=true。初始原锁count37/SHA4c760d438e4a51075b4216477014b30116e97ec9843b9c6b66a268cf29e80b08，本次恢复并后验；不是PG模型9行/1原锁替代真实业务。
- actorCleanup为run-unique-admin：cleaned/runtimeAccessCleaned/closed/principalDeleted=true，retainedDisabled/reusableTombstone=false，forcedRedisSessionCount1、operationLogSchemaCount1、errorCount0、diagnostics空。确实走了已审显式自有Redis释放，未吞掉错误或把父tombstone当成此actor。
- 随后originalStateClosure.ok=true、protectedTables105、actorLogResidue0/businessGraphResidue0。本次主实现先业务COMMIT→单次actor cleanup→strictclosed→verifyAfterActorCleanup，后者按完整protected/context、补偿后余额/号码、图零/actor日志零核验；本次已有这一实际返回，区别于selected03缺失后验。child无error/cleanupError/actorCleanupFailure。

105是该child自身既定baseline内的非自有原行保护和完整after检查，号码允许已知单调前进、余额version/time按已知8预留补偿前进；不是声称整个数据库从任务前到父尾部每个字段都未变化。父共享平台身份在child之后的规定清理由父十项另证。

原UI断言保持且本次已走完：自有报价与订单精确单行列表，稀疏填充、25行可确定溢出、独立列宽150→194且相邻客户列200保持、标签单号/产品保留、新行空值、列表/分录过滤布局和库存列滚动等实际metrics在child中。这里接受原断言的本次结果，不额外扩业务范围或把九图计作九项新suite。

## 父十项、安全资源与来源

正式父preflight/postflight、auxiliaryFixtures.closed、processOwnership.complete、dockerLeaseClosure.complete、executionIntegrity.complete、suiteLock.releasePrepared+releaseCommitted、suiteIdentity闭合、secretScan及per-entry sharedStateInvariant全部通过。strictClean=true，terminationSignal=null，setup.ok=true。suiteIdentity保留disabled reusable tombstone是父既定结果（principalDeleted=false），与child独立actor物理删除分开记录。secretScan公开回执ok/residueFree=true、10 changed files、错误/暴露/残留列表空；本代理未重做敏感扫描。

runtime-before/after分别在UTC19:27:12.352097与19:30:39.327428，均原8容器11卷保持、注册监听/指纹保持、四HTTP200；runtimeTransition SHA35ab713e1fc1f44d92487599f79d4ac944837c9abd90951f406361c5e241afca一致。固定运行身份仍backend4725/8080、frontend5030/5173，精确cwd/startedAt由冻结wrapper逐项执行核验；fingerprint1123fefb5b7d54a5c0fbd684b9aec349f4309479926cd98333f9e7d850504505。

sourcePins共1048项；原具体plan独立审查已逐项验证，实际launcher前后verify和close逐项来源断言均成功，completion.inputPinsUnchanged/closure.sourcePinsUnchanged=true。当前HEAD/clean再次只读成立，本代理另核main/offline/helper/PG/runner/manifest/docs12七个直接来源及14件review/evidence，而未机械重做完整扫描。canonicalLockAbsent=true由completion与真实close分别确认，没有重新清锁。

main `0abe7572abb40f3c5dbdcb2a4c87901e11f4e784167bc62fb6f7b223d67db6ff`、offline `eedda29dd034594c439afbd83c2a1714c8bc0e753e667e69e49b9e46810bff06`匹配已审两文件。78结果SHAf477c3690dce8b3bb5f2fd642c2d8a67e97e37b2d06370f235a22a4b647f2573及实现review00e7a0856d6d008d33247edf7b7baa9aede82fe2b26c99a356ac2726ea28123e在本plan精确承接；78JSON仅内嵌helper SHA的原限制仍在，不补造字段。helper46718032cd8b0fb2cc5f34753112fc91b09452f48c5901ff61795e25c5ded37a、PG67afde93bf69386f51a9316e49f4ea13445623ba9e5aa2fd2cb0c39dbd1bd9b8未变，已审真实PG13适用。

## 九张本次图像绑定

九图路径有序且唯一，全部含本次batch20261006192811和child UUID；实际PNG头、1366×710尺寸、字节数和下列SHA与close清单一致。文件mtime均在child执行区间内（UTC19:29:38.578—19:29:44.998）。无旧固定图混入。本表短名省略共同batch/UUID，完整路径保留在child及closure原件。

| 序号 | 图像短名 | SHA-256 |
| --- | --- | --- |
| 1 | a112-quote-tab-own-fixture-isolation | `f0a4a50d5541df0415ea6c23f72837a5349df67f5a3bddb1350fcf74d9353c65` |
| 2 | a112-a112b-header-sparse-fill | `d99313e22b4d7521dde909ad58f47e2b280de4f9706896e946cab6ba6767d3d6` |
| 3 | a112-a112b-header-deterministic-row-scroll | `0b8ff66ee35d33e91eb4e039cf3945c1b61c562de96d3a6c5fd44c6d3a245678` |
| 4 | a112-a112b-header-independent-column-resize | `ca18220cda32345d3035e2cb5faf1491c87e28703d4b5d58219c5cd505e987f1` |
| 5 | a112-a112b-tab-state-preserved | `75f697cfb277cc73fc428e3974b81e133bacc7e9b3fd2f248ae4d80890a0c443` |
| 6 | a112-a112b-new-line-blank | `d46ed9e98584b66c7cd89adfc439a33072c64027c3956f0fd697000b4172ef10` |
| 7 | a112-list-filter-alignment-no-seq | `d616032bcc98c6216b3534037824276481ef9b0493d87b664784e534e70964c6` |
| 8 | a112-entry-stock-columns-horizontal-scroll | `b7b5e52f0704593d4d9e354574b817c9adf96bc7078d12e4f41f085d3c91a158` |
| 9 | a112-entry-filter-alignment-seq-kept | `6bd7171ed805872d06dab46f8ec88dd57c389e4d0e93f1e8d36de1b2ccb9340f` |

## 历史与预算边界

selected03 closure SHA仍ed63567f6ed2d51dd73c7a3964e60aa998a2e9f420970b0379c8f330a28ff252，allPassed=false/safeToContinue=false原样保持；其102表新鲜观察和缺失child final105不被本次成功追溯升级。selected01/02及事故恢复、最初PG失败、原两次标准full FAIL均按既有历史保留，本次没有重放旧业务COMMIT或修改旧结果。

只接受selected04这一次真实A112闭合。R12当前实际6/10，最终保存拟第7/10，full0/0；主A2209/10、标准full2/2及原18包12/18不变。无第三full授权，不宣称主A220或全部18包验收。root完成九图视觉审查及最终报告/归档后可据本次结果保存R12真实终态；本报告不预先把计划的提交当已完成。
