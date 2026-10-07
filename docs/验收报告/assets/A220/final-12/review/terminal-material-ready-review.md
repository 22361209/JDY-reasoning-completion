# A220 主终态材料与第12次保存申请独立复核

A220_MAIN_TERMINAL_MATERIAL_READY

结论：本次具体材料 0 阻断，可以提交用户审批。此标记只表示材料准确、范围有限、可供审批；不授予第12次 commit 权限，不把主 A220 改成完成，不把原18包从12/18升级为13/18。用户批准前不得保存该主第12提交；无第五full或自动第13主提交。

## 审查字节

| 材料 | SHA-256 |
| --- | --- |
| `docs/验收报告/验收报告-A220-岗位权限与172来源最终验收-20261007.md` | `26b7542464946298774ac641ec64ed05d01ac21b0ce1c03127d8cc85b4503615` |
| `docs/验收报告/assets/A220/final-12/index.json` | `92086ddde43b93889d763bd291736e8d7aa434c08ba8d86b27ab0412d689a49b` |
| `docs/plans/erp-remediation-20261007-main-terminal-12-authorization.md` | `fcc7096fbf94c0f7dc7c87188ea67896a701dadfc80dbd8f4a13a0094fc21b3c` |
| `verification/a220/main-terminal-12-proposal.json` | `12692008cf33164a68693d9fb8460f8b1e84874cc5602cc3f916bb9b81a5f6dc` |
| 当前 `docs/12-当前批次验收清单.md` | `ba8997b162301a0d67ed741777b9210b4618e52441fd225908a2e082a417478d` |
| 当前 `config/feature-delivery-status.json` | `a44cd0f8c1541531dda0945730ee90e0ea8e8dc0e0e14798fcbb551c595724d5` |
| `verification/a220/main-terminal-F095-proof-01.json` | `fc6b481a5ea27a42dd84fe84ac3b835e2a0749a7734e90a8a4e67585b9dc2bd1` |
| `verification/a220/main-terminal-feature-status-01.json` | `dee0332790e7bcea9cac1ec4e76cf85165880801f59f652741ff892f9690b625` |

## 来源、范围与历史限制

新终态 index 的3副本分别为本次申请、R18本地保存回执、R20本地保存回执；逐个核对 source/归档副本 SHA 与 bytes，全部一致。3个持久归档 index 引用 SHA 均一致。R18保存回执绑定 `59610439d938fabdcc405564f5e73ef6c53aad19`、第5/10、业务/full新增0、strictClean=true；R20回执绑定 `05f968c608fee473768de682a9bf3a36ff6445a2`、第2/10、full新增0、strictClean=true。两回执 mainA220Accepted=false 与当前主待保存状态一致；本审查未自行运行 Git。

R18最终覆盖载体 SHA `8534e3329eaae5ac0ce3acaaaa959ef084bbdf2d414d8d4af45fe3f7ee408d28`：119+1+41+1+9+1=172。只在该已接受载体上检查 entries：恰172个不重复入口，顺序逐项等于当前 manifest.full；isSingleFullPass=false、newStandardFull=false、standardFullRunsUsed=4 明确。必要97子集承接已独立接受的 R18 review `945a512c4ebdae058cf244fee0e5adbb5ad32b4f29606f1e08a38758d70b8ca9` 与 index.necessary97SubsetVerified，不重新审查旧业务或计算97+172。

最终角色绑定本次唯一 parent `0dfe0674eca745d3a8b398226fefd25d` / SHA `5b88487f34877b80754f1ba1a913443bc86859f1ba184477fb4d0eca7b825a60`，native `A220-909a01c80c72f352` / SHA `1cd31aeb87703f2504252b94cacff9146d23197e4f99a3bef30104bf51fde0c2`。报告准确承接28岗位、46图/DOM、16CSV及8PDF完整响应/blob事实，视觉审查 `044e2a70c3a3fe023b7b4c9b48646e32d5b28e6a5dafbccf1924057305e521d9` 与实际安全审查 `273f14a506a4914d8d0ca5fe6af0b21775e02ac899c098c408bf0a18693421f0`；本次不重复看图或旧 guard/业务合同。

以下限制均在终态报告保留：四次full原FAIL；跨run覆盖不是一次172全绿；R20原launcher命名错误/原plan/readiness/review/failure和缺失原completion不追改，实际readback02/close02另立；R16完整native缺失只承接已接受的恢复/父尾部/两图窄证明，不重建原始native；旧调用pending不统一冒称0；外部孤立日志来源未知，不删历史；A213工具栏计数缺陷另待后续；不据权限专项完成A210或整个ERP。

打印只证真实响应与blob，未保存8份PDF文件、未目视分页版式、未验打印设备；定义清理只覆盖已有合同中的原tenant21表/角色/catalog/admin/public日志及自有夹具，不称全105表零变化，不称回拨PG sequence或父tombstone物理删除。报告的59自有非日志行、113tenant日志、8actors闭合范围与本代理已有实际审查一致。

## F095 只有证据与限制增量

当前 F095 保持 verified/A3/published；entry/backend/permission/browser=verified，auditLog/automation=unverified，其余原字段不变。只在三份历史 evidence 后增加本次主报告和R20报告，knownGaps明确本机隔离账套A3、部署/审计/自动化未达A4，以及打印版式/设备未验；不升级A4、不改变其它feature/effective/manifest。

除读取 root 的逐字段 proof，本审查在内存中将当前配置仅 F095.evidence 还原为原三条、knownGaps 还原为原唯一文字，序列化后得到完整原SHA `21ef87adccd5ec1f3715970dd5772dbf55e22d5a5bc4de468595313657d97da3`，与R20冻结plan一致。因此其它features、顶层元数据和F095其它字段的完整不变性可独立验证；未改文件。实际 feature-status-scan 已保存 ok=true/95有效功能/66catalog，本次只读该结果，没有重跑。

现 evidence 指向已经存在且说明“技术条件满足、保存待批准”的可审查报告，并未改变交付枚举或预写主保存完成。主报告与申请的相对链接均存在；README入口和09/12/master顶部均保留待批准状态及原12/18，旧阶段文字有阶段标识。

## 具体申请与时序

申请仅主累计commit11→12追加恰好1次本地终态保存，full新增0；范围限定本报告/终态索引、F095这两个字段、当前09/12/总表/报告索引及真实批准记录。proposal.state=pending_user_approval；index.mainAcceptanceSaved=false；docs12为idle/null，无活动实现包。不存在已经获得MAIN12授权或已经提交12的表述。

报告时间为定稿观察时点，不冒充用户批准时点。R20实际1052.273053秒与本地保存总2895.864419秒可对应；报告以2895.864秒说明48分15.864，包含实施/独立复核/归档，并诚实注明原20—35分钟估算超出。R18总14266.095726秒回执包含等待，不冒称业务纯运行时间。未伪造精确主包token增量。

用户若批准，才可仅保存上述一次终态，复核实际提交与工作区后计13/18并暂停整个Goal；不启动A221/A210/A213-R1或任何后续包，不push/上线、不覆盖原数据。若未批准，继续保留主11/11、full4/4、12/18及全部待保存材料。本审查不预写未来批准、主提交、最终治理/敏感扫描或Goal暂停工具结果；这些由root按真实发生情况记录。

本轮仅公开材料/直接索引/配置读取、字节哈希及内存集合比较；未运行测试、门禁、Git、DB/API、浏览器或运行态操作，未读private，唯一写入本/tmp审查文件。
