# A217 targeted-01 独立只读恢复审计

审计范围：仅读取已保全文件、原始私有证据、原始回归脚本、父包装日志和恢复工具源代码；没有 SQL/API 调用，没有 repo/DB/服务/Git 变更，没有门禁。仅新增本报告及无凭据的业务行重建附件。以下 current 状态必须由 root 的只读现场检查补证；不把 child 历史观察冒充当前数据库。

## 结论

- 一次生产退料草稿 POST 已明确成功（HTTP 201），不存在未知写入。退料 `SCTL000001` / `6378bae7-46da-4c16-9575-b8b8b011b0e4`、单行数量 2 已持久化。原断言把来源 issue 的 NULL 单位当作退料应保留的 NULL，实际服务明确 `COALESCE(issue.product_unit_snapshot, md_product.unit)`，返回/保存 PCS 正确。
- 原脚本 confirmed expected 停在 over-return-ui-rejected：20 表 30 行。随后独立 observation 为 20 表 34 行；全部旧 30 行完整相同，恰好新增 4 行，没有旧行更新/删除。
- **doc_edit_lock 观察为 `[]`，不存在“已知残留锁”。** 原脚本 329 行先比较业务 rows 与 stale expected，失败发生在锁循环之前；没有执行锁释放请求，也没有业务删行。
- child 明确 clientsClosed=true、unknown=false、recoveryFailed=false，controller drained=true、requestsDrained=true；identity/schema 关闭被推迟。父层后续 cleanup 才发生 creator CLOSED、admin disabled quarantine。两阶段事实必须分开。
- 建议复用 A216 两阶段 CAS/rollback 工具，但必须替换 reverse 专用校验为本次 saved-return 的 4 行插入校验、20 表删除顺序、0 锁，并先通过现场读证明父 cleanup 对日志/身份做了什么。

## 固定身份与原证据

- parent run `d3183f5b41324780afd1a69ced0c95ad`；child `A217-0c1059249e85eda7`。
- account `6bd92a78-a824-4739-a6b3-973b7277fd41`；schema `tenant_a217_a217_main_aaa46944ab952f95`；OID `1464166`。
- account code `A217-A217_MAIN-AAA46944AB952F95`；name `A217 a217_main aaa46944ab952f95`。
- suite owner 原快照 pid 93507 / childPid 0 / state cleanup / revision 298 / updatedAt 2026-10-05T02:23:16.534Z。root 已报告进程终止；本审计没有另查进程。
- 原保存目录 `/tmp/a217-targeted01-preserved`，原 child `verification/a217/0c1059249e85eda7/result.json`，wrapper `verification/a217/targeted-01/result.json`，父日志保全 `wrapper/run.log`。
- 本次所有原始断言归因均以保全 `original-script.mjs` 为准，SHA `7c8f0ac3ce5ca5e10ab380518cc35072dd80b1d09de37ac081175f2814b97993`；当前 repo 脚本已由 root 修复，不能反向拿修复版解释原断点。

## 保存时间与响应证据

| 文件 | capturedAt UTC | 作用 |
|---|---|---|
| private/0062-main-over-return-ui-rejected.json | 原阶段持久化时间 | 最后 confirmed expected，包含已核实 409 的失败日志 |
| private/0063-browser-intent.json | 02:22:35.204 | 修正数量 2 的 action 意图 |
| private/0064-browser-request-intent.json | 02:22:35.226 | 网络请求意图 |
| private/0065-browser-response-receipt.json | 02:22:35.261 | 网络监听的 HTTP 201，receipt index 46 |
| private/0066-browser-action-receipt.json | 02:22:35.303 | action 完成，HTTP 201，receipt index 47，finishError=false |
| private/0067-main-observed-return-two-saved.json | 02:22:37.171 | 完整业务行观察；原确认函数在其后失败 |
| private/0069-main-observed-document-locks.json | 02:22:40.013 | 0 锁，business digest 绑定前述 saved observation，registry 也相同 |

两份 RECEIPT 的 actor/method/path/status/data 完全相同，来自同一保存，不能算成两次 POST 或两个编号。响应只有表头 DTO，不包含全部行事实；恢复必须联合请求、已 confirmed 来源行、master、编号规则及完整 OBSERVED rows 重建。

## 全部业务行差异

owned 初始 92 表基线中，下列 20 表 count 都为 0；saved 与 confirmed 的比较结果如下。

| 表 | owned 初始行数 | confirmed | 成功 saved observation | saved 相比 confirmed |
|---|---:|---:|---:|---|
| `document_number_sequence` | 0 | 3 | 4 | 仅新增 1 行 |
| `inv_stock_balance` | 0 | 2 | 2 | 完全相同 |
| `inv_stock_opening` | 0 | 1 | 1 | 完全相同 |
| `inv_stock_txn` | 0 | 3 | 3 | 完全相同 |
| `md_product` | 0 | 2 | 2 | 完全相同 |
| `prod_bom` | 0 | 1 | 1 | 完全相同 |
| `prod_bom_line` | 0 | 1 | 1 | 完全相同 |
| `production_completion` | 0 | 1 | 1 | 完全相同 |
| `production_completion_line` | 0 | 1 | 1 | 完全相同 |
| `production_material_issue` | 0 | 1 | 1 | 完全相同 |
| `production_material_issue_line` | 0 | 1 | 1 | 完全相同 |
| `production_material_return` | 0 | 0 | 1 | 仅新增 1 行 |
| `production_material_return_line` | 0 | 0 | 1 | 仅新增 1 行 |
| `production_plan` | 0 | 0 | 0 | 完全相同 |
| `production_plan_line` | 0 | 0 | 0 | 完全相同 |
| `production_task` | 0 | 1 | 1 | 完全相同 |
| `production_task_material_snapshot` | 0 | 1 | 1 | 完全相同 |
| `purchase_requisition` | 0 | 0 | 0 | 完全相同 |
| `purchase_requisition_line` | 0 | 0 | 0 | 完全相同 |
| `sys_operation_log` | 0 | 11 | 12 | 仅新增 1 行 |

历史业务：任务 `9d69f20d-3c6e-45be-8b4c-1ac92f8cf1ae` / SCRW000001；领料 `ea649e1b-e788-4e8f-80b3-1232dfba5360` / SOUT000001 已审核 10；完工 `a1715e8e-a2df-4896-ac0c-3ab483745898` / SCRK000001 已审核 4。退料保存后这些状态与数量、冻结需求/净领、库存 90/4、3 条已有库存流水都逐字段未变。退料未审核，故本次无需、也不得通过业务反审/补审制造新的库存动作。

全量 30 行 confirmed、34 行 observation、4 行新插入与空锁数组已保存在 `/tmp/a217-targeted01-reconstructed-business.json`。附件 SHA256 `c4e6ad3d39fbc1c1fb8624bf210342539c454583c4e1bc96df8b0a0d34f9519d`；标记为离线重建，不能直接替代 live CAS。附件不含 user/session/password 行。

全部 saved 行 UUID 白名单：

- `prod_bom`: `00ced06c-545a-4979-8610-8412528b1db0`
- `md_product`: `0c36364d-eb93-41ad-82b2-5e0cfa9258fa`, `3194229f-3b10-4652-90c1-b867e4fb339a`
- `inv_stock_txn`: `2e10b00f-27b1-46ce-b32f-5a16be6e077e`, `2e2c99c2-8e52-40ca-b8aa-493e30a7a574`, `a93fb424-490f-4509-bad1-412927f646e6`
- `prod_bom_line`: `5f36debc-97f8-49e1-90a6-58ff59156cd9`
- `production_plan`: 空
- `production_task`: `9d69f20d-3c6e-45be-8b4c-1ac92f8cf1ae`
- `inv_stock_balance`: `5b29ddc6-792a-443a-99f4-5e9745154f15`, `6298ab21-4ce1-41e8-b603-b66fc47e26e4`
- `inv_stock_opening`: `95c2ddda-b84c-4e73-b43f-c4d665546a69`
- `sys_operation_log`: `04f5ce23-87e8-4709-a4f7-3e1313e21539`, `19ff5d17-75f8-4dc0-96a9-b2584cbea181`, `2ff08d55-709f-460c-9892-b1f84b67c890`, `407b1130-0174-4b1e-89e6-e0b518882a63`, `4f706b95-386b-4584-848f-0fcd920a3164`, `6b85e24b-cf14-424c-a626-7c916ae37026`, `7f17aacb-c83a-4f29-a156-02bd08eebd27`, `a1f505e5-1519-4625-a545-a5d97bdf8bc5`, `be5aecc5-eb2c-4ff1-a1ed-da5f86eb1e79`, `e218ad78-1a9e-4398-bcc5-ca55102e59da`, `f8b0eba7-af9d-4ccf-a8ac-e5293d079b88`, `fc296a77-8d74-4b7d-9a9e-3932001d2fd3`
- `production_plan_line`: 空
- `purchase_requisition`: 空
- `production_completion`: `a1715e8e-a2df-4896-ac0c-3ab483745898`
- `document_number_sequence`: `29ae2d37-c3e5-416c-b8e8-a5ac3feabf86`, `834fa21b-0318-404a-8927-84e5120a801e`, `87fccbd9-f034-42ef-b14e-62a8ecb08300`, `d16f7413-6b8b-4ac5-a003-9de63dc73af8`
- `production_material_issue`: `ea649e1b-e788-4e8f-80b3-1232dfba5360`
- `purchase_requisition_line`: 空
- `production_completion_line`: `957ed823-3857-4d93-b532-e713c29bdbf2`
- `production_material_return`: `6378bae7-46da-4c16-9575-b8b8b011b0e4`
- `production_material_issue_line`: `2f97f560-1a9a-494e-9ea3-773a5fdff61d`
- `production_material_return_line`: `060c1072-4464-47fc-8655-138a8b651619`
- `production_task_material_snapshot`: `55f100b3-a40c-47c7-bcaf-17522723567d`

## 缺失 expected 的 4 行逐字段来源

1. Header：id/bill_no/version/source_issue_id/status 对应成功响应；bill_date 对应请求与运行 billDate；OPEN/NORMAL/NULL lifecycle 字段对应 draft 插入默认。created_at=updated_at=`2026-10-05T02:22:35.243381+00:00`，位于网络意图与 HTTP 201 回执时间内。
2. Line：return_id 对应 header；source_issue_line_id/source_line_no/product_id/warehouse_id/issue_qty_snapshot/unit_price 来自最后 confirmed 来源 issue line `2f97f560-1a9a-494e-9ea3-773a5fdff61d`。qty=2 来自实际请求；unit_price=1 来自 source（请求 unitPrice=0 不可作为落库价格）；amount=2 来自 2×1 的两位金额。code/name/spec 来自 source 现存快照；source product_unit_snapshot=NULL，所以使用 confirmed md_product.unit=PCS。warehouse_code_snapshot=confirmed 原仓 CK-001。line_remark NULL 对应空输入。
3. Number：新增 materialReturn，SCTL/width6/enabled=true/last_number1/version1/description生产退料单，账套字段是 **numbering scope** `60a6cc72-f7e5-34ce-bc62-d2ac0d330aae`，不是 sys_account_set UUID。已按 MD5(`numbering:jdy_erp:tenant_a217_a217_main_aaa46944ab952f95`) + UUIDv3/version/variant 位独立验证。
4. Log：SAVE_MATERIAL_RETURN_DRAFT、success=true、USER、PRODUCTION、target_type production_material_return、target_id/bill_no 同 header；before_state NULL、after_state DRAFT、failure_reason NULL；actor 为 `d73e5757-aeb2-4f02-8559-4dede96ccf41` / `r_a217_main_admin_8df840592b6b82cc` / `隔离回归系统管理员 a217_main_admin`，account id/code/name 对应 own tenant；operated_at 与 header/number 更新相同。

实际请求只有一行；qty2、sourceIssueLineId 正确；9 个只读事实字段均不在 payload。独立离线断言已核验 4 行完整 keyset/完整值，不只检查选定字段：

```json
{
  "sys_operation_log": [
    {
      "id": "be5aecc5-eb2c-4ff1-a1ed-da5f86eb1e79",
      "success": true,
      "target_id": "6378bae7-46da-4c16-9575-b8b8b011b0e4",
      "target_no": "SCTL000001",
      "actor_type": "USER",
      "action_code": "SAVE_MATERIAL_RETURN_DRAFT",
      "after_state": {
        "status": "DRAFT"
      },
      "module_code": "PRODUCTION",
      "operated_at": "2026-10-05T02:22:35.243381+00:00",
      "operated_by": "d73e5757-aeb2-4f02-8559-4dede96ccf41",
      "target_type": "production_material_return",
      "before_state": null,
      "account_set_id": "6bd92a78-a824-4739-a6b3-973b7277fd41",
      "actor_username": "r_a217_main_admin_8df840592b6b82cc",
      "failure_reason": null,
      "account_set_code": "A217-A217_MAIN-AAA46944AB952F95",
      "account_set_name": "A217 a217_main aaa46944ab952f95",
      "actor_display_name": "隔离回归系统管理员 a217_main_admin"
    }
  ],
  "document_number_sequence": [
    {
      "id": "87fccbd9-f034-42ef-b14e-62a8ecb08300",
      "width": 6,
      "prefix": "SCTL",
      "enabled": true,
      "version": 1,
      "updated_at": "2026-10-05T02:22:35.243381+00:00",
      "description": "生产退料单",
      "last_number": 1,
      "document_type": "materialReturn",
      "account_set_id": "60a6cc72-f7e5-34ce-bc62-d2ac0d330aae"
    }
  ],
  "production_material_return": [
    {
      "id": "6378bae7-46da-4c16-9575-b8b8b011b0e4",
      "remark": null,
      "status": "DRAFT",
      "bill_no": "SCTL000001",
      "version": 0,
      "bill_date": "2026-10-05",
      "voided_at": null,
      "audited_at": null,
      "created_at": "2026-10-05T02:22:35.243381+00:00",
      "updated_at": "2026-10-05T02:22:35.243381+00:00",
      "reversed_at": null,
      "void_reason": null,
      "close_status": "OPEN",
      "frozen_status": "NORMAL",
      "source_issue_id": "ea649e1b-e788-4e8f-80b3-1232dfba5360",
      "void_verified_at": null,
      "void_verified_username": null
    }
  ],
  "production_material_return_line": [
    {
      "id": "060c1072-4464-47fc-8655-138a8b651619",
      "qty": 2,
      "amount": 2,
      "line_no": 1,
      "return_id": "6378bae7-46da-4c16-9575-b8b8b011b0e4",
      "product_id": "0c36364d-eb93-41ad-82b2-5e0cfa9258fa",
      "unit_price": 1,
      "line_remark": null,
      "warehouse_id": "e42c4587-bb04-4cda-845f-0892d765555d",
      "source_line_no": 1,
      "issue_qty_snapshot": 10,
      "source_issue_line_id": "2f97f560-1a9a-494e-9ea3-773a5fdff61d",
      "product_code_snapshot": "A217-0c1059249e85eda7-A",
      "product_name_snapshot": "A217-0c1059249e85eda7 A",
      "product_spec_snapshot": "A217",
      "product_unit_snapshot": "PCS",
      "warehouse_code_snapshot": "CK-001"
    }
  ]
}
```

## 失败、锁、controller 与父身份清理

- 原 `confirmReturnDraft` 641–659 行：observe 后按 source.product_unit_snapshot 断言，在 652 行逐字段循环遇到 PCS≠NULL；后续 amount/request/readonly/number/log 确认没有运行，因此上述独立校验补全它们。原 fixture 没有 return 属性，不能据此认为退料没有创建。
- 原 `releaseOwnedDocumentLocks` 325–329 行已记录 full business/registry 与 locks=[]；329 行 business compare 失败，在 planned 构造和 API 删除前。cleanupFixture 386 行条件不满足，所以 business delete 未运行；389 行条件不满足，所以 child identity/schema 清理未运行。
- `007-drained.json`：ownershipVerified/ownershipRecheckPassed/clientsClosed/requestsDrained=true，identitiesClosed=false、removed=false，errors=[]，lifecycleTransitions=2。其 registry 与 saved observation、`006-lifecycle-confirmed.json` 的 next 必须按完整 JSON 保持一致。
- parent ledger `001.fixtures.jsonl`：creator `7a4432c5-a905-4b8f-b42c-78aa455460e9` 的 registration `6688dc1d49e4219917898117916130da` 已有 CLOSED；admin `d73e5757-aeb2-4f02-8559-4dede96ccf41` 的 registration `402c69da0a9832eded90033d17ea25b1` 仅 PREPARED，没有 CLOSED。
- parent owner diagnostic：suiteCleanupClosed/Ok、childProcessGroupClosed、processOwnershipComplete、dockerLeaseClosureComplete、executionIntegrityComplete、secretResidueFree/secretScanOk 都 true；auxiliaryFixturesClosed=false；secretScanResidueCount=0。setupError 表明 isolated identity cleanup failed，identity retained in disabled quarantine。postflight 还报告 shared admin database-session drift；保留为原失败证据，不能通过本次 own-tenant 恢复伪造该门禁通过，也不能修改 sharedAdmin session。
- auth helper `cleanupFixtureClosure` 1908–1935 行在 identity 删除前先调用 deleteFixtureOperationLogs；saved 12 条日志全部由本次 admin 写入。由父失败文本与代码可推断 admin 已安全禁用且角色/grant/scope/session/Redis 已撤掉，且日志可能已经删除；**精确当前 full row 和日志计数仍未由本审计访问数据库确认**。root 只读 inspect 若证明其他业务行逐字段相同且日志恰为空，再把 EXPECTED.sys_operation_log=[] 绑定为父清理变换。若仍有日志或出现其他变更，按完整已知行重新确认，禁止盲用旧 A216 假设。

## A216 恢复工具必须修改的准确位置

参考 `/tmp/a216-targeted02-recovery.mjs`，仅供 root 创建新的 `/tmp` 工具；不得直接跑旧脚本。

| 旧位置 | A217 必要改动 |
|---|---|
| 12、14、23–39 | 固定新 DIR/OUT/run/account/schema/OID；替换所有 old proof/live pins；补 owned 8 文件 SHA manifest；H 指向001-owned，原 lastStage 指向0072，RESULT 指向保全 child/result。保留 source/runtime/helper/execution pin 验证；原脚本 pin 与 root 修复后当前源码 pin 分列，不能要求已修改回归脚本等于 original。 |
| 40 TABLES | 加 completion_line/completion、return_line/return，共20表。建议顺序：inv_stock_txn, inv_stock_opening, inv_stock_balance, production_material_return_line, production_material_return, production_completion_line, production_completion, production_material_issue_line, production_material_issue, purchase_requisition_line, purchase_requisition, production_task_material_snapshot, production_task, production_plan_line, production_plan, prod_bom_line, prod_bom, md_product, document_number_sequence, sys_operation_log。 |
| 42–47 | 唯一 OBSERVED 选择 return-two-saved；基线取 F.expected 并要求等于 over-return-ui-rejected；EXPECTED=clone(saved)，locks=[]。父日志清理变换仅在 live 证据闭合后应用。SUITE_ACTOR 必须取当前新 inspect，不能用旧 incident 文件。 |
| 50–86 validateIncident | 重写为固定本次 run/OID/ownerrev298、known/clientdrain、2份同保存201去重、旧30行不变/仅4新增、上列完整4行重建、记录时间范围、numberScope、12log actor归属、0lock、business digest与registry绑定、creator CLOSED。去掉所有 reverse/A216/source qty0/1lock 断言。 |
| 90–106 read/state/refs | 保留全92表初始摘要、注册表full-row、incoming FK/other tenants/public/non-owned/Redis/actor full-state；20表数据按本次名单，不把 child早期 actor 状态当现在。 |
| 113 quiescent/runtime | process regex 新增/替换 a217；新 owner/ledger pin、所有 suite/child/browser 客户端已亡；保持已有 A207 Docker/Redis 实例指纹与 leased runtime 检查。 |
| 121 validate | CURRENT business 必须等于 saved34行扣除现场已证实父日志删除（可能22行）；doc_edit_lock必须0；creator absent/admin quarantine/suite tombstone必须当前完整行精确确认；非管理72表与H baseline相同。不能先扩大候选集合再删除。 |
| 133 businessActions | 删除原 EXPECTED_LOCKS[0] 访问和固定1锁删除；锁列表为空不产生锁写SQL。20表每表 full-row CAS+UUID whitelist+affected count+FK外部引用0；子先父，不用 CASCADE。所有92表恢复 H 初始摘要。 |
| 138 closeActions | 删除 business后证明 actor FK references0；只删仍存在的本次 admin own完整行，creator 已 absent 不假装删1；按原0残留与 registry依赖证明 drop92tables/schema RESTRICT、删own account，保持suite tombstone及他tenant不变。 |
| 149–177 | 保留 session无输出值比较、runtime/claim、inspect→SQL固化→ROLLBACK前后比对→同SQL COMMIT、business→close两阶段、claim所有权校验/withdraw、wx/0600 receipts与不可盲重试。 |

## root 执行顺序与验收点

1. 将新增 owned8份证据补入保全 manifest并冻结；确保 parent/child/客户端无写者，当前 owner与ledger仍原 SHA。使用新的回收 claim，不删除 stale lock来抢跑。
2. 只读 inspect：完整读取 own20表、全92表摘要/metadata、registry、两actor与suite actor完整行/roles/grants/scopes/known session digest和Redis残留、incoming FKs、other tenants/public保护。只保存私有证据，禁止把凭据值打印。
3. 对 current 与本报告 saved34行建立严格关系：最宽只容许已证实父层删除本次12条actor logs，以及creator关闭/admin禁用这些公共身份后置变换；若出现别的业务变更，停在只读重新归因。
4. 固化business plan/SQL SHA，BEGIN加必要锁后重验完整状态，精确删own业务行，验证92表初始摘要，ROLLBACK并验证恢复原状态；再以相同工具/SQL/pins提交一次，出独立receipt。
5. 重新inspect关闭计划，验证所有用户/账套外部引用0；同样 rollback dry-run 后执行 close，最终核验own schema/account/actor residue0，protected/nonowned不变、suite tombstone状态合法、claim按owner撤回。
6. 保留 original FAIL、parent publication未发生、postflight drift 事实；恢复成功只证明环境收口，不把 targeted01 的5项局部通过改写成完整功能验收。root后续修复脚本另行安排下一次正式运行。

## 关键保全 SHA256

- `private/0072-protected-final.json` — `f681f5e2ffb89c1f07de3ec313184b2dd14dd96337094064e5231280fe4bede9`
- `private/0062-main-over-return-ui-rejected.json` — `4a26ceedd713101cc6c1c0715efe377b18499a753af9ac4f4f7a17fda649c054`
- `private/0065-browser-response-receipt.json` — `e91d8053fef7a36ce870b61c3161eaf3ced38615788cc815e1ad47b0844e80ca`
- `private/0066-browser-action-receipt.json` — `b9bdaa55b7661622bcb66eefe9c2d02e3e7633e52343933ca63dce530cf12911`
- `private/0067-main-observed-return-two-saved.json` — `f8440cb6e151a0c6d2d0938c6df955b41d6b7069b804048e057bc102905b3820`
- `private/0069-main-observed-document-locks.json` — `4ab8ee2a1d7b40fc61a90aee3e0f0966cad20039ce6d8c03faf84f4ae8c935c5`
- `owned/a217_main-aaa46944ab952f95-001-owned.json` — `61f503a3bf025eea3df497a7f3772b8aa73acb58e72e1c4edefdf807850350a0`
- `owned/a217_main-aaa46944ab952f95-006-lifecycle-confirmed.json` — `727b7c9f4be1a1480571ace6e427db9ad526f761aa50b395b962b35be4abc269`
- `owned/a217_main-aaa46944ab952f95-007-drained.json` — `dfcb6d2224abdcdc4d1a8a6a1cafb3170357c76eabfc5d8594771bd72ce1542a`
- `suite-lock/owner.json` — `cebd43b01b99630eaf341869db847e4121c6cae2bd0eb5e12a5e4091b011d01c`
- `suite-lock/private/001.fixtures.jsonl` — `a97e94cd702ad542c6b71120dfb43cf4c0081917e984dd17ed9df18ea3f664ef`
- `wrapper/run.log` — `376aa6fd8df5b12e81f00ef47e3372db911b8875608c513e819faa1b953bd944`
- `original-script.mjs` — `7c8f0ac3ce5ca5e10ab380518cc35072dd80b1d09de37ac081175f2814b97993`

审计执行：离线 Python 读取/比较和源码阅读；未执行恢复工具、SQL、API或门禁。


## 补充：root 现场检查与新恢复工具静态复核

本节覆盖前文“当前日志/身份状态尚需 root 现场确认”的保留意见。root 已完成并提供只读现场证据；本审计只读这些文件并独立核对，没有自行访问 DB/API 或执行恢复工具。

- 新恢复工具 `/tmp/a217-targeted01-recovery.mjs`，SHA256 `1dfd3df469f54ee21271d499620568f247dee7ccfbad7a293430c3d25a0ea2d8`。
- root live inspect `/tmp/a217-targeted01-preserved/live-inspect.json`，SHA256 `58e4b4ad81eabffbd31825b5cd612bbd5e5291cf963b8d751a59dc258c846219`。
- business plan `/tmp/a217-targeted01-recovery-evidence/business-plan.json`，SHA256 `9b278e2fdecfcd667907bb14d2cbebf41bb516b600f783adfe82a6769ceee3f2`。

**静态复核结论：无阻断。** 支持 root 按现有工具执行 business rollback→commit，然后 close inspect→rollback→commit；这不是已执行恢复或恢复成功的结论。

本次独立离线断言实际通过：

1. plan.state 与 business-inspect-002-before-receipt 的完整 state 相等；plan 的 toolSha256 等于实际工具文件 SHA。
2. plan/live 20 张业务表共 22 行，完整 rows 等于本审计独立重建 saved34行只减去全部12条本次admin操作日志，没有任何其他业务字段变化。
3. live locks 与 plan editLocks 都严格等于空数组。admin 1 行 disabled 且 active-session 两字段 NULL；creator 不存在。suite tombstone 1 行 disabled；actor roles/scopes/grants 与 suite grants 都为空，own账套仍保留1条非actor注册授权。
4. own92表清单、metadata 与 H 初始精确一致；20管理表外其余72表全部摘要与 H 初始一致。
5. 使用 inspect 返回的真实 incomingFK，以及每张候选表中实际非 NULL 引用，逐一验证20表所有活跃子行都在父行之前删除；退料/完工 line和header均在issue之前。不存在误把所有有向关系都当已空而绕过约束的情况。
6. 新 validateIncident 的改动已与旧A216文本比较：固定本次run/account/schema/OID/owner版本；唯一成功带body201回执、confirmed rejected基线；return两个新表1行、编号/日志追加且旧行完整不变；header/line/sequence/log完整值；source单位NULL→PCS；lock observation与saved业务digest/registry绑定；live完整行已绑定为父层日志清理后的EXPECTED。
7. businessActions严格要求EXPECTED_LOCKS=[]，没有旧 `[0]` 读取，也不生成锁删除。20表仍在 transaction 对92表全部加锁后的COMPLETE_BEFORE_CAS保护下按UUID白名单删除，并验证每表计数/为空、外部引用0、所有92表回到初始摘要。
8. 两阶段原机制保留：Docker/runtime与stale owner/ledger pins、回收claim所有权、完整计划漂移拦截、同工具/同SQL的成功rollback作为commit前提、CAS/RESTRICT、提交后非own状态比对、独立0600/wx回执。没有增加新的修复机制或放宽跨tenant删除范围。

两个实现细节的复核说明（均非阻断）：新工具 `REVERSE` 变量名保留旧名称，但选择已精确改为 return-two-saved，不影响行为；编号 scope 使用之前已confirmed编号行的account_set_id绑定，我另以numbering UUID算法独立验证等于 `60a6cc72-f7e5-34ce-bc62-d2ac0d330aae`。时间窗工具使用上次已confirmed日志至final观察的保守范围，我另核实新增四行共同时间 `02:22:35.243381Z` 位于请求意图 `02:22:35.226Z` 与201回执 `02:22:35.261Z` 之间。

本审计未执行 rollback/commit；它们的实际结果必须由 root 新产生的恢复回执证明。原门禁FAIL、原5项业务检查和shared-admin postflight错误均保持原样。
