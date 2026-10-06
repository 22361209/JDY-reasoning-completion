# A220-R11 单次运行封装独立静态审查

结论：**静态 review PASS，findings 0**。批准的精确候选为 `/tmp/a220-r11-run-once.py`，SHA256：

`ffb05136d825b5442cb06d85371a0e2005b21fde2f6b60b3931ce1c5d59ba0fb`

本 review 只覆盖此字节版本及以下固定调用参数：实际实现 HEAD `f6c55ce3f568413df0a05bd60225bc7bc4c1da49`、源码 review SHA `bb667d08358ebbcc93ce8f69ba0a2138bed9970e099f04c2d89ec4d8cb2f2ac5`。root 应按这两个参数运行普通 Python3，不改命令或参数、不开优化禁用断言。

我只读 wrapper/当前 runner 诊断调用和安全源码 review，并核对 wrapper/source-review SHA。未读取 private/runtime 密码文件，未执行 wrapper、suite、API/DB/Docker/进程动作。现有 22+14 门禁由 root 已确认，本报告不重复代称实际测试执行。

## 已核实边界

- COMMAND 固定为标准 area:security 的唯一 `--only scripts/a200-material-return-regression.mjs`；无 A202、continue、full、重试循环、自动恢复/重启。OUT 新建且必须不存在；首次实际 Popen 之后不再派发第二个 suite。失败明确 childStarted/requiresObservation。
- 执行前实际 HEAD 等于批准调用参数、严格干净工作树、当前 taskId R11；源码 review 精确 SHA、`review PASS`/`findings 0` 实际文字及当前 runner SHA 均匹配（已只读确认该 review 原文与 SHA，未要求不存在的 marker）。R10 RECOVERED receipt 固定 SHA、canonical 不存在是前置，没有引用旧 01d PASS 或旧 plan04 HEAD。
- current_pins 当前从 tracked scripts/config/backend/src/frontend/src/依赖文件/docs12 重新生成，明确包含新 R11 test；intent 保留本次所有 byte SHA、HEAD、review/wrapper SHA、固定命令和 frozen-task，结束后再次派生比较。不硬写或复用旧 1039 数量/旧字节。
- 私有 OUT 使用 umask0077/0700、新目录 exclusive；stdout/stderr 分别创建私有文件，子进程直接输出到两个 FD，无原文转发。公开仅 wrapper 自有白名单 running/completion/failure 元数据；原异常和解析后的含 tail 事件仅私有保存。
- LATEST 精确为 `verification/regression-tier-area-security-only-a200-material-return-regression-latest.json`。前后均保存真实字节及 exists/hash/bytes/runId；没有套用 close-v4 的多项 selected-N-digest 路径，也没有伪造或补写标准 latest。
- runtime 使用固定原 baseline SHA、明确 Docker binary/socket，完整对比原 daemon、全部容器和 volume inspect，保持本案原 8/11 合同；只读核后端/前端 health、固定 fingerprint、监听 PID/cwd，前后都记录安全摘要。原 baseline 原文未由本代理读取；审的是程序对固定原状态的比较合同。
- old_residue_absent 固定 R10 query SHA，使用已核 baseline 的 PG ID，限定 jdy/jdy_erp、REPEATABLE READ READ ONLY 和 statement_timeout；要求旧 A200 business/references 全空，只返回安全零残留摘要，无 DB 写入。wrapper 本身仅启动标准 suite，真实业务/清理由原 runner 负责。
- R11 事件从私有 stderr 解析；要求明确 event、diagnosticOnly、pending-closure、A200/tier/runId、准确字段集合、tail 上限及 withheld/redacted-tail 条件。事件保存为 private，公开只报告数量/invalidEvents，未将 childStatus 冒充正式 PASS 或 OS exit。

## 本轮发现及关闭

原候选 `aace0e0d...` 将 latest/诊断断言/pin 采集置于 completion 之前，且 Popen 后 fingerprint 失败会跳过 wait。这两处已在批准版本关闭：

1. Popen 后先保存 process.json 的 PID；fingerprint/附加 metadata 在局部 try 内，失败保留 metadata_error，继续唯一 child.wait，不自动重启子进程。
2. wait 返回立即记录真实 exitCode、PID、start/end、elapsed 和 metadata 完整性到独占 terminal.json；后续 latest/诊断/pins assessment 即使失败，实际 terminal 已存在，原日志仍保留。随后 completion.json 与 runtime-after-safe.json 是附加取证，不再承担唯一退出事实。

当前无未解决代码阻断项。wrapper 的退出码/完成摘要仅说明本次父进程和取证状态，**不等于 A200 或 R11 已通过**；root 后续仍须按 actual latest/runId/selection/时间窗、一次安全诊断、全部标准父闭合及原资源状态作独立证据判断。若 wrapper 被外部中断或 canonical/身份/未知写入未闭合，保留此次文件并先观察，不因 completion 缺失重跑。实际启动即使用本次唯一 selected 额度。
