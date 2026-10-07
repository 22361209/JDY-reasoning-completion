# A220-R14 独立源码及直接结果审查

A220_R14_STATIC_COLUMN_CONTRACT_SOURCE_ACCEPTED

结论：当前冻结源码范围内零阻断。接受采购数量列静态合同修复及 direct03 的实际通过；本报告不代表产品页面、业务数据、全量门禁或任务包最终归档验收。审查只读取代码、差异、当前合同和三个公开直接结果，没有执行项目脚本、门禁、API、DB、浏览器或运行态操作；唯一写入为本报告。

## 最终字节绑定

| 文件 | SHA-256 |
| --- | --- |
| scripts/a115-metadata-definition-regression.mjs | dc5e2266625ca24cc23ecc967b58bf1c74346a5ba8f05cfb80d16b5b720c49ca |
| verification/a220-r14/direct-03/source.mjs | dc5e2266625ca24cc23ecc967b58bf1c74346a5ba8f05cfb80d16b5b720c49ca |
| verification/a220-r14/direct-03/result.json | f5665020f6c69af04b5305cc1bb78f3ca094f6c0cd4c8331592eb07de50cd892 |
| frontend/src/components/list/useDataListDefinition.ts | 0d263970572207059cd3d3561b6b1ab3e39460b1086f2508e1441cbb6e77e130 |
| docs/12-当前批次验收清单.md | dd22aef9a8f6a37e2f11dbb07e480acf9784a9de0ecde3470a258f11e62a0766 |
| docs/plans/erp-remediation-a220-r14.md | 73d5d9b70afaaf421c25d491c90be01714297dd654192a8ba7e5889364ef82e7 |

审查基线 e0b695b818547a8a48845c0489b997272208090d。代码差异只涉及允许的 A115 脚本；没有 backend/frontend/config/manifest/runner/auth/preflight 实现变动。已读取 docs/09 当前顶部、docs12、R14 计划、实际 A115 与元数据源、相对基线差异，以及 direct01/02/03 的 source.mjs、result.json。

## 实现结论

1. A115:1158—1186 解析实际源文件的顶层 const rawDefinitions，要求三采购 listKey 自己拥有 definition.columns；列对象、字段、标题和 visible 均取该 AST 节点，不能从拼接文件或相邻列表借列。A115:1107—1115、1202—1220 约束主表 11 列、明细通用 3 列和采购专用 2 列，共 16 个 field/title/visible 合同。标题精确对齐既有 A219 的“订单净已入库”“可继续入库”，不接受旧新标题任意二选一。
2. 明细 owner 是顶层 useDataListDefinition 的直属 detailColumnsForList；取该函数直属且唯一的 fallback return，不取其他函数或嵌套优先返回。采购专用数组必须属于 listKey() === "purchase-order-form-list" 的唯一直接条件 spread，非采购分支为空。通用数量/金额/含税金额和采购专用数量仍分别检查，重复字段及重复精确分支拒绝。
3. A115:1122—1143 的例外只作用于 rawDefinitions 根对象：允许唯一首位、精确 identifier masterListDefinitions 展开，发生在所有显式采购定义之前；后置、重复、未知来源 spread 拒绝。definition/column 对象仍拒绝 spread、computed property、重复属性及非静态属性。该兼容修正处理实际既有结构，未放宽列的归属检查。
4. A115:1223—1282 的反例先在 catch 外解析，只有语法合法且真实合同拒绝才计数。39 个反例由当前 AST 位置修改实际源字符串得到，包含缺列、隐藏、错字段、旧标题、三采购列表金额与含税金额、明细借主表列、跨列表挪列、错分支、非精确条件、重复字段/分支、动态 title/visible、其他函数伪装、非空反支、未知/后置根 spread。它们调用同一 assertPurchaseQuantityColumns，而非复制另一实现。
5. 仅替换原两条过时合并正则；其他静态断言保留，包括相邻供应商物料编码/预计交期义务及末尾权限义务。dataListDefinitionSource 只声明一次并复用现有读取。新增处理只有 TypeScript AST、Map、字符串切片及内存检查；没有新网络、子进程、业务写入、动态 module/eval 执行入口，反例里的 getTitle()/Boolean 等仅为被解析的字符串。

范围限制：本合同不执行 Vue，也不证明 metadata provider 优先返回路径或所有其他运行时 spread；合同明确只审实际静态 fallback 的指定列。TypeScript 默认库沿既有依赖使用，未扩大为依赖库审计。本次通过不等于真实 UI 或数据库零残留证明。

## 三次实际直接执行，失败保留

| 次序 | 受测源码 SHA-256 | 实际结果 |
| --- | --- | --- |
| direct01 | c2143175b1cd6c9b3768661ff407f3e804f954ae2c98676c44b697fb288a9234 | exit1，0.036285041947849095 秒；重复声明 dataListDefinitionSource 导致 SyntaxError |
| direct02 | 970ad2bfbd734844a98488cd17a158b0049e79c4b641125a6f24dcff07b8cdae | exit1，0.18585833406541497 秒；新 parser 误拒既有根对象前置 masterListDefinitions spread |
| direct03 | dc5e2266625ca24cc23ecc967b58bf1c74346a5ba8f05cfb80d16b5b720c49ca | exit0，0.37300525000318885 秒；stderr 空，stdout 明确 purchase column ownership negatives=39 |

已核 direct01→02 仅删除后处重复声明；direct02→03 仅增加上述根对象前置 spread 兼容及两个相应反例。三份受测副本均与各自 result.sourceSha256 一致，direct03 与当前源一致。direct03 时间为 2026-10-07T00:08:49.616607+00:00—00:08:49.989758+00:00，命令 node scripts/a115-metadata-definition-regression.mjs，fullGateRunsUsed=0。成功到达脚本末尾意味着原整脚本静态断言及新增合同/39 反例均未抛错；不是只跑新增片段。

历史结果 SHA：direct01/result.json 为 7694e0406691b62d87e4c26cafd30d709b7ff213334028d02b3fb9faf22b19d5；direct02/result.json 为 0bbf25c969fc6354b168f8fb1b4a021f3c712ca0129a3b63162365db1283aec0。不得用最终 PASS 覆盖前两次 FAIL；最终报告应写三个来源各一次直接执行，不能把全部历史描述为总共仅一次运行。

## 剩余收口条件与授权边界

root 仍需完成本依赖最终报告、文档治理、新归档字节/hash/敏感检查及本地独立提交；本报告不预写这些后续门禁 PASS。当前 R14 独立 full0/0，不计原 18 包完成数；主 A220 保留第三 full 的 100 PASS/A115 FAIL/71 未执行、full3/3、第10失败检查点、未验收及原 close null/false。没有第四 full、选择器续跑或主第11提交授权。静态修复通过只能作为后续明确授权后新运行的来源，不追溯改写原失败。
