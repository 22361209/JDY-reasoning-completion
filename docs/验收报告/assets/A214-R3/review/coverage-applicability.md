# A214-R3 直接影响及既有覆盖承接

结论：本包三个文件的直接执行影响，在 regression manifest 内限于 A141 settlement migration 与 A151 material scrap migration。两者原本都在剩余三项中，不在已通过的 49 项里；没有发现新增受影响的已通过业务/迁移入口。可保留 A214 检查点的 49 项跨运行执行证据，由 R3 自身合同及随后两项标准迁移结果补充本次变动覆盖；不据此声称当前源码已重新执行全部 49 项，也不把旧 full FAIL 改为 PASS。

当前采用的旧覆盖索引：`verification/a214/coverage-after-a141.json`，checkedAt `2026-10-04T18:16:06.783424+00:00`，49/52，SHA256 `0d6d05d058c6bc96fce1577f86ea7002a66579439d6a9e750a9205587b497486`。剩余恰为 A135 public security boundary、A141 settlement migration、A151 material scrap migration。A135 不因本 helper 的变动获得新结论，仍归后续独立诊断。

| 消费者 | 直接关系 | manifest 归属/处理 |
|---|---|---|
| scripts/a141-settlement-migration-regression.mjs | 18–22 import；1036 capture；1214 prepare；1229 apply；1234 receipt repeat | full、area:finance、area:system；R3 必需新代码补验 |
| scripts/a151-material-scrap-migration-regression.mjs | 21–25 import；790 capture；862 prepare；877 apply；882 repeat | full、area:production、area:system；R3 必需新代码补验 |
| scripts/legacy-backup-material-return-compatibility.mjs | 7 import inspect/apply；97 CLI apply 调用 | 不在 smoke/area/full 清单；实际 helper 操作入口，CLI 代码未改，由本包 PG 合同覆盖 |
| scripts/legacy-backup-material-return-contract.mjs | helper 公开函数调用，mock SQL，真实证据文件合同 | 不在 smoke/area/full 清单；本包离线合同 |
| scripts/legacy-backup-material-return-pg-contract.mjs | helper 调用、真实 history validator；385 实际 CLI 子调用 | 不在 smoke/area/full 清单；本包独立真实 PG 合同 |
| scripts/helpers/regression-preflight.mjs | 63 helper 在已审本地模块集合；87–89 限定恰好 A141/A151 两个 regression importer | 未改基础设施静态消费者；不是新增业务门禁入口 |
| scripts/regression-admin-credential-contract.mjs | 904–915 校验 A141/A151 import、其他入口禁止 import、禁止 helper 转导出 | 未改静态权限合同；不在 smoke/area/full 清单，不等价额外业务受影响 |

本次只读搜索 scripts 与 manifest 中三种文件名、公开 helper 函数名和直接引用，实际 helper 执行消费者与上述列表一致；已通过 49 项入口中没有任何 legacy-backup-material-return 的直接引用。本包唯一 writer 的实际写入范围是指定 helper、offline contract、PG contract；没有改 A141/A151 回归入口、其他 49 项入口、业务源码、迁移 SQL、catalog、manifest、权限或回归授权。

特别区分同名任务：A141 formal-settlement 业务（已通过 425 断言）使用 owned-account fixture，和此次直接调用 legacy backup helper 的 A141 settlement-migration 是两个独立入口；A151 已过 backend 与待补 migration 同理。本包不追溯改判其旧业务结论。

A147 不重做 265 文件审计。root 已核对其 trace 读取 backend Java 和指定文件，不包括本包 helper/两个 contract；本次仅确认相关直接读取点及本包没有改其输入类别，没有重新执行 trace 或扩展扫描全部历史源码。

A153 的当前 bundle 必须按原运行身份保存：child `f24c4ddb9d86c8889bd6d84a07bfb0ce`、parent `fc194b70d2504bd1bbd32eb7bb29eec1` 对应当时源码/HEAD。R3 更改 scripts 后，不能将原 bundle 的 sourceSha256 说成新当前源码 SHA，不能改写旧 bundle 或原身份，也不能用旧 bundle 伪造新 run 的 STRICT_CURRENT_BUNDLE 身份校验。此次承接依据是明确记录的源码依赖与业务路径未受影响；页面/报表/业务链没有因本包改变，不需要机械重跑整套页面以改变原历史证据。新的运行仍应生成其自身准确执行基线。

同样，preflight/执行基线对 tracked 源码哈希的变化属于新 run 的身份变化，不意味着所有历史业务结论被抹除。新两项迁移必须以 R3 最终源码运行；旧 49 项保留各自 parent、child、时间和源码身份，不把多次执行拼成一次从未发生的 full。

时序与边界：此只读核对开始时 PG 合同运行且源码冻结；未编辑任何源码。root 后续报告 session37146 已 exit0、run c328b0ed9478、25/25 与 cleanup 全通过并解除冻结，现授权只撤去 helper 多余 suffix rank 连号断言及改 offline gap 用例。该即将发生的窄增量不新增 import/消费者或业务写入路径；原真实 PG 对该最终增量的适用性仍由独立 reviewer 审核，不由本覆盖说明替代。

本报告仅基于直接依赖、manifest 和已有覆盖索引；没有运行测试/门禁、DB/API/Redis/runtime/Git，未改旧 evidence 或重新做 A147 全量审计。本报告完成后才执行明确授权的两个文件窄修。
