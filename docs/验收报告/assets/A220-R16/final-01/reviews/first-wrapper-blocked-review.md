# A220-R16 单次 selected 包装器与计划静态终审

结论：**当前候选有 3 项具体阻断，不能作为启动批准。** readiness 尚未生成，selected 输出目录尚不存在。本审查未运行包装器、tests/gates、Git、DB/API/浏览器/进程/运行态探测，未读取 private，只读指定公开文件与直接相关源码；唯一写入本报告。原 142 离线和 R17 源码审查按其精确来源承接，不重审历史业务。

## 候选绑定

| 对象 | SHA256 |
| --- | --- |
| /tmp/a220-r16-run-selected-01.py | `4e6ff2b3a0c2531c1f2816221f8822d216c133461716b254edf579ea04edb3be` |
| /tmp/a220-r16-close-selected-01.py | `654dbd874824274d39d0139be6208354aecfae9a293d48a4918552a22c907a54` |
| verification/a220-r16/selected-plan-01.json | `22844d41294c9dcd3ea662ec3ead5b82d871731b520df9f228e6e6d5d8c39102` |
| docs12 当前任务 | `fd50906db74a50b38ce1c8acd75081c0d8e1dd33ecbdf2f8fbd9571a8e82780e` |
| A163 当前源码 | `ad7ad2e1e1ebd72bcbef5afc68182feb48368bf5f86ef70326b4dc185e4dc44f` |

计划 baseHead=`8fb1df1736fc4fb9db4a3f76d37cf9a2fd8b41a1`；本代理按任务禁止 Git 查询，没有另作 HEAD/工作区探测。候选 run/close 会实际复核该 HEAD 和 strict clean。1050 个 source pins、9 个 evidence pins 全部逐项文件 SHA 相符，当前 docs12 精确匹配计划。

## 必须修正

1. **run 第 5 行仍引用 R12 模板序号 04。** 实际已审文件是 `verification/a220-r16/selected-plan-01.json`，但代码读取 `selected-plan-04.json` 与 `selected-readiness-04.json`；前者不存在。将两个常量精确改为本次 01 对象，再由实际 readiness 绑定修后两 wrapper SHA。不要为了迁就模板另造 04 计划或使用旧对象。

2. **原终态及父原件保全仍排在可失败的旁支之后。** run 第 84 行唯一 wait 返回后，第 86–88 行先写 process/identity/metadata，才在第 89 行写 terminal；任一旁支写入失败会丢失明确原 exit/time。应先生成并落盘 terminal，再写这些补充。close 第 5 行在复制父之前先断言 canonical latest 与私有 after 一致；若发生漂移，关闭程序会在 try/summary 之前结束，未保存本次父副本。应以 run 已保存的 `latest-after-private.json` 原字节先写本次 `parent-result.json`，再在受保护 assessment 中核 current latest/recorded hash，失败仍保留原件与安全拒绝。此项仅调整已有证据写入顺序，不增加运行、恢复或 retry。

3. **close 缺少已接受 R12 模板的终态、来源链和父时间绑定。** 当前只读 completion，未读取 `terminal.json`、`process.json`；也未验证冻结 plan/readiness/task、executed-wrapper 与 intent 的 SHA 等值，未验证正式父窗口包含于本次 intent→terminal，未验证诊断条数/顺序与实际 entry 对应。仅 `runId != latestBefore` 加 child generatedAt 在 entry 内，不能排除拿另一个后续父结果给本次 intent 结论。最小修复是恢复现有模板绑定：
   - terminal 原字段与 completion 的 parentPid/exitCode/endedAt/elapsedSeconds/额度完全相等，PID 再等于 process.pid；done/latestAfter/formal runId 同一。
   - frozen plan/readiness/task、executed wrapper 的 SHA 分别与 intent/plan/readiness 固定值相等，baseHead/task/精确 command/scripts/count/targetedOnly/newStandardFull/full累计事实一致，formal.resultPath 等于本次单项 latestPath。
   - intent.start ≤ parent.start ≤ entry.start ≤ child.generatedAt ≤ entry.finish ≤ parent.finish ≤ 原 terminal.end；现有 batch 秒级窗口检查保留。
   - 已保存 diagnostics 与 entry 数量、顺序、runId/script、真实 result tier、diagnosticOnly/pending-closure 对应；不要求 diagnostic 原 childStatus 必须等于最终正式 status，也不把诊断当接受证明。
   这些都是已有执行合同的直接等值核对，不能因新 close 更短而删去。

## 已核对正确的部分

- COMMAND 精确为 `node scripts/run-regression-tier.mjs full --only scripts/a163-cash-transfer-regression.mjs`，scripts/count=唯一 A163/1。只有一个 Popen、metadata 失败局部捕获且原 child.wait 在 finally，无自动 rerun/recovery；独立 D/P 目录要求不存在。targetedOnly=true/newStandardFull=false，标准 full 累计仍 4；本次不是第五完整 full。
- `full-only-a163-cash-transfer-regression` 与现有单脚本 basename suffix 函数相符，latest 路径正确。tier=full 使现 runner execution baseline strictClean=true，close 显式同时检查 complete/strictClean；十项父闭合未放宽。
- 原 142 结果 SHA `02a6c6d74689f15a7e700f23b0f641f6e4b4e5fd2d8458c16471110119d02405`、receipt `76b41957c68191daf5e7ee4d7653b0666b2353b0814d12e7b1a015bbece524ff`、R17 review `80284ec8a0734a14e9002d1d5d1bfe7ad0f7b3aab9b0e88f2805cfd18a458d71` 均在 evidence pins；142 的 A163/helper sourceDigests 与当前计划相符。VM 合同不是新真实 PG/资金/页面验收。
- runtime() 延续已接受 R12 接口：原 daemon/private baseline SHA、容器完整集合/inspect 字段及 volumes、A207 app/runtime-state SHA、精确 4725/5030 监听/cwd/lstart、四 URL 及双 health 的 `1123fefb5b7d54a5c0fbd684b9aec349f4309479926cd98333f9e7d850504505`。公开恢复 proof SHA `35ab713e1fc1f44d92487599f79d4ac944837c9abd90951f406361c5e241afca` 相符，记录原 8 容器/11 卷保持。未读取其私有基线，也未重新探测；执行时实际核验仍必需。
- A163 实际写盘和 stdout 都是完整 `JSON.stringify(evidence,null,2)` 加换行，runner 保留 redact 后末 4000 字符。以 native 完整 JSON 的精确末尾、fresh generatedAt/batch、sealed invocation 与时间链绑定正确；不要在截断 stdoutTail 中寻找完整 JSON。严格尾部不等应拒绝，不能宽松解析为成功。当前主要缺口是上项父→原执行终态的外围绑定。
- close 所用 cleanup 实际字段存在且含义相符：9 个真实布尔项、pendingRequests/pendingBrowserWrites0、无 phaseErrors/unknown；`ownedExactRestore` 三表顺序为 cash_transfer_fact→cash_transfer→md_financial_account，完整行/精确 fact/未知依赖拒绝/独立空读回；精确日志 ID 集合与计数、actorRowsAbsent；owned controller 的 4 registered/drained/closed actors 与 1 numberedDocument 均是该入口真实合同。
- 外部 baseline/final=1、64 位摘要相等和 originalRowsPreserved=true，来源于新 A163 对 PG `to_jsonb(l)::text` 原行文本的完整集合比较，不经过 JS Number。该候选允许保护当前非零异常，不宣称其来源合法，不删除旧日志，不证明中间每一瞬间或全库零变化。
- 公共禁用业务保留、编号推进是原 A163 合同；actor/角色/tenant 闭合不能写成全部公共业务删除。两个批次后缀截图及 1440×900/390×844 PNG 尺寸检查只是文件绑定，必须保持 independentVisualReviewPending，随后独立查看本次两图。

修后只需对上述明确差异及最终 SHA 做增量审查，再核实际 readiness；当前不发静态接受标记、不声称已启动或真实闭合。R16 full0，主 main11/11/full4/4、旧四次 FAIL 与 12/18 保持。
