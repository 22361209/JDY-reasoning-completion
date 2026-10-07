# A220-R20 唯一岗位selected具体启动审查

`A220_R20_WRAPPER_PLAN_ACCEPTED`

结论：0项当前具体候选阻断。接受已冻结计划和两wrapper作为一次标准A220岗位selected的静态执行方案；不代表readiness已finalize、真实岗位PASS、R20验收或A220完成。本审查只读公开源码/计划/回执及计算文件摘要，未执行wrapper、门禁、Git、DB/API、浏览器或运行态查询，未读取任何private内容。root唯一写入与运行者。

## 精确字节

| 对象 | SHA256 |
|---|---|
| verification/a220-r20/selected-plan-01.json | `be48e5a9928d00f53a5e84aa35631d570160369244f00fc8fdd95db701325801` |
| verification/a220-r20/selected-readiness-draft-01.json | `bb91c9410683dcf922867e295e2eaa0ccffae50590de067d85126854d1325d3e` |
| /tmp/a220-r20-run-selected-01.py | `65bfe941e8ebe80859ee557447d36cfd5165b3b7c0422098090d148df4fd8925` |
| /tmp/a220-r20-close-selected-01.py | `a1bac1b29f691c24a18a64bab994cedb7b9bc7c6830248e78205471bce31f011` |
| docs12与R20 plan（相同字节） | `9390a15d8b27b5cd420b1aa572e47ff219a960ddf569a57f85d9aac7ec497129` |
| selected-prep-01/source-review.md | `ef5f5cdceb5bdfe44db421a1ae0e5a515698c313f5e2d10ed0869811f6fee5f1` |
| direct-contracts-result-01.json | `132266f2c0f4b18c548808c8c95f0c935804bd3954a46cf7b73b062d8fe30c37` |
| source-governance-03.json | `1456e91f36a1d370425becda531199fa3288877da514bc45eaed50a453da51f5` |

baseHEAD为root已提交并报告干净的 `31a4d8acbecb98a95b8424450b21e857b6ed6e6f`、R20第1/10。此read-only审查没有重新调用Git证明HEAD或strictclean；launcher在启动前/后实际强制它们。计划1050 sourcePins、18 evidencePins及draft现有source-review pin逐项与当前文件SHA相等。与R18 frozen-plan比较只docs12及既有五个允许源码不同，其余1044相等，未把共享guard变化伪称完全同源。主脚本当前 `041ed0e5611dca046ea23653cee8b19c2e6689a11466c79954ae402af1672c36`，直接合同两个结果的五源pin均与计划及当前一致。

## 单项、预算与真实前置

命令精确 `node scripts/run-regression-tier.mjs full --only scripts/a220-document-role-regression.mjs`。从当前manifest直接核full172，末项即唯一所选，selection摘要按真实helper的JSON.stringify算法得到 `full-selected-1-de8989e829a10147`；没有only歧义、continue、第五full、循环重试或前171重新执行。两受影响合同不塞manifest，当前已一次direct exit0：静态286反例及172入口/24依赖；guard实际59个full-policy VM场景、54原FD保护、原shell真实启动和owned进程闭合等回执通过。VM模式明确没有完整Chromium浏览器启动，不能替代待验真实PDF和角色链；此处只读承接，不重跑。

R20唯一active，maxFullGateRuns0/maxCommits10；主11/11/full4/4/18包12/18及原四full、R18两次失败保持。171既有来源适用性承接限定为非A220静态准入与原shell分支行为未扩大、两变化guard由direct复验，不能改写旧结果。本轮只失败岗位一次，主第12尚无授权。后台不抢窗口、用户Chrome/OS焦点不操作、A220完成后Goal暂停、不启动A221/A210/A213-R1等后续包，在当前docs合同保持。

## Launcher及收尾控制流

run 3—10/53—67行冻结唯一selected-01/public与独立private-01目录，不存在才启动，canonical须缺席，NODE_OPTIONS/NODE_PATH拒绝。实际任务SHA、full0、HEAD/strictclean、完整1050来源集合、所有evidence/reviewPins、两wrapper自身SHA、固定node路径及内容摘要均前置核对；旧142只按未变A163/owned-helper来源承接，新的两guard合同由本计划18 evidence之一及当前五源精确绑定。本轮source-review及两合同实际结果均已读取，不只是看其存在。

runtime 23—43行仅在root运行时读取其已固定SHA的私有基线；本审查不读取该文件。要求同daemon、原完整8容器/11卷身份与启动时间/镜像/mounts、隔离与应用state文件SHA、4725/5030端口PID/cwd/lstart、4个健康HTTP及原fingerprint，启动前后各核一次；没有重启服务或创建替代环境。计划runtimeTransition公开回执SHA `35ab713e1fc1f44d92487599f79d4ac944837c9abd90951f406361c5e241afca`匹配，固定应用state `9772b7e4610194a998d92dc1749de661541f72169d9daa8347e6d1967575a3c7`及runtime state `38e9612503d5141378f4864e18819d5d246ec62621ef80a80704c15ef0ed0d3d`。这只是原身份基准，真正新鲜观察由launcher执行，不伪称本审查探测过运行态。

70—85行预先保存frozen/intent后只一次Popen；原stdout/stderr与运行中metadata/诊断保留private，metadata采集和running print均在try/except BaseException内，finally等待原child，错误不会以异常收集替代wait。87行先保存原terminal，88行先保存latest原字节，再核新run/selector与输出策略，随后才pins/runtime/postassessment。父实际结束前没有手工public verification进度写入。解析diagnostic只是pending-closure、秘密报告不完整则输出必须withheld；日志与诊断不直接公开。任何异常保留原失败并requiresObservation，无重试、无自动业务清理。

close 5—18行自校自身pin，原父先复制再校验；terminal/intent/frozen/input/node启动链与latest原字节、新run、time/selector相连。35—55行要求metadata完整、source冻结、父PID/canonical已消失、strictclean、全部十父安全check、sealed available/nonpartial精确entry、runtime前后ok和秘密扫描完成后才复制child。取证/绑定错误只存固定类型/行号，safeToContinue/allPassed保持false；setup未执行或未知失败不能拿旧latest/native自动通过。

## 岗位完整合同与仍待实际证明

close 58—89行只从本次父唯一entry原完整footer解析严格A220-16hex token和原生result相对路径；本轮child run/token/起止时间包含于entry、六字段footer逐项相等、22唯一sourcePins全部与PLAN对应且sourcePinsUnchanged=true。现主脚本确有这22路径；finally先写unique结果再输出同一summary。没有依赖历史canonical或R5旧岗位产物。

检查保持ok/businessComplete/no failure/known writes/recovery healthy/clients closed/ownedRolesRemoved；四域各R/RC/RA/RV/RD/EMPTY/ADMIN精确28组合全部ok；单套cleanup、各阶段/空errors、controller全部闭合、registered/drained/closed数量一致且正数；owned-roles-only/business-complete/roles-restored/final与全部28阶段原态保护齐全。controller条件本身不是凭空证明全库所有数据零变化，真实定义图仍由冻结脚本实施、独立实际清理审查后承接。

产物必须70项、46唯一有序PNG与DOM/尺寸/actor/account/snapshotSHA、8列表CSV+8整单CSV+8真实打印response/blob-popup。保存文件必须本轮目录且SHA匹配，整单downloadCount1/responseSHA相等，打印须有字节和响应SHA且不得伪造path。pdfFilesSaved=false和independentVisualReviewPending=true原样；close通过仍不能替代46图、CSV/PDF内容和岗位真实行为独立验收，更不能单独关闭主A220。

## Readiness最终化条件

当前draft的ok=false/independentConcreteReviewAccepted=false正确，按本字节直接启动会前置拒绝。root将本报告原字节复制到公开selected-prep、加入精确reviewPin，再生成实际 `selected-readiness-01.json` 并将两标志置true，保持上述plan/source/wrapper字节不变；启动以真实final readiness SHA作argv，由launcher再核新鲜strictclean/runtime及全部pin。这个既定最终化步骤不授权改实现或同源重试。当前selected目录尚不存在，真实岗位尚未运行，任何新失败按原合同保全而不伪报通过。
