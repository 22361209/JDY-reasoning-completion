# A220-R12 A112 主入口集成增量审查

结论：**A220_R12_MAIN_INTEGRATION_STATIC_ACCEPTED**。本次主入口/专用 helper 连接的只读静态审查无剩余阻断；NULL 非自有行保护缺陷已在最终 helper 修正。此结论不是 PG、浏览器或标准 selected 实测，也不替代另一代理对 helper/PG 具体事务的独立审查。

冻结 main SHA：`1f8ec364f3a4fd86fbdb12edcd39f27b27f731c5f087158b44304cea8fc68724`。

冻结 helper SHA：`9a25187b8645dbfc777415ce158bb69c80a174477638ccf0b64b199022efdc52`。

最终增量已核：helper 仅在 metadata/context 中补 schema owner/ACL 与 relation owner/ACL/persistence/tablespace，进入既有完整 CAS；main 生命周期及原 UI 字节不变。接受该收紧，以上 SHA 为本报告最终绑定。

检查依据：当前两份源码、必要 auth/preflight/runtime guard，以及 main 对 HEAD `827b3235d8694de9f2c020f4945c50ccb2a97858` 的 diff。只做读取、哈希及原 UI 段字节比较，未执行 tests/DB/API/browser/process，未读 private，未改 repo。

## 透明 transport 界限成立

`api()` 保留原 `options.method ?? 'POST'` 接口，在 fetch **之前**调用 `assertA112MutationIntent`：必须 POST；指定 index 必须指向尚未终结的持久化 intent；unknown/commitAttempted/cleaned 均拒绝。CREATE 只接受 controller 已创建的 quote/order/notice kind，路径必须等于固定三类 `/draft` 且完整 body 与 intent 深相等；AUDIT 只接受已回执登记、尚未审核的 order/notice，其 returned billNo 组成唯一路径，body 必须缺省。没有任意 target、raw登录或业务重放入口。

主入口不动态隐藏 fetch、不混淆 method、不改变 classifier；preflight diff 仅新增准确 helper 路径及仅 A112 可导入的限制。此处静态 auth 分类通过只表示现有分类器证明了它原有的契约范围，**不表示 AST 已穷尽证明所有动态 pathname/body**；后者由上述运行前精确 intent 守卫、可见固定调用点及直接合同共同承担。不能以分类通过取代实际守卫。

专用 actor 创建后仅显式调用一次 login；返回 Cookie 同时供 Node 写入与 frontend context.addCookies 使用，浏览器不再登录，未调用带 401 隐式登录/重发的 installApiSession。API 从原 fetch 到完整 response.text/JSON/回执保存处于同一个被追踪原 promise 内。状态或读取/持久化异常锁存 unknown；CREATE/AUDIT 的未知结果不会自动重发。created 在其内部先保存返回身份和完整 receipt，再验证 UUID/单号及读取完整行；仍未终结的 intent 无清理权限。

## 原 promise 和分阶段收尾

- Chromium launch 的原 `.then` 先保存实际 browser handle，再交 operations.bounded 观察；观察超时不会丢弃原 promise 或阻止晚到句柄登记。
- finally 分开执行初次 drain、关闭已知 browser、关闭后 drain、actor CLOSE_AND_DRAIN。一个阶段失败不会跳过其后的已知 browser/fence 关闭尝试。clientsClosed 由原操作 pending0 和 browser disconnected 重新计算，不由超时或 finally 到达推定。
- browser 请求在发起时登记原 terminal，response.finished/failed 解除对应追踪；所有非 GET/HEAD UI 写入立即锁存 unknown，不能因响应最终成功便转回已知。Node mutation/body 和 browser生命周期都进入原 promise 集合。
- cleanupFailures 非空、main unknown、helper unknown、未完成 intent、pending非0、clientsClosed非true、fence不是 CLOSED/0，都会拒绝业务 SQL 写入与后续 actor.cleanup。关闭失败或晚到 launch 仍未确证关闭时保留图及 FAIL，不能标成物理闭合成功。此静态审查没有把 disconnected 单一布尔冒充独立 PID 实测。
- helper COMMIT 前锁存 commitAttempted；错误/失回执不清除此状态。业务 cleanup 成功后才允许既有 actor.cleanup，随后重新核105保护、余额/编号、业务与 actor log residue。任一失败保留原主失败；result.ok 同时要求无 failure、业务 cleanup 与最终原数据 closure 均成功。

## UI 与 SQL 边界

已逐字比较：从原 localStorage 场景开始到原 UI catch 前的完整场景/断言块与 HEAD 相同，9 张截图调用和 180/150/150ms 三次显式 UI 等待不变。viewport、25行推导、header/detail、滚动/列宽/过滤位置/tab与新行/几何断言保留。列表 waiter 仅增加预期 keyword/view 的请求匹配；status、total、行数、UUID/单号仍在响应后强断言，不过滤失败 HTTP 来等一个成功响应。

报价改为同一业务事务中的准确 UUID/整行 CAS、精确删除计数与新鲜图零；新 result 不伪造 fence 关闭后未实际请求的 HTTP404。该差异已在当前 docs12 明确冻结。

runtime guard 明确禁止 Docker stdin；main 和 generator 均强制 SQL UTF-8 <120KiB，沿现有受控 docker/psql `-c` 路径，不改 guard。metadata 用完整 SQL 摘要/context 缩小参数，不降为数量抽样。业务 SQL保留全部当时 actor日志，原日志及其他行受105表完整摘要保护；actor.cleanup 之后再核自身日志为0，编号合法增长保留不回退，余额仅已确认8预留补偿并推进版本/时间。

最终 helper 的非自有条件已使用 `NOT COALESCE((ownedPredicate),FALSE)` / `IS DISTINCT FROM`，NULL source/holder等原行仍被保护。PG 候选同步增加真实 NULL source sentinel；本报告没有执行该合同。

root 报告当前离线28 checks PASS，本代理未重跑或将此声明当作 PG/selected 通过。R12 标准 full0、主 A220 full2/2 与历史 A112/full FAIL 保持。
