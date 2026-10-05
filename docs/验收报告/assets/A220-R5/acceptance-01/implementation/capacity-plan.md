# A220-R5 容量诊断与最小候选方案（只读）

当前正式包仍 A220-R4。本文只准备后续独立依赖，不激活、不改源码，不执行 API/DB/Redis/浏览器/测试/恢复。R4 原 run cb63f00e68904f95910c9b1347065188、child b9cbedfb63fe2e78 整体 FAIL 保持；28 组业务、97 断言、46 图、8 CSV/8 PDF 的已成事实与清理容量分别判断。

结论：保留所有登录/退出，以188次相邻只读合并为基础；protectedSnapshot保留首次全动态基线，后续同次返回新鲜schema名单与完整digest，可再省32，合计220。若独立授权同连接COMMIT后完整读回，21批再省21，合计241。两者不改共享helper/1024guard、不减断言。容量只能在日志schema、Redis候选/expiration集合与creator释放边界明确后给条件上界，不能把241直接当整体PASS。按root最新取舍，cookie复用不作为本轮建议。

## 已核事实与来源

- 原 parent-result.json 的签名 invocation 摘要：1024 intent/completed、0 pending/aborted；883 psql+141 redis-cli。原上限与 guard 不动。
- 已保全 owned `014-identities.json`（SHA f85205b082e8450504c6ddcd4cf04885298ebfc18117a1e2270544f2930bd6c0）记录已 closed 2/8，第 3 个身份首先在 REDIS 碰额度；此前 quarantine 阶段成功，至少已花 5 次 psql。后续 5 人在首个 quarantine 即被拒，不能把失败回落诊断次数算作已启动 Docker。
- 保全 journal 文件名/状态统计：releaseLocks 完整调用34，实际锁释放17；有 businessRegistry 的 adopt49；deniedWrites28；exact-business-delete21批/172行。只读解析文件，不执行脚本。
- 原 owned baseline 非 public 账套条目 T=0。日志 schema 数 S、清理时 Redis 主 session 候选数量 P 不可由账号数或这份 T 推定。parent 结果未公开完整每次 Redis 扫描基数，本文没有捏造这些现场值。

## 第一方案：仅入口相邻只读查询合并，确定省188

以下行号针对当前 scripts/a220-document-role-regression.mjs。用一个 SELECT jsonb_build_object 收回各原查询完整对象，逐项执行原有 assert；不要只返回 ok/count 取代完整 rows，不缓存上一轮读回。

| 位置 | 原读取 → 合并读取 | 本轮次数 | 确定节省 |
|---|---|---:|---:|
| releaseLocks:690–691 | before snapshot + locks，2→1 |34|34|
| releaseLocks:709–710 | 本次服务器时间 + 当前完整 locks，2→1；所有未过期断言保留 |17|17|
| releaseLocks:712 | 每次真实 DELETE 后 locks + 完整 snapshot，2→1 |17|17|
| adopt:219–221 | 同次 snapshot + registry，2→1；业务注册表存在时才采用此用途 |49|49|
| deniedWrites:428、440 | 每组请求前 snapshot+startedAt、请求后 finishedAt+snapshot，各2→1 |28×2|56|
| deleteOwnedRoles:734–736 | 单个 role完整state+两类依赖数量，3→1；角色间不缓存复用 |6|12|
| deleteOwnedBusiness:758–759 | 初始 snapshot+locks+registry+metadata，4→1 |1|3|
| 合计 |||188|

关键等价边界：前后观察仍分居真正 HTTP/写入两侧；每张截图前后双 snapshot 不合并；每批删除前/后比较不移除；serverClock 继续来自 PostgreSQL，开始时间必须在请求派发前返回，结束时间在所有响应完成后取得。锁过期判断使用释放前本次服务器时间，不借用最初快照时间。各锁完整行、holder/acquire证明、删除回执、所有原状态/来源/库存断言不变。合并后的 SQL 继续受120KiB UTF-8硬上限。

上述188中12发生在尚未到达的角色删除，因此旧1024前确定节省176；不要先减188后再用优化后的角色尾预算而重复计数。

## protectedSnapshot：后续2读合1再省32，适配成立

入口:94–105首次仍动态读取实际sys_account_set schema名单，再计算全部原digest；完整结果保存为protectedBefore，不改首次来源。后续从protectedBefore.business的精确键提取并验证固定原schema集合，以它生成相同inventoryTables的完整行digest SQL。单一SELECT额外返回当时真实的sys_account_set DISTINCT schema名单，按原规则排除仅当前run已登记fixture schema，并与固定名单严格相等；通过后只返回原business/admin/roles/permissions/catalog形状。没有缓存表数据、角色、权限或摘要。

未知schema新增/删除必须失败；原表被删除时SQL本身失败，不把它当空表；schema名单与digest同一次语句的快照一致。不得只复用名单却省去新鲜名单校验；不得将所有tenant_a220_*宽泛排除。可显式验证从business键重建的schema×inventoryTables集合正好等于原键集合，避免误解析或丢表。

完整正常路径固定32次后续保护检查：owned-roles-only1 + 四域七角色28 + business-complete1 + roles-restored1 + final1。旧journal已成功记录前30，后2因原清理失败未到达/未完成；初始baseline不计节省。故增加32，其中30发生在身份清理前、2在尾部。与前述188不重叠，合计220；不是说原FAIL已执行全部32。

## 完整收尾预算：必须用公式，不能把正常情形当绝对上界

regression-auth.mjs:1738–1795 quarantine固定5 psql；:1572–1623日志清理每轮为3+S_i（discover、事务删除、rediscover、逐schema residue），必须连续两轮稳定，成功可能需要第3轮；:1829–1840最后删除/复验2。

- 一个仍存在身份的成功闭合 psql = `7 + Σ(3+S_i)`，两轮同S时 `13+2S`；若各轮 S_i≤Smax，最多三轮成功上界 `16+3Smax`。
- 此处使用 actor.cleanup；不是 recover 入口。recoverIsolatedAdminSessionFixture:2017会另做一次lookup，不应把它的次数用于当前成功路径。
- 无该actor会话时，:1889/1897/1898合计四次 redisOwned 扫描；每次 `1+ceil(P_i/64)`（:801–807）。不能因为只有8个自有actor而把全局P定为8。
- creator 的登录发生于 owned helper:225，cookie未进入岗位入口cookies Map，可能还需精确强制释放。设一次ownership读取成本 `O=1+ceil(P/64)+p+q+E`（p自有主hash数、q对应namespace数、E相关expiration set数），D为已证明keys和members数量；首次复查清零的闭合成本 `O初始+3O空+2D`。最多三次复查成功可用保守 `6Omax+6Dmax`。不能丢掉creator这一项。
- 六角色现为33 psql，合并后21（入口:731–754）。owned helper:422–503账套/schema清理 `11+3T`；当前numbers.size=0，不加编号专门分支。脚本末尾 protected+publicLog另3。因此原身份后尾部 `47+3T`，角色优化后 `35+3T`；本轮T=0。

令 U 为剩余6个身份从其cleanup入口起按上述公式完成的成本（包括creator真实强制释放），q为原第3身份已成功花费次数，证据仅可保守取q≥5。第一方案沿用R4已执行前缀成本的同路径完整上界表达式为：

`N ≤ 1024 - q + U + 47 + 3T - 188 = 883 - q + U + 3T`。

此式不是任意新运行的全局常数上界。若新运行在该前缀的logout、前两身份日志稳定轮数/Redis扫描或其他路径比R4增加调用，须另加Δprefix；特别是前两身份也发生第三轮，可能额外增加最多10次（Smax2）。后文例子均先取Δprefix=0，只用于比较方案，不可当成未执行候选的已证完整额度。

例如，仅在S=2、每人两轮稳定、P≤64且无自有会话的条件下，六人U=150；另加creator实际差额Δ。取q=5、T=0，得到`1028+Δ`，这已经说明188不能直接承诺够；如果进入第三轮，还要增加对应日志成本。此例是条件演算，不是本次现场S/P的已测值。

## 可选的进一步压缩及取舍

A. 在220基础上仍保持当前全部会话边界：deleteOwnedBusiness:777–789每批原事务完成COMMIT后，再在同一psql命令末尾SELECT完整snapshot；以真实返回对象继续原after/planned比较与RECEIPT。21批少21次，合计241。不得把读回移到COMMIT前或用RETURNING局部行代替全表；完整CAS、40行上限和120KiB不动。JSON解析/读回失败仍必须私有保留原错误并认为状态未证实，不追加成功RECEIPT。该选项涉及单连接写后读取，需独立源码窄审，不能当作已运行。以220方案，上例变成`996+Δ`；241方案变成`975+Δ`。若六人都需要三轮且S_i≤2、每次P_i≤64，六人的PSQL≤132、无本人session的Redis≤48，共180，再另加creator差额Δ；保守q=5得到220方案`1026+Δ`、241方案`1005+Δ`。因此220可覆盖正常两轮的常見情形，不能单凭它覆盖六人全部三轮。

B. 不采用的会话备选（只保留分析结论，root已要求保留原登录/退出）：入口:657只有cookies缺失才login，:685改为该角色最后一域才logout（或finally:797统一）；四域六非ADMIN角色由24对login/logout变6对，少18次logout。不能只删logout却保留每域login，否则会制造旧会话。

语义依据：auth:2425–2456 login只有HTTP，Docker=0；logout:2505–2523保留最终Redis绑定→实际HTTP logout→未认证probe→Redis零残留。CurrentSessionService实时读取角色权限，角色权限修改不递增session generation；逐域setRole/exactRole、658–659真实/session精确permission/tenant/role、新browser context、closeContext和锁释放必须原样保留。实际撤权场景是RC（588–597），其原页原cookie撤权/focus刷新/空权/旧handler及App拒绝全部保持。不得用401自动重登录掩盖TTL或会话失效；运行配置TTL不能由源码默认值代替确认。

每次正常唯一活session logout为 `5+x+E+M` Redis调用（x为expires辅键是否存在、E为该namespace expiration set数、M匹配成员数）；18次减少的直接量为其逐次求和。常见x=E=M=1时144，x=E=M=0时90；若会话本已自然消失，路径不同，不能无条件保证90或144。复用会延長中间活session，需要重新核其对全局扫描P和最终精确清零成本的净效应，不能只计收益不计收尾。本轮不采用此方案，不用减少登录/退出购买余量。

## 241方案的creator边界：Smax2/P≤64仍不是单独充分条件

creator在owned helper中只login一次，主cookie不在入口Map，故不能忽略其Redis释放。若当时只有该一个自有主session、一个namespace，且第一次强制删除后复查即清零，令x∈{0,1}为expires辅键存在，E为此namespace实际扫描的expiration-set数量，M为精确匹配的过期成员数，则相对无自有session的8调用，creator额外Δ≤4+E+2x+2M。241方案、六人日志均到第三轮、Smax2/P≤64、q≥5、T0的条件上界为：

`N ≤ 1009 + E + 2x + 2M + Δprefix`。

仅在Δprefix=0时，E=M=x=1得到≤1014、余10；E=M=x=0得到≤1009、余15。要不超过1024，需`E+2x+2M+Δprefix≤15`；要至少余10则需≤5。这里E/M不是从P≤64推出的，散落的expiration sets/members可能多于主session数。若creator需第二/三轮Redis释放，必须代入上一节O/D通用上界，不能沿用本首轮公式。失败回落路径也不受正常成功预算承诺；guard仍必须先拒绝并保全，不能提高额度兜底。

原SQL120KiB和数据不变校验仍是独立边界；减少Docker次数不能意味着合并后SQL自动合规。未实际生成/执行本次候选，没有声称长度、SQL解析或完整1024余量已通过。

## 建议的落地顺序与证据

root已通知R4安全恢复完成，归档/检查点仍由root收口；独立激活R5后，冻结188+32只读合并及可选21的精确范围与台账，保留原登录/退出，再根据来源可证明的S/P/E/M/creator成本给明确余量，而非靠一次再碰1024发现不足。若仍无法证明余量，应补一份只读容量取样/纯源计算，而不是提高guard、拆域、降断言或改共享helper。无需新增长期容量框架。

实施后只做一次窄语法/源码等价核对：原28组、97断言、46图、8CSV/PDF路径及全部cleanup条件保留；组合查询完整返回键、null/空集处理、原前后时序、120KiB不变。任何纯合同应限新增拼接/返回解包，不能复制业务正确答案。随后仍由root独占一次原标准28组入口，全部源码/docs冻结；实际最终必须child业务与business/8身份/6角色/schema清理均true、22pins不变、父八收尾及1024下实际已用量/余量明确。现有112下载合同/构建未改不重复跑。

本报告没有宣称优化已实施或整体会PASS；原FAIL与已通过业务证据保持，且不关闭R4/R1/主A220。
