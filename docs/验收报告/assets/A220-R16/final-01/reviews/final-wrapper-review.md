# A220-R16 单次 selected 包装器增量最终审查

A220_R16_SELECTED_WRAPPER_AND_PLAN_STATIC_ACCEPTED

结论：**首次 3 项阻断均已关闭，本次增量静态审查 0 阻断。** 接受下列精确两 wrapper 与未变计划用于已授权的单次 A163 selected；实际 readiness 尚不存在、selected 尚未启动。本结论须由 root 将最终 wrapper 和本 review SHA 钉入实际 readiness，并通过执行器既有干净来源及新鲜 runtime 前置后使用；不是实际业务/清理或 R16 验收。

本次只读修后候选、原计划、诊断直接源码及必要来源 SHA；未执行包装器、语法检查、测试/门禁、Git、DB/API、浏览器、进程或运行态探测，未读 private、未改 repo/verification。首次阻断稿保留原字节。

| 绑定对象 | SHA256 |
| --- | --- |
| /tmp/a220-r16-run-selected-01.py | `3151c38d21e2adf80ffc3e61c94d23b5a228fd6000c9d6bc879a2ca5bf6f0347` |
| /tmp/a220-r16-close-selected-01.py | `222cb367a8ba71df76944a8635fdaa8fc0009e163655a7d453a4b0bb70a4908c` |
| verification/a220-r16/selected-plan-01.json | `22844d41294c9dcd3ea662ec3ead5b82d871731b520df9f228e6e6d5d8c39102` |
| 原首次阻断稿 | `2ed5cede5c6346fa9a9985c9089bcc192b184cde257cde5ae4a91f4a99d0e717` |
| 当前 docs12 | `fd50906db74a50b38ce1c8acd75081c0d8e1dd33ecbdf2f8fbd9571a8e82780e` |

计划 baseHead=`8fb1df1736fc4fb9db4a3f76d37cf9a2fd8b41a1`。本代理未运行 Git，HEAD/严格干净由 root 和实际执行器核验。原 1050 source/9 evidence 的独立核对结论随未变 plan 承接；本次另确认 A163 `ad7ad2e1e1ebd72bcbef5afc68182feb48368bf5f86ef70326b4dc185e4dc44f`、R17 合同、owned helper 与计划仍同字节，不重复 142 离线或历史业务。

## 三处修正核对

1. run 第 5 行已精确改为本次 `selected-plan-01.json` / `selected-readiness-01.json`，不再访问不存在的 04。输出和私有目录仍唯一 01，一父 Popen/原 finally wait、无重试和目录排他保持。
2. wait 返回后，run 第 86 行先保存原 terminal 的 PID/exit/end/elapsed/累计4，再第87行保全私有原 latest-after，之后才处理 process/identity/metadata 与诊断、来源和 runtime assessment。close 第5–6行从该原 after 读取并先写 parent 副本，第9行起才核 canonical latest 和 completion hash；后续断言失败仍保留原父证据，summary 默认安全拒绝。
3. close 已恢复原 terminal/process/completion 的 PID、exit/end/elapsed 与累计4等值；四份冻结对象 SHA、readiness→plan/HEAD/run wrapper、任务身份、精确命令与 selection/resultPath、正式父→原 run 时间和 child generatedAt/batch 窗口完整绑定。诊断数量/脚本顺序与正式 entries 一致，逐条同 run/script、diagnosticOnly/pending-closure。诊断 tier 比较 `p['tier']=='full'` 正确：runner 第591行传的是请求 tier，**不是** `full-only-a163-cash-transfer-regression` 结果后缀；未错误强制诊断原 childStatus 等于父清理后的最终 status。

close 在复制 native child 前明确要求父 secretScan 的 ok/residueFree 都通过；随后严格比较 native 末4000字符、fresh generatedAt、batch 秒级窗口及 sealed/nonpartial invocation。没有尝试从截断 tail 宽松解析完整 JSON，绑定不符仍拒绝。

## 承接及启动条件

- COMMAND 仍为 `node scripts/run-regression-tier.mjs full --only scripts/a163-cash-transfer-regression.mjs`，唯一入口/count1；targetedOnly=true/newStandardFull=false。运行 strictClean、十项父收尾和 no-retry 保持；标准 full 已用仍 4，本次没有第五完整 full。
- 首次已核的清理条件无变化：4 actor/tenant 与角色完整 CAS、精确自有日志集合、外部 baseline/final1 的 PG 原行文本摘要相等、原 public 禁用业务保留和编号推进。外部异常不声明合法，不改原四次 FAIL，不声称全库零业务行。
- 原 runtime 接口及恢复 proof `35ab713e1fc1f44d92487599f79d4ac944837c9abd90951f406361c5e241afca` 不变，执行时必须实际核原8容器11卷、监听4725/5030及cwd/lstart、既定指纹和app/runtime-state；本静态审查不是新的运行态证明。
- root 生成 `selected-readiness-01.json` 时须使用上表精确 plan/run/close SHA、当前 HEAD、ok=true、independentConcreteReviewAccepted=true，以及本最终审查实际文件 SHA 的 reviewPin。run 接收该实际 readiness SHA 为显式参数，并在父启动前重核全部 pins、任务、142 来源与 runtime。不得把首次阻断稿当接受稿、使用空 reviewPins 或未完成 readiness 启动。
- 终态后仍需独立核本次正式父/native child/自有清理/外部完整集合保持和两张新图。`independentVisualReviewPending` 保持；1440×900/390×844 文件检查不是目视验收。任何失败只保全和按已授权边界处理，不自动重放。

本次接受范围仅为修后执行合同：R16 full0，主 main11/11/full4/4、12/18及历史日志来源未知保持；无新 full/主提交额度或提前 A220 完成结论。
