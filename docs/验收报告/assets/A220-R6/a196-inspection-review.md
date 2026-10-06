# A220-R6 / A196 实际只读 inspect 独立复核

结论：**本次 A196 现场 inspect 证据与原归属链一致，没有发现阻断“据此准备一次 DROP 程序”的证据冲突。尚未复核或执行 DROP，不代表整体恢复完成。** A200 的 ownershipValidation=false 及其恢复义务另行处理；不能将顶层 safe-summary.ok=true 当作两处都可删除或可释放锁。

本次只读 inspect 源码、context 源码及已保存私有/安全投影，并在内存比较字段/哈希；没有 import 这些程序，没有 DB/Docker/Redis/API/进程操作，没有再次现场 inspect。raw marker、owner 敏感字段及 claim token 未输出。

## 证据绑定

| 文件 | 本次核对 SHA256 |
| --- | --- |
| `/tmp/a220-r6-inspect-01/safe-summary.json` | `36cfcc39e44a05163e9aad3ff1ec30098555b0aec236d9134aafce54617c89f9` |
| `/tmp/a220-r6-inspect-01/a196-private.json` | `6aa9603dfc6f67d6b692ccd289fc59505380dc2700ebeb69b3e31780942fef08` |
| `/tmp/a220-r6-inspect-01/inspection-private.json` | `202386d17e38fb1005530982f61f1587a92cecdc791f210cc92ea5aa89dbe431` |
| `/tmp/a220-r6-inspect.mjs` | `50fcccbe6e3eeef785bec593cb9dc36e7086855de8f5b76e253996fb2f3a5b62` |
| `/tmp/a220-r6-control-01/context.json` | `990c2c748ff8786a4aaec06b5d3ae3065c77a3e3a329292846b8867d202e0518` |
| `/tmp/a220-r6-context.mjs` | `8a7679495347905683c06d431d1c54421924289582f546fcfcab73084f5bf881` |

safe-summary.recordSha/scriptSha 与实际文件字节一致，inspection-private.contextSourceSha 与当前 context 源码一致。a196-private 的 before/tables/sessions/after/redis/listener 字段与总私有记录逐项相同。其 sourceSha 是原 recovery 对象 `JSON.stringify` 的摘要，不是原文件字节摘要；本次独立重算与原 `0008-final-state.json` 内容一致。原文件字节归属由 inspector:15 的固定 preservation index SHA、文件 SHA/长度与 private 元数据校验承担，未将新读回当成期望。

## 实际 A196 事实及代码路径

- run=`554e500eaa3b48348f084105176db0b7`，inspect checkedAt=`2026-10-06T01:59:50.993Z`，记录绑定 controller90606/claim epoch1；这是采集时的事实。本 agent 未另查此刻进程是否存活。
- **精确原库身份匹配**：before 与 after 完整相等；唯一库名 `jdy_a196_fresh_82bd86548147`、OID1561147、owner=jdy、raw comment 与原 marker 完整相等；maintenance OID5/postmasterStartedAt 与原私有记录完全相等。两个维护读回 activeConnections 均0。源码:21–22/:26 同时按 name OR OID查、完整深比较，不只比较名字。
- **目标连接仍同对象**：tables 的 database/OID/owner/comment/startedAt 全部对应原创建及标记后对象（:23–24）。目标 `sys_user` 和 `sys_session_account_scope` 均实际存在；sessions.active=0、scopes=0（:25）。查询没有输出 token/hash；不是把不存在表默认成空。数据采集连接在第二次维护连接读取前已退出。
- **两 namespace 当前为空**：实际 prefix 数组与原 recovery.namespaces 完整同序相等；各 keys=[]、count=0、keySetSha=SHA256('[]')。与原空基线对应。:27 只扫描两个原前缀，未执行 Redis 写入。
- **监听/生产者证据**：:28 `lsof -nP -iTCP:56164 -sTCP:LISTEN` 仅在空正常结果或 status1 且空 stdout/stderr 时接受；实际记录 listenerAbsent=true。context:31–34 记录四历史PID24006/61925/62128/32754不存在，并检查其PPID/PGID及精确 run/脚本标识无匹配；processScan matchedLiveProcesses=0。它是保存的现场观测和采集逻辑，不是本 review 重新测得，也不单独宣称穷尽任意未知进程；与原 stopped 证据、当前监听/连接/会话/namespace一起闭合本次已知生产者边界。
- **容器来源可追溯**：context:27–36 对原完整签名前缀/固定ACK进行读取，24条 Docker intent 的容器ID、startedAt、imageId、daemonId、endpointFingerprint 均与 context.ownership 对应值一致；私有 resourceBefore 对应两容器，身份与 context 同一。inspector:13 每次SQL前核容器，:44 末尾核资源不变并重新 verifyClaim。context 使用真实 helper 的当前 canonical endpoint/容器检查；不是靠容器名字领养。A196记录本身没有容器ID这一边界仍保持。
- **只读事实**：SQL wrapper:13 所有本轮SQL由 `BEGIN READ ONLY`、statement/lock timeout包围；A196只读maintenance、两表存在性与会话计数，Redis只scan，监听只read。实际 healthUncertainOriginal=true、dropAttempted=false与原FAIL一致，没有伪造 healthy 或迁移PASS。

## 接口更正（原 spec 保留）

先前 `/tmp/a220-r6-a196-inspect-spec.md` 将 `readRegressionDetachedSpawnLedger.expectedParentPid` 示例写作 frozenOwner.pid；它不适用于这里的007子ledger。实际 `context.mjs:27` 固定 **61925**，与原 owner.childPid 相符；父owner.pid为24006。该参数验证的是ledger header.parentPid，应以该原子ledger真实生产者61925为准。当前代码正确，不应改成24006；本报告更正示例适用范围，不修改历史spec。

## 一次 DROP 前仍需的最小条件

1. 新一次性 DROP 程序先固定自身 SHA、原十件输入/本次 inspect SHA与唯一目标（name/OID/owner/markerSHA/maintenance/two namespaces）；独立源码review。每次破坏动作前调用当前 verifyClaim，确认原完整owner、最新活claim/controller fingerprint、原签名租约/容器及无已知生产者保持；不把“root刚才说controller活着”代替调用结果。
2. **紧邻写前重查精确身份与连接0**，目标会话表存在性/active/scopes和两 namespace 空仍明确匹配；目标计数连接结束后再从维护库确认0连接。若出现任何变化或无法证明状态，停止，不使用旧inspect快照兜底，不终止未知连接。
3. inspector:27 没有 `need(redis.every(count===0))`，它是采集器；本次实测0/0足以支持当前review，但 **DROP程序必须独立固定两prefix并断言keys=[]、count=0**，不能只依赖 safe-summary.ok。同理 active/scopes=0、真实布尔表存在性和对象身份由具体字段判断。namespace空时不发DEL。
4. 原 DROP 未尝试；持久化 intent 后只允许一次针对该名称的 DROP。写前读取OID与按name执行仍非原子CAS，保留这一事实与活独占claim；不把它称事务回滚。结果未知不自动重试。写后分别按原name和OID读取均不存在、连接0，维护/容器身份及两namespace保持，再保存独立回执。
5. 原A196 result的FAIL/healthUncertain/cleanup=false、父130不改写。A196恢复后仍保留canonical；A200及父ledger/工具/原资源全部独立闭环后才进入统一释放。此 review 不准许重跑A196、启动应用、修1秒超时或扩大删除范围。

以上是写前必要复核，不是新增业务审批。当前真实只读证据可作为一次DROP程序的冻结输入；是否执行由root完成独立源码审查和即时前置后决定。
