# A220-R18 余10失败检查点独立终审

`A220_R18_FAILED10_CHECKPOINT_ACCEPTED`

结论：0项本检查点保存阻断。仅接受这次真实失败证据保全、前9合同范围与自有清理的既有独立结论、失败岗位定义范围的安全闭合，以及等待必要依赖的治理衔接；不接受A220业务或主包最终验收，不将原closure03的false改为true。本次只读文件/字节，未重新查看56图，未运行门禁、测试、Git、DB/API、浏览器或运行态操作，未读取private。

## 对象与精确来源

| 对象 | SHA256 |
|---|---|
| 新失败报告：docs/验收报告/验收报告-A220-R18-余10补验失败与岗位菜单检查点-20261007.md | `a293239e1016d2e509fd5f7729c4d3b90d328e48d432150330070205c1394207` |
| docs/验收报告/assets/A220-R18/failed-02/index.json | `b5befc9b4962e481aba5d6897a0581cbe10d900cfa31f320fc143b0d6ae6db3e` |
| verification/a220-r18/failed10-archive-check-01.json | `2c171aa2f6232a5d167b75cf218aaa6c2844481ca2594f7676b724f49ac40dd8` |
| verification/a220-r18/failed10-doc-governance-01.json | `f16dc09f92091f26e3f7c479bada17d53be8de9469fb432f3f30a91e4b76fbaf` |
| 当前docs/12-当前批次验收清单.md | `d8f2c18f389addd7f95b11c580e6f2d9c3a473a71b9c49bea790d3a795e09a80` |
| docs/plans/erp-remediation-a220-r18.md | `09f14d1e1c0fdccef906fd46d155db84d70f6aec24f6b28a2c117491061462a7` |
| 前9实际业务可见审查（归档review/prior-nine-business-visual.md） | `32cb47bca428a918bd52f053dca5f154d078413833f5681fa8bddbaa86ead475` |
| 岗位失败清理审查（归档review/role-failed-cleanup.md） | `c143cf4a6947fa84986e05c44e02e322bf6e740f98446750470317e895399053` |

父run `483d502bf56b4b3b8a4c3f5843c7de66`、受测HEAD `9c3059f8d62f58eb6c421dbc1f632fe5c07293e8`，父原SHA `4e9acba61359c535e9248949fa5609c06dc65ceda527c0fb0d49e1b8a0124849`、closure03原SHA `cad1df630bc448233f9f19a6612e903c757e61a9e84085eda5c428d2eb71a447`均被归档精确副本与报告绑定。本次实际9PASS/A220FAIL、exit1、2655.841301秒；没有把44分15.841秒与含准备/审查的约73分钟墙钟混写。约73分钟明确截至报告生成、不是精确当前累计；Goal增量未采样而未虚报。

## 归档与已有门禁事实

逐条只读重新计算index.files的219份目标及其公开source：路径均存在，源/副本/SHA/字节数全部相等、0错配。后缀统计为33JSON、4PY、9MD、77PNG、74TXT、9CSV、5PDF、3JPEG、5XLSX。77PNG严格为前9的56张实际截图、岗位19张（18正常+1失败）和2个fixture样本；PDF5是前9附件证据，不冒称岗位保存了PDF文件。岗位只有6CSV/3打印响应和blob-popup事实，index.pdfRoleFilesSaved=false，报告没有冒领原目标46图/28组合/8打印。

1062引用=1050 source+11 evidence+1 readiness-review。1061个当前路径字节与冻结摘要相等；唯一当前差异是docs12在运行完成后转idle。其原SHA `30ca805a4886eb720484a1b4346dd765f7011ac02d8374a9b6bbd6ca6472dd17`与归档selected/frozen-task.md精确相等，属于保留受测任务原字节，不是运行期漂移或更新历史pin。当前生产、scripts和config等其余冻结来源未发现摘要变化。本轮按权限没有运行Git，故不把此hash核验说成重新获得了完整git diff；root声明的本次docs-only写入范围与这些源保持事实相容。

两份independentReviewPins的原/tmp报告及归档副本均逐字相等且包含指定marker；前9独立业务审查和岗位失败安全审查范围与新报告一致。原first52失败parent/closure引用SHA均仍匹配。没有为了归档重建native、修改原失败回执或借旧canonical。

已读取真实archive-check-01：ok=true、219/1062/77PNG/9CSV、businessPassed9/businessFailed1、roleBusinessPassed=false、mainA220Accepted=false；通用及当前可用运行态秘密扫描记录true，availableRuntimeSecretsChecked=1。此处承接这次实际扫描回执，不虚报本审查重新扫描或枚举了所有私有秘密。已读取真实docs-governance-01：ok=true、currentDocCount49、taskState=idle、reportCount305，列表SHA `5bb3195683712427a69f4021e80a89eecc53cfae0ee0e6ceffd696887220b909`与README元数据一致。本审查没有重跑门禁，也不预写后续提交PASS。

## 结论、范围与治理一致性

前9实际180断言/56图及文件内容已独立审查，已与正式父script、时间、stdout/native、sealed nonpartial证据绑定，本次仅承接原结论。A213‘明细成功1而摘要成功0’实际可见不同步仍明确登记为独立待修UI事项，不等于重复写入，不能据171/172来源通过声称产品全部成熟。

岗位本轮原child `A220-4d84ad0d8e01160a` SHA `6e2731b2e50ba034b02663866e17fcada32cab3f069deebe1470fe103e5a4553`只完成销售7/采购4，下一采购RD菜单点击不可见20秒超时；库存/生产岗位未完成。报告没有仅凭失败图判定权限产品错误、用户鼠标原因或已证明具体根因。独立安全review接受其8注册actor、controller、角色与自有账套定义范围的最终清理；父十项安全与业务不足并存，不扩大为所有105表任意原数据零变化。原allPassed/roleClosureProven/childClosureProven/safeToContinue=false原样保留；close02从未执行、不伪造一次旧执行FAIL，03的真实终态独立保存。

当前docs12明确idle/null，无活动实现；R18plan taskState=waiting_dependency/maxCommits10/maxFullGateRuns0，并保留完整原合同。docs09当前段、总表末尾‘2026-10-07 余10失败检查点’、新报告及README入口的9PASS/A220FAIL/171来源/主11/full4/12of18一致；总表此前段落保留历史阶段，当前活动以docs12为准。docs12到计划与新报告的相对链接均实际存在，README新报告链接正确。新报告与index位于新的failed-02目录，未把旧报告重写成通过。

本次准备第4/10失败保存，尚不能在本review中称该提交已经完成；主11/11、full4/4、原18包12/18和四次fullFAIL保持，无第五full/主12授权。必要R20须另行冻结与独立激活，本次终审本身不启动它、不转移主A220验收责任或业务成本。用户要求后台不抢窗口、A220完成后整个Goal暂停、不启动A221/A210/A213-R1等后续包均已明确；当前A220未完成，不能提前计为完成。无push/上线/生产数据覆盖授权。
