# A223-R1 源码增量审查：上一报告 R1—R5

结论：**BLOCKED，剩余 R3 引用扫描两处遗漏、R4 失败 cookie 秘密登记遗漏。R1、R2、R5 的原主要阻断已静态关闭。** 不重新设计历史框架，不批准旧用户删除或真实 targeted 启动。

本轮只读两候选及直接复用的 session-proof 返回结构；未执行测试、API、DB、浏览器或运行态操作，未读 private，未修改 repo/verification。root告知离线5项PASS，本轮未重跑或将其扩称真实PG/页面验证。

候选SHA256：

- `scripts/a58-user-management-regression.mjs`：`a2b1016b2546df8cba0240bb99eec61d3421bcb86f41ed793135cb0cd1009039`，311行。
- `scripts/helpers/a58-owned-user-fixture.mjs`：`595c8b43903c9e19b50bf7c6f1f732ecd4f2f1f7d051feb999e2496638770756`，327行。

## 剩余1：R3 / P1，NOT(filter) 的 SQL NULL 语义会漏掉未受控引用

位置：helper:123–126。

新扫描用 `NOT (${filters[controlledKey]}) AND jsonb_path_exists(...)` 排除owned五表中已受控的行。原filters含多个可空列比较（尤其sys_operation_log.target_id/operated_by），在“并非已受控行”时不一定返回false，也可能返回NULL。`NOT(NULL) AND true`仍为NULL，WHERE会忽略它。

具体反例：另一操作者的 `public.sys_operation_log` 行，`target_id=NULL`、target_no非本用户名、actor不匹配，但after_state含本次user UUID；它应作为外部引用被拒绝。logFilter中target_id相关条件使总表达式为NULL，当前exclusion会把这个真实marker命中漏掉。grant/scope在初始known-ID列表为空时也有 `IN (NULL::uuid)` 的同类路径。

最小修复：排除条件改为 `(${filters[controlledKey]}) IS NOT TRUE`（或严格等价写法），只排除确实匹配受控集合的行。保留发现引用即拒绝的行为，不能改成删引用行。

应补的直接反例是“controlled表内非受控行的filter为NULL但marker为true”，而不只是普通外部表marker命中。

## 剩余2：R3 / P1，删除后marker扫描丢掉已确认的UUID锚点

位置：helper:125–126、:293–295。

JSON marker的identity变量始终从 `SELECT id FROM sys_user WHERE username=...`取得。真正删除user后，此SELECT为空，变量变成 `__A58_UNCONFIRMED_UUID__`。于是末次snapshot虽还用已确认userId查FK和五表，却不能再发现仅含旧UUID的无FK外部记录，可能将其错误报告为residue0。

最小修复：有 `selectedUserId` 时始终使用这个已确认UUID作为marker identity，只有尚未确认创建时才按精确username读回当前UUID。删除之后不能换成占位符。补一个“user已不存在、外部行只有已确认UUID、没有username”的直接反例。

这只改扫描证据，不引入恢复写入或业务行清理。

## 剩余3：R4 / P1，失败或身份不符的实际cookie尚未进入输出防泄漏集合

位置：A58:44–49、:145–152。

- 401等失败分支把 `context.cookies()` 保存为 `{name,value,...}` 数组，但persist.collect只认password/hash/token/cookie这些key，**不认cookie对象的value**。该次实际cookie值因此不进入secrets。
- HTTP200但identity/authenticated/role不匹配时，:147先assert，:148的header/value秘密登记还没执行；同样遗漏已经取得的真实cookie。
- DOM先checker再截图这一顺序已经正确，但checker无法检测未登记的裸cookie值或其编码形式。通用SESSION=模式也不能保证检测只出现裸value的错误页面。

最小修复：取到同origin实际SESSION cookie后，先把value及完整header登记为秘密并私有保存，再判断响应成功/失败或session归属。**登记用于脱敏，不是清理授权**；未知owner仍保留、不得logout/删除。对普通Redis proof已知keys/members字符串也应显式登记或从其结构提取所含会话标识，不能指望当前字段名collector自动涵盖数组字符串。

补一个“失败cookie对象value只出现在候选DOM文本/编码文本”的拒绝反例，以及“200 identity不符但cookie已取得”先登记后抛错的反例即可；不需要重跑无变化历史门禁。

## 已核关闭的原项

### R1：原操作追踪及有界控制

helper:302–326保存原promise；超时不会把原操作从pending移走，drain动态检查集合。A58:157/:174/:231/:257已经包围共享loginAs/logout和两个page.evaluate/body调用；response.json(:141)、observer terminal task(:103)也进入控制。原“卡在API await所以到不了finally”的具体调用点已修复。

原content-area10秒断言保留；30秒外层控制并非替换内部等待。cleanup保持closureFailed拒绝，物理close及后续drain独立尝试。普通401仍保守留置，这是上一报告的范围限制，本轮不要求为收尾放宽它。

### R2：精确因果和scope

helper:208核user字段shape；:237–250按成功login/reset/logout差值限定可变字段、精确version/generation/active状态；:255–260核完整scope、active token/账户及旧token复用。:266–272已成对核actor身份、module/type/target/success和RESET前后state；WRITE_DENIED范围被固定至实际拒绝GET且数量不超过已完成403。

A58:165在unknown/pending下拒绝阶段expectedState，:221在未闭合创建调用下拒绝adopt；写请求已绑定origin。完整行CAS、known-log存在/不变检查、错误version回滚拒绝均保持。没有在本轮发现这些增量的新增可执行阻断。

### R3：已补的有效部分

markerTables覆盖实际非系统普通表，RLS/继承/分区拒绝；它们进入snapshot、表锁与metadataCAS。UUID/username以JSON值精确比较，发现命中只拒绝。剩余缺口仅以上NULL排除与删除后UUID锚点；不要求重新全历史扫描。

### R4：已补的有效部分

成功ordinary cookie/header、已观察password/hash/token进入secrets；DOM先按已知secret的JSON及既有checker编码变体检查，再mask password控件和写图；公开requests已固定route分类，public result写入前也有检测。剩余是失败/身份不符cookie的登记顺序与字段漏收。

### R5：失败完整快照与creator顺序

helper.capture:229在校验前私有保存observed。recordObservation:186–190使用冻结metadata和既有creation/latest，不重新赋值metadata；A58:278对created和未created均调用。普通用户安全恢复仍先于creator.cleanup；unknown/private失败不删普通身份。最终caller/session材料仍单独保全。原“created后的未知写入没有完整观察快照”的主路径已修复。

## 下一步边界

只关闭上述三个精确代码点并核对应增量，保持原业务断言、请求未知拒绝和完整CAS；无需新增生产auth/共享guard改动。此报告不证明旧用户归属、不批准删除`99cc9271-c85d-4e50-9ac5-63c3baaa80e8`，也不改变A220既有97通过、原full失败和full额度。
