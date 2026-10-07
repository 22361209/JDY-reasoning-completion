# A220-R18 余10项失败父与本轮A220自有夹具闭合审查

结论：**0 项安全闭合阻断，接受本次失败 A220 child 定义范围内的自有业务、身份、角色及账套清理。**

`A220_R18_ROLE_FAILED_CLEANUP_ACCEPTED`

仅接受失败后的安全闭合，不接受角色业务 PASS、28组合或主A220验收。原 `closure-review-03.json` 的 allPassed=false、roleClosureProven=false、childClosureProven=false、safeToContinue=false 全部保持；本报告是独立补充，不回写它们。没有执行任何运行操作或读取private。

## 实际对象及来源

父 run：`483d502bf56b4b3b8a4c3f5843c7de66`；HEAD：`9c3059f8d62f58eb6c421dbc1f632fe5c07293e8`；本轮 role：`A220-4d84ad0d8e01160a`。

| 对象 | SHA-256 |
|---|---|
| verification/a220-r18/selected-02/parent-result.json | `4e9acba61359c535e9248949fa5609c06dc65ceda527c0fb0d49e1b8a0124849` |
| 同目录 closure-review-03.json | `cad1df630bc448233f9f19a6612e903c757e61a9e84085eda5c428d2eb71a447` |
| terminal.json | `d9637748088b2e1c8aa394c4e72ebf3984bb641fb14ed0368d87a0deec020af8` |
| runner-completion.json | `e628fbe8366a987ba97e0970d9d1abdcb0ad784e388f0c1e2d09b0b2fef54087` |
| frozen-plan.json | `f9bc23af429caea3e1172c086665e02febb958b66873b89c11e92554692fac24` |
| frozen-readiness.json | `379070035939677a3409c6966f1052671630075e3784faea5a616eeafbea5537` |
| frozen-closure-readiness-03.json | `1de9a26d145a7bb61a40d39ab244a1787a2cb22eb7ee72e3b9465bf2953f880d` |
| executed-closure-assessment-03.py | `a577b4358c13493156c43a55664ceb95e248d9e1a3412f1a1b97f49fb7314f5e` |
| verification/a220/roles/4d84ad0d8e01160a/result.json／role-child-result.json精确副本 | `6e2731b2e50ba034b02663866e17fcada32cab3f069deebe1470fe103e5a4553` |
| 本轮 failure-page-0.png | `39617167d80ef6a468ee7aea4a10e29846af57ceda07dcff35c7101768bc36ba` |
| runtime-before-safe.json | `89889095dde8efa9a89b7272bfd8d7cec0063a24a685ae09284ca787191c04a3` |
| runtime-after-safe.json | `f35b1ed5a918084c040da23fd34cb0c5be8f5ad6df8fadb80dafd0f1b94b558f` |

父67302 bytes、完整role36568 bytes，实际 native 与保存副本逐字一致。全部1050 source pins、11 evidence pins及两份readiness reviewPins均重新只读核hash相等；role自身22个唯一sourcePins与当前源及frozen-plan全部一致。入口源 `e4115ee4b419bf8e44cdd7d0ea8f0008a955098dfd3eb3915bc698a54828243b`、owned-account helper `bc1c8e0efe18c2e6f4fed60501964ee33e347f2a71081a5111ec576a7fd525b8`。

03实际记录 originalCloseWrapperExecuted=false，仍绑定原02 SHA `604c9e7fa4875054633c5e70287237e09a1f723a9fb0fb8054ecfee89edb76f9`；没有为了旧probe选择器缺陷故意执行02，也没有伪造旧assessment运行失败。新03本次已终态，不重写已冻结启动review或原wrapper。

## 实际父与role正式绑定

父按原manifest后10顺序实际执行10项，前9 A211—A219 status0/ok=true，末A220 status1/ok=false，9PASS/1FAIL、unexecuted=[]。请求full带10个明确only，resultTier=`full-selected-10-de1a348fbb946d45`，selected模式、continueOnFailure=false；这不是第五完整full。

父窗口 UTC 13:42:13.001—14:26:25.407；A220 entry 14:16:02.118—14:25:52.956，590838ms；role 14:16:04.287—14:25:36.679，572.392秒。三者严格包含。原terminal PID26463、exit1、14:26:26.826082Z、2655.841301秒（44分15.841秒）与completion全等。completion latestAfter SHA/bytes/run与父原件一致、diagnosticEvents=10、metadata/source完成；父PID absent及canonical absent由已审实际终态回执支持，本审查未新探测进程。

A220正式stdout footer的六字段与完整native精确等值：ok=false、run、matrix=11、failures=[]、cleanup=[true]、唯一result路径；footer SHA `06f8560c5386da70532df97a043cda236839a5b1a51f356d35ced3e074f9ef03`。failures数组空仅表示没有被该数组记录的业务代码失败，不抹掉单独failure对象中的真实超时。

A220 invocation已sealed、nonpartial、run/script匹配，629686 bytes、SHA `eff252ddcced4eb55e36d0176ce9825c78557cdcdf50bee885e5fb5a19953d77`；Docker intent/active/completed=631/631/631、aborted/pending=0/0（506 psql、125 redis-cli），spawn1/1、failed/pending0。全10 entry均有正式sealed来源与sharedStateInvariantError=null。

实际父十项全部true：pre/postflight、auxiliary、process、docker、executionIntegrity且strictClean、suiteLock releasePrepared/releaseCommitted、suiteIdentity closed/runtimeAccessCleaned、secretScan ok/residueFree、per-entry原状态。前后回执仍原8容器11卷、注册应用监听身份及fingerprint保持，四健康URL均200。父安全不被扩大为角色业务完成。03原 priorNineChildrenClosed=true 作为该assessment的事实保留，本报告不重复前9视觉/业务终审。

## 失败边界及唯一实际目视

完整native的failure.phase=`domain-purchase`：`query-purchase-order-form` 点击在20000ms内持续不可见而超时。源码的角色顺序与已完成matrix相符：销售7组全部记录，采购仅R/RC/RA/RV四组记录；下一步为采购RD。采购RD尚未被写入matrix，库存／生产域尚未完成，因此11不能扩为28。

已实际查看本轮 `failure-page-0.png`，70447 bytes、1600×1000，摘要与failurePages一致。图中是本轮自有账套、右上RD身份、首页工作台，左侧采购管理高亮，但没有展开的采购查询菜单或采购订单表单。这与“查询按钮不可见”的超时一致；图和错误不能单独区分hover状态、焦点或定位时序，也不能据此判定为后端403或生产权限模型错误。没有为诊断进行浏览器操作。

本轮实际19PNG=18个正常artifact图＋1张failurePages图；27条正常artifacts=18PNG＋3列表CSV＋3整单CSV＋3打印响应/blob-popup事实。已核这些现存路径及DOM的摘要一致；没有重新目视其余18张正常图，没有借任何旧48图或旧role结果。只有6份CSV，不是完整16份；打印仅3个实际响应摘要/字节/blobPopup记录，无保存的3份PDF文件，不能称8份完整打印验收。业务完成键在原生JSON中实际缺失，不能补写为true。

failurePages.closed=false是捕获失败截图时浏览器仍开着的事实；该截图发生在finally之前，与终态clientsClosed=true并不矛盾。

## 为什么可以独立接受定义范围的失败清理

原生终态 unknownWrite=false、recoveryFailed=false、clientsClosed=true、ownedRolesRemoved=true、sourcePinsUnchanged=true。cleanup恰1套，loggedOut/drained/businessRemoved/identitiesClosed/schemaRemoved/ok全部true、errors=[]。controller attempted/ownershipVerified/ownershipRecheckPassed/clientsClosed/requestsDrained/identitiesClosed/removed/otherAccountsUnchanged/sharedAdminUnchanged/ok全部true，registeredActors=drainedActors=closedActors=8。被精确关闭的自有账套ID为 `1753cc91-d1e4-41dc-859e-090c66494135`，schema为 `tenant_a220_a220_main_9206a1253158af31`，固定schemaOid2187943；这些是本轮native的归属，不使用旧fixture。

与当前源码直接交叉核对：

1. finally先drain，物理关闭browser，再drain并确认clientsClosed；cleanup先精确释放有当前actor acquisition/holder/header或已确认DELETE证据的自有锁，逐次检查锁集合及完整业务快照保持，随后串行logout、controller drain。未知写入或锁／业务身份不匹配会拒绝后续删除。
2. deleteOwnedBusiness要求闭客户端、已drain/logout、known writes，先核完整快照、锁空、registry及metadata；按最多40行的精确full-row CAS批次删除，每批核依赖、数量、metadata/registry/锁，COMMIT后整图读回必须等于计划剩余，末次所有定义businessTables为空才置businessRemoved=true。公开exactRows是删除前22表的计数/摘要，共79行，其中51条自有日志；它不是整库被删79行，也不是原数据快照。业务证明限于该自有schema与脚本定义图。
3. 8个actor由controller.cleanupIdentities逐个调用现有精确actor.cleanup并要求closed；随后自有role/permission按初始metadata、完整行CAS、无user-role/grant引用及精确删除计数移除。ownedRolesRemoved=true与protectedChecks的roles-restored共同绑定实际返回状态。
4. controller最终再核DB/namespace身份、完整初始metadata、表清单/逐表状态、授予与外部依赖后，精确DROP TABLE/SCHEMA RESTRICT及删除此account registry；读回account/schema不存在，并核原其他账套及shared admin保持，才返回removed/ok。cleanup.schemaRemoved=true不是仅靠前端状态。
5. 原生 protectedChecks包括 owned-roles-only、实际完成的11组、roles-restored、final。源码final先检原schema名单及其定义的21类业务表摘要、共享admin、非自有role/permission和permission catalog，再核public.sys_operation_log原完整行相等，最后核sourcePins才置sourcePinsUnchanged=true。此处最终sourcePinsUnchanged真实为true，结合末尾flags与errors[]支持该序列正常完成。

03中的originalStateProtected=false是完整成功合同要求包括business-complete及28个岗位阶段，而本轮只有11组，不能解释成已经观察到原数据变坏；原生roles-restored/final确已存在。但本报告也不把上述定义保护扩大为全部105表任意数据零变化，不读取或假设私有完整快照。受测业务未完成与失败夹具已经闭合可以同时成立。

## 后续约束

本独立安全结论足以支持保全R18真实失败检查点、以独立必要依赖处理A220菜单交互及后台完整Chromium执行方式；不在当前diff顺手修改源码或降低角色/security精确范围，不重复已过前9或旧162入口。R20若另行正式激活，仍须独立冻结/审查/验收；本报告不自动启动任何新包或运行。

用户要求以后后台运行不抢窗口，且A220完成后Goal暂停、不启动后续包，均应写入后续明确执行边界。当前A220尚未完成，不据此提前停成“已完成”或提前启动A221。原四full、R18第一批及本次FAIL全部保持；主11/11、full4/4、18包12/18不变，无第五full或主12授权。只接受本轮失败child的定义安全闭合，不接受角色业务或主A220最终验收。
