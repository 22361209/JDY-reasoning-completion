# A220-R12 A112 selected 包装器独立静态审查

A220_R12_SELECTED_WRAPPERS_STATIC_ACCEPTED

结论：当前两包装器静态PASS，首轮提出的4个具体缺口已关闭。此为STATIC-ACCEPTED / NOT-READY：正式plan/readiness尚待修后PG真实PASS及第2次源码干净提交后冻结，再独立绑定实际输入；本报告不能批准现在运行。按root提供的本轮状态，修后PG和new selected尚未执行；原PG FAIL及其精确安全收束事实保留，不在此报告重新验收。

接受字节：

- `/tmp/a220-r12-run-selected-01.py` SHA-256 `e394e9541f076d414ea4fdc38e2889744e5f66850d2ec38d7858a1412ee375a9`，10980字节、106行。
- `/tmp/a220-r12-close-selected-01.py` SHA-256 `842c50beb36a197ac2d86475470ced0eb1585780b5b241314edfbb1c1f594075`，9581字节、57行。

首读4b80a53c/cecddbea不是当前接受版本。仅只读包装器、runner selection直接实现、A112结果/截图/收尾相关源码、PG结果形状及当前docs12直接合同；未执行包装器/syntax/测试/DB/API/Docker/浏览器/运行态或进程检查，未读取private，包括未读包装器引用的`/tmp/a220-report-test-runtime-state.json`。只写本/tmp报告，repo/verification未改动。root报告AST语法PASS，不包装成本代理运行结果。

## 四项发现已关闭

1. **原child等待**：launcher原先running print异常可越过child.wait。当前74–82行Popen后metadata写入、ps取证和print置于同一try，BaseException仅记录metadata_error，finally等待同一原child终态；没有因取证失败退出而丢弃运行中的suite，也不另起child。87行terminal在latest读取、诊断提取、来源/runtime后验证之前保存。取证不完整会在done中processMetadataComplete=false，close:21拒绝验收。
2. **PG直接来源绑定**：launcher:62仍要求ok/removed/!unknown、8 checks、原105表；63行补pg.plan.scriptSha256/helperSha256精确等于PLAN对应sourcePins，64行要求pgResultPath与其实际SHA构成的pin存在evidencePins。不能拿其他helper/旧来源PG PASS作为本轮前置。未来具体plan的该pin结构与路径仍须实审。
3. **闭合器自身字节**：close:23对自身实际SHA与冻结readiness.closeWrapperSha256核对，填补launcher末次verify到独立close之间/tmp脚本漂移窗口。原launcher复制字节、plan/readiness/task SHA和source/evidence pins核对继续保留。
4. **9图归属**：close:48–52按当前A112源码9个固定截图名、child.batch构建精确有序路径，要求互异9个、batch以本次child UUID结尾、目录正确且真实PNG头，逐文件保存SHA/bytes。A112结果确有batch字段（入口:41–50），截图函数:201–205使用同一batch；没有虚构字段或借历史canonical图补数。实际图内容仍需后续可见证据review，包装器只证文件归属/完整性。

## 标准入口、额度与输入冻结

COMMAND固定为`node scripts/run-regression-tier.mjs full --only scripts/a112-table-core-scroll-regression.mjs`，count=1，无continue-on-failure；选择器只接纳manifest full中这一个真实入口。已只读对照regression-script-selection.mjs:5–39和runner:180–195，正确独立resultTier/路径为`full-only-a112-table-core-scroll-regression`及其selected latest，不覆盖或借用标准full latest。

launcher:54–60绑定docs12 active taskId=A220-R12/maxFullGateRuns0、targetedOnly、standardFullRunsUsed2、固定COMMAND、readiness planSHA/baseHead与任务SHA；运行前、后verify要求HEAD一致、strict clean及tracked脚本/config/backend/frontend/构建文件/docs12全集来源pins相等。node二进制也绑定固定SHA。PG、review及其他evidence输入按冻结SHA验证；第2次clean提交及正式plan/readiness的实际内容尚未生成/终审，不能仅凭这里的布尔字段宣称ready。

固定D/P目录预先不存在且canonical无遗留，脚本只有一次Popen，没有重试循环；运行结束也不自动重新调用suite。语法中tier是full，但有严格单项--only；不增加标准full额度。主A220 main9/10/full2/2、原18包12/18不因本依赖selected变化。

## 当前恢复后的runtime与运行期冻结

runtime函数只读验证既有基线daemon、原容器ID/状态/启动时点/image/mounts、原volume完整事实；再按PLAN.runtimeTransitionSha256绑定已批准事故恢复runtime-safe、isolated/application state SHA，核每个注册listener精确PID/端口/cwd/lstart及4个健康HTTP和指纹。它不会重启服务/容器或恢复旧PID。root当前提供的94725/95049、原8容器11卷应在未来具体plan和实际运行前后继续得到这些新鲜检查，不能从本静态报告推定现场已验证。

D中的冻结plan/readiness/task、执行器、runtime-before、intent均在Popen前完成。suite运行期process metadata和原stdout/stderr只写P私有目录；公开process/terminal/runtime-after/completion在原child.wait终态后写入。运行中额外手工改tracked/verification仍被合同禁止，不因包装器允许进度输出而解禁。断言或后置验证失败保存固定安全failure说明与私有trace，未将secret原串打印到公有结果。

## 正式父子证据与闭合判定

launcher从独立selected latest读取原字节，先保全旧latest身份、后要求new runId及精确scriptSelection。close:10–30将官方latest、私有after原字节、completion SHA/runId、terminal退出码/耗时/parentPID、复制的wrapper/冻结plan/task/readiness，以及父起止时段、诊断事件/entry脚本和invocationEvidence串成同一实际run。父PID必须实际消失且canonical不存在；不杀进程、不以pid数字存在冒充已终结。

close:17–20只接受一项预期内执行前缀，失败至多尾项1个，skipped/scriptBadCount精确；没有continue或跳过失败登记。若preflight没有新formal/child，包装器会失败并留下原终态/私有证据，不把旧latest或未执行A112填成新PASS，须由root按实际失败另行保全。

close:31完整保留10项：preflight、postflight、auxiliaryFixtures、processOwnership、dockerLeaseClosure、executionIntegrity、suiteLock prepared+committed、suiteIdentity cleanup/runtimeAccess/closed、secretScan ok+residueFree、perEntryOriginalState。诊断事件仍是pending-closure且只接纳redacted-tail/withheld合同，不把diagnostic当PASS。

A112只能从本entry.stdoutTail里唯一原始摘要找到带本runnerRunId的run-unique `verification/a112-<childRunId>-result.json`；子起止时间须落在该entry范围，未读取固定历史`a112-table-core-scroll-regression.json`作为当前证据。当前child.result/源码的同一finally明确计算ok；后续实际需要逐项复核：

- 27已登记自有单据、其中26已审核；对应25订单头+26订单行、通知头/行、唯一RESERVE、报价头/行，共56行。
- fixtureCleanup.ok及固定COMMIT receipt：56行、8单位预留、105表；已知写入、0未完成intent，原promise pending0，fence CLOSED/active0。
- actor.closed、报价精确owned graph absent，原105表保护、actor日志0、business graph0；序列增长保留及余额metadata补偿前进，不伪称未知旧值还原。
- 精确9个本次child图及原表格断言产生的完整child.ok。

allPassed同时要求父正式ok/exit0、无bad/skipped/setup error/terminationSignal、唯一entry ok/status0、10收尾和全部业务检查。safeToContinue也须10收尾+全部业务检查，不能仅用父safe闭合宣称全部业务清理安全。未知/失败保持false，不自动重试或增补full。上述均是当前源码的判定合同，尚无本次selected实际业务/清理PASS。

下一步仅在修后PG真实8项完整终态、旧schema/claim收束、来源第2次clean提交、正式plan/readiness/所有审查pins及当前两wrapper SHA绑定完成后，才具备讨论一次selected运行ready的证据。本静态marker不越过这些前置。
