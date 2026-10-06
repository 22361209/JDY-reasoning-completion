# A220 / A151 当前合同修正独立审查

结论：未发现本次两处修正的 P1/P2 阻断。新预期与 docs/12 的冻结动作一致，九个既有方法在当前源码中均被识别并逐个校验；没有通过删旧业务/库存断言制造通过。可进入 root 安排的针对性补验。**本审查没有执行完整 A151、标准 runner、DB/API 或浏览器，不宣称 A151 已真实补验 PASS。** 仓库未修改，仅本报告写入 /tmp。

## 来源与改动范围

- A151 当前 SHA256：`6c066885960ffa55f15510eafd1e4e707eb3135f5cee20cb9349a241def1e49d`。
- MaterialScrapController 当前 SHA256：`50e687481710a8b93bd564a98f0f85119f3f99ffb0e6440c3f10e5ca5ba2897c`。
- DocumentPermissionPolicy 当前 SHA256：`55f090b30284501daa1bb26063d52450371de2653d1f827e5a0f983c3f3089c8`。
- git diff 仅脚本两处：30 行新增、2 行移除。一处将类级旧 audit 单码断言换成九方法动作表；另一处将旧完整 permission 字符串换成 production.document 组 + AUDIT 的 .audit 后缀断言。
- 只在内存中将这两块反变换为旧断言后，**整份脚本与 HEAD 字节完全相同**，旧全文 SHA256 为 `941fd95de64bc6ef022dc5c4b44577dc017e32ae1e3f1565a17c1adfabc6a6bf`。因此旧迁移、数量/来源锁、审核不动库存、库存入库/反入库过账顺序、单据锁、编号、列表/tenant及后端测试标记断言均未改，输出/失败行为亦未改。

## 九方法与独立业务预期

依据 docs/12“权限码与动作合同”：详情 R，目标来源 preview/push 和 save R+C，审核/stock-in R+A，reverse/reverse-stock-in R+V，delete R+D。不是从新注解反推正确答案。

| 既有方法 | HTTP/既有路径（共同 /api） | 必需动作/有效权限 |
| --- | --- | --- |
| detail | GET /production/material-scraps/{billNo} | READ / R |
| previewFromIssue | GET /production/material-issues/{billNo}/material-scrap-preview | CREATE / 目标R+C |
| pushFromIssue | POST /production/material-issues/{billNo}/push-material-scrap | CREATE / 目标R+C |
| saveDraft | POST /production/material-scraps/draft | CREATE / R+C |
| deleteDraft | DELETE /production/material-scraps/{billNo} | DELETE / R+D |
| audit | POST /production/material-scraps/{billNo}/audit | AUDIT / R+A |
| reverse | POST /production/material-scraps/{billNo}/reverse | REVERSE / R+V |
| stockIn | POST /production/material-scraps/{billNo}/stock-in | AUDIT / R+A |
| reverseStockIn | POST /production/material-scraps/{billNo}/reverse-stock-in | REVERSE / R+V |

控制器 :34–96 与表逐项一致，没有类级 RequirePermission，也没有改业务 service 调用。preview 使用目标材料报废 CREATE，符合源候选投影只需目标 R+C 的合同，并非完整源单 READ 入口。stockIn 虽独立产生库存变动，属于原审核类动作；仍由原服务约束，不能改成 CREATE 或泛化新能力。

DocumentPermissionPolicy :30 将 materialScrap 固定为 production.document；:49–63 先强制 READ，再校验非 READ 动作；:91–98 映射 READ/CREATE/AUDIT/REVERSE/DELETE 后缀。因此新方法注解不是“只给 C/A/V/D 就放行”，有效条件仍是 R 加该动作。AUDIT 后缀保持 .audit，但不再作为 READ/C/V/D 的通配。财务单据专门码和能力集合不在本次脚本修正范围。

## 解析器和纯内存分析

新块位于 A151 :131–157；旧映射总数9和既有路径断言保持。新增 regex 在当前 Java 形状中识别2个 GET、6个 POST、1个 DELETE；结果必须恰为9，每个独立预期方法必须恰一次，其注解片段必须只有一个 RequireDocumentPermission 且精确为 materialScrap + 预期 action。缺方法不能被其余方法补数掩盖。

本次只提取实际新合同片段，在 Node VM 中对已读源码字符串执行；没有 import/运行 A151 入口，没有文件输出或外部 I/O。结果：当前片段22次 check 全满足；31个负向变体全部拒绝、误接受0：

- 9个逐方法删除权限注解；
- 9个逐方法换错 action；
- 9个逐方法改成非预期方法名；
- 第10个映射操作、恢复旧类级 audit、错误共享组、错误 AUDIT 后缀各1。

这是冻结源码形状下的字符串合同，不能冒充完整 Java AST 或真实 HTTP 鉴权验证。格式/返回签名发生不兼容变化时，9映射/9方法要求会拒绝而不是静默跳过；后续若实际改变 Java 结构应明确更新合同。本次当前九方法无遗漏；不为此次适配扩大为通用 Java 解析框架。

## A141 原报告的独立终态附注（不改原文）

原 `/tmp/a220-batch01-a141-evidence-review.md` SHA256 仍为 `c94d8dea76aa75873b93edcabbbc5b3b87c63cf71afb452571dee7bcf59c6b16`；其“父尚未完成”是当时正确时点，本附注补后续事实。

已读 `verification/a220/remaining-batch-01/closure-review.json`（SHA256 `3ee085e693918708b9ed2838e6338af3260d64f4b13ff3941c302e5e2f61843c`），并核其绑定的父结果文件 SHA 与 runId 完全一致：父 `b3e904ed94b44fc594898f9345bdbf10`，父结果 SHA256 `1ba5559ba2c065a9c150283d00be30ea9e902968e9c853f2e28d5cbb09beae06`。

- 父真实执行34/42：33 PASS、A151 FAIL、8未执行，wrapper exit1；总体 ok=false。A141 子记录 ok=true/status0/durationMs623020。
- 父 postflight.ok、auxiliaryFixtures.closed、processOwnership.complete、dockerLeaseClosure.complete、executionIntegrity.complete、suiteLock.releasePrepared/releaseCommitted、suiteIdentity.cleanup.ok/closed/runtimeAccessCleaned、secretScan.ok/residueFree 全真。closure-review 还记录 perEntryOriginalState/unchangedFrozenInputs 真、parentPIDAbsent/canonicalLockAbsent 真。后两项来自已核闭包记录，本审查未操作 canonical lock 或进程。
- suite 身份是成功关闭并保留 disabled reusable tombstone；principalDeleted=false/cleaned=false 不能误写为主身份硬删除。executionIntegrity.strictClean=false 也不能写成 clean checkout。

由此，A141 原审查中“待父闭包”的条件现已满足，可承接本次 A141 子结果及本批真实父资源闭包。**仍不等于该批全通过、A151 已补验、A210/R17 或 A220 主包完成，也不补足完整 detached ledger 合同。** 原A151失败和8项未执行保留，后续仅按当前diff修正后的独立补验证据更新覆盖。
