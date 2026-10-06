# A220 最终 full v2 静态准备审查

结论：**static-approved-not-ready，0 项新增阻断发现。不得现在启动 full。** 本次批准对象是下列精确两个 wrapper 字节；余9项尚未实际完成，readiness 文件不存在，不能预支97/97、四批全通过或 full 的一次启动授权。最终仍需另行审查真实97覆盖及实际 readiness 原字节/SHA。

`A220_FINAL_FULL_V2_STATIC_APPROVED_NOT_READY`

## 精确候选及实际计划

| 对象 | SHA-256 |
| --- | --- |
| `/tmp/a220-run-final-full-v2.py` | `ff75c6e12083b6855eaff6bedf3720f5e466660a57182afb7574e411496a2aae` |
| `/tmp/a220-close-final-full-v2.py` | `67d0dee846e7a4b2eae27d0a7339fc29cc7fa41c27cb90f94beb24acb14e91e7` |
| 已审 run v1 | `5af6461986b2171b80661dcf30127d2f2bae5145e0583e774e660ea697b0c27f` |
| 已审 close v1 | `010282f0e89fb78b70b99f7113ce9e288a3a65954203535c7a58eef2d990ab40` |
| `verification/a220/resume-area-plan-08.json` | `58fd2f9af2a4555badf20c1f501e4821b0b2e15ab347654dedfcd95890514f91` |

实际 HEAD 与 plan08 为 `9fd582a411c618a91116fc683b90a16032628600`，只读 Git 状态干净。manifest SHA 仍为 `a3a9367fec560d838551e2bf69d214f3a4062f24afabe76d33a10d4c06bd703e`；plan08 的172入口逐项/顺序等于 manifest.full 且唯一，868 shared、docs12 独立绑定，51 evidence pins。此处核当前计划和增量，没有重审134项归档或全部旧业务证据。

基线依据 `/tmp/a220-final-full-wrapper-review.md` 的已修正 v1 静态 PASS/NOT_READY。实际 diff 确认 run 只改 plan07→08、97/82/15→97/88/9、credited82→88、前置目录 remaining-v7→v8；close 只改当前 plan 路径。既有 `closure['parentResultSHA']==evidence['parentSha256']` 修正完整保留在 run87行。

## 必要约束未放宽

- **完整 full**：run10、66–68行命令严格等于 `node scripts/run-regression-tier.mjs full`，无 only/continue，172入口精确来自当前冻结 manifest；所有已区域通过项目仍包含在 full。close39–48、57行核正式 full tier/resultTier、tier模式、requestedScripts空、完整选择和 expected172；不是按剩余9替代 full。
- **四批真实 readiness**：plan08 顺序为05c（A217+A218，2）、06 life2、07 print2、08 system3。run78–95行要求 readiness同task/HEAD/plan、used0、necessary97、directEvidenceReviewed true，batch IDs逐项相同；固定读v8四目录的 parent/closure，并核两文件SHA、同runId、同plan/HEAD、closure对parent原SHA、allPassed/safe、十闭合、exit0、父/canonical absent、passed精确等于计划、failed/unexecuted空、每entry顺序/ok/status和全部计数。88与9互斥并集97已静态核对。
- **审查与直接证据绑定**：四份review逐项 SHA、directEvidencePins逐项 SHA；readiness自身显式 SHA 在启动前、运行后和close再核。后续实际 readiness审查仍需核每份review确为对应批次通过、直接pins覆盖当前实际义务及适用性；不能只填true/空pin集或以旧失败充当通过。现没有 readiness 可作该实际审查，本报告不代替它，也不新增通用解析框架。
- **唯一attempt**：run73、96–106行固定 `final-full-01` 与既定独立私有目录，须不存在并排他创建，intent/log排他写；只有一个 Popen/wait，无自动重试或恢复。intent记录attempt1/allowed1/usedBefore0，child启动后记录used1；close59、111行保留额度。一次已启动的full即占用额度，失败、零entry或缺latest均不重新开放，不能改目录绕过。
- **来源和 strictClean**：run49–60行继续核精确HEAD/干净状态、plan/readiness/docs12/manifest、全部source/evidence pins和1041输入集合；close58行仍强制正式 `executionIntegrity.strictClean is True`，当前runner full设置strictClean的合同不变。close64–74行冻结计划、实际计划、HEAD、docs12、manifest及全部pins再核。
- **终态与归属**：run111–116行先唯一wait、再terminal、再latest-after私有原字节，再诊断/来源/运行态。close要求terminal/completion/intent/PID精确关联、after原SHA与当前latest相同、显式新runId非旧before、结果时间在本次窗口；不把diagnostic当PASS。
- **十闭合**：close83–110行全部原要求保留；allPassed继续要求父/exit成功、bad/scriptBad/skipped0、setup成功且无错误、无terminationSignal、全部172 entry ok/status0及十闭合。safe与allPassed分开；父PID/canonical不在、runtime-after成功、真实工作区干净保持必需。full PASS也不自动等于主包验收。
- **运行环境**：full v2 的静态 runtime检查与当前v8区域wrapper相同，未因这次计划切换放宽。这里只核代码，未读私有baseline、未查询PID/健康/容器。后续真正启动仍必须由既定检查确认届时环境身份；本报告不证明当前运行态已满足它。

## 本次单字段修复对主包直接证据的补充说明

`docs/验收报告/assets/A220/checkpoint-02/a220-main-direct-evidence-applicability.md` 是旧检查时点记录，保留原文，不再将其“当前匹配”“全部399生产输入同源”等措辞当作本时点事实。最新修复只为 product-in purpose 添加已有SQL计算的 remainingProductQty，并新增一个直接投影测试；具体诊断和两文件审查已见 `/tmp/a220-plan07-a217-diagnosis.md`。

- DocumentSourceProjectionTest 的旧4项保持历史记录，由 `verification/a220/product-in-projection-unit-01/result.json`（SHA `50aac70757a29a145dddec800c8d0dd819b1868976ed9fb4e6f0363f0017168e`）的新5/5证据承接该类当前行为；其中新例精确区分 remaining6.0001 与 completable4.0000，保留非用途字段剔除和其他用途不扩。不把旧后端总数改写为一次新源码全集运行。
- 本次未改迁移、路由注册、权限判定、其他用途投影、HTTP原测试量、前端源码或R5岗位行为；相应既有证据按原分层适用范围延续。其测试调用行为可承接，与“旧输入清单所有生产pins仍相等”是两回事。后端生产pin集合中该投影类现已变更，应在最终直接证据索引注明，不伪造全同源。
- 此字段追加对真实 product-in 响应的当前实测责任仍由接下来 A217 补验承担。旧HTTP/前端/R5通过不替代这个缺失字段的新响应证据；尚未完成的A217不能计为PASS。其余88项业务证据的狭义适用性沿已审诊断保留，整体新源码执行身份不因此变成已重跑。
- 没有发现本次字段追加需要重跑无变化的迁移、路由、全部HTTP、前端或R5全集的具体影响；不新增门禁。最终 readiness必须收齐实际余9全通过/安全闭合/独立review，以及上述新旧直接证据衔接，才能进入唯一full。

## 当前 NOT_READY 的具体事实

本次仅检查公开路径存在性：`verification/a220/final-full-readiness.json` 不存在，`verification/a220/final-full-01` 不存在。实际plan仍是88承接+9待执行；本审查不将四批静态计划视作四批结果。root完成四批后另给实际97 readiness供既定审查，当前不得启动 full。

suite preflight到cleanup期间仍不得人工向verification写进度/归档，使用commentary或/tmp，终态和closure后再整理。本次仅写本报告，未运行wrapper/测试/生成器/DB/API/进程/服务，不读private，不改repo或verification。
