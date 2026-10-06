# A223-R1 检查点归档独立复核

结论：**PASS，0 个阻断项。** `A223_R1_CHECKPOINT_FINAL_REVIEW_PASS`。本结论支持所审检查点的归档与本地提交，不是 R1 最终验收，也不批准新增标准 full。

本次只核当前报告、索引与资产摘要绑定、归档合同及新 R2 边界；承接此前恢复结果和预检拒绝的独立 review，未重复测试、运行态检查、私有读取或敏感扫描。

## 冻结对象

| 对象 | SHA-256 |
| --- | --- |
| 验收报告-A223-R1-精确身份恢复与预检拒绝检查点-20261006.md | `c674304ac3a39d99f2af5ce179a820e5bbec6f712423ef9276e61637f8d42a4a` |
| assets/A223-R1/checkpoint-01/index.json | `1e4cdd0d1b4e039c7f203023a5485493cdd6d8d1c8ad7f9a2d3f58d5140642bd` |
| assets/A223-R1/checkpoint-01/archive-check.json | `4b065b100e75bacba439c08331c3aee28944f0d48b6204b657e925e3398927f1` |
| docs/archive/2026-10-06-A223-R1-精确恢复与预检拒绝-任务包.md | `9756033c1e3097cc7bbe00adcb2729bca1d97db430bd037a0241fff86e31ef8a` |
| docs/12-当前批次验收清单.md | `b2bc17a8c8f6c93e6170a86d8d5d4c639e7ebf0bcb0523476c3c9f11de349bc9` |
| docs/09-交接清单.md | `34d24f90d1b116771737afe7631e5df47c903fcef15442c88d229be95ff5b0bd` |

## 资产与证据边界

- 索引实际 50 项、50 个唯一路径、合计 371348 bytes；全部归档文件的 SHA-256 和字节数匹配。49 项具有实际原文件路径，均与原文件摘要一致；另 1 项 `offline-tool-observation.json` 明确是此前真实工具输出的事后转录，不是原始日志或当前完整 helper 的运行来源证明。目录额外文件仅 `index.json` 与 `archive-check.json`，报告的 10 个本地证据链接均存在。
- `archive-check.json` 精确绑定上述 index SHA，记录 `actualA58Entries:0`、`oldRecoveryAccepted:true`、`packageAccepted:false`。其中 sensitiveFindings 为空是 root 已完成扫描的记录；本 review 没有另做扫描或声称独立扫描为零。
- 已归档的恢复结果 review 保持 SHA `31077f7e3fe6edb0db11cb62c0a018c880c4fecb4cc435ba671c516e28642079`；拒绝收尾 review 保持 SHA `745619882a84c69639e7fb197f4f72f4cdf8c35ca05e17863cf509a1521d3b85`。本次摘要复核未发现复制或来源绑定漂移。

## 结论一致性

旧身份精确恢复的 26.296 秒、一次成功执行，4 个注册旧 PID 终结、新鲜图与无会话检查、wrong-row 拒绝、正确 ROLLBACK、一次 COMMIT、105 表非 owned 原行保护及精确图清零，均按既有独立结果结论陈述。来源仍是有限等强推断；历史 CREATE/RESET 回执缺失没有被补造，共享角色也没有被表述为已删除。

首次 selected launcher 的 47.451 秒 exit 1、stdout 0 bytes / stderr 381 bytes、实际 A58 entry 0、无 formal parent / child diagnostic，保留为预检拒绝。报告明确承认 canonical、父 ledger、artifact baseline 与父 Docker ownership 已触达；没有误称完全无副作用。104 表摘要保持而 sys_user 摘要变化、既有 retained suite 身份被精确停用/隔离的限制已明示，没有声称全部 33 用户逐行不变，也没有为该失败造十项正式闭合。

因此 R1 仍未验收；本检查点拟为第 3/10 个本地提交，并未写成已经提交。A220 必要 97/97、唯一 full 的 50 PASS / 1 FAIL / 121 未执行、full 1/1，以及原 18 包 12/18 均保持，没有将未执行计作失败或给主包新增通过/额度。

## R2 的窄范围

当前 docs12 只激活 A223-R2：精确登记 A58 的受限 session reader 与自有 helper；抽取原纯 secret 检测函数及纯依赖，保持父模块同一实现与导出；各运行一次既有 credential 与 artifact 两项离线合同。现有负向、AST/importer/递归审计和真实 172 入口归属不放宽，不整体放行父 artifact 模块，不加 Python/git/child-process 豁免，不改认证、runner、manifest 或权限业务。

R2 不执行真实 A58，不使用标准 full，不承接新的 A220 通过计数。先独立验收 R2，再恢复 R1 的真实 targeted 验证；旧预检拒绝和旧 full 失败继续保留。归档 R1 合同的早期状态/计数作为历史快照保留，末尾执行检查点明确当前 R1 未验收且依赖 R2；它不构成第二个当前活动包。本 review 只确认这些冻结边界准确，不预先验收尚未实施的 R2 diff。
