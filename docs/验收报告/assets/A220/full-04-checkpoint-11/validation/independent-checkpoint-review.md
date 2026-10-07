# A220 第四 full 失败检查点归档独立终审

A220_FULL04_FAILURE_CHECKPOINT_ARCHIVE_ACCEPTED

结论：本次归档及文档范围 **0 阻断**，可保存主第 11/11 次真实失败检查点。只接受实际第四 full FAIL、已审父级及指定 A58/A112 闭合证据、A163 无自有 setup 的独立窄补充；**不是 A220 验收，不授权第五 full、主第 12 次提交、A221 提前实施或发布。** 本次仅读公开文件、索引和 Git diff；未重复业务/图片验收、运行门禁、查询 DB/API/运行态、读取 private 或修改仓库。

## 冻结对象与字节核对

- 检查点报告：`docs/验收报告/验收报告-A220-第四全量失败与A163基线检查点-20261007.md`，SHA256 `5b9f51b1ead4ed8d228fc1b6ddde475107efc1884ad133a29b00360089970a2b`。
- 主索引：`docs/验收报告/assets/A220/full-04-checkpoint-11/index.json`，SHA256 `2a1f2b0f6849e79b81116927838b91cf49746d6e31f44fdebee48525f5fee1d9`。
- 66 份复制件合计 **3,838,101 bytes**：全部与索引 source 原文件逐字节相等，大小和 SHA256 相符；复制路径无重复。包含原父/close/终态/冻结合同、执行器、独立审查、两个 child、13 PNG/4 DOM、3 份空创建恢复快照及 19 份源码。
- 366 个引用全部存在、SHA256 相符，无重复路径。其组成是原冻结计划的 364 个 evidence pins，加本次 plan/readiness 原文件；两个启动 review 已另作精确复制，不将这 366 个引用误称为“364+2 启动 review”。
- 新增 validation 目录使用自己的独立索引，未改写主 66 份索引；其两份回执与 `/tmp` 原文件字节和所列 SHA 相同。主索引列出的源/目标路径没有 private/凭据/原始日志文件。本审查只核指定归档与绑定，不代替根的敏感扫描。

## 正式 FAIL、A58/A112 与来源边界

承接本代理已完成的实际父/13 图审查，归档副本及原稿 SHA 均为 `8cd6cb2bb95ae4ef759c7525e02be06c8853e4e648d4bbeb1f8255867da3e5eb`；未重复图像或业务运行。

- 父 run `eafab1a46f3147f5ab80a5b03748f8ea`、被测 HEAD `be77ba297f564a83d191c8c8a0f28c7e551a8325`、命令 `node scripts/run-regression-tier.mjs full`。原 172 项连续执行前 120 项：119 PASS / A163 FAIL / 52 未执行；真实 exit1、4276.801487 秒。未执行不是 FAIL，119 与必要 97 只交集 55，不能相加。
- 原父 SHA `0cb9ca7a96030b2b7f47ac3cb0c3bbb12a51d30e2ea81821b693a5c209ee1c17`，原 close SHA `5c1db0656a290c9bd6043a19d2923c0ea60aea8cc9167585ab3616f7c16f2ba0`，均精确复制。父十项已通过；`parentSafe=true` 与 `failedEntryBusinessClosureProven=null / safeToContinue=false / allPassed=false` 同时原样保留。
- A58 本轮 child `356e444be1a341c6a8b80ee06bada0fa`，结果 SHA `67c52fc5557eff02646c61d81b5bb9986bbae994982d34aab220907ab02ea092`。13 断言、4 图/DOM、普通身份精确删除与 creator 物理闭合按既有独立审查承接；sealed Docker **62 intent / 61 completed / pending1** 保留。父 `dockerLeaseClosure.complete=true` 不等于本代理另行逐 ID 读取私有 ACK，也未把 pending 改 0。
- A112 本轮 child `7c39686c-a5d2-4581-b184-394795c5de18`，结果 SHA `7c5f6818854454eab0d5f0c237057f0117070fe9f2f0bdde1812cf42d637ddbb`。27 CREATE / 26 AUDIT、58=56 业务+2 锁、8 预留补偿、105 后验/actor/最终 pending0 及 9 新图按已审实际证据承接。本 child 锁基线 **33 / 7cba3a33b9b9bb0e0fb5fb756f1d34c1039f88227c11342057a1356b58da27e0，恢复4**；不借第三轮同数量不同摘要或 selected37。编号推进、余额版本/时间补偿不写成历史 metadata 回滚；“正在查询”下拉只证明空字段，不证明候选加载成功。
- 末项 A220 岗位入口未执行，无本轮 28 组合、46 图、CSV/PDF 弹窗及岗位清理新证明。原三次 full FAIL 均保留；F095、交付状态和其他产品 config 没有成功升级。

## A163 新诊断与安全补充

- 失败诊断复制 SHA `c2cf5499d84440aa76077b43a8ffb0e519546d2c8c8772dbe3e19f2a40b285a0`；新观察独立审查复制 SHA `194735ba7e29e6b6ee0e5bcf84c8650a899d8aa695b2f1498e9b9058d7fa61c2`；均与原稿精确相同。
- A163 旧源码 SHA `5e06b072d54a248b74ef9b44273e50ab0d7d95aade06158b9f4179703978dcc0`、正式 entry 时间/父身份与诊断绑定。三份公开恢复快照均 actor/controller/ownedAccount 空、roleAttempted=false、账户/转账创建集为空、unknown flags=false；sealed2 次 psql/pending0 与创建前全局计数拒绝一致。`requestsDrained=false` 和 `tenantBusinessRestored=false` 保留“未执行”，不能转为实际恢复或 CLOSED fence 证明。
- 新观察 SHA `cc624ede60b2ac603eff52381c0cbfa71c7ef68585e552f519b6c310d3b31e3d` 记录终态后一个确切外部孤立日志。行内旧事件时间不能证明 full 前物理存在；两次 count1 不能证明同一完整行保持；actor_username 前缀不能归因历史 run。SYSTEM 是模块、actor_type 仍 USER；不宣称其合法，不删除/重分类或伪造用户。
- 独立安全补充 SHA `23b0d9ab6ca3736987bb3d4c5d2612d14955fa7d229d5729fab0b1d320b07d61`，正确绑定原 parent/close、源码、两份诊断及已有父/child 审查。仅支持“本次 A163 未进入自有 setup，允许必要独立源码依赖工作”；不覆盖原 null/false，不证明全库零变化、资金链验收或历史日志来源合法。
- 报告的 R16 方向保持独立未来包：保护确切外部整行/引用集合，并保留本 run 清理、未知写入、tenant/权限/资金断言。当前没有激活或实现 R16；全局历史日志问题仍保留来源未知，不能据此顺手清库或弱化为仅 count 相等。

## 当前文档与已存在回执

当前 Git diff 仅 docs09、docs12、总表及报告 README，加本次新报告/资产；无产品源码/config/manifest 修改。三处顶部均明确第四失败、主未验收、原 12/18、保存前 10/11、本次仅第 11 失败保存、full4/4。启动前旧快照有清楚标签，不改写历史授权及失败；R16 为下一独立依赖，无自动第五/第12。

当前文件 SHA256：

| 对象 | SHA256 |
| --- | --- |
| docs09 | `e3d943400fa12abd9cb61de50edc893529441fd01bf5935c96d2f5125b4754eb` |
| docs12 | `794aa3e45207b892dcf134c59ea49bb4bfc1ba3651cda0b3766237aacc473588` |
| 总表 | `b481e5899e5245f54a558862ad9e0d8f4c55b6ac198aa08d42d40d68cf01c360` |
| 报告 README | `fbc4b1e48e84118cf53f85579104b06669bb50420f3dab94922ac4c8e15ac906` |

报告文件数实核 300，文件名摘要 `3d23b99af2ce8ae4ac03dab1a4b51f329d3a87d0c905b76f6232b4116fcf14f9` 与 README 相符。review 时已存在两份根执行回执，可引用而非等待或重跑：

- `validation/a220-full04-checkpoint-docs-governance.json` SHA `b5b64b802c64e7040037ead10cf4fda69c915c9cc3f3ad000bc6d17e8f2bac63`：ok=true、45 current docs、300 reports。
- `validation/a220-full04-checkpoint-archive-check.json` SHA `d40d8ffc03c462f897f695dee54b4e4d801400cc590a03d7ddbbf425ca284d04`：ok=true，66 复制/366 引用，72 文件/4,173,603 bytes 的通用 session/capability 模式检查；source/delivery status 不变、原 FAIL 保留。其扫描边界及父运行时 exact-secret scan 的既有边界不扩展。
- 两份回执的独立 `validation/index.json` SHA `8b5372bb304c73039610ff4030717b27d04ee65f7d355a8f70b93ae02c4aa550`。本终审报告是在这些回执之后生成；它们不自动覆盖未来新增文件或后续修改。

批准范围截至当前精确候选：可进行已授权第 11 次失败终态本地保存；本审查不声称提交已完成，不提高 12/18，不提供新的运行额度。
