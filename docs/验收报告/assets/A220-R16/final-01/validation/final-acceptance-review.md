# A220-R16 最终专项验收独立审查

A220_R16_FINAL_ACCEPTANCE_ACCEPTED

结论：**本包既定测试源码、142 项直接合同承接、唯一真实 selected、自有清理/外部集合不变量与两张新图的验收范围 0 阻断，可进行 R16 第2/10次本地验收保存。** 原 native 绑定 close 的 FAIL/null/false 和完整 native 未保留的事实必须原样保留；本次接受依据是另存的完整终态 recovery、精确正式父后缀、实际来源/退出合同、两图与独立事后 PG 安全回执，未降低本run清理条件。此结论不等于 A220/full 或财务产品/移动端整体验收。

本次只读指定公开文档、归档、实际源码及已有安全结果，逐张查看两张已存在 PNG；没有测试/门禁/Git/DB/API/浏览器动作、进程或运行态探测，没有 private 读取、repo/verification 修改或新代理。没有执行归档中的 verifier/close，也没有生成或伪造 native。

## 1. 精确来源与实际父终态

受测 HEAD `8fb1df1736fc4fb9db4a3f76d37cf9a2fd8b41a1`；原 intent/frozen plan/readiness/task/executed wrapper 的 hash 链逐项相符，terminal 全部字段与 completion 一致、PID与process相同。本代理未重新查 Git/进程，运行时干净来源/PID退出/锁不存在以正式回执及已审执行器为证。

- A163 源 `ad7ad2e1e1ebd72bcbef5afc68182feb48368bf5f86ef70326b4dc185e4dc44f`；R17 合同源 `862625a7ec6052b8593176f3a72f404172f7440074234c8f3a70c629416f4bc7`；owned helper `bc1c8e0efe18c2e6f4fed60501964ee33e347f2a71081a5111ec576a7fd525b8` 原样。142=原101+R16新增39+R17依赖2 的实际0.285765秒/exit0，按已接受 R17 review `80284ec8a0734a14e9002d1d5d1bfe7ad0f7b3aab9b0e88f2805cfd18a458d71` 承接，未重跑；R16首轮合同 FAIL 不改。
- 实际父 `52562aa817bf4906833dfc53c3dfbfb9`；唯一命令 `node scripts/run-regression-tier.mjs full --only scripts/a163-cash-transfer-regression.mjs`。mode=selected、唯一A163、expected/total1/1、status0、ok=true、bad/scriptBad/skipped0，无 continue。
- intent11:08:48.006229Z；parent11:08:49.935—11:13:25.856Z；entry11:09:48.948—11:13:02.524Z；terminal11:13:27.069434Z，exit0、279.062963秒。原 latestBefore 不存在，latestAfter hash 精确匹配本父。
- 本次直接重核父十项均true，executionIntegrity.strictClean=true，secretScan ok/residueFree=true/53变化文件。sealed/nonpartial invocation 精确本父/本script，232 Docker intent/completed、pending0（171psql/61redis），spawn1/pending0，SHA `d015957d63f4067c769a156f0bd82abb086968405c0be1d99ee3c0e6f5f7f48d`；active232是累计账本事件，不能写成活进程数。
- before/after安全回执11:08:47.926543Z/11:13:27.910184Z均原8容器11卷、注册监听/指纹、四URL200，绑定原恢复proof `35ab713e1fc1f44d92487599f79d4ac944837c9abd90951f406361c5e241afca`；4725/5030与固定指纹按当时计划核验。未重新观察运行态。

## 2. 原 close 失败与独立终态证据可承接性

原 close `e9617d6fdefae74c40c0def739c770ed63b8fe6e846ef0b3c3e7ccfb2b3e83ba` 明确 parentSafe=true，但 allPassed=false、childClosureProven=null、safeToContinue=false、AssertionError，归档未覆盖。runner 的 artifact baseline 备份恢复会覆盖运行前已存在的固定 canonical；该恢复路径不先归档被覆盖的新 payload。旧20260809 canonical 不属于本次，不能承接或用来补齐结果。

本次完整 `0038-final.json` 原件和公开副本逐字节相等，SHA `a6ea6b81e42ee14e315bdf25d90c4ab315a5968cc93e360102ed087a6abdf5c1`，batch=`20261007110950-88f3f680`、stage=final、capturedAt11:12:53.094Z。

本审查独立做了只读内容比较：

- final capturedAt、父原后缀唯一 generatedAt11:12:53.095Z 都在正式entry窗口内，相差1毫秒，batch秒级时间亦一致。
- recovery.ownedController 与 cleanup.ownedAccountSet 深等；父尾部同一随机账套/namespace/accountId/schemaOid/本batch和closed路径相符。
- 根据 A163 `persistRecovery` 先写文件再推进内存 recoveryPath 的原代码顺序，只在比较用内存对象中将0037路径推进0038，派生 footer 的最后4000字符与正式父 stdoutTail **逐字相等**，尾部 SHA `27311db59a95d6dc0e31ed3e18b5ca94b805ee4109ae315bf4ecc47dd5649d51`。没有修改原文件或保存完整 native。
- final 写入后原源码检查 phaseErrors，再输出最终结果并以 failure 设置退出码；正式 entry exit0、后缀failure=null与该固定源码共同支持本次执行成功。尾部中的 ownedAccountSet.ok 不是 native 顶层ok，未混用。

因此更换的是证明载体，未取消清理不变量。任务要求本run精确清理、完整外部集合保持、父十项与双视口新图，未要求只有固定canonical能作为证明。独立诊断 `e01f35eb815e4ab98bf5a4c6225e63f19bcc6468f46491deb3c616b4b181674c` 与补充 `55878d4b6ec172189e4ee2e01f88bb03e1a7d4a144c835a36ad7976f2ba14f33` 的范围准确。

**完整 native 原字节确实未保留**；browser.session、selectorHttp、snapshotPaging、permissions、deniedWrites完整telemetry仍缺失。不得借旧结果、把footer拼为完整native，或声称找回这些数据。原wrapper强制native绑定没有通过；本补充不改原结果，也不能冒充未来full的新child证据。

## 3. 自有清理与外部原行保护没有放宽

完整final实际证明及本次交叉核对：

- 原9项cleanup布尔均true，phaseErrors=[]，requestOutcomeUncertain/clientClosureFailed/cleanupSqlUncertain均false，pendingRequests/pendingBrowserWrites均0。
- tenant facts4/transfer1/accounts2：snapshot中完整行的ID序列与清理回执相同，三个完整JSON摘要逐项匹配；fullRowsComparedUnderLock、exactFactSetCompared、unknownDependenciesRejected、independentReadbackEmpty均true，删除顺序fact→transfer→account。没有仅凭计数判恢复。
- 自有7条日志的 snapshot ID集合与capturedIds精确相同且唯一；logout/drain后捕获、exactIdsAbsent/actorRowsAbsenttrue、removedCapturedCount7。roleRemovedtrue，角色/permission原快照及精确CAS执行路径保持。
- 四actor均真实登记，registered/drained/closed4/4/4；owned controller ownership与重查通过、clients/requests/identities闭合、账套及namespace移除、otherAccounts/sharedAdmin保持，numberedDocuments1。无需以父共享身份闭合替代这份本run证明。
- 外部集合 baseline/final1，完整PG rowText规范集合摘要均 `b5c1775c3ce0bc9b3778b8b6b008f3adc4cd9fd4795599751b31c117aa817891`、originalRowsPreservedtrue；受测源码实际比较ID/actorId/完整文本及当前孤立引用分类，未改成count相等，未解析rowText高精度数值或删除旧行。
- 新公开只读PG回执 `96d9ec60b8d467dad403f42cec0af395aeef482b1fa33c1f18cf72a3e6202ff0` 精确绑定本父/batch、11:17:31.799983Z，4actor及角色/permission/授权/DB sessionScope/log/account/namespace计数各0；外部完整行与10:26观察深等，单行SHA `b4fffe7c99c53815ed4059799ccbe0f249da16c0e5515faff1c7ebc6a9b10f43`。这是根实际只读查询的安全回执，本代理未读private重算单行，也未重新查询；不能将单行SHA与上述集合SHA互换。

四actor会话/请求闭合依据为固定helper的实际controller/cleanup终态与正式成功路径；上述新增PG观察本身不是独立Redis全图证明。公共7账户禁用保留、公共单据/事实及号码推进属原R8合同，2个tenant账户已精确清理；9个disabled项目包含这两类。不得写成全库业务零行、历史metadata或序列回滚。外部记录来源/合法性及第四full之前是否存在仍未知，完整集合前后相同不证明中间每一瞬间。

## 4. 两张真实新图

两张归档图与本轮原文件hash/尺寸一致，本代理已逐张查看：

- wide 1440×900，SHA `d47b714c7d0743f5ab892582be4d374f0341e28488ca7a9d87591e38cda04ffd`：本batch账户/备注、ZJZZ000010、CNY12.5、草稿/v4与反审核成功。结合原源码拍摄时点及正式status0，支持原宽屏两次审核/反审核合同；单幅图不是每一次请求的独立完整telemetry。
- narrow 390×844，SHA `e57536555789502df8e228c03c7cebb3bd1b4140ef2a9031df1fb37c261c4ee8`：空白草稿/v0、保存后自动生成、账户占位；右侧确有裁切。只接受本脚本原窄视口页面与源码断言范围，不认定移动端完整录审、响应式布局或候选详细响应已归档。

裁切已在报告明确记录为后续可用性候选；不在本测试diff修产品，也不把这两张资金页面当其他业务模块交付图。

## 5. 归档、文档与保存边界

索引 SHA `fbce8768d98ab7c130fa9119c6c4ba9d32a4934861eea75a6320dc2581c323dd`：30份复制共582,546 bytes，全部目标hash/大小吻合；29份与当前source原字节一致，`executed-task-plan.md`明确绑定执行revision8fb1df17并由根的归档回执核验该历史来源。本代理不执行Git，未把已更新的当前计划字节误当历史执行版。

1059引用精确等于frozen plan的1050 source+9 evidence：1058个当前路径hash相符，唯一docs12按**已归档frozen-task.md**核对执行hash `fd50906d…`；当前docs12已在终态后增加验收状态，不能要求它仍等于运行前版本，也不能改写原pin。最终review副本/启动readiness来源一致。validation另立索引，不篡改初始30-copy清单。

根实际回执已存在，均与独立validation索引和原/tmp回执字节相符，本次未重跑：

- 治理 `f02b0143e07ac8438a3f732364f2688e6a965551aa5d25756de9d33f472ce29a`：ok=true、47 current docs/302 reports；报告数量与文件名摘要实核相符。
- 归档检查 `3a45fe9f25a3b80f7b15818132178f345fda8443bd2bace4252831eb0bb738d9`：30复制/1059冻结引用、37候选文件、通用及可用runtime秘钥模式0发现。该扫描不是丢失完整native或已销毁全部原child秘密的恢复证明；本终审新增报告不倒算为此前已扫描文件。

当前正式报告 SHA `09c6bea8b90c599ac1d1ee23f3ea6dc946b980844d3b563a069134f92eaaab03`；docs09 `e59131bcc52012e5e71d4d9298ed77fa3a9cdd757c766c939316ddd29a20b75e`；docs12 `891165b566725ebc0bab39d840f5561644f5af2569782dcc45b730ea73649602`；总表 `c94d6e71ae95501dc6ebce6ef3dc06df73b63f74595112caa5e8653c6bbefa4e`。顶部均保留原close FAIL、native缺失/窄屏限制和保存前状态，没有提前标主包验收。

R16本次专项接受、准备第2/10本地保存，full0/0；本审查不声称commit已完成。主A220仍11/11、full4/4、12/18未验收，原四FAIL保持；无第五full/主第12授权，不push、不上线、不提前后续业务包。
