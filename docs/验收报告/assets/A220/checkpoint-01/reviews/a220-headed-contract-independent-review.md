# A220 headed child-guard contract 独立只读审查

最新终结状态：第 03 轮直接合同实际 PASS；已独立读取冻结来源、运行 intent/completion/stdout/stderr。第 01、02 轮 FAIL 保持原记录。源码窄差异无新增 P1/P2；这次 PASS 只覆盖 55 个 headed 策略 VM 场景与原有真实 headless/控制描述符/签名 ledger 合同，不是实际 headed、PDF 或 ERP 验收。以下首轮结论按当时证据保留，末尾记载后续窄修与终结结果。

## 首轮结论（历史保留）

结论：新增合同源码窄审未发现 P1/P2 阻断问题；这不是门禁 PASS。本次唯一实际运行 `verification/a220/headed-guard-01/` 已由 root 报告为 FAIL：12.793 秒在原有 12 秒 timeout 处终结、无 stdout，14 项输入未变、canonical suite lock absent。不得据本报告把该实际 FAIL 改为 PASS，或推定真实子进程、控制描述符和 lease 收尾已完成；实际收尾以 root 的单独核验为准。本审查没有执行合同、浏览器、DB、API、Docker 或清理动作。

## 冻结来源与范围

- `scripts/regression-child-process-guard-contract.mjs` SHA256：`1a23ea13476bb6ec363e2c6d58d7bebe9407a83d996d3d89746b6be4d3d52456`。
- 被测 `scripts/helpers/regression-child-process-guard.mjs` SHA256：`9778b8f404a7eaa890460c433ce214060bcd9eb011b7deeced4d35e4a20c953e`。
- 本次只读复核新增 222 行：合同 521–739 行及结果字段 1256–1257 行，并核对既有真实 fixture 与收尾没有被改写。以上两个 SHA 已在本轮只读重算核实。
- 静态与 runtime guard 实现审查承接 `/tmp/a220-headed-static-review.md`，不扩展产品或历史任务范围。

## 新增 55 场景实际覆盖

合同 525–548 行从冻结的真实 guard 源码提取唯一匹配的函数与常量；实际运行对象包括导入时 proof、registry 路径解析、完整 argv 比较、文件身份与内容摘要、私有 profile、进程 envelope 和环境清理。缺失或重复提取会立即断言失败。

550–567 行的预期 headed/headless argv 是合同内独立固定值；574–579 行的预期 executable 路径也独立构造，没有从被测返回值反推期望。571–644 行虚拟化的是 process/registry/FS 等外部边界；真实身份摘要函数仍使用真实 SHA256。613–616 行验证打开标志，并统计打开/关闭描述符；652–657 行验证成功放行前重新读取 executable 内容；724–727 行验证身份漂移拒绝与描述符关闭。

静态逐项计数为 55：4 个平台/架构正例、8 个错误 entry/bootstrap proof、1 个捕获后 argv/env 变化、6 个错误 revision、1 个缺失 executable、5 个附加 argv、7 个顺序/尾部/profile 参数、5 个 profile 身份、1 个 profile realpath、3 个进程 envelope、5 个 executable/模式替换、8 个 executable 身份漂移、1 个危险环境清理。计数只在对应 exercise 完整返回后递增（645 行）；本次没有 stdout，不能把静态数目称为实际 55 PASS。

错误 proof 使用不存在 regular Chromium 的 fixture，验证其他入口不要求 regular 安装且事后修改 argv/env 不能获得权限（660–675 行）；合法 proof 捕获后不依赖后续可变 argv/env（677–680 行）。headed 拒绝 disable-gpu、headless、调试端口、扩展和重复参数（685–688 行）；既有 headless/disable-gpu 正例仍保留（654–656 行）。这些期望与本轮精确 A220 开放范围一致。

## 保留的真实链路与证据边界

原有真实 fixture 在 741 行之后，仍建立 execution baseline capability、签名 detached ledger 和私有临时目录；968–1001 行仍启动真实 `chromium.launch({ headless: true })`、验证进程组、打开 data 页面及关闭浏览器。1118 行后的真实受控子进程、继承 FD、环境与 watchdog 接线未改；1175–1180 行原有 12 秒等待仍存在，1190–1247 行继续断言控制 FD、嵌套进程、sealed ledger、唯一 detached watchdog 与空 Docker intent。1267 行之后原有 finally 仍尝试结束自有进程组、移除确切 ledger 和临时根目录。本次 timeout 是否走完这些步骤不能靠源码断言，需独立运行证据。

新增 55 场景不启动真实 headed Chromium，也未抽取 `invocationPolicy` / `guardedSpawn`：因此不动态证明 guard 新增“返回实际已验证 executable”到 spawn 的完整接线；该接线只有前一份静态实现审查，原真实集成仍为 headless。1257 行输出模式明确写为 `actual-guard-functions-with-virtual-external-io-no-headed-launch`，没有冒称真实 headed 或 PDF 验收。

执行边界：整个合同包含原有真实 headless、进程组与 lease fixture，并非纯 VM 测试。此前支持在无其他 suite 并行、冻结输入下由 root 唯一运行一次，只表示未发现新增源码阻断。该次已经实际 FAIL；本报告不授权或建议自动重跑，不把 timeout 归因为任一未证明步骤。原始失败、收尾和后续处置由 root 保留并管理。

## 后续极窄复核：第 02 轮诊断与第 03 轮期限修正

以下为 root 后续明确授权的窄复核，承接以上结论，保留第 01、02 轮 FAIL。没有执行任何门禁。

已直接读取 `verification/a220/headed-guard-02/{intent,completion,postfailure-readonly}.json` 及 `stderr.log`：第 02 轮输入合同 SHA 为 `7968a9d81ad9adeb8bf9e304284255b03805fdba9835dffc8376df115dbdeb26`，实际 exit 1、12.756 秒，14 个输入未变。固定子阶段记录显示 health-ready 4639 ms、browser-ready 6104 ms、page-ready 7765 ms、browser-closed 7781 ms、sync-probes-done 10310 ms、reparent-exit-start 11945 ms；原 12000 ms 等待在 elapsed 12002 ms 超时，child exit 和 control FD close 都尚未观察到。该日志支持串行前置工作已消耗原预算，不能凭此断言 reparent 死锁或后续一定会完成。独立失败后摘要记录 matchingProcesses 与新临时根均为空、canonical suite lock 不存在；这是记录中的后验观察，不是本代理新做的现场进程采样。

新冻结合同 SHA 为 `5459acd0bea271f8ba20f92b83cc86570fa2a191604654100a764841cbfb0891`，实际 guard 仍为 `9778b8f404a7eaa890460c433ce214060bcd9eb011b7deeced4d35e4a20c953e`。已将新源码在内存中仅逆向去除 1220–1224 行注释/常量并恢复两处 12000 字面值，其 SHA 精确回到上述第 02 轮输入 `7968a9d8…`。因此相对第 02 轮，新增变更确实只有 deadline 常量及依据注释、sleep 和 timeout 诊断引用同一常量；未修改原断言、cleanup 或能力范围。

1224、1227、1229 行统一采用 `guardContractDeadlineMs = 30_000`；1238–1240 行仍等待 direct exit 与控制 FD close，1242 行之后继续原 ACK 与全部断言，1328–1350 行 finally 保持原样。30 秒只界定这一个 fixture race 的期限，不承诺 VM 前置、ACK、同步步骤和全部清理构成整个脚本的严格 30 秒全局上界。窄修无新增 P1/P2，可以由 root 按授权运行第 03 轮；其实际结果待另行读取，不能提前称 PASS。

## 第 03 轮终结证据（最终）

已独立读取 `verification/a220/headed-guard-03/{intent.json,completion.json,stdout.log,stderr.log}`。intent 绑定合同 SHA `5459acd0…`、guard `9778b8f4…` 及 14 个完整输入；completion 记录 `2026-10-05T20:26:13.378213+00:00` 至 `20:26:26.937873+00:00`，13.559 秒、exit 0、`inputsUnchanged=true`、`changedInputs=[]`、canonical suite lock 不存在。stderr 为空。

stdout 的 `ok=true`、`a220HeadedPolicyCases=55` 及明确的虚拟边界模式与审查范围吻合。真实阶段到达 browser-ready 5503 ms、page-ready 7189 ms、browser-closed 7203 ms、reparent-exit-start 11316 ms、reparent-exited 11537 ms、child-report-ready 11561 ms，随后完整合同返回成功。最终字段确认 `trustedPlaywrightLaunchCompatible`、`nestedControlDescriptorInherited`、`detachedSpawnLedgerClosed`、`detachedSpawnBlocked` 全为 true，`descriptorRetentionMs=0`；结合未改动的原断言，支持本轮真实 headless、控制 FD、signed ledger/ACK 合同闭合，而不只是阶段日志到达。

最终结论：本次极窄修正与第 03 轮直接合同证据可接受，无新增 P1/P2；前两轮实际 FAIL 没有改写。实际 headed 启动、PDF、ERP 权限业务、area/full 均不在本次通过结论内。本代理仅只读核验并更新此临时报告，未运行门禁或修改仓库；本轮审查结束。
