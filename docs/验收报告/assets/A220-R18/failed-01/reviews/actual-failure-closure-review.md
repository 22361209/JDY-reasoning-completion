# A220-R18 实际失败终态、自有夹具闭合与 A142 正式绑定独立审查

A220_R18_ACTUAL_FAILURE_AND_DEFINED_FIXTURE_CLOSURE_ACCEPTED

结论：**0项本次终态/绑定阻断。接受真实41 PASS、A210 FAIL、10未执行；本轮A210的原生结果、持久化归属清单与既定源码足以独立支持其明确登记的自有夹具及身份闭合。A142先前provisional结果的正式父绑定已补齐。** 这不是R18/A210业务验收，更不是A220主验收或全库原数据安全证明。原close `childClosureProven=null/safeToContinue=false` 保留；本报告是另存的有限补充，禁止回写原件或由父十项外推业务全库零残留。

仅只读公开原件和必要源码、作内存结构/内容hash比较；未测试、运行门禁、Git、DB/API、浏览器、进程/运行态或private读取，未写repo/verification。A210故障根因由另一独立审查处理，本报告不作修复建议或重跑。

## 1. 正式父、时间与范围

- runId `f568918fe8564c699b19ae2e5c5e3a28`，冻结HEAD `e0cc021aa2c4ded88d35b1bb9eb2f33924c20e9f`。
- 父 `verification/a220-r18/selected-01/parent-result.json`，214553bytes，SHA `e334c4057bec32d9421ede54b524b9fa7aa3f1de578d70ef34043bc6f9e9a711`。
- closure SHA `f492f421bd217f9802b85e8b15a3c32edcfda4b50512f74b6994869af804b850`。
- intent SHA `dbbeafd8f9432b2f5488eec03fdfe426f90ca8161a2d4a24b5abc6b644d1c822`；terminal SHA `adf3a27f68ba65310abdfa431204c086a8a6453fee03db2b44b7fe62927eafb4`；runner-completion SHA `1bc804cf58da42b2215e87245795456e3e1a95533b5429426b8702970e21b5a0`。
- 启动intent `11:51:50.976224Z`，父 `11:51:52.928Z—12:38:52.758Z`，原terminal `12:38:54.039255Z`，exit1，elapsed **2823.062748秒**。terminal/completion的PID98158、exit/end/elapsed/累计full4逐字段相同；wallclock字段差与elapsed小于1毫秒，不将两类计时伪写为同一原值。
- 命令与冻结计划逐token相同，为标准runner `full` 加52个 `--only`；mode=selected、resultTier=`full-selected-52-f787b30fec0af1db`、continueOnFailure=false，targetedOnly=true、newStandardFull=false。
- 42实际entry严格等于52选择的前42项，前41全status0/ok，第42 `scripts/a210-material-capability-regression.mjs` status1/ok=false。父expectedTotal52/total42/scriptBadCount1/badCount1/skipped10正确。各entry时间有序且不重叠，均在父窗口内。
- 剩余严格为A211、A212、A213、A214、A215、A216、A217、A218、A219、A220十个原序入口。A220角色末项未执行，不能借旧28组合/46图/CSV/PDF冒充本轮证据。
- `latestBefore.exists=false`；completion.latestAfter的runId/hash/bytes与保存的正式父全等，父结果path对应本selected resultTier，没有借普通full-latest或旧结果。

## 2. 冻结来源及父安全边界

frozen-plan SHA `a37437af78ebfbc79309575d96c195586529ea61730e6a82a4bbbec26c9a0a83`；frozen-readiness SHA `7aadf3de0d7d1f41ed4aab1411e6f651f01da9c46fcf0fffa287e1f751a00625`；frozen-task SHA `ce4668859bafa2e4f690a64a09e2adcb5ae748fdac08ab29b56d43e09c69cd7b`；executed-wrapper SHA `676d80e88ee176daf302a3e53705fea94b1e8aee3ca106a2b6598e24549a0df0`。intent/readiness/plan/closure的HEAD、计划/执行器hash、52选择相符，readiness.main12Authorized=false。审查读取时1050 source pins与9 evidence pins全部匹配实际字节；本次没有Git查询，干净事实来自已保存preflight/postflight和executionIntegrity.strictClean。

原父preflight/postflight、auxiliaryFixtures.closed、processOwnership.complete、dockerLeaseClosure.complete、executionIntegrity.complete且strictClean、suiteLock releasePrepared/releaseCommitted、suiteIdentity.closed、secretScan.ok/residueFree、每entry sharedStateInvariantError=null成立。secretScan保存的scannedChangedFiles=319；本代理未重复扫描。父身份按既定设计保留disabled tombstone（principalDeleted=false、runtimeAccessCleaned/closed=true、forcedRedisSessionCount13），不是全身份物理删除。

42entry均available/sealed=true/partial=false且绑定同父run和自身脚本。**不能称所有entry Docker pending=0**：A167 migration记录pending9，A196 password security记录pending1，原父总dockerLeaseClosure.complete=true仍原样保留；本代理没有读private完成ACK，亦未把这两个数字改为0。所审A142/A210各自pending0（见下）。

runtime-before/after公开回执SHA分别 `56b36f271d4fe8daa9395dd7d0a7cf2c80c858b0497321dda43b5180b334960b` / `4e440ba434d5ea71770db7c322a93db1dda3bee6fdc4ef1af2bef38aa708fea9`，时间11:51:50.894264Z/12:38:54.874693Z；原8容器11卷、已登记应用listeners/fingerprint、四URL200保持，绑定既有恢复proof `35ab713e…`。closure记父PIDAbsent/canonicalLockAbsent/sourcePinsUnchanged=true，completion一致。本审查承接这些公开观察，不另作运行态探测。

## 3. 失败 A210 自有夹具的具体安全补充

先按源码确认使用run-unique `verification/a210/A210-103168e9b7ee4890/result.json`，**不使用会被artifact baseline恢复的固定canonical文件**。

| 对象 | SHA256 |
| --- | --- |
| 本轮A210原生result，114171bytes | `d295e3577a6dd574230f4e4d2c99b4e2500b0c977acaee736561c855a9ab97b1` |
| 同目录fixture-ownership.json，70928bytes | `0bdc45ae249847a2bbf71c24545702a536b1a0beb4a3d7345c6946159f7d071f` |
| scripts/a210-material-capability-regression.mjs | `3b30579035d6ce0115cc5cb99c493df037f4be39730f19d92adae3e1a628dbb6` |
| auth helper（冻结source pin） | `7bd3192921e5b2723d2099a4cf60e08fd7e4a1e4b48e6e22befc01dc44cfa1de` |

- child run=`A210-103168e9b7ee4890`，12:37:09.867Z—12:38:16.877Z，位于正式失败entry 12:37:07.847Z—12:38:19.581Z（71734ms）内。ok=false，currentCase=`ui-other-in-form`，原failure为`page.waitForFunction: Timeout 15000ms exceeded.`，无cleanup失败覆盖。
- 源码最终`console.log(JSON.stringify(result))`含换行，其原生对象重序列化后最后4000字符与正式父stdoutTail**完全相同**，tail SHA `73a69ea0fd3ddd737571bc1570280675add3b948c71a49fe4d40cd64b85d00e6`。本次只内存比较，没有补造日志/结果。
- 对应invocation SHA `c3bd3f92935686db8776e8b2807fd493d7694da677fb5a1f7f71541c9097f299`，run/script正确、sealed/nonpartial，Docker40 intent/active/completed、pending0/aborted0（23psql+17redis-cli），spawn1/1、pending0；entry共享状态无错误。
- 归属清单先于seed以wx/fsync写入；result记录的path/hash与实际原件匹配。420产品及420物料名称UUID、另9个自有对象UUID全部有效且互不重复，产品code严格为本run P-0001…P-0420；9对象为warehouse/customer/supplier、sales/purchase、bom/bomSecond、departmentFirst/departmentSecond，code均与run+键一致。
- 本次原生已完成8种API候选集合、6个表单selector完整case；进入第7个other-in后失败。documents=[]，后置文档保存/审核能力用例、生产selector、同名部门等未执行，不能给A210业务PASS。14个截图路径都存在且属于该run；本次未做这14图视觉接受或根因复审。
- 源码到此段落只做候选读取与表单选择/粘贴，没有点击业务保存/审核；自有草稿订单/BOM等由前置seed登记。finally逐阶段关闭browser、等待已观察response settle、dispose API client、精确actor fence CLOSED/activeCount0，满足这些前置后才清理业务，最后actor.cleanup.closed；每段错误都会进入cleanup.failures并使complete=false。
- 实际 `cleanup.complete/browserClosed/pendingResponsesSettled/clientClosed/requestsDrained/identityClosed=true`，fence=CLOSED0，businessRowsRemaining=0，无failures。cleanBusiness事务先校验本次UUID与code/单号（部门含name）对应，按固定UUID/父子关联删除订单行头、BOM行头、420产品/420名称、仓客商及2部门，再独立读回上述全部登记集合及关联行的总残留0。未使用全表DELETE、未知前缀清仓或历史日志删除。
- 身份采用既有run-unique ADMIN；auth默认不允许仅quarantine作为closed成功。`identityClosed=true`与源码返回合同、父辅助身份closed以及该entry sealed终态共同支持本actor认证资源清理完成；公开child只保存closed布尔，没有完整逐Redis键/actor整行回执，本报告不伪造这些明细。

因此可另存限定事实 **definedOwnedA210FixtureClosureProven=true**：本次登记业务集合及既定身份收尾成立，可支持停止运行后的独立源码依赖处理。它**不是**105表全原行CAS/历史数据来源审查、全部业务库未变或所有其他entry安全证明；归属保护是本代码的ID+code等校验，不伪称完整全图全列CAS。本结论不修改旧close、不给自动重跑或新full授权。

## 4. A142 从 provisional 到正式父关联

原独立child报告 `/tmp/a220-r18-a142-actual-child-review.md` SHA `021bdfa6a80fb9088d08f2ca0df14efa5cdff18d32eb79e84629c89d85943b7c` 原样承接，无重复业务或图片审查。本次重新核其原生result SHA `716cafeb5432dd7da81090a892a00e545f5131ed8df1837549bf40cfc5fc213f`、0146-final SHA `778be53f3a445d9970215cd7dc3cbe9873235e0c8b2089ab4ea1f3db502427e3`、两PNG SHA `7730702e58e353360804a7daf511fcb7eb1c5863f57aae1fe8ab18bde49bc04d` / `a917ee907c8368227cd0b32f207bcefb242eba9130b8058bfae3c9cfdec62638` 均未变化。

正式首entry status0/ok，11:52:52.553Z—11:58:25.233Z（332680ms），完整包住child generated11:52:54.505Z/completed11:58:13.428Z。按实际源码构造公开summary（ok/resultPath/coverage/cleanup/ownedAccountSet），pretty JSON加console换行的末4000字符与父stdoutTail完全相等，tail SHA `e1458bbaa59ade9e3566628babbc88eae2e6028aeccd43f58c243dec9e7b13b8`。

invocation SHA `938417cba7ff9f698c88352bb05cc8de3db0931ffc9694c5fcd21f93a4fb4da4`，父run/script精确、sealed非partial；394 intent/active/completed（311psql+83redis-cli），pending0/aborted0、spawn1/1 pending0，sharedStateInvariantError=null。主源SHA `7dcc752e7c8d2d13cf7ee11da2554f1a05f3c18586a3e4ae61c98de4fb844973`与冻结plan/current同字节。因此原报告的**formal parent/time/sealed/footer/source PENDING 已在本补充闭合**；399断言、22库存流水及完整balance恢复、5身份/账套闭合、两图及public105未全表快照等原范围限制保持。

## 5. 后续差集与停止边界

当前来源下可记录119旧PASS + R16 A1631 + 本轮41正式PASS = **161/172来源适用覆盖候选**；不能将其写成某次full161或A220已验收。本报告只补审指定父/A142/A210，并未重新审其余40个PASS的全部业务证据；各自原证据与限制仍随来源承接。

待处理差集为本次失败A210 + 原剩余A211—A220十项 = **11项**。R19若仅修失败入口，应先独立审影响再按新干净来源冻结这11项；没有来源变化理由不重跑已过41、旧119或R16 A163。源码若影响已通过入口，需按真实影响另归属，不能机械沿用。

R18本次只收束未验收检查点；四次full原FAIL不改、完整full仍4/4、主仍11/11、原18包12/18；无第五full/主第12授权，不提前角色28/46或F095成功、不自动A221。原close allPassed=false/childClosureProven=null/safeToContinue=false及实际失败文件必须与本独立补充一并归档。
