# A220-R10 业务恢复终态只读复核

结论：**本 run 的精确业务恢复回执链通过复核；此结论仅覆盖 13 条业务行和 2 把自有编辑锁的恢复。** 不代表两辅助身份、Redis/log/session/ledger、canonical relocation 或整个 R10 已完成。

本审查只读取两份安全 receipt 与已审执行器，重新计算其文件 SHA，并确认原程序审查报告 SHA 保持冻结；没有读取 private snapshot/query/context/token，没有执行 DB/API/测试或恢复程序，也未修改原 `/tmp/a220-r10-recovery-review.md`。

## 精确来源与回执链

父 run：`2d2054e2bfc14a0395faa54ab70472ce`。两份回执均为 `ok:true`，共享以下 pins：

- Program SHA256：`23c5096cb004f2743d6fec41389ffdde49e83540e874b7c727c833f3ee54bd0e`
- Bind-03 SHA256：`d879b3a8101689a3b24b6f7fc12291a43e501a0f15524987b4b7981469230fd1`
- 已冻结 review SHA256：`170240c5c6e65fba1ae229220b1d849ac9b4f0c84e137fc7eb291f748627e0cb`
- Snapshot SHA256：`e69ee998b45cddc6a32da49ac56ab36b649ca74099c392c5d870161090598413`
- Queries SHA256：`2838274acd2c9e27a254af403fb2930cb3c399fcdf2526c51f3b90acd4ccb01a`

| 阶段 | 回执时间 UTC | 实际 SQL 字节 | 事务内精确删除行数 | 事务外独立读回 |
| --- | --- | ---: | ---: | --- |
| rollback | 2026-10-06T04:28:28.080Z | 74613 | 15 | true，完整原 snapshot/canonical 相等 |
| commit | 2026-10-06T04:28:38.005Z | 74609 | 15 | true，owned 全零且保护状态保持 |

- Rollback receipt：`/tmp/a220-r10-business-rollback-01/receipt.json`
- Rollback receipt SHA256：`143586a488d5ccacd529be1cb750640b606de5e472d39beeea61ffc4aa5474e2`
- Commit receipt：`/tmp/a220-r10-business-commit-01/receipt.json`
- Commit receipt SHA256：`5e32daf6c30a48e9e82a470acfff4b9ef2fa41c880475aa054bf7f8700bcfba5`
- Rollback after artifact SHA256：`4aa29bf7e0c53a112f5b6151ba917757aeb9c7ce1771f56400db04987a1f71fc`
- Commit after artifact SHA256：`f9b6b58e0c8cc465ebb74b9c7cb6c464219014fef280f24a3bbc5a4ecdb0e3f1`

两个 SQL 大小均小于原 122880 字节上限。rollback 回执先于 commit 约 10 秒；程序要求固定一次性阶段输出目录，commit 必须读取指定 SHA 的成功 rollback receipt，匹配 binding/review/program 并确认 15 行和独立读回。所见回执链与这条严格路径一致。

## 回执所支持的业务结论

1. 已审程序对两把锁先做精确 predicate DELETE，并要求恰好 2 行；再按固定顺序删除 12 张表中的 13 条 UUID 明确业务行，每张表都有行数断言。15 是该事务删除范围总数，rollback 的 15 不表示永久删除。
2. 写入前执行精确 HEAD/clean/source pin/临时依赖 guard 与活 claim 校验；事务内锁定所列全部表，并以完整 before snapshot 的 PG canonical SHA 作 CAS。
3. rollback 后程序从独立 SQL 读取完整快照，要求等于恢复前 snapshot/canonical 后才生成成功回执。
4. commit 后程序在事务内和独立事务外均要求 business 各集合全零；references 必须恰等原已确认且受保护的身份/授权/scope/log 引用，不允许新引用或扩大豁免。
5. 两份回执记录 105 张受保护表、7 条序列。程序只有在 metadata、所有非 owned 行的 count/SHA 摘要以及序列状态与恢复前基线完全相等时才可成功；本次回执因此支持“本恢复未改变保护基线中的非 owned 状态”。
6. 两份回执均为 `canonicalRetained:true`，与业务先恢复、suite 后收束的既定顺序一致，不能称 canonical 已移出。

## 证据范围与保留事项

本结论是对 root 已执行程序产生的安全回执及代码条件作独立只读审查，不是本审查者另行查询 DB；private after artifacts 的原文未读，仅记录回执提供的 SHA。未独立列举所有历史执行，因此不将两份回执扩写为对现场所有活动的无限范围证明。

两辅助身份、request fence 最终状态、Redis/会话/日志、签名 ledger、suite tombstone、artifact baseline、canonical relocation 与最终无残留仍需后续各自证据。业务恢复成功不增加 A220 覆盖，不生成 A200 PASS/latest，不改写原父 FAIL、A200 独立 result 缺失、A202 未执行或首次子失败根因未知的事实。

BUSINESS_RECOVERY_RECEIPTS_VERIFIED
