# A220-R12 第二次 selected 包装器增量静态审查

A220_R12_SELECTED_02_WRAPPERS_STATIC_ACCEPTED

结论：当前最终字节静态 PASS，未发现剩余阻断。本轮提出的 child UUID 格式和 stdout runnerRunId 两项精确绑定缺口已修复并复核。此为 STATIC-ACCEPTED / NOT-READY；第 3 检查点、具体 selected-plan-02/readiness 与其实际来源/证据绑定尚待完成。本报告不代表第二次 selected 已运行、A112 已通过或 R12 已验收。

## 本次接受字节

| 文件 | SHA-256 |
| --- | --- |
| `/tmp/a220-r12-run-selected-02.py` | `75dcd628f1892213e34463006f4905bfa6a50ec8926d1ec0f5bca16bc30c7006` |
| `/tmp/a220-r12-close-selected-02.py` | `4e6ed06a6139aa6901989b5a5c8f526a40a5fbebfca764aad9dc9984e3bf12ca` |
| `scripts/a112-table-core-scroll-regression.mjs` | `2da87b0730b82f3963ae27daa97d1ae121fc7b4eb74f7e6935d1888cbc52e02d` |
| `scripts/a112-owned-fixture-contract.mjs` | `3f592b941be5f339be954356088664698f9642021aba3d0cb1ded38784f1912c` |
| `scripts/helpers/a112-owned-fixture.mjs` | `9a25187b8645dbfc777415ce158bb69c80a174477638ccf0b64b199022efdc52` |
| `scripts/helpers/regression-auth.mjs` | `7bd3192921e5b2723d2099a4cf60e08fd7e4a1e4b48e6e22befc01dc44cfa1de` |
| `scripts/a112-owned-fixture-pg-contract.mjs` | `c95d221a001985af24a5bf4f691cd461713b50b8b7efd5724a37da3d3b738e8a` |
| `scripts/helpers/regression-preflight.mjs` | `5646d4641a6af881e9a56247703f1566e6cabc4ed7c550d54f49b7e339a5c488` |
| `scripts/run-regression-tier.mjs` | `4ef2e291f0b20df394bb74c92fa922f456f03d49c840d78095914983750b7d89` |

首读 close02 `61db965d…` 是修订前版本，不是本报告接受字节。已与已审 01 包装器逐行 diff：launcher 只改公开/私有输出目录、plan/readiness 文件名及 close02 自身 SHA 查验目标；close 除目录外，只改变父子身份绑定及其安全摘要，不扩大运行命令、资源操作或收尾合同。

## 身份来源与实际输出相容

`regression-auth.mjs:240–311` 在 ESM 初始化时消费运行凭据并核对 runId、完整字段形状、用户名/UUID、ledger 与控制能力；262–264 行删除相应环境变量，299–305 行保存已验证缓存。`regressionAdminIdentity():320–324` 只从该缓存返回 `{username,userId,mode:'run-scoped'}`，未公开密码、cookie、签名材料或控制能力。

A112 当前 `:41–47` 保存 `runnerRunId:null` 和缓存 identity，`:362` 在 actor 创建/login/业务夹具前要求 mode=run-scoped；standalone fallback 不能通过这个断言，后写一个看似有效的环境 runId 也不会改变已缓存身份。因而此窄修没有恢复已消费的环境能力，也没有伪造父 runId。auth core、owned helper、PG 合同未改。

A112 `:659–670` 的完整结果与 stdout 摘要均写入同一 child runId、真实 null、相同 identity 与唯一结果路径。主脚本的 `randomUUID():15` 产生规范 UUIDv4；结果文件为 `verification/a112-<UUID>-result.json`，固定历史 canonical 仅在成功时另写，包装器不借它代替本次 unique child。

新增 import 已属于 preflight 既有 reviewed export set（`:149–158`），未扩大登记或改共享认证。offline 合同 `:133–142` 增加缓存 standalone/回填环境仍不升级身份的直接断言及主脚本接线检查；本次只静态读取，没有执行它或声称新门禁 PASS。

## 精确父子绑定与两项修正

close02 `:30` 保留原 entry invocationEvidence.runId==正式父 run 且 childScript==entry.script；`:45` 进一步要求 available、sealed 且 !partial。它与当前冻结源脚本输出的唯一 child 摘要共同证明来源，不把 invocation 汇总本身解释成直接含 child UUID。

close02 `:35–40` 只在正式父 entry.stdoutTail 中寻找唯一含 run-scoped identity/runId/resultPath 的对象。零个、多个、缺失或损坏摘要都会拒绝闭合；不是遍历目录按 mtime 找结果。stdout 被截断或字段不可读也不能借历史结果补齐。

本轮两处发现已在最终 `:41–42` 关闭：

1. **读 child 文件前校验 UUID**：observation.runId 必须匹配小写规范 UUIDv4（版本位 4、variant 位 8/9/a/b），再构造并比对唯一精确结果路径；不再仅接受任意字符串。
2. **两处真实 null 一致**：stdout observation.runnerRunId 与完整 child.runnerRunId 均必须为 None，不能只检查完整文件而容许摘要另报父 ID。

随后完整结果与摘要的 runId/resultPath/identity/ok 必须一致；identity 键集合必须恰为 username/userId/mode，用户名和 userId 格式按缓存身份合同校验，mode 必须为 run-scoped。child.startedAt/finishedAt 必须位于该 A112 entry 起止范围。此处校验的是原输出与完整结果精确一致，没有把普通 actor 身份误作 suite identity，也没有从 username 前缀获得清理授权。

## 原安全与验收合同没有降低

launcher 的固定命令仍是 `node scripts/run-regression-tier.mjs full --only scripts/a112-table-core-scroll-regression.mjs`，唯一 entry/count1，独立 `full-only-a112-table-core-scroll-regression` latest，无 continue、无自动重试。目录换为 selected-02 及独立私有目录，要求启动前均不存在；前次 selected-01 原 FAIL 不覆盖。主标准 full 仍 2/2，R12 不增加 standard full 配额。

launcher `:42–64` 继续校验 clean HEAD、全部来源 pins、具体 plan/readiness SHA、review/evidence pins、两 wrapper SHA、node 字节、真实 PG result 与当前 helper/PG sourcePins 绑定。具体 plan 尚未生成，所以本报告不声称这些未来输入已经一致。

原 runtime/canonical 排他守卫不变。Popen 后 metadata 写入/取证/输出仍在受控 try 中，finally 等待同一 child；`:87` 原 terminal 先落盘，再读取 latest 和做后验证。运行期间仅写私有原流与 metadata；人工写 tracked/verification 仍被禁止。身份绑定增加没有引入 API、DB、清理、重启或额外 child。

close 保留官方 latest 字节/hash、新父 run、selection、单项执行范围、最小失败前缀、skipped/scriptBadCount、原终态、source/strict-clean/runtime 回执、diagnostic 归属和全部 10 项父闭合要求。缺少正式父/唯一 child、来源漂移或身份不符时先抛错，不产生肯定 closure-review；此种失败必须由 root 保留实际终态，不能自动当 safe/PASS 或重放。

业务检查仍要求 child.ok、pending0、fence CLOSED/active0、unknown=false、unresolvedIntents0；27 owned 单据/26 audited；精确 COMMIT receipt 的 56 行/8 预留/105 表；105 原表保护、actor 日志0/business graph0、actor.closed、报价精确图消失。父十闭合不能替代这组业务清理证明。

9 个固定截图名、顺序、相互唯一、child.batch 末尾本次 UUID、精确路径、PNG 文件头和逐图 SHA 检查保持原样。实际图内容及所有原表格断言仍须真实运行后的独立审查；当前没有把静态条件当成已通过的运行事实。

## 后续前置与保留事实

下一步仍为 root 完成第 3 源码检查点后冻结具体 plan02/readiness，并按原流程独立绑定新来源、两 wrapper 字节、前次 FAIL 与安全闭合、既有同源 PG 及当前新鲜 runtime 前置，再执行既定一次新的来源 selected。这个静态 marker 不能单独把候选升级为 READY。

root 提供的第一 selected-01 父 `9aa37365600b45cd9c9435f1aa1bd18e`、80.519 秒、业务前 guard FAIL、父十项闭合通过等为本轮修订背景；本报告没有重新执行或重审其实际安全证据，也没有改写其 FAIL。第二标准 full 原 97 PASS/A112 FAIL/74 未执行、主 9/10/full2/2 与 R12 未验收事实保持。

本次仅只读两版 wrapper diff、当前 A112 接线、直接 auth/runner/preflight 片段、直接合同接线及 docs12 范围；未重复 helper/PG 整体审计。未执行任何 wrapper、syntax、门禁、DB/API、浏览器、进程/runtime 操作；未读取私有值、原日志或私有状态；只写本 `/tmp` 报告，未修改 repo/verification。
