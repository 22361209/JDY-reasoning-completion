# A220 最终 full 差集 75 项：分权直接适配窄静态预检

**发现 1 个确定与当前产品矛盾的入口：A115 的五个列表/报表权限键合同。** 此为执行前源码发现，不记真实 FAIL；其余未发现也不记 PASS。计划 `fullOnlyDifference.scripts` 实为 75 个唯一入口，与此前 02—08 的 54 集合无交集。未改任何分母、归属、候选或 tracked 文件；没有执行入口、标准门禁、服务、DB/API 或浏览器，也没有观察在途 01c。

## 确切命中：A115 两组旧权限/实现结构断言

脚本 `scripts/a115-metadata-definition-regression.mjs:1885–1898` 当前读取真实 catalog 与 `ListStubStateGuard`，这些断言会在普通入口执行，不属于历史分支。

| 脚本位置 | 旧检查 | 当前直接产品依据 | 最小适配与保留义务 |
|---|---|---|---|
| `:1885–1891` | purchase-summary-report 固定 purchase.order.audit；task-track-report 固定 production.task.audit；各自同时核 catalog 和后端字符串映射（共 4 条）。 | `frontend/src/modules/catalog.ts:34,90` 已分别 `.read`；`backend/.../system/application/list/ListStubStateGuard.java:60–64` 的 READ_PERMISSIONS 也已分别 `.read`，`:126–128` 仍执行真实权限校验。A219 结束 `1f39d8c7` 至当前 diff 明确将这两码改 read。 | 两个独立固定预期换为对应 `.read`，继续同时验证真实 catalog 与后端的精确 key/权限配对；不能仅检查存在 read 字样或删掉任一侧义务。 |
| `:1893–1898` | 三盘点 listKey 固定与 inventory.stock_count[_gain/_loss].audit 相邻的直接字符串映射（3 条）。 | 同 StateGuard `:35–37` 已改为 DOCUMENT_LISTS：stock-count-form-list→stockCount；stock-count-gain-form-list→stockCountGain；stock-count-loss-form-list→stockCountLoss。`:98–100` 对该类型统一调用 `documentPermissions.requirePermission(documentType, DocumentAction.READ)`。`backend/.../shared/application/DocumentPermissionPolicy.java:35–37,49–54,92` 绑定对应组、读取依赖和 `.read` 后缀。 | **不能只把旧 regex 的 audit 换 read**，因为三个 listKey 已不在直接 READ_PERMISSIONS 码表。保留三个独立固定 tuple：listKey、documentType、对应组 `.read`；有界核 DOCUMENT_LISTS 三映射、公共 READ 委托及真实 policy 的 type→group/READ 语义。可以为 A115 多读取一个现有 policy 源文件，不改产品或建立新框架，不从产品提取值自动生成期望。 |

建议固定的三组目标是：

- `stock-count-form-list` → `stockCount` → `inventory.stock_count.read`；
- `stock-count-gain-form-list` → `stockCountGain` → `inventory.stock_count_gain.read`；
- `stock-count-loss-form-list` → `stockCountLoss` → `inventory.stock_count_loss.read`。

此适配只把原五键、七条直接旧检查承接到当前分权路径；原未知 listKey 拒绝、contract registry、列表/表单 definition、字段/列合同、catalog owner、六能力、scope/交付状态、已退役入口、主数据 OR 权限等所有非本次权限断言均保留。不改原五键的可见能力，不额外开放写权或来源完整读取。

## 其余命中的排除与本报告边界

- `a163-cash-transfer-regression.mjs:228,237,306` 的 `finance.cash_transfer.audit` 是未受本次 13 组分权改变的财务专门码；当前 `CashTransferController.java:30,36,46,52` 仍精确使用它，相关产品文件自 `1f39d8c7` 没有该项改动。不能把这些财务合同机械改 read 或借本预检扩财务范围。
- `a57-session-user-switch-regression.mjs:73` 是 WAREHOUSE 无销售审核权的角色前提，`:79–80` 只要求实际审核 403，不强制旧 audit 错误文本；没有形成与当前 R+A 合同的确定矛盾。未在本次读取实际 session 或声称其运行会通过。
- 其它 auditStatus/audited 命中是业务状态或数据字段。没有在所选 75 入口中找到另一个明确要求旧 acquire/release 所在函数结构、旧统一类级 audit 或固定旧权限错误原因的检查。该结论仅限此次指定问题模式与直接命中追踪，不是全面源码审计或排除所有可能失败。

只需 root 在 01c 父安全终结后考虑 A115 的上述窄合同适配并独立 review；本报告不授权现在解除源码冻结。75 差集仍完整归本包最终 full，必要 97 与最终 full 的原责任、唯一 full 额度均不改变；不因预检通过文字省略任何入口或预记执行结果。

## 输入指纹

- `verification/a220/resume-area-plan-03.json` SHA256：`33ce8528b8d174733b4b41758854c5051208d313fdda0cd91f25a6a90a949495`
- 75 个脚本有序 path/SHA 集合摘要（UTF-8 紧凑 JSON）：`c8f3e629e1923ba97727f39d6629f8faa40252d645ce01e2ca04c19fc3702ff8`
- `scripts/a115-metadata-definition-regression.mjs`：`2e25b2d82e77d24488c6936e2da8dd36f5cfadde106a3618e6b884a4d379abec`
- `backend/src/main/java/com/jdy/erp/system/application/list/ListStubStateGuard.java`：`a6baea50bd8b97dc89685415d9edf4a984b36e7bd3fa075764841c5870f1a050`
- `backend/src/main/java/com/jdy/erp/shared/application/DocumentPermissionPolicy.java`：`55f090b30284501daa1bb26063d52450371de2653d1f827e5a0f983c3f3089c8`
- `frontend/src/modules/catalog.ts`：`1e8352bed85867bb48204c2a5d13e75ecc24531c42e11fb2344e0032bc0ac6b8`
