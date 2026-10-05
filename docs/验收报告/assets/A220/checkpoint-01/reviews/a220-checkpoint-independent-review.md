# A220 未验收检查点独立只读审查

结论：可以保存为 **A220 未验收检查点**，本次内容与证据一致性审查未发现 P1/P2。不能据此认定权限包验收完成、增加原 18 包完成数、抵扣必要区域或最终 full。归档全部字节 SHA、敏感内容及文档治理仍由 root 按原分工完成；本报告不预写这些结果。

审查对象为 `docs/验收报告/验收报告-A220-岗位权限与页面验收检查点-20261006.md`、`docs/验收报告/assets/A220/checkpoint-01/evidence-index.json` 和其中直接支持报告的安全 JSON/诊断副本；同时核对当前 docs/09、docs/12 的活动包、预算与范围。仅只读文件并写此 `/tmp` 报告；未运行测试、门禁、服务、DB、API、Docker、浏览器或仓库变更，也未重审整个实现。

## 状态与索引

- 报告标题、首段和第 48–55 行明确“未验收”、0/10 提交准备第 1 次检查点、full 0/1、整体 12/18；A210 仍待验收，A220 完整验收后才可成为第 13 包，与当前合同一致。
- 索引为 `accepted=false`、`roleGroupsPassed=0`、`roleGroupsRequired=28`、`mainFullRunsUsed=0`。136 条条目路径互不重复且归档文件均存在，未发现报告引用的直接证据缺件。本审查没有代做 136 件全量 SHA 或敏感扫描。
- 报告第 21–33 行分层陈述各门禁，未将不同层计数相加。已核实后端 11 类总计 131、报表 24、迁移 6、注册合同 1、Vue 138/16/27/224、自有夹具离线 145、A124 warnings 20、凭据 172 入口及 229+48 对抗场景、构建 06 的成功与输入不变记录。180 是该注册合同的独立路由期望数量，不是 180 次 HTTP 实测；报告明确了此边界。
- HTTP 19 来源为首轮 19 中 5 PASS 与两失败方法补验 14 PASS；原首轮 14 FAIL 保留。壳层 136 来源为首轮 133 PASS 与 3 项补验 PASS；`fullSuitePassed=false`、原 3 FAIL 保留。报告没有把两者伪称为一次完整新跑。

## 两轮真实页面与恢复

第一轮父 `cdca9249e5b04064947e51da7d6e078f`、子 `be7bc02f47d9c24a`：归档原结果 `ok=false`、`matrix=[]`、3 个断言、2 张图、`unknownWrite=true`、`ownedRolesRemoved=false`，与报告第 39 行保持一致。原失败结果没有被恢复结果覆盖。恢复摘要仍 `originalStatus=FAIL`、`parentSummaryPublished=false`。

单独 business rollback/commit、identity closure、final rollback/commit 与 release 六份回执均绑定该父 run，摘要声明的六份 SHA 与索引声明一致。business commit 行 ID 合计 20 且 `allRowsDeleted/externalUnchanged=true`；identity closure 为 3 actor，最终 users/roles/grants/scopes 残留均 0；final commit 为 6 role、1 grant、92 table，`allRemoved/externalUnchanged=true`；两个 rollback 均恢复原值并保持外部不变。release 为 `residueFree=true`、`signedLedgerRemoved=true`、`canonicalLockRelocated=true`，同时保留 `originalRunStatus=FAIL`、私有恢复目录留存及不发布父 summary。摘要 105 public、8 容器和原其他 tenant 数量 0 的边界已在报告说明，未声称在另一原有业务 tenant 上完成验收。

第二轮父 `a6992ab4179d43f9a993ce568a4f627d`、子 `be6b8acdd42396fc`：父为 total 1/bad 1/skipped 0；子 `matrix=[]`、3 断言、3 图、332.156 秒。真实列表下载有 CSV artifact，整单 CSV finding 明确 HTTP 200、下载 0，子主失败为 popup URL 等待超时；报告第 41 行准确保留这两个事实，没有将 HTTP 200 当成下载或打印成功。PDF 前置步骤的来源为已归档打印诊断所记录的 root 现场观察和原断言顺序；它不是本次另一次 PDF 运行，也不是本代理此次视觉复验。报告使用“与限制一致”而非唯一根因或打印通过，边界恰当。

第二轮子 `unknownWrite=false`、`recoveryFailed=false`、`clientsClosed=true`、`ownedRolesRemoved=true`，cleanup 的 business/identity/schema 均 true、errors 空。父 auxiliary fixtures、process ownership、Docker lease、execution integrity、suite identity runtime closure、secret scan、postflight、lock release 八项均通过；lease 为 301 intent/completed、0 pending，子失败仍保留。父 suite identity 按既有合同保留 disabled reusable tombstone（`principalDeleted=false`、`retainedDisabled=true`、`runtimeAccessCleaned=true`），不是活动身份残留；报告所述“全部清理”明确限定第二轮 child，不等于所有父主体都物理删除。第一轮已搬离的私有恢复目录也属于刻意保留的取证，不应称为未恢复业务残留。

原状态证据是约定的行摘要、角色/目录及资源身份范围；归档 child limits 明确不证明 PostgreSQL sequence counter 全部复原。当前报告没有作该扩大主张。

## 守卫合同与未执行义务

guard 01/02 completion 分别 exit 1、12.793/12.756 秒，原 FAIL 和独立事后无匹配进程、新临时目录、canonical lock 的摘要均保留；这些摘要没有伪造原失败时的成功 ledger 回执。02 stderr 的 11945 ms reparent-exit-start 和 12002 ms timeout 与报告一致。

guard 03 绑定合同 `5459acd0…`、guard `9778b8f4…`，exit 0、13.559 秒、14 输入不变、stderr 空；stdout 为 55 headed 策略 VM 场景和原真实 headless/FD/signed ledger 合同成功。已承接前次独立窄审：30 秒改动逆补丁精确还原 02 来源，未改原断言/cleanup；这不是实际 headed/PDF 验收，也不动态覆盖新增 invocationPolicy/guardedSpawn 的完整 headed 接线。报告第 32、35 行明确此限制。

`area-acceptance-plan.json` 为计划态，必要唯一脚本 97（96 旧 + 1 新），剩余差集 75，最终 full 172；历史 A219 whole-script PASS 对 A220 抵扣为 0，最终 full 仍须跑完整 172。两次 A220 岗位均无完整脚本 PASS，不能抵扣必要 97；报告第 48–49 行没有把直接守卫合同算成区域或 full，也没有免除 A210/R17、A219-OUT-01/02、A223/A58 等后续责任。

## 耗时与预算

从两份 Goal 原始回执重算：78,149,391 − 71,204,758 = **6,944,633 tokens**；218,208 − 202,225 = **15,983 秒**，两个采样 timestamp 差也为 15,983 秒。末次时间为 2026-10-06 04:26:34 +08:00；正式激活 00:04:29 到该时为 **4 小时 22 分 5 秒**。报告第 53 行两种口径正确，并说明起点采样早于激活。无上限的 tokens/墙钟/累计代理和有限提交/full 策略与当前 docs/12 一致。

本审查支持按上述状态保存未验收检查点并转入独立 CSV 依赖处理；不代表 A220/F095 或总体交付完成。后续以独立依赖验收、恢复岗位矩阵、必要 97 与唯一 full、最终 review/归档/本地提交为完成条件。
