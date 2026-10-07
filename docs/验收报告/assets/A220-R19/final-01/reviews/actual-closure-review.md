# A220-R19 实际单项运行与自有夹具闭合独立审查

结论：0 项阻断，接受本次真实 A210 selected 的父终态、完整原生 child 来源和脚本定义的自有夹具闭合。标记：

`A220_R19_ACTUAL_CLOSURE_ACCEPTED`

本报告只审公开静态文件及其内容 hash，不执行 Git、进程查询、测试、DB、API、浏览器或运行态操作，不读取 private。12 项业务合同及 17 个变化状态的可见内容由另一独立审查承担；本报告未重新目视 48 图，不能替代该审查或 R19 最终验收保存。

## 精确冻结及实际结果绑定

执行 HEAD：`0caea1c5b0d50de6985d53f091551d9c02c1b5c4`；父 run：`5460e8b3215c4f32b6bd0db0168ad943`；唯一 child：`A210-0405d91619853732`。

| 公开对象 | SHA-256 |
|---|---|
| selected-01/parent-result.json | `244cf54748650dfaf50a373d912fb759bf739a7d50149f02775b91949a02fa80` |
| selected-01/closure-review.json | `0d9a717d671be5c53b843dd92f9609ab9074d3cb4966c716ae4307b3b67b9ff7` |
| selected-01/terminal.json | `03f11a00bf0d097e2fd04dfbe924eead725e4d9bace89b7311c90602816f0b67` |
| selected-01/runner-completion.json | `28eb12f50b1bf8968039f0427672076ee07673ca6e5b60307bb4b1b48c50b5b2` |
| selected-01/intent.json | `3ffe78fd208391a931607fb31104c06fea173a88e571cf3a2a14c63d616be949` |
| selected-01/frozen-plan.json | `fd785360355582c755ecfd4ecaad2bd67b579497328c0799898963f162ff01eb` |
| selected-01/frozen-readiness.json | `0657dd059b17c03666ebe44f46723a61d455ac7f4539b6517c937660f38a2b14` |
| selected-01/frozen-task.md | `f0903f3f6a36cc4b2e28da6a6df24733a7c6679753406a405002f987c79168cd` |
| run wrapper／实际 executed-wrapper | `01293f0b4ce16ed68de5215837b72c387122112b3361b1f93863c02d6e3c3214` |
| close wrapper | `fb4ad9a378db254c6a04a0bbaf54277e8508d4a3649f705ad9b2b4f0e3922aba` |
| 已接受静态 review／readiness reviewPin | `0e96df241da36875593a295e2773b213580e828f9aef21b9d6e1696d149cb7af` |
| verification/a210/A210-0405d91619853732/result.json／selected-01/child-result.json | `b3134ea7d2c3c27b95bb37d7026248d4ded2f77189421e8d014fcc93b116138c` |
| 同 child 的 fixture-ownership.json | `5c847d1d56889b244566403709626fa5356e7f783e5b486bcbe93d696163b88b` |
| runtime-before-safe.json | `d2e3ce9a7439f759399329dbd2f3895e1546d263244a8e4a40e74ec91f8aabf3` |
| runtime-after-safe.json | `9b8bdc109315c997977e4ee3f0060e36546e059ce7cc3b41d86218d1eaf4404a` |

上述 selected-01 相对根目录为 `verification/a220-r19/selected-01/`。原生结果与保存副本均为 651247 bytes，逐字相同；ownership 为 70928 bytes。当前 run/close 字节均等于实际 readiness 钉住值，静态 review 的归档副本及 SHA 精确相等。

## 实际父与时间、footer、sealed 证据

实际命令仅 `node scripts/run-regression-tier.mjs full --only scripts/a210-material-capability-regression.mjs`。父请求 tier 为 full，结果 tier 为 `full-only-a210-material-capability-regression`；`targetedOnly=true`、`newStandardFull=false`、`continueOnFailure=false`，正式总数／预期数均 1，唯一 entry status=0、ok=true，bad/skipped=0。真实 elapsed=166.432921 秒、exit=0。这是一项 selected，标准 full 累计仍为 4。

时间链（UTC）已逐项核对：intent 13:08:26.657265 → process PID 70550 的记录 13:08:26.658898 → 父 13:08:28.613—13:11:11.871；entry 13:09:28.025—13:10:49.187；child 13:09:29.956—13:10:46.537；terminal 13:11:13.090437。child 在唯一 entry 内，entry 在父窗口内。terminal 与 completion 的 PID、exit、endedAt、elapsed、累计 full=4 精确等值；completion 的 run 与正式父相同。

intent 的 latestBefore.exists=false；completion 的 latestAfter bytes/hash 与正式父副本相等。已审 wrapper 先保存原 terminal 和实际 latest 副本，再进行 assessment；processMetadataComplete=true、diagnosticEvents=1。没有借旧固定结果或事后重构 native。

当前源码末行 `console.log(JSON.stringify(result))` 对应原生完整结果的 compact JSON 加换行。其最后 4000 字符与正式 entry.stdoutTail 逐字相等，tail SHA 为 `ee6640ed5f573a8fb384b8cb33ed23f8f0fc2dab8d1a6ded0daf5250173a3c96`。使用完整结果生成比较字符串只为检验原始 footer，未生成替代运行证据。

invocationEvidence 的 run/script 精确匹配，available=true、sealed=true、partial=false，56114 bytes，SHA `207003f11e94eade27c6a0f54ac66184e43e863153176bc2483cd88a479b355a`；Docker intent/active/completed=55/55/55、aborted/pending=0/0（41 psql、14 redis-cli），spawn intent/spawned=1/1、failed/pending=0/0。此处核对父公开 sealed 摘要，不读取私有 invocation 原文。

## 父十项与实际运行资源

正式父及 closure 支持十项全部 true：preflight、postflight、auxiliaryFixtures、processOwnership、dockerLeaseClosure、executionIntegrity、suiteLock、suiteIdentity、secretScan、perEntryOriginalState。pre/postflight clean，executionIntegrity.strictClean=true；共享状态错误为 null，suiteLock releasePrepared/releaseCommitted 为真。secretScan ok/residueFree=true，实际扫描 changed files=51。

父 suiteIdentity 为既有 `suite-tombstone-admin`：closed/runtimeAccessCleaned=true、retainedDisabled/reusableTombstone=true、principalDeleted=false、errorCount=0。不能将其描述为父身份全部物理删除，也不能与本次 child 的独立 actor 混同。

completion/closure 记录 sourcePinsUnchanged、parentPIDAbsent、canonicalLockAbsent=true。本审查依赖执行时经过已审 wrapper 的终态回执，不新运行 PID 或锁探测。前后 runtime safe 回执分别位于 13:08:26.575379、13:11:13.903910，均证明原 8 容器／11 卷保持、注册监听身份保持、应用 fingerprint 核验成功，四个既定健康 URL 均 200。计划绑定后台 PID 4725、前台 PID 5030、各自 cwd/lstart；fingerprint 为 `1123fefb5b7d54a5c0fbd684b9aec349f4309479926cd98333f9e7d850504505`，runtime transition SHA 为 `35ab713e1fc1f44d92487599f79d4ac944837c9abd90951f406361c5e241afca`。

## 完整 child 的归属与清理支持

完整 child ok=true、fixtureCount=420、currentCase=`http-document-guards`、browserErrors=[]，未含 failure；保存 8 API、17 browser、2 document 对象与 48 个截图路径。48 路径唯一，实际文件均存在，逐项 bytes/SHA 与 closure 保存的同序截图清单相等；可见内容仍由独立业务／图片 review 判定。closure 中 `independentVisualReviewPending=true` 原值保留。

ownership run 与 native 相等，包含 420 个 product 条目和 9 个 owned 对象（warehouse/customer/supplier/sales/purchase/bom/bomSecond/departmentFirst/departmentSecond）。420 个 product UUID、420 个 name UUID、9 个 owned UUID 共 849 个有效 UUID 唯一；产品 code 精确覆盖该 run 的 P-0001…P-0420，9 个 owned code 精确绑定该 run 及对应键，均唯一。849 是清单标识符数，不能称为全部实际删除行数，单据／BOM 明细另由定义的清理 SQL 处理。

原生 cleanup.complete/browserClosed/pendingResponsesSettled/clientClosed/requestsDrained/identityClosed 均 true，fence 为 CLOSED/activeCount=0，businessRowsRemaining=0，无 cleanup.failures。已核当前源码的真实 finally 顺序：关闭 browser → 等待观察到的响应 settle → dispose client → closeAndDrainRequestFence 且 CLOSED0 → 精确自有业务删除及独立残留计数 → admin.cleanup 并断言 closed。已定义的业务残留查询覆盖清单产品/名称、仓库/客户/供应商/两部门、两订单及明细、两 BOM 及明细。

该代码沿已接受独立 actor 的 BLD-TEST 登录和关闭合同；cleanup 的 allowForcedRedisRelease 仅用于既有精确 actor 清理路径。原生公开结果只保留 identityClosed，不提供每一 Redis 键或 forced-release 数量，因此不推导这些未公开细项。`Promise.allSettled` 的语义是响应已终结，不把它单独称为所有业务响应均成功。此次关闭结论来自 native 全部定义字段、父 sealed 操作终结及源码条件共同支持。

这是精确定义的自有夹具零残留和身份闭合，不是 105 表整行 CAS、全数据库零变化或全库原始数据完全相等的证明；也不是 A142 的自有账套恢复合同。

## 来源适用性与后续有限结论

本次只读重新计算全部 1050 source pins、7 evidence pins，全部等于 frozen-plan；readiness reviewPins 全部相等。当前 A210 源 SHA 为 `55f9a0905222245359fa3e2fef860387e3eeebc3203d9c59c9122b3a08d1e176`。已接受 source review `ff154514173c109dbf9c00d5f2b8c5e491789dd84118d6be6e42105d62bd706c` 与直接 23 合同实际结果 `d843deca2e55ad94bd46dbdcecf7594bc9b124de3071f7be8ed5b98d452a01c5` 继续绑定同源；本审查没有重跑它们。

R18 frozen-plan 与本次 1050 source pins 集合完全相同，差异只有 `docs/12-当前批次验收清单.md` 和 A210 target。生产、shared helper、auth、runner、manifest，以及已通过的 119 + R16 A163 1 + R18 41 个入口源码保持；没有由此引入需重跑旧 161 个 PASS 的来源变化。docs12 属任务治理切换，不伪称旧 frozen-task 已改写为新任务正文。

在独立业务／图片审查亦通过、R19 正式完成保存并重新冻结后，来源候选可从 161 增至 162，后续只补原有序剩余 10 个入口 A211—A220；此为差集继续的有限依据，不是新完整 full，也不是 A210 主任务或 A220 最终结单。必要 97 的历史来源与既有证据限制继续保持，不能与本轮 1 或旧 full PASS 计数机械相加。

四次标准 full FAIL 及 R18 FAIL、各自原 closure 的 null/false 不升级。本次正面的独立收尾不回写历史。末 A220 role 尚未执行，不借用旧 28 组合、46 图、CSV/PDF 或角色／账套清理证据。主 A220 仍 11/11、full 4/4，18 包仍 12/18，未授权第五 full 或主第 12 提交。本报告仅接受本次真实单项父和定义自有夹具闭合，不提前宣布 R19 或主 A220 全部验收。
