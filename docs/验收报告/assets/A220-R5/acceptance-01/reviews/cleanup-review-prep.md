# A220-R5 自动清理与父收束独立核对准备

状态：**准备完成，终态待核，不能判 PASS**。本次只读取源码和一个固定私有检查点；没有运行 helper、查询数据库、操作进程/浏览器，未改 tracked 文件，没有轮询结果。父 runId `94eab217f400470789e798854f061741`、子运行关联 `4c91ece72979ab5e`；启动进程元数据为 parent PID 17945。此处运行关联不是认证凭据。

冻结源码 `scripts/a220-document-role-regression.mjs` SHA256：`e4115ee4b419bf8e44cdd7d0ea8f0008a955098dfd3eb3915bc698a54828243b`。结果必须绑定此源码和本次父/子运行，不能使用其他 run 的 latest。

## 本次已见安全投影

一次目录检查时，子专属 result.json 尚未发布；父 browser-01 只有 intent.json 与 process.json。因此没有以中间 result.ok 或文件数量评价成功。随后只读选取本轮已形成的固定 `0842-business-removed.json`，没有跟随之后变化：

- stage=business-removed；unknown=false、recoveryFailed=false、clientsClosed=true，尚无 privateFailure。
- 业务删除有 21 对 exact-business-delete INTENT/RECEIPT，逐对 table/ids 与原整行 ID 完全对应；同表 ID 无重复，总 172 行，分布于 19 张有行的表。
- 每份成功删除回执的实际 observed 都含完整 22 表；最后一份 observed 与 fixture.expected 的 22 表均为空。应称“22 表全空，其中 19 表删除 172 行”，不误写成 22 表都有删除行。
- 当前固定检查点的 fixture.cleanup 已记录 loggedOut/drained/businessRemoved=true；controller registeredActors=8、drainedActors=8、closedActors=0；六角色尚未标 removed。这仅描述该检查点，不能用于推断现在身份失败或清理完成。
- API/browser receipt 和私有 journal 文件数不等于 Docker intent 数；此时不计算 1024 余量。

报告不保存账号、session、cookie、密码、原业务行、SQL、角色授权原值或认证摘要。

## 正式结果就绪后的核对表

| 项目 | 实际数据应验证 | 直接源码依据 |
|---|---|---|
| 子业务覆盖 | 同 run 的 matrix 精确四域 × 七角色=28，无重复/遗漏；businessComplete=true；97 断言、46 图和 8 整单 CSV/PDF 原要求均保留，不只看总数 | role 脚本 25–33、844–850、881 |
| 请求/客户端关闭 | unknownWrite=false、recoveryFailed=false、clientsClosed=true；退出、drain 都成功，cleanup.errors=[] | 818–829、866–883 |
| 完整业务删除 | 初始 exactRows 与每对 INTENT/RECEIPT 累积行一致；每批 1..40、精确 ID 无重复；比较 actual after 与 planned 成功后才有成功 RECEIPT；末次 22 表全空和 businessRemoved=true | 772–816，尤其 804–815 |
| 八辅助身份 | result.cleanup[0].controller 的 registeredActors/drainedActors/closedActors 都为 8，identitiesClosed=true；真实 helper closure 写入且无 diagnostics 错误；额外外层身份若存在也必须已闭合，不能仅用父补清替代子自动清理成功 | 824、873–875；owned helper 393–420、507–510 |
| 六角色 | 六个本 run 角色完整行/权限 CAS 删除回执各一；清理前 users/grants=0；每个 removed=true，ownedRolesRemoved=true；roles-restored 的原角色、权限、目录摘要相等 | 746–770、825 |
| 自有账套/schema | schemaRemoved=true、controller.removed/ok=true；helper 确认 account 和 namespace 均不存在；全初始表名单/元数据/数据及精确剩余自有 grant 校验通过；otherAccountsUnchanged/sharedAdminUnchanged=true | 826–829；owned helper 422–505 |
| 原状态 | protectedChecks 包含 business-complete、roles-restored、final；protectedBefore 的原 schema 集合/21 业务表摘要、admin/roles/permissions/catalog 最终相等；原 public 操作日志完整相等 | 98–117、770、850、876–877 |
| 22 个源码 pin | sourcePins 长度及路径精确 22，逐个重算与 result pins、运行前冻结基线相等；sourcePinsUnchanged=true；不能只看此布尔忽略 pin 来源 | 831–839、842、876–877 |
| 父终态与子关联 | parent runId 正确、total=expectedTotal=1、skipped=0、子 exit/status=0、parent ok=true、badCount=0；stdout 的子专属结果路径匹配本 run；父进程 terminal 与运行窗口证据由 root 提供 | runner 1170–1220 |
| 父八收束 | suiteIdentity.cleanup.ok/closed、auxiliaryFixtures.closed、processOwnership.complete、dockerLeaseClosure.complete、executionIntegrity.complete、secretScan.ok/residueFree、postflight.ok、suiteLock.releaseCommitted 全真；releasePrepared 也真 | runner 1078–1084、1186–1198、1212 后发布流程 |
| 实际调用额度 | 从 parent dockerLeaseClosure.invocationEvidence 中匹配本子脚本/本父 run；available 与 sealed 真，Docker intent/completed/aborted/pending 实值完整；intent≤1024，pending=0，余量=1024−intent，spawn 也无 pending。aborted/failed 如非零须解释，不能以总数低于限额掩盖失败 | child guard 194、1889；detached ledger 324–330、464–472；runner 3361–3412 |
| canonical 锁 | 最终 releaseCommitted 与 root 的 canonical 路径不存在证明同时保留；运行仍 live 时存在是正常，不读取/公开 owner 中能力值 | runner 1212 起原子 publication/release |

独立核对的原状态保护范围应如实描述：子 protectedSnapshot 覆盖原 schema 中 21 个非操作日志业务表及 public admin/roles/permissions/catalog，并另比对 public 操作日志；owned helper 与父 postflight 才进一步覆盖其他账套/系统基线。不能单凭子 protectedChecks 就写“数据库全部内容未变”。PostgreSQL 序号计数器不在本脚本的原状态相等承诺内（role 脚本 45），不得隐含保证序列回退或完全零变化。

## 待 root 通知后的最小读取

1. 专属子结果 `verification/a220/roles/4c91ece72979ab5e/result.json` 与其指向的 final-diagnostics/必要清理回执；只提取白名单计数和布尔，完整私有行不复制入报告。
2. `verification/a220-r5/browser-01` 的本 run 父结果/安全摘要；若引用 canonical latest，先确认 runId，禁止承接旧运行。
3. 父已验签的 invocationEvidence 安全计数、terminal 结果及 canonical 锁不存在证据；不用未经验证的行数或容量预估代替真实余量。
4. 仅就本轮来源 pins、自动 cleanup 和父收束完成正式结论；若有失败保持原 FAIL，父辅助补清或后续手动恢复不伪装成子自动清理 PASS。

本准备报告不关闭 R5、R4/R1 或主 A220；最终放行需 root 通知实际结果已发布后的一次完整核对。
