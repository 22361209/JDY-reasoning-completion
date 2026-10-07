# A220-R19 单项 selected 计划及包装器独立静态审查

A220_R19_SELECTED_READINESS_STATIC_ACCEPTED

结论：**0阻断，接受当前R19单项启动准备的具体计划及两个包装器字节。** root仍须将本报告精确复制并生成实际readiness，绑定两候选、本plan、新干净HEAD及reviewPin；由已审wrapper完成新鲜前置后才可单次启动。本报告不是readiness未来字节的预接受、实际A210 PASS、R19验收或主A220验收。

## 精确来源

| 对象 | SHA256 |
| --- | --- |
| /tmp/a220-r19-run-selected-01.py | `01293f0b4ce16ed68de5215837b72c387122112b3361b1f93863c02d6e3c3214` |
| /tmp/a220-r19-close-selected-01.py | `fb4ad9a378db254c6a04a0bbaf54277e8508d4a3649f705ad9b2b4f0e3922aba` |
| verification/a220-r19/selected-plan-01.json | `fd785360355582c755ecfd4ecaad2bd67b579497328c0799898963f162ff01eb` |
| 当前docs/12 | `f0903f3f6a36cc4b2e28da6a6df24733a7c6679753406a405002f987c79168cd` |
| scripts/a210-material-capability-regression.mjs | `55f9a0905222245359fa3e2fef860387e3eeebc3203d9c59c9122b3a08d1e176` |
| 已接受源码review | `ff154514173c109dbf9c00d5f2b8c5e491789dd84118d6be6e42105d62bd706c` |
| candidate-contract-01.json | `d843deca2e55ad94bd46dbdcecf7594bc9b124de3071f7be8ed5b98d452a01c5` |

计划HEAD=`0caea1c5b0d50de6985d53f091551d9c02c1b5c4`。本次未调用Git；此HEAD及干净状态由root提供，wrapper将在实际启动/结束/close再次自行核验。实际内容hash核1050 source pins及7 evidence pins全部匹配；任务正文SHA等于计划currentTaskSha256。旧source-review所列较早治理正文SHA是其当时事实，最终业务脚本55f9a090仍完全匹配，未把治理进度改动误作业务源变化。

本次仅只读上述公开文件及必要源代码，未测试/语法检查、执行wrapper或导入待测模块、DB/API/浏览器/运行态/进程查询、private读取或仓库修改；不新spawn。

## 具体合同检查

1. **唯一A210，额度不扩。** PLAN、run硬编码COMMAND均为`node scripts/run-regression-tier.mjs full --only scripts/a210-material-capability-regression.mjs`，scripts唯一1项、count1、resultTier=`full-only-a210-material-capability-regression`，targetedOnly=true/newStandardFull=false/used4。当前任务唯一R19/maxFullGateRuns0，计划主11/11、161来源承接和四full/R18失败保留。新目录仅`verification/a220-r19/selected-01`及`/tmp/a220-r19-selected-private-01`，两目录或canonical已存在即拒绝；仅一处Popen，没有重试、continue或重跑已通过项。
2. **实际直接合同不是泛用PASS。** 公开回执command精确指向`a210-master-candidates.test.mjs`，exit0、tests/pass23、fail0。其test/service/entryPaste三项sourceDigests分别与当前sourcePins相同，回执自身为7项证据之一；run再次检查23/23及三源码。它只验证实际生产模块的既有候选/阈值合同，不证明新增真实12表单/Vue接线已成功。
3. **前后来源冻结。** 显式参数钉住PLAN及READINESS的SHA；verify核精确HEAD/clean、git登记的1050输入集合与内容、7证据、实际readiness.reviewPins、run/close自身SHA。startup还拒绝NODE_OPTIONS/NODE_PATH，并钉住实际Node26.5.1二进制SHA `84db1fd4614aca4dd5317f06694a5c42f38597c0efd743de509041bf32daadbc`。只在新鲜runtime后再verify完成才Popen；结束与close再次校验。当前未生成readiness不能直接运行，后续必须保留exact本报告副本及非空正确reviewPin。
4. **原runtime接口未削弱。** runtime读取原hash固定的私有baseline（本代理未读取），精确daemon/socket、8容器完整登记集合/属性/mounts和11卷；比较原isolated/application state hash及公开恢复proof。公开proof实际SHA=`35ab713e1fc1f44d92487599f79d4ac944837c9abd90951f406361c5e241afca`。登记8080/PID4725、5173/PID5030逐一核唯一listener、cwd、lstart；四URL200，两system-health响应核service/UP/fingerprint=`1123fefb5b7d54a5c0fbd684b9aec349f4309479926cd98333f9e7d850504505`。runtime-before/after均实际调用此接口，safe只输出布尔/资源数/公开hash，不输出原私有baseline。
5. **原终态先于评估。** stdout/stderr仅新私有双流；Popen后先私有process PID记录，ps/metadata异常局部保存，finally仍唯一child.wait。wait完成后先写terminal，再私有latest-after原字节，然后公开process和formal/diagnostic/source/runtime判断。intent记录latest-before；formal必须新runId、精确selected结构/resultTier。异常写私有trace与有限safe摘要，无自动恢复/重放。此为标准已审run/close控制流，不把wrapper后续评估失败改写原child exit。
6. **父绑定与安全门。** close先从私有latest-after保全公开父，再断言current latest/hash、terminal/process/completion PID/exit/end/elapsed/累计4、四冻结文件SHA、任务/HEAD/readiness、命令/mode/resultpath、父时间、新runId及诊断数量顺序/run/script/requested tier。父十项含strictClean、每entry原共享状态、源/evidence再核、PID终结/canonical不存在；public native复制前必须secretScan.ok/residueFree成立。runtime公开结果必须before/after ok。诊断仅作绑定，未用其childStatus覆盖正式status。
7. **真正本轮原生child。** close按正式entry起止窗口从run-unique A210目录选唯一完整result，run格式/父目录/runResultPath一致；按实际源码compact JSON加console换行取末4000与正式stdoutTail严格相等，不尝试把tail当完整JSON，不用固定canonical旧文件。ownership文件必须同run目录且SHA与原生引用相同，420products/9owned及run匹配；图片来自同run目录、读真实PNG尺寸/hash。后续独立actual review仍应核UUID/code唯一对应和必要图片内容，而非把数量检查当所有权/视觉全证明。
8. **真实12合同字段可达且含失败分支。** 已对照55f9a090实际rowProof、verifyPasteContract和verifyPastedRows：before/after仅含componentUid/count/完整行摘要/引用同一性，不含会因提示变化而变化的message，故拒绝分支`after==before`与源码一致。两mode分别要求本动作实际requests/bodyComplete/200/pageSize100；拒绝分支需completeRowsUnchanged/noSuccessReceipt、原整行摘要和total>500，再canonicalSuccess；成功值count2/formSame/linesSame/message以及qty2/3、unitPrice10/11对应真实返回字段。并非虚构字段或用旧547拒绝充本轮证明。
9. **全部既有用例及清理仍必需。** close要求8API、17browser（前12表单原序+其余5）、2个HTTP单据保存/审核拒绝合同、noBrowserErrors、nativePassed及12粘贴mode齐全。原源码本身仍强核实际Request、listKey/mandatory/分页/UUID/物料仓库值；close没有把完整脚本合同改成只看计数。actor/business cleanup要求browser/client/response settled、requestsDrained、CLOSED0、businessRowsRemaining0、identityClosed、complete及无failures，与未改的既定清理合同一致。
10. **有限结论与公开输出。** 即使selectedGatePassed，allPassed仍须parentSafe+childClosureProven+businessComplete；输出保留independentVisualReviewPending=true，须另行实际终审才能关闭R19。失败或binding异常保留false/null与原件，不自动重跑。本wrapper不授予全库105原行不变、每个失败请求body成功、历史数据来源合法、旧full PASS、A220角色验收或main12；safe/console仅有限运行摘要/公开child和hash，不输出cookie/header/private SQL或原私有trace。

## 启动后尚待实际证明

实际readiness须精确绑定本计划、上表两wrapper及本review，baseHead仍为该干净检查点；以其真实SHA作为run参数。root按wrapper前置守卫通过后仅启动一次。12表单两mode的实际分布、完整响应与拒绝不变/规范两行成功、17UI/8API/2HTTP、所有新图与defined-own清理、父十项/sealed/source/time及runtime必须由真实结果独立审查，不在此预填PASS。

R19验收及保存后才恢复R18补余10。主11/11/full4/4、原18包12/18、四full与R18原FAIL保持，无第五full或MAIN12、无push/上线、无新增财务或其它业务范围。

## R18→R19来源适用性增量

另逐项比较R18实际frozen-plan与R19当前plan，两者source集合完全相同、各1050；仅两项内容差异：

| 路径 | R18受测SHA | R19当前SHA |
| --- | --- | --- |
| docs/12-当前批次验收清单.md | `ce4668859bafa2e4f690a64a09e2adcb5ae748fdac08ab29b56d43e09c69cd7b` | `f0903f3f6a36cc4b2e28da6a6df24733a7c6679753406a405002f987c79168cd` |
| scripts/a210-material-capability-regression.mjs | `3b30579035d6ce0115cc5cb99c493df037f4be39730f19d92adae3e1a628dbb6` | `55f9a0905222245359fa3e2fef860387e3eeebc3203d9c59c9122b3a08d1e176` |

生产、全部shared/auth/runner/preflight/manifest及原119、R16修后A163、R18已过41入口源码保持。119+1+41合计161路径唯一且互斥，在该窄变化下原来源适用性继续成立，不机械重跑。失败A210是唯一待真实验证的改源入口；其通过后余10仍需独立冻结/实际执行，161不是某次full PASS或主验收。完整native未保留、截图裁切/非移动、原始图/输出及其他证明限制逐项沿用旧独立报告，本次没有重审历史业务，也不恢复或伪造缺失native。四full/R18原FAIL及旧close不升级。
