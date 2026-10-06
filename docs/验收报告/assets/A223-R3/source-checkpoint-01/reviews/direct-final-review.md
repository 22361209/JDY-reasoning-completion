# A223-R3 直接合同与构建实际结果独立审查

结论：PASS（仅源码实施 + actual-module 直接合同 + 前端构建证据），无阻断。本结论不等于 R3 整包验收或 A58 真实业务 PASS；actual A58 尚未执行。原 launcher03 FAIL、HTTP 完成缺口及因果未定保持，standard full 0，本报告不扩大运行额度。

本代理只读 verification/a223-r3/direct-build-01 公开安全证据、当前源码/已审候选与 docs/12，重新计算文件 SHA/来源差集；未读 private 日志/凭据，未执行任何测试、构建、DB/API、浏览器或进程操作。唯一写入本报告。

## 当前实现与来源绑定

- 当前 frontend/src/services/systemApi.ts 与已审 /tmp/a223-r3-systemApi-candidate.ts 逐字相同，SHA-256=517720a63d0fde9c8b7a925b4b51cea88edf5d7727ec6b951fdacdedf8523f6e。
- 当前实际合同路径为 scripts/a223-reset-response-body-contract.mjs（不含文件名中的 r3），与 /tmp/a223-r3-reset-response-body-contract-candidate.mjs 逐字相同，SHA-256=ccb14cac22fbd9ccde30cb7af617082168e8ad10eee32a06399865679ad384b3。与 docs/12 允许路径和实际 process.command 一致。
- 与已审旧生产来源 f7d86f955c8ca1c7c28a7489636f51a81b509e13002e504c11a036b538f2ec40 的唯一生产差异仍是 resetManagedUserPassword 成功返回前 await response.text()。请求 URL 编码/PUT/headers/密码字节、WriteResult、非成功 parseErrorMessage、catch、其他函数和无 retry 均不变。
- frozen-source 的 baseHead=e196311dbfe1d66a15d6e3c0dbc5f342574c28e5，startedAt=2026-10-06T15:01:15.508828+00:00。实际冻结 1044 路径，包含生产与新合同的上述 SHA。重新逐项 hash 对比只有 docs/12-当前批次验收清单.md 改变，其余 1043 路径全部匹配。
- docs/12 冻结 SHA=d3ae477fb7f407d0288ff3fde6aa8fe1e5773bcb0e6d2fca7cacebe4e8839127，当前 SHA=a9bd25379bcdff499a8b0a48aebfbd6edaf56322f24b2f16075316af756e17e5；当前 mtime=2026-10-06T15:02:03.323521+00:00，晚于 collector-failure-safe 保存时刻 15:02:03.322974。direct-final-safe 明确该差异是 first collector terminal 后的 journal，当前正文确为“一次门禁采集修正”，未扩生产范围。不能把该例外表述成全部 pins 一字未变。

## 一次实际直接合同

实际 command=node scripts/a223-reset-response-body-contract.mjs，cwd 为当前 repo，process PID=1690，开始 2026-10-06T15:01:15.511499+00:00；terminal 结束 15:01:15.721706，exitCode=0，elapsedSeconds=0.21156974998302758，stderrBytes=0。公开 reset-contract-result.json 的完整文件 SHA 与 terminal.stdoutSha256 完全相同，直接绑定本次 stdout，不是历史固定结果。

结果 ok=true、count=16、16 个唯一 case 均 true；sourceSha256/contractSha256 与冻结及当前原字节一致，compilerVersion=5.9.3。观测 fetchCalls=16、textCalls=15、jsonCalls=0、deferredBodies=1、bodyRejections=3、fetchRejections=1。bodyRejections 是聚合计数，其中含 1 次真实同步 throw，不应描述为 3 次 Promise rejection。

实际覆盖 held 200 body 不提前返回、204/空 200/非 JSON 202、成功 body 拒绝与同步 throw、错误 body 拒绝、fetch 拒绝，以及 message/detail/reason/error 优先、普通文本空白、损坏 JSON、未知 JSON 字段、空错误 fallback。每例保持一次 fetch、text 次数、没有 json 依赖、请求 username 编码与 password 原字节、原返回形状及不重试。

合同编译/VM 执行整个实际模块，使用真实 reset 导出和私有 parseErrorMessage，没有复制函数。fetch/text 是模型：本结果证明方法 Promise 顺序、错误解析与请求/返回兼容，不证明 Chromium/CDP、response.finished、DB/Redis/认证/围栏/UI 或精确清理。项目类型检查由后述 build 提供，不能由 TypeScript transpileModule 代替。

## 两次实际构建必须分别保留

第一次由 executed-wrapper.py 启动 npm run build，frontend-build-process 记录 PID=1691、cwd=repo/frontend、开始 2026-10-06T15:01:15.513615+00:00。wrapper 在等待 child 后要求 stdout 同时含命令回显和 built in，命令回显检查不成立即抛 assert，尚未写 frontend-build-terminal.json 或总 result-safe.json。目录中缺少这两个预期终态与实际代码顺序一致。

collector-failure-safe 明确 wrapperExitCode=1、viteBuildCompletionObserved=true、typeErrorCount=0、commandEchoObserved=false、childExitCodeRetained=false，并保留 stdout/stderr SHA。不能从 Vite 完成输出或无 TS 错误自行填第一次 build child exit=0，也不能将采集器拒绝改称实际产品构建失败。root 说明 npm notice 在 stderr；本代理未读取原日志，不把该来源位置当作独立检查事实。

第二次为必要终态补采，native-build-terminal-safe 记录精确 npm run build / frontend cwd、native exec chunkId=7682c2、exitCode=0、wallTimeSeconds=5.64119875。保存的工具片段实际含 vue-tsc -b && vite build、Vite 274 modules、built in 1.82s，并保留大于 500 kB chunk 警告。故可承接本次项目类型检查/生产 build 完成，但工具输出 outputTruncated=true、originalTokenCount=3739，不能冒称这是完整原始日志；警告也没有消失。

direct-final-safe 正确记录 buildActualRuns=2、firstCollectorFailed=true、contractActualRuns=1、nativeBuildExitCode=0。没有重跑已通过 16 项；此次补采修正在 docs/12 已明确说明。不能把两次构建压成“一次完整 exit0”，也不为既有 bundle warning 扩范围。

## 当前合同与未完成责任

当前 docs/12 taskId=A223-R3/taskState=in_progress，允许路径包含单行 systemApi、新 direct 合同及必要治理归档，maxFullGateRuns=0。文档仍要求 strictclean 新 HEAD 后的一次精确 selected A58 以及完整创建/普通仓管拒绝/退出/reset 完整 200/新代际/新密码角色账套登录/退出、图/DOM、普通身份 wrongCAS/精确清理/creator closed/父十项。direct-final-safe actualA58Executed=false 与本次仅 direct/build 的入口一致。

因此本阶段可以承接实现与直接门禁，不可据此提前接受 R3、R1 或 A220。前端 body 等待修复是否解决原 timeout 尚待真实补验；原失败与恢复边界、A220 full 1/1 不被本审查重写。

## 公开证据 SHA-256

下列路径均位于 verification/a223-r3/direct-build-01/：

| 文件 | SHA-256 |
|---|---|
| frozen-source.json | a2ac35612fdc13c3bea9341363f1b0dc721a89367a8c1e84bb918993ea8b9b62 |
| executed-wrapper.py | 8ae43b26ecc65bec9178614078537a0970bbc85c899b0a2db6b461b8a7ca65c7 |
| reset-contract-process.json | cab598be6969e8aeefa245f9042cfe5817af82ebfa40f4657872bbd85d74f829 |
| reset-contract-terminal.json | 9fdc6d0e629935f0a88ff6666be43ac06cc38307beccb2b2426fadca771742d2 |
| reset-contract-result.json | 14bad04a76311444fcded55f4629a81d2ca0cd08e4d70cfec974ce8946b1f9f4 |
| frontend-build-process.json | d12bacf5d899692d99736b10b5e02fece93b710582f403d363cc3417801ca5ff |
| collector-failure-safe.json | 726294fbd7015bea2cc1f93fc79608b5f1335c6d34f7dc71e204c810e6d02c45 |
| native-build-terminal-safe.json | a2e2d2e11b02edc22349bf58a3ed519cdeaa12b025cdda6b1e981a1421f1cc0b |
| direct-final-safe.json | 52dd38a8ebfcae06d64b54f0798fd1bec71b5f99380c92690f2f7b3f8c719caf |
