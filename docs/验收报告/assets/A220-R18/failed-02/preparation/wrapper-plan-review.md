# A220-R18 原余10项具体启动合同审查

最终结论：**0 项阻断，接受当前具体启动合同的静态准备。**

`A220_R18_FINAL10_READINESS_STATIC_ACCEPTED`

本报告只读计划、公开安全证据与当前源码，不运行 Git、门禁、DB/API、进程、浏览器或运行态，不读取 private。首次审查时 readiness 尚不存在；本次仅复核已指出的附件循环窄修，不把本报告当成新鲜运行证明，也不宣称已启动或实际 PASS。实际启动仍须 root 生成绑定最终 SHA 的 readiness，并由 wrapper 完成全部新鲜前置后唯一 Popen。

## 冻结对象

- 计划：`verification/a220-r18/selected-plan-02.json`，SHA `f9bc23af429caea3e1172c086665e02febb958b66873b89c11e92554692fac24`。
- 计划执行 HEAD：`9c3059f8d62f58eb6c421dbc1f632fe5c07293e8`。本审查不执行 Git；启动时由 wrapper 再核实际 HEAD 和严格干净状态。
- run：`/tmp/a220-r18-run-selected-02.py`，SHA `2aa2f2bedae902540b201bf64f578b522be31ea0d0ecc6dc2adb725e74b20792`。
- close：`/tmp/a220-r18-close-selected-02.py`，SHA `604c9e7fa4875054633c5e70287237e09a1f723a9fb0fb8054ecfee89edb76f9`（附件循环修后最终候选）。
- 当前任务 docs12 SHA：`30ca805a4886eb720484a1b4346dd765f7011ac02d8374a9b6bbd6ca6472dd17`，与 plan.currentTaskSha256 相等。

## 唯一发现已修复：附件、样本及下载字节

首次 close SHA `e6b7f03754a06ca55c42fc8a126495b5b0b77ad3e6a9cba9a0902d2a26f078b5` 只遍历 child.artifacts，漏掉 A212 samples/downloads 和 A213 downloads。该历史发现保留；未据此启动或取得业务结果。

最终 close SHA `604c9e7fa4875054633c5e70287237e09a1f723a9fb0fb8054ecfee89edb76f9` 已合并真实 artifacts/samples/downloads，逐个带 path 的文件先 strict resolve，限定在当前唯一 token 目录内，再核实际 SHA。存在 bytes/size 字段时均与实际文件字节数相等；同路径必须完整 pin 相等才去重。DOM 也限定本 token 目录并核真实 domSha256；安全清单记下 evidenceArray。samples/downloads 缺 path 会拒绝；仅 artifacts 可保留本来无文件路径的记录，不凭空构造 PDF 文件。

已增量对照真实字段：A212 attachment.size 明确定义为 Buffer.length，samples.size 是该值；downloads.bytes 是已保存文件的真实 Buffer.length，并在源中再与样本长度/摘要等值。A213 downloads.bytes 是实际保存 XLSX 文件长度；其生成 XLSX 在 artifacts 中亦用 bytes。两类字段均兼容最终循环，没有把 MIME、建议文件名或 base64 文本长度误作文件大小。此修正关闭唯一阻断。run 与 plan SHA 重新核对未变；没有重做已通过部分或执行测试。

## 已通过：精确差集与来源

逐字 hash 核验全部 **1050 source pins＋11 evidence pins**，无缺失或不匹配。较 R19 实际 frozen-plan，源集合完全相同、仅 docs12 改变；A210 修后来源以及生产、shared helper、auth、runner、preflight、manifest、当前前162入口源码保持。R19 已验收保存的安全回执绑定 `4547997e2231bca9d255fa45b867f3b67838a8d9`、2/10/full新增0、实际 parent `5460e8b3215c4f32b6bd0db0168ad943`，与计划中的父/close/native/两独立 review 证据一致。

按四份正式父实际 ok/status0 列表重新核对：第四 full 的119＋R16修后A163的1＋R18第一批41＋R19修后A210的1，共162个唯一路径，顺序恰等 manifest.full[:162]；本次 scripts 恰 manifest.full[162:]，10个唯一路径，与前162交集为空，顺序拼接后精确等于原172。

本次原顺序：A211、A212、A213、A214、A215、A216、A217、A218、A219、A220。命令只有一个 `node scripts/run-regression-tier.mjs full`，逐路径追加10个 `--only`，无 continue；并非完整 full。按实际 selection helper 的 JSON.stringify 算法核得 suffix `-selected-10-de1a348fbb946d45`，与 plan/resultTier/latest 一致。

离线142原结果 `02a6c6d74689f15a7e700f23b0f641f6e4b4e5fd2d8458c16471110119d02405` 的 ok/count 与 A163、owned-account helper 两个 sourceDigests 均与当前 plan 相等；只承接其原合同范围，没有重跑或将其作为新真实业务。

## 已通过：run 单次启动与原终态保全

相对已接受 R18 run01，实质修改只有 [120:]→[162:]、52→10、新 selected-02/private-02、独立 plan/readiness/latest 路径及对应 close 文件路径。保留唯一 Popen、无 retry、目录必须不存在、canonical 必须不存在、NODE_OPTIONS/NODE_PATH 拒绝、固定 Node 实际 SHA、任务 maxFullGateRuns=0、plan/readiness/两 wrapper/source/evidence/review pins 和实际干净 HEAD 复核。

Popen 后先记录原 PID；metadata 失败局部保留，finally 必须 child.wait。wait 返回后先保存 terminal，再保存实际 latest-after 私有原件，随后处理 process/diagnostic/source/runtime assessment。stdout/stderr 分别私有捕获，对外只输出安全事件；异常保留终态和错误证据，不自动恢复或重跑。新 latest 与旧 runId 区分，结果 tier、selection 全等。

runtime 复用既有精确原 Docker baseline 守卫，未改 baseline：原 daemon、8容器完整身份状态／mounts、11卷、A207 runtime/appstate hash、4725/5030监听 PID/cwd/lstart及真实 fingerprint、四健康 URL 前后复核。公开恢复 proof SHA `35ab713e1fc1f44d92487599f79d4ac944837c9abd90951f406361c5e241afca` 实际相等。旧回执不被当成本次新鲜运行证明；新鲜复核由获审 wrapper 在启动前及终态实际执行。

## 已通过：close 原父与前9实际字段

close 首先将 private 的 latest-after 原字节保存为 parent-result，再做 assessment。terminal/process/completion PID、exit/end/elapsed、累计4、四冻结 SHA、readiness、HEAD、任务、命令、模式、结果路径、parent→entry→child 时间窗，diagnostic 顺序/数量/run/script/请求 tier=full 均绑定。父严格前缀、sealed nonpartial invocation、来源严格干净、父 PID/canonical 终结与原十项收尾均未削弱。父 secretScan 通过后才复制 native。失败时 summary 默认 childClosureProven=null、safeToContinue=false，不因父十项推导未知失败业务安全；无 role 时保持未闭合。

新增字段已逐项对照真实源码：

| 入口 | 唯一原生与 stdout 绑定 | 定义清理字段 |
|---|---|---|
| A211—A213 | token 为16位hex、目录token、run=A21x-token；startedAt→generatedAt；完整 result.json 原字节末4000，与 process.stdout.write(bytes) 一致 | cleanup true、cleanupFailures=[]、unknownOutcome=false、recovery.failed=false、businessRemoved=true；A211额外roleRemoved=true |
| A214—A215 | startedAt→endedAt；真实 pretty summary，含 resultPath＋durableResultPath | businessComplete、knownWrite、clientsClosed、fixture/controller闭合；A214不虚构 sourcePinsUnchanged/documentLocksReleased |
| A216—A219 | startedAt→endedAt；真实 pretty summary仅 resultPath，虽写durable native但 stdout不含durableResultPath | 同上，并核sourcePinsUnchanged与documentLocksReleased |

A214确实有两个fixture，A215—A219各一个；原 native.ok 的源码条件已要求对应数量及各cleanup.ok。新增 close 的 controller attempted/ownershipVerified/ownershipRecheckPassed、clientsClosed/requestsDrained/identitiesClosed/removed、otherAccountsUnchanged/sharedAdminUnchanged/ok、registered=drained=closed>0 均来自既有 helper.evidence()，未要求不存在的字段。A211—A213未另公开每个 actor 的细分终态，cleanup布尔由其实际finally所有阶段成功共同计算，不能将其解读成额外105表全行保护。

前9各自仅在正式 entry 时间窗内寻找唯一 native，不借旧canonical；子图与DOM可见内容仍需独立实际 review，不能凭文件 hash 视为可见验收。此前下载/样本数组缺口已由上述最终循环补齐；文件 hash 通过仍不替代独立可见审查。

## 已通过：A220角色原合同与预算边界

role 分支与已审版本相比只增加同前9全部闭合的联立条件。它继续从正式 footer 的实际六字段绑定本轮 token/native/时间；22源pin及sourcePinsUnchanged、businessComplete/knownWrite/recoveryHealthy/clientsClosed/ownedRolesRemoved；四域×七角色28唯一组合全部ok；一套自有fixture/controller及原保护阶段、公共日志／角色恢复按原源码闭合。

70条 artifact 的真实结构为46个PNG＋8列表CSV＋8整单CSV＋8 PDF响应/blob-popup记录。46图逐项hash/尺寸/DOM/actor/account/snapshot绑定，CSV下载与响应hash等值；PDF只有实际响应摘要/字节和blobPopup事实，没有保存PDF文件，close不伪造文件。实际图片、业务语义、CSV和打印事实仍须独立审查；父10PASS不能替代角色验收。

必要97与这172的跨run来源保持各自口径，不叠加计数。原四full及R18第一批FAIL、原closure null/false不改写。R18最多10提交／完整full0，当前准备第3已保存的 HEAD；主11/11、full4/4和原18包12/18保持。没有第五full、主第12提交或自动retry授权，不提前A221或主A220验收。

唯一阻断已修正，root还必须生成具体readiness，pin本报告最终字节、最终两wrapper、当前plan/HEAD，并交由run的新鲜前置检查成功后才唯一Popen。本报告不能替代这些实际条件，也不预填任何未来run/PASS。
