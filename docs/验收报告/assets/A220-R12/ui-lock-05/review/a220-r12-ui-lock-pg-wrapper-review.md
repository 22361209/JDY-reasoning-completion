# A220-R12 自有编辑锁 PG 包装器增量独立静态审查

A220_R12_PG_WRAPPER_STATIC_ACCEPTED

结论：当前包装器静态接受，0 个剩余阻断。仅支持当前 R12 合同内一次 run `9875bfded28a4ad0b904988d865d72ae` 的 PG 直接合同，所有新鲜运行态/claim/review/source 前置必须由 root 执行时实际成立。本报告不是 PG 实测结果或新增 selected/full 授权。本代理未执行任何候选、测试、DB/API、进程或 Docker 动作，未读取 private 基线。

## 精确冻结对象

| 对象 | SHA-256 |
| --- | --- |
| /tmp/a220-r12-run-ui-lock-pg-contract.py | `282c8ffe2948c1e685b8852b31b3db5174ba171490b6fc09a0b30c3ab1b575d7` |
| scripts/a112-owned-fixture-pg-contract.mjs | `67afde93bf69386f51a9316e49f4ea13445623ba9e5aa2fd2cb0c39dbd1bd9b8` |
| scripts/helpers/a112-owned-fixture.mjs | `46718032cd8b0fb2cc5f34753112fc91b09452f48c5901ff61795e25c5ded37a` |
| scripts/a112-table-core-scroll-regression.mjs | `2b9efd28cf1c75fb3fd6ca30d142edf8c0ed286fc1e5dbc53da8bf053500e68e` |
| scripts/helpers/regression-preflight.mjs | `5646d4641a6af881e9a56247703f1566e6cabc4ed7c550d54f49b7e339a5c488` |
| scripts/a112-owned-fixture-contract.mjs | `e3fcccd52794e86ce7f7b01889cbc9607c77c33b0008a2ba3e62dc02fefadccb` |
| docs/12-当前批次验收清单.md | `d9d7f1acc9851f80122422680a1c1585cad7f4319620abd948656b30a531d178` |

HEAD 精确为 `0aa9411ece373bb2cf6407287d5c6e6882382b91`。包装器使用六个候选 source pins；它不是全 tracked 自动扫描器，root 运行期全部 tracked 冻结仍是已明确的执行前提。本报告不要求新增通用框架或扩大 pins 机制。

## 增量与运行态绑定

已对比原批准 /tmp/a220-r12-run-pg-contract-02.py（`21e1ac46de880b56297496ebfb66efd5e1961ac190323eb518e3f1e4ef1d66f8`）。增量为新 run/output/private/review 路径、HEAD、13 checks、恢复后 app-state/proof 及注册组 verify；原唯一 Popen、guard、原始终态、异常保全和 release 合同没有放宽。

恢复后公开 proof SHA 为 `35ab713e1fc1f44d92487599f79d4ac944837c9abd90951f406361c5e241afca`，app-state `9772b7e4610194a998d92dc1749de661541f72169d9daa8347e6d1967575a3c7`，isolated-runtime-state `38e9612503d5141378f4864e18819d5d246ec62621ef80a80704c15ef0ed0d3d`；当前文件 SHA 已只读核对。proof 无旧 listeners 字段，改为调用已有 isolated-app-process.py verify backend/frontend 合理：其验证原注册 supervisor 身份、进程组、监听 PID 归组和 cwd；包装器另读取唯一监听 PID/cwd/startedAt 冻结，并在运行后逐项比较。没有把 supervisor PID 冒充 listener PID。

固定 fingerprint `1123fefb5b7d54a5c0fbd684b9aec349f4309479926cd98333f9e7d850504505`、system UP 与 actuator UP、原 Docker daemon/PG CID、原 8 容器11卷完整身份继续检查。原私有 Docker baseline 只换应用恢复后的公开绑定，没有重设原容器/卷基线。

原候选仅设置环境变量不能禁止当前 Python 动态 import 生成 pyc，这一具体点已修复：最终 import sys＋sys.dont_write_bytecode=True 在动态 import 前生效；PYTHONDONTWRITEBYTECODE=1 同时传给 verify 子 Python。root 计划外层 python3 -B 启动与此一致；不依赖已经存在缓存。

## 一次启动、来源与安全终态

新输出或私有目录存在立即拒绝。固定 Node 实体 SHA `84db1fd4614aca4dd5317f06694a5c42f38597c0efd743de509041bf32daadbc`、SuiteClaim 源 SHA `e4f5bcf58db0e5ea93a594ccef59ebd56ff0e109fce3da79c8924a5d8ff00ae8` 保持。主端 SuiteClaim 的 operationId=run、kind=A220-R12-PG、workspace/root、pid=当前 wrapper；PG 子端核 owner 中这些字段及 pid=process.ppid，彼此一致。

启动前读取两份当前 review marker 与精确 PG/helper/self SHA，冻结 source/review pins；紧邻唯一 Popen 再比较 source/review/HEAD/Node/claim 源，argv 传被冻结 PG/helper SHA。私有 stdout/stderr 与原 child PID 保存，原 child wait 返回即先落 wrapper-child-terminal，再要求实际 result 的 run、ok、13 checks、removed、unknown=false、105 原表和来源一致。随后核输入/运行态/原资源，再落成功终态并沿 exact owner/devino 释放 canonical。

失败不生成新 child、不重放 SQL、不自动清理 schema：保留已知 child 句柄等待原终态，仍未终结则真实记录 childTerminal=false/PID；claim/private 保留。已经成功 release 后证据写失败，则按 held=false 记录 releaseConfirmed，而不伪称保留 claim、不重获或重放。未知状态不能因静态 PASS 而放行。

实际 PG 未运行，13 项/105 表保持及 schema 删除都需真实终态另审。模型 9 owned 行与 selected02 真实 58 行严格区分；R12 未最终验收，main9/10/full2/2、原失败和原18包12/18保持，无新 selected/full。
