# A220-R4 源码独立审查

结论：未发现 P1/P2。该改动符合当前 docs/12 的唯一范围，可按合同进入一次原标准28组入口；这是源码审查，不代表真实库存/领料RD或完整28组已通过。没有重跑未改112下载合同、构建或其他门禁。

最终被审文件：`scripts/a220-document-role-regression.mjs`；SHA256 `c0ea249e9a36a6b1e1e8fcca5989deb366ab9ec62edd72b8c160ce79cfff6e7c`。基点为R3已提交HEAD f6b1cf2f。只读反变换核验：删除新增disposalDraft七行并恢复target一行后，整个文件逐字节等于HEAD。因此positiveUI、原makeDraft/adopt/库存计算、权限/CSV/PDF/28组和清理代码均未改，不只是依赖git摘要推定。

## 会话、角色和新草稿

- exerciseDomain:663–669仅在roleKey=RD且documentType为otherStockIn/materialIssue时调用现有fixture.admin的makeDraft；不为RD增加CREATE，不改变roles:27的R+D期望或session精确权限校验。
- createFixture:205–208创建并登记当前自有账套管理员，记录其登录cookie；browserSetup:390–395只向独立浏览器context复制已有cookie，closeContext:397–399只关闭context、drain和释放该actor锁，不logout管理员。exerciseDomain:684–685仅对非ADMIN角色logout/delete cookie；管理员cookie直到最终cleanupFixture:797才注销。因此新增后台草稿请求的管理员会话沿现有活会话路径，未依赖已退出的RD或共享原管理员身份。
- makeDraft:320–323发送空billNo、带本run与域的独立remark，通过实际201回应进入confirmDocumentWrite/adopt；新草稿不是SQL直插或live快照冒充期望。第666行要求其ID不同RC→RA→RV工作单，第667行要求实际纳入expected的行是DRAFT，第668行要求该新ID无库存历史。
- draftBody使用本fixture产品/仓库/来源；fixture管理员默认账套和账号授权均指向本fixture。adopt:218–222在请求排空后读取当前fixture schema，校验允许表外零变更、原日志完整行不变和registry不变。confirmDocumentWrite:296–300保持其他头/行完整不变，不允许借创建新草稿覆盖原working或拒权单而无断言反馈。

## 原历史单和生产来源

原denial-draft/denial-audited仍在638–640各自创建，readMatrix/deniedWrites继续使用它们；working仍只在RC/ADMIN创建，RA/RV仍引用其原单。677行仅RD的上述两个类型选择disposalDraft，销售/采购路径逐字保持；没有清除AUDIT/REVERSE历史，也没有拿denial-draft去作废。

materialIssue的draftBody:273保持sourceOrderNo=fixture.task.billNo、lineNo/sourceLineNo=1、当前自有物料及CK-001、qty1。productionPrerequisites:329–342先为同fixture形成100库存、已审核BOM和qty20的已审核任务及材料快照。MaterialIssueAppService.saveDraft:178–225要求来源任务AUDITED/OPEN/NORMAL，按真实任务ID关联新领料头，并由insertSnapshotIssueLines:436–496匹配任务材料快照行1及剩余数量；不存在跨账套来源或手工绕过资格。

新草稿保存只允许头/行、单号序列及日志变化，不能更改production_task或material_snapshot，也不能产生库存流水。原来源领料数量只在audit/reverse检查路径改变；既有denial-audited占用1，RC页面选源取剩余19，RA占19、RV再回补19，仍余19。该新增qty1草稿和其VOID不新增领用，不使后续ADMIN新建qty1草稿耗尽来源前提。现有只读子代理独立交叉核对该保存/过账边界，无阻断；未扩大为生产全链验收。

产品BillLifecycleService:991–1011的历史库存限制保持。新单无历史正是使其合法满足原VOID前提，不将旧409改为成功或删除历史。原positiveUI:629–632仍经RD页面、用户名/密码、原因及真实HTTP200，再由confirmDocumentWrite断言VOID。

## 库存、来源和清理

confirmDocumentWrite:280–315在save/void时不把库存/任务/材料快照纳入允许变更表，原onHand相等、newTxns为0严格断言保持；adopt同时保护原working的历史行与原日志。因此不是仅等待期待状态放行。新头/行/log在confirmDocumentWrite成功时即进入fixture.expected及私有持久证据；失败/未知请求沿原保全路径停止。

deleteOwnedBusiness:756–792按动态fixture.expected逐表完整行CAS，新增草稿/VOID头行与日志会纳入原清理，不需要另记手工删除列表。releaseLocks:688–712仍按真实本人锁/获取回执/现存头验证并释放；cleanupFixture:794–805仍先排空/登出/业务清0，再身份/角色/schema，所有原失败保护保持。

实际剩余验证只由root运行当前合同指定的标准28组入口：两类RD必须实际用新DRAFT、真实VOID200且库存/来源不变；完整角色权限、八次CSV/PDF与安全收尾按原断言执行，未到达或后续范围外失败照实保留。不据本源码审查关闭R1或主A220。

本审查未执行语法测试、浏览器、API、DB/Redis、恢复或服务，不修改仓库；仅写本报告。
