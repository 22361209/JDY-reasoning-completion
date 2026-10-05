# A220-R5 实际自动清理、父收尾与调用额度独立证据审查

结论：**本次标准单脚本入口及自动清理/父收尾通过；未发现 P1/P2 阻断。** 四域 28/28 组、97 断言、46 图完成；21 批精确删除 172 行，完整 22 表清空，八辅助身份、六自有角色、自有账套/schema 自动清理完成。父八项闭合全部通过，实际 Docker intent 976/1024、余量 48。此结论支持 R5 本包收口及由 root 按任务合同承接上游证据；不直接宣布 R4/R1 或主 A220 已验收，不替代主包必要区域/full。

本次仅读取当前 run 的文件、静态源码和精确 PID 状态；没有执行 helper、SQL、API、Docker、浏览器、门禁或恢复，没有修改 tracked 文件。此前准备报告中的业务清理中间状态已由以下真实终态取代；未重新审查产品实现。

## 运行与来源绑定

- 父 runId：`94eab217f400470789e798854f061741`。父结果：`verification/regression-tier-area-security-only-a220-document-role-regression-latest.json`，SHA256 `69092ce55928d56fccae3b639aed0420a844bc405c5b992e98e2ee5aebe3161b`。本次读取已先核 runId，未承接旧 latest。
- 子 run：`A220-4c91ece72979ab5e`。专属结果：`verification/a220/roles/4c91ece72979ab5e/result.json`，SHA256 `8ee957266d02f79def04b0b7f2e5394b1efc5bf1177b06ccca4bd9618cd4eed8`。父 stdout 的短结果对象精确绑定该 run、ok=true 和该专属路径。
- 子源码：`scripts/a220-document-role-regression.mjs`，SHA256 `e4115ee4b419bf8e44cdd7d0ea8f0008a955098dfd3eb3915bc698a54828243b`。22 个 sourcePins 路径唯一，逐项重算均与结果内 pin 相同，sourcePinsUnchanged=true。
- 子运行 `2026-10-05T23:25:22.419Z` 至 `23:44:31.227Z`，1148.808 秒；父 `23:24:33.715Z` 至 `23:45:10.039Z`，1236.324 秒。父记录子 status=0、durationMs=1169500，三种计时覆盖范围不同。
- 子 recovery.lastStage 的路径和文件 SHA 精确匹配本 run `0858-final-diagnostics.json`。只读该最终私有记录及其直接关联的 owned helper 记录，报告不复制原业务行、身份原值、密码、cookie、session 或认证摘要。

## 子业务与自动清理明细

| 核对项 | 本次实际证据与结果 |
|---|---|
| 四域矩阵 | 独立枚举 sales/purchase/inventory/production × R/RC/RA/RV/RD/EMPTY/ADMIN；结果集合精确相等、28 条无重复，businessComplete=true，failures=[] |
| 客户端/未知写 | clientsClosed=true、unknownWrite=false、recoveryFailed=false；最终私有 privateFailure 为空、privateFailures 长度 0；loggedOut/drained=true |
| 完整业务删除 | 21 个 exact-business-delete INTENT 与 21 个 RECEIPT 逐对 table/ids 匹配，每批 1..40；同表 ID 无重复，合计 172 行；19 张表实际有行，另外 3 表原为零，共核对完整 22 表 |
| 每批整行与实际读回 | 由全部待删整行重建删除前状态，22 表 exactRows.count/sha256 全相等；21 个 beforeSha256 均匹配逐步状态。每份 COMMIT 后 actual observed 都含 22 表且与只移除该批的 planned 完全一致；最后 22 表全空，并与 final fixture.expected 相等；UNVERIFIED=0 |
| 八辅助身份 | owned helper `014-identities` 的 closed 集合与最终本 run 八 actor 集合精确相等；errors=0、diagnostics=0。result controller registeredActors=drainedActors=closedActors=8，identitiesClosed=true。此为子自身自动成功，不依赖父补清掩盖子失败 |
| 六自有角色 | 六个 exact-owned-role-delete INTENT/RECEIPT 精确配对，角色关联及删除权限数量与各自完整 expected 匹配；六项 confirmed/removed 均真，ownedRolesRemoved=true |
| 自有 schema/账套 | helper `015-before-drop` initial.tables=92，final.current=92；全部 initial.data 与 final.current 精确相等，numberedDocuments 例外数 0。两个 expectedGrants 均为原 initial grants 完整行子集，沿原 helper 精确校验及删除，不扩大授权。`016-closed` removed/ok=true，result schemaRemoved=true |
| 完整自动 cleanup | 唯一 cleanup 项 ok=true、errors=[]；businessRemoved/identitiesClosed/schemaRemoved 全真，controller ownershipVerified/ownershipRecheckPassed/requestsDrained/otherAccountsUnchanged/sharedAdminUnchanged/ok 全真 |

删除成功回执的判断与源码 804–815 一致：先取得 COMMIT 后完整实际快照，再 compare planned，成功后才保存 RECEIPT 并推进 expected；本轮 21 份回执全部符合。helper 393–420 只有真实 actor.cleanup 返回 closed=true 才计入 closed；422–505 的初始数据/依赖/删除后不存在检查通过后才保存 closed。这里的“已清理”依据实际执行所形成的回执与源码控制流，未另向运行数据库发起查询。

## 原状态、源码与产物

- protectedChecks 包含全部 28 角色后的原状态检查，以及 business-complete、roles-restored、final。最终私有记录 protectedBefore 与 `0000-plan` 完全一致；result.ok=true 表明源码 876–877 的新鲜 protectedSnapshot 和 public 操作日志完整比对未抛错。
- 不夸大保护范围：子 protectedSnapshot 覆盖原 schema 的 21 个非日志业务表摘要、public admin/roles/permissions/catalog，另比较 public 操作日志；owned helper 再证明其他账套/共享 admin，父 postflight 承接系统基线。最终 protectedSnapshot 原值未单独另存，本审查据实际通过断言、无失败终态及固定源码确认，不能冒称又独立查过数据库。
- 父 preflight/postflight 的 rolePermissionMatrix、securitySettings、cleanWorktree 逐项相等；子 sharedStateInvariantError 为空，executionIntegrity.complete=true。**strictClean=false** 如实保留：证明本次冻结输入未漂移，不代表已提交或工作树干净。
- 46 PNG/DOM + 8 列表 CSV + 8 整单 CSV，共 62 个有文件的 artifact，实际文件及 DOM 哈希全部匹配。8 份整单 CSV 路径唯一，各 downloadCount=1，文件 SHA 等于真实响应 SHA；另有 8 个 actual-print-popup 记录，四域各 R/ADMIN 两角色齐全、blobPopup=true、bytes>0。没有把 PDF 记录当成独立 PDF 文件，也没有再次运行浏览器。
- 原结果 limits 中序号计数器不在表行相等承诺内的边界保持；未执行或宣称回退原序号。

## 父终态、额度与锁

父 ok=true，total=expectedTotal=1、badCount=scriptBadCount=skipped=0，唯一 child ok=true/status=0、terminationSignal=null。此处“单脚本通过”不等于整个 area:security 通过。

| 父收束项目 | 实际值 |
|---|---|
| suiteIdentity.cleanup | ok=true、closed=true、runtimeAccessCleaned=true；retainedDisabled/reusableTombstone=true，principalDeleted=false/cleaned=false 是原 suite 墓碑机制，不是残留失败 |
| auxiliaryFixtures | closed=true |
| processOwnership | complete=true |
| dockerLeaseClosure | complete=true |
| executionIntegrity | complete=true |
| secretScan | ok=true、residueFree=true、scannedChangedFiles=127 |
| postflight | ok=true |
| suiteLock | releasePrepared=true、releaseCommitted=true |

匹配本父 run/本子脚本的 invocationEvidence available=true、sealed=true、partial=false：

| 计数 | 实际值 |
|---|---:|
| Docker intent | 976 |
| completed | 976 |
| aborted / pending | 0 / 0 |
| psql / redis-cli | 786 / 190 |
| pg_dump / createdb / dropdb | 0 / 0 / 0 |
| 1024 guard 剩余 | **48（4.6875%）** |
| spawn intent / spawned / failed / pending | 1 / 1 / 0 / 0 |

guard 上限仍为 1024（child-process guard 194、1889），没有提高、跳过或重置；父通过原验签 ledger/封口/watchdog closure 得到安全摘要。摘要里的 docker.active=976 是本次计数分类，不能解读为仍有 976 个运行中的进程；实际 pending=0 且父 lease/process closure 完整。

canonical 路径按 runner 212 的 `path.join(tmpdir(), 'jdy-erp-regression-suite.lock')` 实际只读检查为不存在。精确 ps 查询 parent PID17945 与 child PID20168 均无记录。**25394 是 root 的 exec session ID，不是 wrapper PID**；root 已提供该 session terminal exit0。本代理不把 ps25394 当作 wrapper 退出证明，也未独立确认 wrapper PID。

## 适用性与交付边界

本轮 976 次证明当前环境/当前四域 28 组及完整自动清理能在 1024 内完成，并留下 48 次真实余量；不据此承诺未来不同日志 schema、Redis 会话基数、其他外部状态下仍有固定余量。原 R4 的 1024 FAIL、历史恢复与此前其他 FAIL 应保留，不反写历史。

报告可用于 R5 的独立证据验收。R4/R1、主 A220、A210 及最终交付的关闭由各正式合同与适用覆盖分别判断；本次不新开 full、不补造未执行项、不以文件审查替代真实剩余验收。
