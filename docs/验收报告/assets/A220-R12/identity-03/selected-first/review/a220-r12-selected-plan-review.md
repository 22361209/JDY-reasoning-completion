# A220-R12 selected 具体计划独立绑定审查

A220_R12_SELECTED_PLAN_STATIC_ACCEPTED

结论：当前具体 plan 静态 PASS，未发现阻断。已接受的两包装器字节、1048 个来源 pin、9 个安全证据 pin、第 2 个源码检查点和修后 PG 实际 PASS 均已相互绑定。此结论允许 root 按既定合同建立并冻结 readiness，再完成启动前新鲜 runtime 前置；本报告本身不是现场 readiness、A112 selected PASS、R12 整体验收或新的标准 full 授权。

## 接受的精确输入

| 输入 | SHA-256 / 身份 |
| --- | --- |
| `verification/a220-r12/selected-plan.json` | `13c6e5f7a8e5aafbc7da6749c4d0defcd5736a3f93ac1f5c324e328942ebe551` |
| plan baseHEAD 与实际 Git HEAD | `9dfbcec131316991ff3fa2f16071b998caf41ee7` |
| `/tmp/a220-r12-run-selected-01.py` | `e394e9541f076d414ea4fdc38e2889744e5f66850d2ec38d7858a1412ee375a9` |
| `/tmp/a220-r12-close-selected-01.py` | `842c50beb36a197ac2d86475470ced0eb1585780b5b241314edfbb1c1f594075` |
| 当前 `docs/12-当前批次验收清单.md` | `feab395a2bc88230f826f7d258c71e22e7d73d957b6c5e2dd692193bc7d529d7` |
| `verification/a220-r12/incident-recovery-01/runtime-after-safe.json` | `977c9454064dbf74dda1201e465f5e39683eda325088b6804d1cdd6cc87774b2` |

plan 共 149940 字节，createdAt 为 `2026-10-06T18:06:07.453960+00:00`。本次只读检查时 `git status --porcelain=v1 -z --untracked-files=all` 为空。当前两包装器与已经接受的静态报告一致，没有重开或放宽其已审安全边界。

## 来源、选择和额度

已按 launcher 实际范围重新构建 tracked 文件集合：`scripts`、`config`、`backend/src`、`frontend/src`、后端 pom、前后端根 package/lock 和当前 docs12。实际集合与 plan 均为 1048 项；没有缺项、额外项、SHA 不符或符号链接项。不是只检查少数关键文件。

关键生产及直接合同来源均属于上述已核集合：

- A112 主脚本：`1f8ec364f3a4fd86fbdb12edcd39f27b27f731c5f087158b44304cea8fc68724`。
- owned fixture helper：`9a25187b8645dbfc777415ce158bb69c80a174477638ccf0b64b199022efdc52`。
- PG 合同：`c95d221a001985af24a5bf4f691cd461713b50b8b7efd5724a37da3d3b738e8a`。
- offline 合同：`36bf053edc946d6777ac08d76c5174910d611d9848eb8329f3de8b8704ee69a0`。
- regression-preflight：`5646d4641a6af881e9a56247703f1566e6cabc4ed7c550d54f49b7e339a5c488`。
- regression manifest：`a3a9367fec560d838551e2bf69d214f3a4062f24afabe76d33a10d4c06bd703e`。

当前 manifest full 为 172 个互异入口，A112 仅出现一次。plan 的 command 精确为 `node scripts/run-regression-tier.mjs full --only scripts/a112-table-core-scroll-regression.mjs`；scripts 仅该入口、count=1、targetedOnly=true、runOnce=true、noContinueOnFailure=true、noAutomaticReplayOrCleanup=true。沿已审 runner selector，结果属于独立 `full-only-a112-table-core-scroll-regression`，不构成第三次标准 full，也不借用标准 full latest。

plan 记录 R12 2/10 提交、标准 full 已用/允许 2/2、noNewStandardFull=true。docs12 正文保留的是本次源码检查点落盘前“正在保存第 2/10”时点，实际 HEAD 和 plan 已明确第 2 次提交完成；该受 pin 保护的历史表述不构成来源漂移，不要求为此额外提交。主 A220 9/10、full 2/2、原 12/18 包结论保持。

## 九项安全证据逐项绑定

下列路径均相对仓库根目录；已读取其公开安全内容并核对实际 SHA 与 plan.evidencePins，9 项全部一致。

| 路径 | SHA-256 |
| --- | --- |
| `verification/a220-r12/pg-72b653d6bac14b7487db6773085462b4/result.json` | `acf9749444d890aac1488ff350e34890538b0c425003ab6936ed77ec78965473` |
| `verification/a220-r12/pg-72b653d6bac14b7487db6773085462b4/wrapper-terminal.json` | `09b3fac7cdd4451d7fb5c3e9235e4b975baaf8eac3b2869510e549302ac1424f` |
| `verification/a220-r12/pg-72b653d6bac14b7487db6773085462b4/canonical-release.json` | `724f278e317ced5fa01577419d056df55a2fb29121cf721385880a1471774d80` |
| `verification/a220-r12/implementation-archive-check.json` | `f73375d89e58243b9f2a598b9db357e019144cecb3a853281ababca36dc38f5a` |
| `verification/a220-r12/a112-owned-fixture-contract.json` | `3168ea29032c0077e2f77af70da7d1ce37b6116cb927befb26e72585aad19e53` |
| `verification/a220-r12/a220-r12-main-integration-review.md` | `372a72619eb88691622f968a607d7fecf89ce4e16b9d35128b8cd6fac9c0df62` |
| `verification/a220-r12/a220-r12-a112-helper-review.md` | `34c65cbde5510cd8181dba006455cf5d4b76cac0d522fdfcf24803a7e9fab77d` |
| `verification/a220-r12/a220-r12-pg-actual-closure-review.md` | `7dcfe6e030e00ecbc9e8b4d165e1eb8d51b04f6e3194657669e38e5a7045f08d` |
| `verification/a220-r12/a220-r12-selected-wrapper-static-review.md` | `2e610f6ba4640023f8268247a42a5d9d9b2a1946be30a125dbeb39372cac7e7c` |

PG result 明确 ok=true、created=true、commitAttempted=true、removed=true、unknown=false、originalTables=105，8 checks 完整；其 plan.scriptSha256/helperSha256 与本次 sourcePins 精确一致。实际 wrapper 终态 exit0、physicalChildTerminal=true、耗时 3.485178584 秒；release 回执明确在 child 终结及 PG 闭合证明完成后释放 canonical。独立 actual closure review 为 PASS，未发现阻断。

PG 实际 8 项涵盖空 owned 集合保留 protected sentinel、错误完整 balance.version、错误完整 owned 行、外部精确 UUID 引用拒绝、正确生成 ROLLBACK 后全图不变、一次目标 COMMIT 后精确图消失且 8 预留补偿、105 原 public 表前后不变、精确 owned schema 删除并保留 public。这是随机隔离 schema 内 12 张模型表/7 行的实际合同证据，不冒称已经跑过 A112 真实 27 单据/56 行。8 容器/11 卷及 94725/95049 注册应用前后保持属于该 PG 回执的已完成历史运行事实，不替代 selected 启动前的新鲜检查。

PG 的实际执行 HEAD `827b3235d8694de9f2c020f4945c50ccb2a97858` 保留在 terminal/review，不能改写为当前 `9dfbcec1…`。其实际 PG/helper/main 等直接源码 SHA 与当前计划相符；后续第 2 次源码检查点和治理记录的保存不会把这次 PG 换成另一次运行。offline 28 项与当前 helper SHA 同源，主集成/helper 两静态审查同样绑定当前字节。旧静态报告中的“当时 PG/selected 尚未运行”仍是原时点记录，实际 PG 新事实由新 result/terminal/closure review 补充；旧失败不改写。

归档检查公开回执为 ok=true，41 份来源复制、42 归档文件，复制字节/SHA 相符且敏感检查无发现。本次未展开其私有来源或重复归档/全历史审计。

## 运行前与实际验收边界

root 下一步仍须按已审 wrapper 生成并冻结 readiness，把本 plan SHA/baseHEAD/两 wrapper SHA、本报告及既有审查证据绑定进去，再执行原合同要求的新鲜 HEAD/strict-clean/source/evidence/node/runtime/canonical/目录排他前置。公开 runtimeTransition 是恢复后的基线来源，不等于本代理已实时查询当前 PID、健康、Docker 或 canonical。此处没有新增门禁或重复验证层。

root 随后补充的 `verification/a220-r12/selected-prelaunch-runtime.json` 已只读核验，SHA-256 为 `03bee9409e337f6d61950e2332e6cf3c04ff69deb49359ae5b12b2c8a00ec7c3`，checkedAt=`2026-10-06T18:06:40.844806+00:00`。该安全回执 ok=true，绑定同一 runtimeTransition SHA 和当前 `9dfbcec1…` HEAD；记录原容器 8/原卷 11 保持、registeredAppListenersUnchanged=true、registeredAppFingerprintVerified=true、四个指定 HTTP 均 200、canonicalLockAbsent=true、strictCleanVerified=true。它是 root 已完成的新鲜启动前检查回执；本代理没有再次执行这些运行态操作。回执采用安全布尔摘要，没有额外暴露私有运行状态；没有发现与本 plan 的矛盾。该补充回执不属于既有 9 个 evidencePins，不改动 plan 字节，可由 root 按既定 readiness 流程关联本次启动。

运行期间不手工写 tracked 或 verification；Popen 后只保全私有 metadata/原流，等待同一 child 终态后先保存原 terminal，再做公开后验证。原一次 selected、失败保留、未知写入不自动清理/重试的规则继续有效。

本次 A112 的通过只能由新正式父 run、独立 selected latest、该 entry 唯一新 child 的时间/SHA、原表格断言及精确 9 PNG 共同证明。close 必须同时保留全部 10 项标准父闭合，以及真实子业务收尾：27 登记单据/26 已审核、56 owned 行、8 预留补偿、105 原表保护、actor/fence/request 终态和精确清理证据。父 safe 闭合不能单独证明全部业务已清理。图像文件归属检查也不代替后续实际可见内容审查。

当前 selected 尚未执行；R12 未整体验收。原首个 PG FAIL、第二标准 full 的 97 PASS/A112 FAIL/74 未执行，以及主包既有 full 2/2 事实均不变。

本审查仅读取具体 plan、当前来源/Git 身份、公开 safe 证据和已审报告，写本 `/tmp` 文件。未执行测试、wrapper、DB/API、浏览器、Docker、运行态/进程查询或清理；未读取 private 凭据、原日志、原快照或私有运行状态；未修改仓库或 verification。
