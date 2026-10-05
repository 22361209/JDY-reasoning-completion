# A219 remaining26 与 full 只读执行计划

状态：仅方案，未运行任何门禁、数据库、浏览器或 Git 写操作。审查时第五轮 UI 补验仍由 root 执行，仓库冻结。机器可读参数与 source pins 在 `/tmp/a219-remaining26-plan.json`。

## 结论与顺序

1. 当前 manifest 为 smoke13 + purchase18，交集 A94/A179/A180 共3，去重28。A59已PASS，A219第四轮功能已PASS，剩余首次执行严格为26。
2. 等第五轮 UI 补验、业务/身份/账套清理、父收尾及锁释放全部结束后，按下列 manifest 顺序用一次标准 selected suite。省略 `--continue` 可确保任一非零退出时先返回 root 分类，普通失败安全收尾后再只选择未执行后缀；成功情况下26项只准备一次 suite。
3. 完成当前必要区域处置、独立 review、治理与候选提交并确认工作区干净后，才消耗 A219 唯一 full171。所有其他已通过且源码/输入适用的后端、PG、Vue、专项不重复跑。

## 已通过来源

- A59 `fd8012e0cbff47f0b433fc38e682af1c`：1/1 PASS，父安全字段和锁释放均通过，当前脚本SHA与当时intent相同。
- A219 targeted-04 `dfc4488a4df04e988495e8b1281e6447`：34断言、4图，1/1功能PASS，父安全字段和锁释放均通过。当前脚本SHA已不同，不能写成“字节未变直接承接”；按已知UI窄修合同，必须由第五轮完成相应补验和适用性说明。原第四轮视觉FAIL保留。

## 26 项安全执行顺序

1. `scripts/a90-numbering-regression.mjs`
2. `scripts/a85-finance-posting-regression.mjs`
3. `scripts/a86-other-stock-in-regression.mjs`
4. `scripts/a87-other-stock-out-regression.mjs`
5. `scripts/a93-sales-out-source-selection-regression.mjs`
6. `scripts/a94-tax-amount-regression.mjs`
7. `scripts/a105-bill-lifecycle-regression.mjs`
8. `scripts/a108-delivery-notice-reservation-regression.mjs`
9. `scripts/a110-table-display-brand-regression.mjs`
10. `scripts/a176-uat-defects-regression.mjs`
11. `scripts/a179-warehouse-selector-regression.mjs`
12. `scripts/a180-warehouse-selector-initial-filter-regression.mjs`
13. `scripts/a92-sales-document-fields-regression.mjs`
14. `scripts/a100-purchase-direct-push-regression.mjs`
15. `scripts/a116-production-plan-pushdown-regression.mjs`
16. `scripts/a116b-production-source-chain-regression.mjs`
17. `scripts/a129-purchase-requisition-order-lifecycle-regression.mjs`
18. `scripts/a141-formal-settlement-regression.mjs`
19. `scripts/a147-inventory-source-trace-regression.mjs`
20. `scripts/a162-purchase-publication-regression.mjs`
21. `scripts/a167-production-plan-multi-line-migration-regression.mjs`
22. `scripts/a170-multilevel-production-procurement-regression.mjs`
23. `scripts/a172-purchase-planning-concurrency-regression.mjs`
24. `scripts/a176-purchase-plan-order-closure-regression.mjs`
25. `scripts/a186-selector-bom-regression.mjs`
26. `scripts/a198-database-pagination-regression.mjs`

选择后缀：`-selected-26-df57d93fa898e57c`。latest：`/Users/linzhenyue/Projects/JDY 推理补完/verification/regression-tier-area-purchase-selected-26-df57d93fa898e57c-latest.json`。

直接标准命令（仅供 root 后续执行，本审查未执行）：

```sh
node scripts/run-regression-tier.mjs area:purchase --only scripts/a90-numbering-regression.mjs --only scripts/a85-finance-posting-regression.mjs --only scripts/a86-other-stock-in-regression.mjs --only scripts/a87-other-stock-out-regression.mjs --only scripts/a93-sales-out-source-selection-regression.mjs --only scripts/a94-tax-amount-regression.mjs --only scripts/a105-bill-lifecycle-regression.mjs --only scripts/a108-delivery-notice-reservation-regression.mjs --only scripts/a110-table-display-brand-regression.mjs --only scripts/a176-uat-defects-regression.mjs --only scripts/a179-warehouse-selector-regression.mjs --only scripts/a180-warehouse-selector-initial-filter-regression.mjs --only scripts/a92-sales-document-fields-regression.mjs --only scripts/a100-purchase-direct-push-regression.mjs --only scripts/a116-production-plan-pushdown-regression.mjs --only scripts/a116b-production-source-chain-regression.mjs --only scripts/a129-purchase-requisition-order-lifecycle-regression.mjs --only scripts/a141-formal-settlement-regression.mjs --only scripts/a147-inventory-source-trace-regression.mjs --only scripts/a162-purchase-publication-regression.mjs --only scripts/a167-production-plan-multi-line-migration-regression.mjs --only scripts/a170-multilevel-production-procurement-regression.mjs --only scripts/a172-purchase-planning-concurrency-regression.mjs --only scripts/a176-purchase-plan-order-closure-regression.mjs --only scripts/a186-selector-bom-regression.mjs --only scripts/a198-database-pagination-regression.mjs
```

现有 `/tmp/a219-run.mjs` 支持同一 fail-fast 选择，可用 JSON 的 `existingFailFastWrapperArgv`；先确认归档label未使用，因为该旧简版到执行结束才检查归档冲突。其 `scripts` 只接受脚本路径，不能直接追加 `--continue`，不能运行 full。新准备 wrapper 应优先沿用 next-wrapper 的精确parent bytes、runId、锁释放、source pins及新label保护。

## --continue 的真实语义与隐患

实际可接受 `--continue-on-failure`、`--continue` 或 tier尾缀`:continue`；多选使用重复 `--only <manifest-script>`，拒绝`--only=...`。没有通用 skip/exclude/resume 参数。选择始终保留 manifest 顺序，不按传入only顺序重排。

runner在下一项前已校验 tracked输入、子进程/秘密通道归属、Docker watchdog、辅助fixture ledger恢复、共享admin会话，以及被识别为共享状态变更脚本的权限/角色/安全设置基线。相关异常会throw或break，`--continue`不能绕过这些保护。依据：runner 577—740行。

但其最终继续条件只是 `if (!entry.ok && !shouldContinue) break`，没有统一识别业务断言与业务数据清理失败，也不解析各脚本业务cleanup对象。具体反例是 A85：459—562行把金融夹具残留写入`result.cleanup.cleanupError`并非零退出；父级共享基线只验证身份、权限与安全设置，不覆盖任意金融业务行。因而不能声称“标准 --continue 只会在全部业务数据安全收尾后继续”。父收尾及suite最终postflight也不能追溯阻止已启动的下一子项。

本计划的安全默认是26项同一suite但fail-fast；若失败，先保留同run来源与脚本业务清理证明、核对JSON列出的父安全字段及锁释放，然后仅跑真正未执行的项。未知写入/身份权限数据不变量/业务清理异常先停止序列并收束。本审查不扩展runner或修旧失败。

## 旧固定27 wrapper 不可原样使用

`/tmp/a219-next-gate-wrapper.mjs`仅排除A219，固定27和旧hash，会重复A59；两个mode还都强制continue。即使当前manifest不变，其area mode仍违反26项边界。

root若另存修正版 `/tmp` wrapper，应将排除集合设为A59+A219、计数26、后缀改为上值；full保留完整171且不能带only。continuation默认false后，需要同步修改args、resultTier/latest、intent与parent provenance的continue断言，不能只改一个flag。保留原子来源留存和不覆盖标签；不加入重试。旧文件本审查未改。

## 最终 full 命令与限制

安全默认的一次标准full命令：

```sh
node scripts/run-regression-tier.mjs full
```

真实可用的自动继续语法为 `node scripts/run-regression-tier.mjs full --continue-on-failure`，其resultTier是`full-continue`，latest为`verification/regression-tier-full-continue-latest.json`。该语法在旧wrapper中存在，但本审查未证明其普遍业务清理安全；若要选择自动继续，必须先独立解决上述逐子项安全判定缺口，不能靠观察最终非零码接受风险。

最终启动前用只读`git rev-parse --verify HEAD`固定候选提交，`GIT_OPTIONAL_LOCKS=0 git status --porcelain=v1 -z --untracked-files=all`必须空。从启动到父结束，tracked文件、HEAD和Git index全部冻结，标准runner会要求strictClean。当前正在进行的HEAD不能提前称为最终候选。

无continue时可能早停；这仍是唯一full使用，原FAIL及skipped必须如实保留，不据此自动重跑或在同包开启第二次full。full完成171项是其预期清单，PASS另要求171执行、0 bad、0 skipped、全部父安全字段与releaseCommitted。full本身按明确171额度包含此前已过area项；不能用“已有PASS不重跑”把full变成only子集，也不能借full授权额外重复专项。

不push、不发布，不修改任何历史结论。审查未执行方案里的命令。
