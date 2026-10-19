# 失败报告契约：最小补点（仅源码审计，不是执行许可）

当前优先 A136 备份恢复失败定位。r4 的7/9用例、6/7条款与完整认证动作来自 root 的公开有限结论；active/pending/uncertain 均0，本次没有证据命中下述潜在接收缺陷。不改 P6/Wr5/1286 冻结输入，不读私有报告或 journal，不重跑。

## 五项定位

| 项目 | 实际源码位置 | 结论与最小下一版 delta |
|---|---|---|
| A136 | `next-a136-execution-r5/launch.py:240`；`bootstrap.mjs:67,76` | FAILED 也被 passCounts 的 activeActions/pendingActions/uncertainActions=0 约束；潜在缺陷，本次未命中。finite 又只看 raw.error.code，漏掉 body.failure、closeFailures、abort。下一版只分离 FAILED 观测范围，并投影这3处已有有限信息。 |
| A142 | `next-a142-execution-r5/launch.py:219-221`；`bootstrap.mjs:89,105` | actorsRemaining/cleanupPhaseErrors 已特判，但 recoveryErrors/pendingRequests/pendingBrowserWrites/proxyClients 仍受 PASS0；本次 recoveryErrors=1 确定拒收。leaf:216-217、254-258 把无 code 的动态首因变为 controlled；主 failure 与 cleanup 虽分开保存，但 stage 丢失。下一版补 FAILED 范围与最近捕获点的固定 stage/code；bootstrap catch 不再覆盖已知 leaf 首因。 |
| A105 | `next-a105-fresh/launch.py:101-106`；`stage/scripts/a105-initializer.mjs:68-84`；leaf:482-498 | 没有同型 PASS0 接收限制；bodyFailure/cleanupFailure/body.failure/businessRestore 已分开。缺的是主业务固定 stage 与 cleanup 各操作的安全 code；不要另包一层。`a105-native-driver.mjs:150-157` 已逐项独立关闭，但 catch 只留下失败操作名。 |
| A119 | `next-a119-ui-minimal-r3/two-arm-candidate.mjs:25,158,182,195-202`；W/bootstrap:45-52 | FAILED reason counts 可保留；四类拒绝全0仍是有效对照要求，不能宽放。WeakMap 外的浏览器错误被归一为 REFUSED；safeClose 的 ??= 保留先因，却只留一个 code。补固定 currentStage、源内 Timeout/Assertion 分类、独立 cleanupErrors。历史11理由不能追溯补写。 |
| A220 | `next-a220-inspection-execution/launch.py:218-229`；`bootstrap.mjs:34,54`；fresh compact leaf:56-58,70,928-950 | 资源/登录/矩阵失败观测范围与 PASS 等式总体已分开，无同型 actorsRemaining=0 限制。leaf 首 phase 和 failure ||= 已保先因，但 code 全归一；bootstrap忽略 leaf.failure，只看顶层 error。core run-document-native:9 已用 error??= 防 cleanup 覆盖，但丢 cleanup 次因。只补投影与独立错误数组。compact-fresh 尚非执行包装，不能冒称已接通。 |

所有定位的精确 source pins 见 SOURCE-PINS.json。这里只说明当前消费链，不认定所有潜在缺陷实际命中。

## A136 现在最短的首因定位边界

`a136-current-batch.mjs:112` 的原备份用例顺序为：创建备份HTTP200及返回键 → 唯一BACKUP审计/actor → restoreHTTP200 → 唯一RESTORE审计/actor及原BACKUP日志保留 → missing restore404 → 失败审计及两原日志保留。原断言全部保留。

`a136-native-adapter.mjs:62` 在 restoreHTTP200 后、返回用例前，还执行原 `ownedBackupRestorePostimageSql`、核准确 requestReceipt，并且只在后像验证成功后 save `A136-owned-restore-postimage`。因此7用例完成不能区分失败在 HTTP、metadata后像或后续审计断言。

原 `report.failure` 在 current-batch:121 仅有 phaseId/code，closeFailures/abort 分开；Wr5没有输出它们。assembled-entry:61-65 的 finally 中直接 await backend/proxy 关闭也可能抛出后因，使返回 body 无法赋给调用者；这是源风险，不能当成本次已证原因。现源没有持久化完整 body 的约定，不能声称存在可读 raw report。

agent1正在收敛当前已存在 journal 的固定 kind/readset，本审计不重复读取。最小批准后的历史投影只需：备份相关 BUSINESS 请求的源固定类型 BACKUP_CREATE/OWNED_RESTORE/MISSING_RESTORE、序号、status/bodyFinished/完成与未知布尔；`A136-owned-restore-postimage` 是否出现；phase abort/关闭已知状态。原nonce/ID/backupName/schema/SQL/行/错误正文均不输出。没有的字段保留 null；缺失 kind 不能单独证明具体断言失败。

下一版准确报告的最短补点：case执行前设置固定 caseId；备份上述 await/校验前设置固定 stage；current-batch catch 先冻结安全 firstFailure，再独立保存 close/abort errors；native-adapter:62 将 POSTIMAGE 验证作为固定 stage；Wr5直接投影这些字段。无需新 driver 或外部包装。

## 一份小契约，放在现有结果中

`firstFailure = { phase, stage, sourceCode, sqlState } | null`；`restorationErrors[]`；`cleanupErrors[]`。phase/stage/sourceCode 必须由本轮冻结源枚举提供，未知为固定 UNCLASSIFIED/null；数组按现有源操作列表有界，溢出仅记 overflow=true/计数未知。首次失败一旦赋值，后因只能追加到所属数组，不能覆盖。outer 再有接收错误时独立记固定 receiverFailure(fieldEnum,predicateEnum)，保留已核 public resultPin，不能反过来改 child 首因。

PASS 的 passTrue/passFalse/passCounts、完整矩阵/截图/恢复/鉴权/CAS/资源条件逐字保持。FAILED 的“可接收报告”与“通过业务”分开：资源剩余数按原资源预算，cleanup phase 按原13阶段；聚合错误/待决数按原 producer 有限表达范围，不再从 PASS0推导上界。未知/超范围保留 null+固定 overflow/violation 标记并判 FAILED，不替换成0、不授权更多动作。实施前须逐字段冻结失败范围，不能用任意大值掩盖违约。

SQLSTATE 只从明确 PG 来源的结构化字段，或固定 psql `VERBOSITY=sqlstate` 渠道内部有界提取 `/^[0-9A-Z]{5}$/`；现有 alias_minimal.py:20-21 已示范该通道。shell exit3、ERR_ASSERTION 不是 SQLSTATE；禁止在任意 raw message 里抓5字符。只输出 code/null，不输出 SQL/detail/值。记录 SQLSTATE 不解除 unknownWrite、CAS 或恢复资格。

## 先一条稳定闭环，不堆包装

现有 driver 可直接补上述捕获点，无证据表明必须无限加 wrapper，也不建议现在重写原20。

若 root 另签生命周期 canary，复用原正常身份与夹具，在现有 run 内选一条原草稿业务，保持原字段/条件；它只验收依赖闭环，不替代原20。等价断言映射：正常UI和public session→原 loginFixtures/绑定helper；真实窄草稿及来源复制/CAS→原 verifyDraftCasNarrowCopy:1059起（如选此整组则保留该函数全部原断言）；API业务恢复→原 recoverFailureSafeState:2218起；正常logout/body/sessionfalse/handles0→原 logoutSessions 与 cleanup:2467-2470；fence drain→2476；原五表raw/库存/编号与schema恢复→原 cleanupSchema/full-row helpers；身份CAS→cleanupIdentities:2504；原 exact native 2C2V1N+backend/inputs→document-native-driver.cleanup:57。

顺序不能暗改：原 API 恢复依赖有效会话，必须在最终 logout 前完成。若要求 logout 后再跑 API 恢复，就必须另预算一次正常UI重新登录，不能复用已关闭 handle、API密码登录或借 seed 身份。最终logout之后可做原不依赖会话的全行CAS/身份/精确native删除，任何失败保留现场；这不是放宽闭环。

历史不可追回：A142 controlledError 已抹掉动态首因，当前只能证明最后已知主成功 REPLAY_TABLES_READY、low-role-created 已持久化且未见 actor-registered；11记录不能全算main。A136未持久化/未投影的精确断言正文、A119旧11拒绝类别、A220被统一code抹掉的原异常、A105未持久化最终aggregate-after/cut，均不能靠新源码补成历史事实。后续只能在独立批准的最小既存证据投影边界内收敛，不盲读更多 journal 或重跑整包。

本次仅源审/计划，actual、DB、browser、native、private读取、测试和冻结源修改均0。方案不是任何执行/恢复/清理授权。
