# A220-R16 自有清理与外部孤立日志基线：只读设计复核

2026-10-07；本次只读 A163 与既有R8实际源码VM合同。未激活任务、修改仓库、运行门禁、查询DB/API、观察运行态或读取private。主包终态仍在review，原第四full FAIL/close null/false、main10/11/full4/4及12/18不改。

结论：所提“非零外部状态完整保护＋本run原精确清理保持”方向可在两文件内实施，不需要生产/auth/helper/manifest改造。根已采纳本次指出的安全错误隔离和数据库数值无损比较两点，具体协议见下方“已采纳修正”；设计层面这两点已回应。**尚未读取任何实施候选或运行结果，本报告不是实现或实际验收PASS。**

## 与当前接口衔接

- `scripts/a163-cash-transfer-regression.mjs:31` 当前baseline为null；:205–206先读全局count并强制0，随后才创建creator/controller/tenant/角色。新完整基线应仍在同一最前位置。仅在读取、解析和全部结构校验成功后原子赋值baseline；失败保持null且绝不进入factory或业务。
- 查询仍限定public、非空operated_by且LEFT JOIN无对应sys_user；用单次SELECT、`COALESCE(jsonb_agg(... ORDER BY l.id),'[]'::jsonb)`取得全套原行。必须聚合`to_jsonb(l)`，不能聚合LEFT JOIN双方形成的复合对象，更不能投影少数字段冒充完整行。不加本run过滤，不删除或改写外部行。
- 校验Array、每行非null普通对象、id与operated_by为合法UUID、id唯一。非空operated_by只判truthy不够，应拒绝空白/非字符串/非法UUID。保持完整字段，不剥离before_state/after_state或未知字段。验证响应不是只含id/operated_by的伪完整行；可用固定必需字段存在/类型及完整数据库规范文本交叉核对，不宜写死全部字段数量来误拒后续合法列。
- SQL ORDER BY id决定集合顺序；现 `sameJson:558–563` 仅规范对象键，不排序数组。两端统一按id排序或验证顺序，nested数组顺序保留。键序变化接受不等于数组内容顺序任意变化接受。
- cleanup在原:838–842最终位置重读同一过滤集；baseline非null才比较。新行、旧行消失（包括重建用户使旧行不再满足orphan过滤）、同数换ID、任意内容变化均拒绝。比较针对读到的前后状态，不声称监测到期间所有瞬时变化。
- 原自有transfer-only精确日志ID/actor/user验证、全部actor清理归属、角色CAS、tenant恢复/RESTRICT、未知写入/客户端/fence边界不变。外部基线漂移只追加phaseErrors/失败，不尝试“恢复”外部历史行。

## 两项必要修正

**1. 外部payload不得进入公开异常或恢复记录。**

当前`scalar`使用execFileSync，`jsonSql`直接JSON.parse；当前`safeError:39–45`只知道本run的cookie/actor敏感值。解析错误可能携带原始历史JSON片段，命令错误也可能含stdout/stderr。因此新read函数要在最外层捕获SQL/解析/结构失败并抛固定文本/枚举，不传播原message、stack、cause、stdout或stderr；不能把它塞入AggregateError后又由recordError展开。没有原样历史行写入任何文件（包含现有persistRecovery），只有内存中的基线与最终行。

公开`globalActorOrphans`建议保持兼容的baseline/final数字，再加baselineSha256/finalSha256/unchanged等安全字段。未读取成功时用null/false或明确未证明状态，不伪造空数组或unchanged=true。**先保存安全摘要及比较结果，再assert**，这样漂移失败时也有可审查的计数/摘要。既有:792–844的phaseErrors使最终FAIL，不能只设bool而不失败。

新增泄漏反例：在JSON解析失败、模型SQL异常、未知嵌套字段中放独立外部sentinel；断言公开result、所有recovery内容、console输出/phaseErrors均不包含sentinel。此sentinel不得加入本run秘密集来掩盖失败路径本身的泄漏。

**2. JSON.parse＋sameJson不足以声称任意PG完整行精确相等。**

sys_operation_log含JSONB before_state/after_state；完整to_jsonb行经JS解析后，`9007199254740992`与`9007199254740993`，或高精度小数，可舍入为相同Number。现sameJson和JS重序列化SHA会同时漏掉这类修改。这不是新增业务范围，而是所承诺“任意字段完整行保持”的直接漏洞。

最小办法：同一SELECT对每个`to_jsonb(l)`同时携带**PG规范行文本或PG端完整行SHA**，JS保留其无损字符串并核绑定；`sameJson`保留结构比较，PG规范值再比较以覆盖JS不可表达的数值差异。公开只其规范摘要，不输出规范原文。若选PG规范文本，避免把wrapper字段误认为原表行；若选PG摘要，应固定计算表达式、编码和按id聚合顺序，并确保是完整`to_jsonb(l)`而非选字段。新合同需覆盖同JS值/不同PG值拒绝。无须额外DB查询或新共享基础设施。

## 现有VM合同的最小改动

`a210-r8-cleanup-contract.mjs:67–100` 从真实source前缀提取状态、自动枚举所有顶层函数（排除建模runBusiness），再运行真实driver/catch/finally；增加普通顶层捕获/规范摘要函数可沿此机制进入，不能复制待测实现到测试。现context已有createHash支持摘要，按实际使用确认其注入即可。对新增关键函数可纳入required names列表。

当前`:327`对LEFT JOIN固定return "0"必须换成与新真实SQL返回结构匹配的外部记录模型；不要影响`:377`本runtransfer-only日志查询及原正常7条合同。外部状态应与自有日志模型分开保存以避免错误混入7条，但模拟最终orphan查询必须能反映“自有用户已删而日志仍在”的新增孤立记录，不能永远只返回固定externalRows从而漏测自有残留。数据库规范文本/摘要的返回是明确I/O模型；真实SQL文本须另断言完整to_jsonb(l)、相同过滤及ORDER BY，以免模型无条件返回期望掩盖错误SQL。

保留原101 cases及原实际提取/故障命中断言；新增最少：

1. 空基线正常；非零外部行完全保持正常；仅对象键顺序变化正常（前后公开摘要按同一规范保持一致）。
2. 相同count换ID、任意业务/actor/账套字段或嵌套JSON改变、新增/消失记录、用户重建导致集合减少，均FAIL且不改外部数据。
3. 大整数/高精度小数在JS中同值但PG不同的完整行拒绝；nested数组换序拒绝。
4. 初始/最终读取抛错、坏JSON、非数组/null行、缺id/operated_by、非法UUID/重复id/缺关键整行形状，均命中预期阶段FAIL。初始失败证明factory/业务/HTTP写零；最终失败证明原本必要自有清理未被跳过，而外部保持未被伪称PASS。
5. 自有actor/user/log残留继续拒绝；原unknown-write仍拒绝业务恢复；非零外部基线不能让这些反例通过。
6. 公开结果/恢复/诊断无完整外部行或外部sentinel，失败摘要仍可定位阶段。

这些是未来同一实际函数VM合同的增量，不要求重跑旧full，也不把离线SQL模型当真实PostgreSQL锁/并发/事务证明。实现与一次直接合同完成后，真实selected另按冻结任务和既定来源验收；本次不启动或批准运行。

## 已采纳修正：设计协议冻结建议（尚未实现）

根本轮反馈确定采用单次只读SQL：

```sql
SELECT COALESCE(
  jsonb_agg(jsonb_build_object(
    'id', l.id,
    'actorId', l.operated_by,
    'rowText', to_jsonb(l)::text
  ) ORDER BY l.id),
  '[]'::jsonb
)
FROM public.sys_operation_log l
LEFT JOIN public.sys_user u ON u.id=l.operated_by
WHERE l.operated_by IS NOT NULL AND u.id IS NULL
```

只解析外层envelope；校验数组/对象、id与actorId UUID、唯一id、rowText非空字符串。PG完整行规范文本不经JS数值解析，不转换其内容再生成摘要，且仅保留内存。id/actorId/rowText由同一SQL同一行构造，合同核这个实际SQL绑定。按id稳定排序，existing sameJson对envelope及完整rowText做比较；公开只count、规范集合SHA与保持bool，原行和rowText不写公开/恢复文件。

这一具体方案解决大整数/高精度小数被JS舍入的缺口。合同中的“键序无关”应针对envelope对象字段顺序；rowText由PG to_jsonb规范化产生，不能在模型任意改写rowText字面值后还要求PASS。哈希也对同一排序/键规范化后的envelope（保留rowText字符串）计算，避免sameJson接受而两个公开SHA不同。

捕获函数整个SQL读取/JSON解析/结构校验以try/catch统一固定安全错误；不透出数据库或JSON异常正文。初始成功赋值、失败保持null、最终先存安全摘要再断言及phaseErrors FAIL规则继续保留。

新增反例按根反馈包括rowText中的`9007199254740992`→`9007199254740993`及高精度金额字面变化拒绝、含独立测试秘密的畸形payload不能出现在公开结果/恢复/诊断。其余原101与前述新增增量仍按实际函数提取验证。此处记录采纳的设计，不声称这些反例已运行或当前源码已修改。

只读源绑定：

- `scripts/a163-cash-transfer-regression.mjs`：`5e06b072d54a248b74ef9b44273e50ab0d7d95aade06158b9f4179703978dcc0`。
- `scripts/a210-r8-cleanup-contract.mjs`：`c2e22a6f7196bd4e602d90e82db212818392a8067107d998212c8975e91db04e`。
