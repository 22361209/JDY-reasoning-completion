# A220-R12 PG 针对性合同包装器独立静态审查

结论：**A220_R12_PG_WRAPPER_STATIC_ACCEPTED**。当前冻结候选无剩余静态阻断。仅接受 root 在当前 R12 合同、具体 PG 合同独立 review 及全部新鲜前置成立后使用本 once 包装器；本次未执行 PG、测试、API、进程或 Docker，也未读取任何 private/runtime 基线原文。静态 PASS 不等于数据库实测、标准 selected 通过或新增预算授权。

## 最终冻结字节

| 对象 | SHA-256 |
| --- | --- |
| `/tmp/a220-r12-run-pg-contract.py` | `8bc7bab6546c2880b56033ca22fc0080c6d5e914808f2be5141d7782c052cf0a` |
| scripts/a112-owned-fixture-pg-contract.mjs | `b358385340180e2ccb3180d03043b8d70d99f05f8b755d602cf36fd96989b755` |
| scripts/helpers/a112-owned-fixture.mjs | `9a25187b8645dbfc777415ce158bb69c80a174477638ccf0b64b199022efdc52` |
| scripts/a112-table-core-scroll-regression.mjs | `1f8ec364f3a4fd86fbdb12edcd39f27b27f731c5f087158b44304cea8fc68724` |

实际 Git 只读核对 HEAD 为 `827b3235d8694de9f2c020f4945c50ccb2a97858`，与 wrapper 完整 SHA 前置一致。此处允许的是独立评审后的未提交精确候选；没有把本次源码准备称为 clean HEAD 下标准 selected。

## 启动、归属与来源

- once run 固定为 `1407385bb11742e485766c83f302fe3d`；公开输出目录及私有日志目录存在即拒绝，只有一个 Popen，未提供重试入口。
- 复用原 SuiteClaim 的独占原子 acquire 和原 owner/inode release。operationId 为合法32hex，kind 设置 A220-R12-PG，workspace 由既有实现固定为本项目，pid 为 wrapper PID。PG 子程序执行 SQL 前读取同一 canonical owner，并逐项要求 operationId、kind、workspace及 `claim.pid===process.ppid`，父子绑定一致。
- SuiteClaim 源实际 SHA `e4f5bcf58db0e5ea93a594ccef59ebd56ff0e109fce3da79c8924a5d8ff00ae8`；Node 使用固定 Cellar 路径 `/opt/homebrew/Cellar/node/26.5.1/bin/node`，运行前核 `84db1fd4614aca4dd5317f06694a5c42f38597c0efd743de509041bf32daadbc`。本代理核源码中这些硬绑定，不启动 Node。
- 具体 PG review 须含 PG/helper 当前 SHA 和接受 marker；本 wrapper review 须含本 wrapper 实际 SHA 与接受 marker。保存 source/review pins 后，在 Popen 紧邻位置再次比较全部 pins、两 review、完整 HEAD、Node及SuiteClaim来源，启动 argv 传冻结 PG/helper pins，不重新计算一个新值当“已审”。子程序自身再对实际读取源码做精确等值校验。

## 原运行态保护

新鲜前置固定原 daemon、完整容器ID/状态/启动时间/image/mounts、11卷完整identity以及真实 SQL target postgres CID，清除 DOCKER_CONTEXT，并明确绑定 Docker socket。原 app-state SHA `b86fb6ed2df058c212e112d1ead92359722ebab49025194e3efb813699d11d5f`、isolated-runtime SHA `38e9612503d5141378f4864e18819d5d246ec62621ef80a80704c15ef0ed0d3d` 也须相等；私有原基线由 wrapper 执行时读取，本代理没有查看。

公有恢复后 proof SHA `977c9454064dbf74dda1201e465f5e39683eda325088b6804d1cdd6cc87774b2` 已与文件实际一致；wrapper 对照其 backend94725/frontend95049、cwd、startedAt 精确 listener 身份。system health 要求 UP 和 fingerprint `1123fefb5b7d54a5c0fbd684b9aec349f4309479926cd98333f9e7d850504505`，启动前另核 actuator UP。PG 后再核同 listener身份/system health/app-state/runtime和原8容器11卷，来源/runtime验证结束之后才释放 claim。没有重启应用、停止服务、重置数据库/卷动作。

## 原 child 与终态保全

此前三项阻断已关闭：启动参数改用冻结pins，原 child wait 终态先于 assessment保存，以及精确 listener/actuator绑定。

Popen 后保留原 child 句柄并记录 private process PID/parentPID/来源；正常 child.wait 返回，先写 `wrapper-child-terminal.json` 保存原 exit、PID、物理终结、耗时和双流 SHA，再判断 exit0、解析 PG结果或做来源/runtime后验。异常路径仍等待同一个原 child；超时保留其 PID/未证终态、claim及私有证据，不创建第二 child、不自动清 schema或重放 SQL。

只有 PG result 完整满足 run/ok/removed/unknown=false/originalTables105/checks8、实际源SHA相等，且原资源/输入复核成立，才记录wrapper成功并release。release后证据保存失败的最终窄修已核：使用真实 `held`，写 releaseConfirmed/evidenceFailureAfterRelease，不再伪称已释放锁仍被保留，也不自动重新抢锁或重放。

## PG 合同适用边界

核对当前 PG 对接：只在新随机 a112_contract schema 建模拟表，复用实际 `buildA112CleanupSql`，替换明确测试表 qualifier，原 public metadata/digest表达式保持；原105 public表均只读保护。预期8项涵盖空自有集合保护、真实 NULL source sentinel、错误完整余额版本/owned摘要/外部引用拒绝、完整 ROLLBACK、一次目标清理 COMMIT、原行/编号保护和精确 schema RESTRICT teardown。事务数量不是“整个合同只有一次 COMMIT”：建模、负向布置与撤回、最终 schema teardown 另有已声明事务，目标清理 COMMIT 才是一次。

最终 PG 增量把 schema OID/owner/表集合在创建后立即冻结，teardown前和锁内再次比较，避免到删除前才采 owner；helper metadata 同步增加 owner/ACL等。具体业务生成器完整正确性仍由另一份 PG 合同独立 review承担，本报告未冒充其真实执行结果。8项也不能代替25订单/通知的实际 API归属、全部UI、actor闭合或标准父十项收尾。

当前 docs12 唯一活动 R12、full0；本包装器不调用 run-regression-tier，不执行 selected/full。主 A2209/10、full2/2及两轮原FAIL保持，不能据此增加第三full或宣称A220/R12最终验收。
