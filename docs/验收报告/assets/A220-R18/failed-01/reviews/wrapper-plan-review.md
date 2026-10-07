# A220-R18：52 项 selected 包装器与草案计划静态审查

`A220_R18_WRAPPER_PLAN_STATIC_ACCEPTED`

结论：已发现的旧 R16 授权标识已修正，当前字节无剩余静态阻断。接受这对包装器、52项选择/角色证据绑定设计，以及检查点后的当前具体 plan；**不是 readiness 已完成或实际业务 PASS**。root已报告本包第1检查点 `e0cc021aa2c4ded88d35b1bb9eb2f33924c20e9f` 保存且strictclean，当前 plan已绑定该完整HEAD；本代理按限制未另查Git，已重新逐一核对1050源pin和9 evidence pins。旧 `6fd92c77699dd78ec99783a386cfe6256cbe2408` 草案仅作此前静态候选，绝非可执行READY。实际readiness尚须完成并另行确认，launcher仍需新鲜运行前守卫。

本次只读源码、公开计划/既有安全证据及文件摘要，未运行包装器、任何测试/门禁、Git、DB/API、浏览器或运行态查询，未读取 private，未修改仓库/verification；唯一写入为本报告。

## 精确审查字节

| 文件 | SHA256 |
|---|---|
| /tmp/a220-r18-run-selected-01.py | 676d80e88ee176daf302a3e53705fea94b1e8aee3ca106a2b6598e24549a0df0 |
| /tmp/a220-r18-close-selected-01.py | ea27ace20944172efd1d286dc0dbfc9f69d1ae924efa74b661cba02dbc104aa5 |
| verification/a220-r18/selected-plan-01.json（检查点后当前具体计划） | a37437af78ebfbc79309575d96c195586529ea61730e6a82a4bbbec26c9a0a83 |
| docs/12-当前批次验收清单.md | ce4668859bafa2e4f690a64a09e2adcb5ae748fdac08ab29b56d43e09c69cd7b |
| config/regression-manifest.json | a3a9367fec560d838551e2bf69d214f3a4062f24afabe76d33a10d4c06bd703e |
| scripts/run-regression-tier.mjs | 4ef2e291f0b20df394bb74c92fa922f456f03d49c840d78095914983750b7d89 |
| scripts/helpers/regression-script-selection.mjs | a19d7cd94043dae9236cea20cbf9db07e3ebdffca240f93872970dd2204b877b |
| scripts/a220-document-role-regression.mjs | e4115ee4b419bf8e44cdd7d0ea8f0008a955098dfd3eb3915bc698a54828243b |

## 选择与预算

实际读取 manifest.full 共172项，后缀 `[120:]` 恰52条且唯一，与草案 scripts/command逐项相同：首项A142销售退货、末项A220岗位回归。紧凑 JSON 数组 SHA为 `f787b30fec0af1db405b2f285f9398baf2f48fc66478ba5cb92de30588e72a8c`。

选择器真实实现拒绝 `--only=` 和重复入口，按 manifest 原序过滤；runner:180—194由该集合计算 resultTier/latest。因此实际命令是一个标准 runner `full` 命令加52组独立 `--only <path>`，对应 `full-selected-52-f787b30fec0af1db` 与 `verification/regression-tier-full-selected-52-f787b30fec0af1db-latest.json`，没有 continue/list/未选择完整full，也不重跑A163、A58或A112。

run:54—63绑定唯一任务A220-R18、maxFullGateRuns=0、count52、累计完整full已用4、newStandardFull=false，来源严格干净并核实际 HEAD。run:74的 intent.authorization 已由错误复制的 `existing_A220_R16_targeted_scope` 修为 `user_20261007_failed_and_unexecuted_delta_request`；该发现已关闭。主11/11、四次full原FAIL及12/18保持；本轮补验没有第五full或主第12提交权限。

## 启动、冻结和收尾

- run:3/53/68 使用独立 selected-01 / private-01，已存在即拒绝；源码只有一次父 Popen（77行），没有业务重试循环。固定 node二进制SHA、无NODE_OPTIONS/NODE_PATH、canonical无、计划/readiness和两包装器自身SHA均为启动前置。
- run:17—50在运行前后重算tracked来源集合并与plan.sourcePins完全相等，同时核任务、证据/review pins、HEAD、strict clean。草案1050 source pins首次逐一读字节匹配，9个 evidence pins逐一匹配；随后doc状态更新的task SHA及其source pin已重新核实相同。旧来源适用性报告记录的旧docs12时点限制保留，不把其旧任务字节当本次冻结值。
- runtime()核原Docker daemon、全部容器身份/状态/镜像/mount、卷完整对象、原应用state摘要、PID/cwd/lstart、四个实际HTTP200及backend指纹。计划监听4725/5030、runtime transition SHA `35ab713e1fc1f44d92487599f79d4ac944837c9abd90951f406361c5e241afca` 是待运行时验证的预期，本报告没有把旧回执当新鲜观察。
- run:76—85所有实际process metadata保存、身份采集和print处于内层try，异常记录metadata_error并由finally等待原child。运行期只写私有日志/元数据；公开terminal在原child.wait之后先保存，随后先复制latest-after原字节再解析/判断（87—93行）。preflight/发布失败不会借旧latest：runId、selected scope和resultTier不符会拒绝，原terminal/失败私有证据仍留存。
- postvalidation要求来源/runtime保持；diagnostic只能接受已知固定schema的redacted-tail，或无stream的withheld。close先保全原parent，再绑定terminal/PID/time、frozen-plan/task/readiness、精确latest、SHA和来源。即使后面角色绑定失败，也保留正式父证据并使allPassed为false。
- close:43—51保留父十项，executionIntegrity必须complete且strictClean；检查父已退出/canonical无、两个runtime回执、精确有序执行前缀、每entry本父/本script的available+sealed+非partial invocation。没有把父十项等同失败入口业务零残留。
- 仅完整52条status0/ok、父ok/exit0、bad/scriptBad/skipped全0时selectedGatePassed成立。角色末项未执行或其绑定/清理未证实时childClosureProven保持null/false、safeToContinue=false；有实际失败时需另行精确诊断，不能用这份静态报告升级安全状态。

## A220末项：唯一结果及完整清理可达

脚本:16—19生成随机16hex token、`A220-<token>`和唯一`verification/a220/roles/<token>/`；885—887先写唯一完整result、再写固定canonical，stdout只输出 `{ok,run,matrix,failures,cleanup,result}`。close:54—64解析本父末项这个实际summary、严格token形式，依此定位唯一result，绑定run/token/完整entry时间窗和summary逐字段相等，再核22个互异来源路径与plan SHA、sourcePinsUnchanged。这绕开旧canonical被baseline恢复的问题；不会重建或借旧结果。

真实sourcePaths:831—839确有22条且全部在本plan；角色脚本自产startedAt/endedAt。成功summary体积有限，4000字符stdoutTail可直接承载其完整JSON；失败异常导致无法解析时保守拒绝，不猜token或读取固定旧结果。

close:65—73的业务/清理字段在真实源码中均存在且成功路径可达：四域sales/purchase/inventory/production × R/RC/RA/RV/RD/EMPTY/ADMIN恰28组合，businessComplete/ok、无failure、unknownWrite=false/recoveryFailed=false、clientsClosed、ownedRolesRemoved；唯一cleanup的logout/drain/businessRemoved/identitiesClosed/schemaRemoved/ok、errors空；controller精确ownership重查、原账套/共享admin保持以及注册/排空/关闭actor数量相同且大于0。源码818—828和866—882依次完成这些阶段，任一失败阻止成功。

protectedChecks要求原角色排除保护、28组合后保护、business-complete、roles-restored及final。源码876还对public操作日志完整基线深等并复核22源；其失败会进入result.failure并使result.ok=false。本轮母结果的auxiliaryFixtures.closed不能代替上述自有业务/角色/账套闭合。编号/PG序列不回滚限制保留。

## 70输出 / 46图的真实范围

计数与源码正常路径相符，不是不可达的包装器期望：28角色页+4 RA权限矩阵+8 R/ADMIN整单下载页+4 RC撤权+2生产RC选源=46 PNG/DOM；另8列表CSV、8整单CSV、8打印响应记录，共70 artifacts。

close:74—86绑定唯一目录内文件SHA、PNG尺寸、DOM SHA、actor/account和snapshot摘要；实际整单下载必须downloadCount1且落盘字节SHA等于HTTP responseSha256，CSV文件名后缀正确。源码525—558本身要求列表/整单CSV含本次单号、整单文件名精确一致，以及200、完整PDF响应、`%PDF-`和blob弹窗。8份打印只保存响应SHA/bytes和弹窗事实，没有PDF文件path，close明确pdfFilesSaved=false，不能冒称8份PDF文件或打印版式已验。

这些静态/自动字段不代替本轮真实46图+DOM、16个CSV内容及8个PDF响应/弹窗证据独立审查。close即使allPassed=true仍标independentVisualReviewPending=true；仅它不能宣布A220岗位责任完成或交付状态升级。

## 执行前仍需的具体绑定

当前具体plan已在root报告的clean检查点e0cc021a后重冻；createdAt=`2026-10-07T11:49:10.442820+00:00`，完整HEAD、1050来源、taskSHA及9证据均已核对，两wrapper字节未变。另已读取新鲜公开回执 `verification/a220-r18/fresh-runtime-prelaunch.json`，SHA `849a0cc2ebe6ad807c4b93e5ff53285e2649a72308caf0d5bda9ae0f30748d24`：checkedAt=`2026-10-07T11:49:22.149813+00:00`、ok=true、原8容器11卷、注册监听/指纹保持、四HTTP200，与计划runtime transition一致。这是root实际观察回执的只读承接，不是本代理自行运行观察；不替代launcher启动前后再次执行其既定守卫。

仍须root冻结actualreadiness及本报告/review pins并给出精确字节绑定确认。此次接受不授权修改受测业务/共享源码，不授权无变化重跑，不提前宣称52实际通过。当前119+已补A163+尚待52只能作为跨run来源覆盖方案，四个完整full仍各自FAIL，主第12仍需另行明确额度。原6fd草案SHA `6f1cedb24b49a954b7ac6cb5ee094c502e10bce1f66af4ad8a2a67c6693af0c9` 已被当前plan替代，不可用于启动。
