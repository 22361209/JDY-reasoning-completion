# A223-R1 三处源码修复关闭审查

结论：**静态 PASS：上一增量报告的三处精确阻断均已关闭。** 当前新 A58 的完整普通用户cleanup/negative SQL长度在既有argv上限内；另行旧用户恢复复合SQL超过上限，应按其独立计划走psql stdin。本结论不批准旧用户删除，也不是A58实际targeted或A220全量通过。

本轮仅核对应差异、读取公开安全回执并计算字节差；未运行门禁/测试，未调用DB/API/浏览器/进程或执行任何生成的SQL，未读private完整行、密码/hash或恢复文件，未修改repo/verification。

## 当前三文件SHA256

| 文件 | SHA256 |
|---|---|
| scripts/a58-user-management-regression.mjs | 7bff8b3dc77b1bcb4790a10ad5d39390c5fa5e3e8c5c5fa84de5412ac2428533 |
| scripts/helpers/a58-owned-user-fixture.mjs | 23278f335bc5ed416f1b6effa252857de6e5b9f74d3f41ceffd110264145b2f5 |
| scripts/a58-owned-user-fixture-contract.mjs | 7a7deefa9bd0ba8473465a9e20b8e4208b8c850f9d7ccb635a96653d278fa2ac |

三者在本轮开始/结束读取时一致。直接contract仍是已声明5项request/body ownership及cleanup/create拒绝合同；本轮只读代码，没有重跑或把它描述为真实PG/页面验收。

## 三处关闭依据

1. **NULL排除漏检关闭**：helper:124已用 `(${filters[controlledKey]}) IS NOT TRUE AND ...`。受控条件true才排除；false/NULL均保留给JSON marker匹配，先前operation-log可空target引起的三值逻辑漏行不再存在。
2. **删除后UUID锚点关闭**：helper:126优先采用已确认selectedUserId，仅尚未确认时才按username取当前UUID/占位符。删除后snapshot仍以已确认UUID检查无FK引用，不因sys_user已不存在而切换占位符。
3. **失败cookie秘密登记关闭**：A58:130–133的rememberObservedCookies先登记每个实际SESSION的value/header；:149–150在响应身份/role断言之前调用并私有保存。失败401、200身份不符、响应JSON解析失败等后续分支不再绕过这次已观察cookie的脱敏登记。:135–137/:160另显式登记普通Redis proof的keys/members。此登记只用于保护输出，未扩充session清理所有权；未知owner仍保持拒绝。

先前已关闭的请求tracker、完整阶段审计/scope、最终私有recordObservation和业务断言不重新审计；本轮对应差异未削弱它们。

## 安全回执绑定

- `/tmp/a223-r1-old-user-inspection-safe-03.json`
  - SHA256 `41918f0cb3b006f26c0be94b2b3705e8542d140b315d30bd3be7caf594a57138`。
  - inspectedAt `2026-10-06T13:56:55.103Z`；实际安全投影含105类reference表，externalReferenceCounts总数0。
  - snapshotSHA `a02af842f54cba4d94e82c1322c60dbbe5224981960b1370c6413ad1a9984405`；metadataSHA `4b5ae2a275b7f36bea9bf0eaf0f4a15c9f7a4338beca58ebdc7be1d58fd15aa9`。
  - `deleted=false, ownershipProven=false, deletionAuthorized=false`。没有把引用为空升级成删除授权；本轮未重新读取旧private全行以声称独立比较原始数据。
- `/tmp/a223-r1-sql-length-safe.json`
  - SHA256 `49d78a3daf7f8a748c90e4f2d900256994004e41fbb051e6db0709c0e6e82b6d`。
  - 标明仅length projection/no SQL executed；这是root在私有内存生成的长度投影，本review读取该回执并独立核算上限关系，没有读取敏感SQL原文。
- `/tmp/a223-r1-old-recovery-concrete-plan-safe.json`
  - SHA256 `60870721c11eef125802eb4a25e7049eefa7861ad4656c79338fed5a2d5d240c`。
  - sourceHelperSha256与当前helper完全一致；`deletionExecuted=false, safeToExecute=false`。
  - 仅读取公开SQL字节数/hash、transport及禁止执行状态，不展开其private目录或原始SQL。

## SQL长度结论

A58当前 `sql`(:30–35)仍使用 `-c statement`，强制 `Buffer.byteLength(statement) < 120*1024`，即严格小于122,880字节。只读lockedSnapshot最大75,605已经包含metadata CAS；不能只靠该长度推断清理SQL，现已另取得完整拼装长度：

| 已拼装语句 | 字节 | 相对122,880上限 | 结论 |
|---|---:|---:|---|
| 普通helper cleanup | 78,385 | 余44,495 | 当前精确输入满足严格上限；无需仅为长度改stdin |
| 普通helper negative probe | 78,385 | 余44,495 | 同上 |
| 旧用户独立wrong probe | 168,345 | 超45,465 | 不应传入A58现有-c路径 |
| 旧用户独立rollback | 168,347 | 超45,467 | 应走受控stdin |
| 旧用户独立commit | 168,345 | 超45,465 | 应走受控stdin；仍未授权执行 |

普通cleanup较75,605的只读max增加2,780字节；按严格小于条件，当前仍可增加的最大量为44,494字节。该数只描述当前实际拼装输入，源码原有大小拒绝继续保留，不能据此保证未来任意行量都合格。

旧用户复合恢复计划额外包含105表其他原行前后保护及删除后固定UUID全图CAS，其168,345字节不等于新A58普通cleanup。公开计划已指定 `Controlled SQL via psql stdin`，避免私有全行/hash进入命令参数或公开stderr；这与长度检查一致，不需要修改A58既有argv界限。stdin只是传输方式，不替代原恢复ownership/CAS/事务和独立批准前置。

因此本次静态复核无需再扩大实现范围；既有真实targeted及旧身份恢复授权仍由root按当前任务合同分别处理，原A220 full失败及额度保持。
