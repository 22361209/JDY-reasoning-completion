# A220 第四 full 具体计划与来源适用性独立审查

A220_FOURTH_FULL_CONCRETE_PLAN_ACCEPTED

结论：本次指定冻结候选零阻断。接受其来源适用性、历史证据承接和授权范围，供 root 将 readiness 完成审查绑定后使用。当前实际 readiness 仍为 `ok:false`、`independentConcreteReviewAccepted:false`、`reviewPins:[]`；本报告没有把候选改成已就绪，没有启动第四 full，也不构成业务或主包最终验收。只读取公开文件与 Git 并计算文件摘要；没有运行项目门禁、测试、API、DB、浏览器或运行态查询，没有读取私有内容。

## 精确冻结对象

| 对象 | SHA / 身份 |
| --- | --- |
| 干净 HEAD | `be77ba297f564a83d191c8c8a0f28c7e551a8325` |
| `verification/a220/fourth-full-plan.json` | `3930631e8480cc3c1dc5ae4c3973a0e27fbdc594283f85c9cf2a573932ab840a` |
| 待审 `verification/a220/fourth-full-readiness.json` | `4bb1acbc69ebdb313fe3c8962c66037f2e1705fa98f609694e03ac148bf5eccf` |
| 当前 `docs/12-当前批次验收清单.md` | `b19291f5a798054af46af309c246bcfa0c2c784f645591ada98831471d522d04` |
| `config/regression-manifest.json` | `a3a9367fec560d838551e2bf69d214f3a4062f24afabe76d33a10d4c06bd703e` |
| 第四 full / 第11主终态提交实际授权 | `4adc6923c6877fdfbc06a7bf3b0319952d5d8c879cbe0725010ea58cd7e6c5ff` |
| `/tmp/a220-run-fourth-full-04.py` | `15e8eb0aede839450823792a610b0c1f347fc87859cd9ab9d6fc8d03c317df3e` |
| `/tmp/a220-close-fourth-full-04.py` | `d4f83ef3799d085757f33b95d281b7d50112c96bfbdb692f698329b963c45cd5` |
| `/tmp/a220-fourth-full-wrapper-static-review.md` | `783b496836b61d67b5c9a978b782e7f1de96247a4cfd6e97a2a77abe03f2438d` |
| 第四终态职责稿（plan 中公开副本与原稿一致） | `18dc32362f839b3e2df0783341444c49855cb588895b004df90fb2a0c55cfdf4` |

Git HEAD 和完整工作区状态已只读核实；报告落盘前再次确认相同 HEAD、干净状态及上述 plan/candidate 摘要。包装器承接已有精确静态 PASS，不重复其完整实现审计。

## 已核对的具体事实

1. **来源与 pin 完整性。** 1050 个 source pins、364 个 evidence pins、27 个 directEvidencePins 均路径唯一、文件存在且逐项 SHA 相符，没有跳过私有路径。1050 来源集合与既定 `git ls-files` 范围完全相等：scripts、config、backend/src、frontend/src、既定构建清单及当前 docs12。27 个直接证据全部以相同摘要包含于364项证据中；这只是既有证据的冻结及适用性承接，不重新声称执行了它们。

2. **仅三项脚本差异。** 相对第三 full 的 `e0711b24219dd116cb8b74a8728318693906d6ad`，既定源码范围实际恰为：

   - R14 `scripts/a115-metadata-definition-regression.mjs`：`dc5e2266625ca24cc23ecc967b58bf1c74346a5ba8f05cfb80d16b5b720c49ca`。
   - R15 `scripts/docs-governance-check.mjs`：`2b2a60ac0a25ddb854f4a4c656dc82bd2cee5d1b5be7a9204bea4644d6fc3618`。
   - R15 `scripts/docs-governance-fourth-budget-contract.mjs`：`bac64be5b470b74c2cd7e05c4e882521f1c4139cfd9e08b8031e1446021326b7`。

   backend/frontend/config/权限、manifest、auth、runner、preflight 无新增差异；当前 docs12 是独立列明的治理合同变化。R14 direct03 的真实 exit0、0.373005秒、16列/39合法AST负向及独立审查，与当前 A115 源一致，原 direct01/02 FAIL 保留。R15 公开结果绑定当前 checker，156项均通过、名称唯一，原57语义及26字段唯一正文、4/11成对授权要求承接其已接受审查；它是离线治理合同，standardFullRuns=0。

3. **97 与172集合。** 当前 plan/readiness 的 necessaryScripts 与原 plan10、第三 plan 的原97集合一致；原95与08b实际两项 `a119-full-isolation`、`a140-employee-financial-account` 无交集，精确并集97。08b parent `12b6c4b69d61343b7ace773cfb7c6f149451639561e0c9a726e4e24dbc2c444a`、closure `cbd356a2ecf7b0724a12da0e98410f55a2d70431af7fddaff4370bc221f17351`、独立 review `df39b98151c0f4ad284ea0b79239fe4a095d499282ebc5596f6f1c549cf3562c` 相符；closure 继续保持自己的旧 HEAD `34a1e44e…` 和 plan10 `81dc95bf…`，没有替换成当前来源。三项新改脚本与必要97入口集合交集为空。原直接证据的角色来源、V131、quantity单字段和两测试修复适用性，以及 A162/A210、A167 pending9 等原限制不升级；本轮没有机械重跑或追加旧计数。第四完整列表172项唯一，顺序逐项等于 manifest.full 和第三轮冻结列表，末项为 `scripts/a220-document-role-regression.mjs`；命令严格为 `node scripts/run-regression-tier.mjs full`，没有 only 或 continue 参数。

4. **历史失败原件保持。** 三父原件分别仍为 `7b82a931684d8e0495344fffd88c5d912447efc389504b1806829ac1f41fa038`、`8c414b227b7c2e2ebca1539c9f998fad5bf86bf344b4900c37b1c5e4af566d1d`、`e19efb147f2273fdff3f2890f1cbc1c2eb277f0080c787c4186b928244c50db9`；真实前缀分别50PASS/A58FAIL/121未执行、97PASS/A112FAIL/74未执行、100PASS/A115FAIL/71未执行，均 allPassed=false。第三原 closure `c14a67546322dba795d467505d7410328ace428fb1c05761e7d82a13a86f3505` 的 failedEntryBusinessClosureProven=null / safeToContinue=false 原样存在；A115安全补充 `e1d324b3d3001ae49f8920643165c9662deac561e41408a0fe242bdc06822127` 是独立补充，未覆盖原件。第三100和第二97均是各次 full 前缀，不能混入必要97加总。

5. **运行身份回执。** `fourth-full-fresh-runtime-prelaunch.json` 摘要 `a97ccf38e1c50442e85e62810a006ffb0a9fa2f60f090e21dd28fd0fa8fed9c2` 已纳入 evidence pins，记录时间 `2026-10-07T09:01:41.503203+00:00`；记录原8容器/11卷、registered listeners/fingerprint 校验成功及四个实际URL各200。它绑定的恢复 proof 为 `35ab713e1fc1f44d92487599f79d4ac944837c9abd90951f406361c5e241afca`，后者 appstate `9772b7e4…`、isolated state `38e96125…` 与当前 plan 的应用身份接口一致。plan 固定 backend4725/frontend5030、各 cwd/lstart 和 fingerprint `1123fefb5b7d54a5c0fbd684b9aec349f4309479926cd98333f9e7d850504505`。本审查只核该公开回执与绑定，不冒充再次查询进程、health 或 Docker；启动时仍由已审 wrapper 重新执行其既定精确 guard。

6. **额度与终态义务。** 当前唯一任务 A220；用户“确认追加”针对原172完整第四次及唯一第11主终态保存，授权字段与 docs12、plan、candidate 一致。主10/11、full已用3/允许4，启动实际父即消耗第4次；无自动第五/主第12、push或业务扩大。第11仅保存真实验收或失败检查点，R14/R15不转移主成本。当前第四实际结果目录尚不存在；没有预填 runId、结果或成功结论。

## 本次接受的边界与 root 后续步骤

- root 可按既定流程只完成 readiness 的 accepted 状态及本报告/已审 wrapper review 的精确 SHA 绑定，冻结并记录最终 readiness 新摘要；本报告绑定的是上述 pending 候选字节，不假称其原摘要仍适用于修改后的文件。plan/source/授权范围保持，来源变化须重新明确适用性。随后仍需既定启动前 guard 全部成立，方可执行获批的唯一第四 full。
- 即使父172全部通过，也须对本轮新 A58（普通身份、creator、完整HTTP/身份/负向CAS/残留与图）、新 A112（58=56业务+2锁、释放8、27 CREATE/26 AUDIT、原105、actor/fence/最终pending0、9图）及末 A220 角色子结果独立绑定正式父 invocation、时间、身份、来源及摘要。A112 原锁count/hash必须来自本 full 自己 child 的 baseline，恢复数须为0..该count且完整105后验成立；不能借旧37或第三33/恢复4补证。
- 第11主保存的 A220 角色证据仍按已 pin 职责稿逐项核：新 token/result/父 stdout 的 run/matrix/cleanup、22来源、28矩阵、46独立PNG及DOM、8列表CSV+8单据CSV+8实际print-popup，明确 PDF-popup事实与落盘PDF证据的差别，独立业务/身份/原行闭合。旧 selected 或旧角色报告不代替第四本轮子证明。父十项安全不等于所有业务残留零，未知失败入口需独立审查，不能据 A58/A112 已闭合直接称安全续行。
- F095 当前 SHA `21ef87adccd5ec1f3715970dd5772dbf55e22d5a5bc4de468595313657d97da3` 未改。仅真正 full172 及末角色义务全部获审后，按职责稿作 A3 的最小 evidence/known-gap 更新，保留未验证审计等限制，不提前升级层级或关闭 A210/A224。原三FAIL、必要97历史、18包12/18均保留；当前不称 A220验收、不提前 A221。

本报告只接受具体准备对象，未执行第四 full；没有新增阻断或新的范围要求。
