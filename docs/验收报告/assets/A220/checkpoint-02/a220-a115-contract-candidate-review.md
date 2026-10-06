# A220 A115 五键权限合同候选独立复核

**窄静态 review 无剩余阻断。** 候选准确将两报表旧 audit 预期改为 read，并把三盘点列表旧直接权限映射承接到 listKey→type→group→READ 的实际委托。此结论不代表整条 A115 或 full-only 入口已运行通过，也不改变 75 项最终 full 责任。

候选 `/tmp/a220-followup-contract-candidates/a115-metadata-definition-regression.mjs` 实际 SHA256 已核为 `91c0ecdcf5b27875d1fb3fb2e94dcf54d667fd049f13987628f41f06493f7c4a`。没有修改候选或 tracked 文件。

## 增量与义务

- 当前源比较只新增一个既有 `DocumentPermissionPolicy.java` 只读输入，替换末尾五键权限块；原其余 metadata/definition、列字段、catalog owner、交付状态/六能力、scope、退役入口及主数据 OR 权限覆盖没有删除或放宽。
- 两报表独立固定为 purchase.order.read / production.task.read；仍核真实 catalog，再在有界 READ_PERMISSIONS map 中核对应后端键值。权限码正则的点已转义，不能被其它字符冒充。
- 三盘点 tuple 独立固定：stock-count-form-list→stockCount→inventory.stock_count；gain/loss 对应各自 type/group。在 DOCUMENT_LISTS 与 PERMISSIONS 两个有界块中分别核对应关系，不能用另一块或文件远处的相同字符串替代。
- 共享读取路径检查要求 DOCUMENT_LISTS.get(listKey) 的实际类型传入 `requirePermission(documentType, DocumentAction.READ)`；policy 使用该 documentType 查询 PERMISSIONS，READ 后缀精确为 `.read`。没有将所有写动作降为 read，也没有从产品提取值自动生成正确预期。
- 所有修改限当前 A220 已变更的读取分权和委托结构；不新增产品或角色能力，不触碰财务专门码，不修改实际授权服务。

## 纯内存静态分析记录

实际只在隔离 Node VM 中执行从候选抽出的纯文本断言 helper、catalog 解析及新五键块；所需目标 catalog 来自真实 module catalog 源码，两报表不在 stock-alert 扩展中。本次未 import/执行整 A115、TypeScript 产品模块、标准 runner、数据库/API、浏览器或服务。

- 当前五键/委托链实际源码：匹配。
- 20 个独立源码字符串负变体全部被拒绝：两 catalog 权限错误（2）、两报表 read-map 错误（2）、三个列表错 type（3）、三个 type 错 group（3）、把正确列表映射移到有界块外（3）、把正确 group 映射移到有界块外（3）、删除 READ 委托（1）、委托改 AUDIT（1）、READ 后缀改 audit（1）、type 查找改为常量（1）。无误接受。

这是指定静态合同的匹配/拒绝能力证据，不是运行时鉴权、真实 403、数据库隔离或整条元数据门禁证据。未重审其它已通过部分；root 仍须等待当前父运行安全收尾后才可落盘与后续执行，不能把本报告计作 A115 PASS。

## 直接来源指纹

- `scripts/a115-metadata-definition-regression.mjs`：`2e25b2d82e77d24488c6936e2da8dd36f5cfadde106a3618e6b884a4d379abec`
- `backend/src/main/java/com/jdy/erp/system/application/list/ListStubStateGuard.java`：`a6baea50bd8b97dc89685415d9edf4a984b36e7bd3fa075764841c5870f1a050`
- `backend/src/main/java/com/jdy/erp/shared/application/DocumentPermissionPolicy.java`：`55f090b30284501daa1bb26063d52450371de2653d1f827e5a0f983c3f3089c8`
- `frontend/src/modules/catalog.ts`：`1e8352bed85867bb48204c2a5d13e75ecc24531c42e11fb2344e0032bc0ac6b8`
