# A220 恢复后 6 项 PASS 逐项承接审查

结论：**6 项均可计入本包必要覆盖的既有 PASS，35/97 → 41/97，剩余 56 项。** 这是逐项来源适用性承接，不是主包验收、当前整包源码指纹通过或 full 通过。原 01c 父退出 130、原 A153/A196 迁移 FAIL、A200 缺结果继续保留。A200/A202 两项及原 02—08 的 54 项仍须实际执行；最终 172 项 full 仍为 0/1。

审查 HEAD：`48ef4b78b79a9e9785591766a81ed7f6f6996b4f`。只读取指定证据、直接入口/runner 合同、Git 差异与当前文件字节；仅写 /tmp。没有执行回归入口、测试、DB/API/浏览器/进程动作，没有读取私有 credential/recovery 快照或禁止的 runtime-state 文件。当前 docs 的 root 恢复改动不作为历史来源漂移的业务风险。

## 逐项裁定

| 入口 | 精确父/子归属 | 结果和清理依据 | 承接口径 |
| --- | --- | --- | --- |
| `scripts/a152-material-scrap-ui-regression.mjs` | 父 `554e500eaa3b48348f084105176db0b7`；入口没有 child token | 原投影 ok=true/status=0/2934 ms；纯静态文件断言，失败抛异常；入口与直接输入来源保持；R6 父收尾已闭合 | 静态 UI/报表合同 PASS。固定旧结果未使用，不编造当前断言数或真实浏览器验收 |
| `scripts/a186-permission-masterdata-regression.mjs` | 同父；R6 delta 保留 3 PNG 的 runShort `4AF3B38B475F`；完整 UUID 未保留，未重建 | 原投影 ok0/14589 ms；业务角色/用户写在 route mock 内，其他写拒绝；所有断言/浏览器 close 失败都 throw；R6 收尾与 3 PNG 精确 SHA/字节相符 | 实际浏览器、mock 业务写合同 PASS；不表述为真实新角色/用户写入或完整后端权限证据。缺完整 child JSON 是保留限制，不构成此入口额外运行义务 |
| `scripts/a196-password-security-regression.mjs` | 同父；真实子 `e7a50f56beb50f0c` | R6 delta 完整公开 result，SHA `bbe88b3b74c3ebe5a43da3a341615ad2c2f7d706c9db92c390f7919dafb2a25a`；27 assertions、businessComplete/cleanup=true、recoveryRequired=false；浏览器/请求/会话/Redis/精确身份清理均有布尔记录；父 ok0/100443 ms | 真实密码安全 PASS。公开结果与 R6 index 本父绑定，时间落于本次 01c；不读其 private recovery |
| `scripts/a199-backup-restore-regression.mjs` | 同父；入口没有 child token | 原投影 ok0/85880 ms；5 个既有断言及 deniedClient/browser/limited/admin 四项 cleanup 任一失败都 exit1；R6 父收尾闭合 | 按精确退出合同承接。实际覆盖备份列表鉴权、低权创建/恢复拒绝和同库备份页面文案；没有成功创建/恢复操作。完整 child JSON/截图未保留，不使用无法绑定运行的固定旧 JSON |
| `scripts/a153-6e-closure-regression.mjs` | 父 `c2f618eda66b4228b690470ecd46f919`；A208 子 `70f887d6642f60f0b8ec09a4f6c27b50` | R7 archived 父 1/1、bad0/skipped0/exit0；stdout 身份精确等于 bundle；fault EXPECTED_FAILURE 与 formal PASS、双阶段清理成立；22 图/28 monetary runs；49 档案 SHA/bytes 全一致 | R7 当次当前业务证据可承接；**旧 bundle 不是当前 HEAD 的 fresh bundle**，最终 full 必须重新产出 |
| `scripts/a196-password-migration-regression.mjs` | 父 `e17583dfab204114a98426800868c627`；子 `1b7d0f1549c4` | R8 父 1/1、bad0/skipped0/exit0；父 stdoutTail 与归档 child 尾部逐字节相同；16 assertions、2 migration passes、cleanup=true/recoveryRequired=false；26 档案 SHA/bytes 全一致 | 真实迁移 PASS，137 文件迁移 source 摘要仍当前；wrapper/guard 整体来源已变化，不能写成整个执行身份新鲜 |

## 01c PASS 的证据强度

`batch01c-intent/completion/safe-projection` 与原 runner 日志、frozen-plan 一致。计划 SHA 为 `33ce8528b8d174733b4b41758854c5051208d313fdda0cd91f25a6a90a949495`。4 个 PASS 入口当前 SHA 全与当次计划相同，额外 A208 browser/两份报表测试/报表协议 pin 也全部相同。

`run-regression-tier.mjs:675–725` 的实际逻辑先核子进程/Docker 收尾与共享管理员/共享状态，再由 `result.status === 0 && !sharedStateInvariantError` 产生 entry.ok 并输出。四条 PASS 后实际继续到了后续条目；不是预先登记的计划结果。脚本/runner 当前及原运行间没有改变这些退出合同。

A152 无可写业务资源。A186 的角色/用户/选择器均由前端 route fixture 响应，unexpectedWrites 必须为空，primaryError/closeError 使入口 throw；真实登录身份归 suite。A199 没有本地 runId，业务异常及 cleanup 异常都使 exitCode=1；所以保留的 entry ok0 可以证明这五项断言和本入口清理路径走完，但不应称为“有一份独立完整 cleanup JSON”。密码安全则已有完整 run-specific 公开结果。

R6 `suite-recovered.json` 精确绑定同父、原 exit130 不变：ownedBusinessRowsRemaining=0、迁移临时库缺席、24 租约闭合、8 原容器/11 卷保持、105 表/7 序列保护、零 changed verification artifact、canonicalAbsent=true。其业务/DB/suite 三份独立最终 review 支持完整恢复。该恢复只解除本父残留，不把失败脚本转 PASS。

## 当前来源与 producer freshness

`02ab422b..HEAD` 在 backend/frontend/config 无改动；本次六个入口的业务适用性因此保持。之后的 scripts 变化属于 R7 完整性读取、R8 启动健康关闭、R9 FD guard/auth 上报及相应合同，详列在机器 JSON，不能据此声称旧整包摘要仍当前。

A153 原 R7 identity：HEAD `f80936c42a22a521b7ecff52fb4882430e6a823b`，1042 文件，source SHA `1212466b019032f7e5a974f932e52549f43313d42f4bc608a8920c5575becb3f`。按源码明确 selectors 对当前 tracked 文件只做静态摘要重建，得到 **1045 文件，`b38a5daeccf45994a0beb36412f4afa9cf23a195d201f0f4bd5199528ea3c8e6`**。这是静态比较，未冒充受 guard 保护的 capture。4 个 A208 runner 文件摘要仍是 `6d78096368b22a8e963e19d134ad298c49c469335ccdb8d9b93e2dbeb051cbac`。旧 bundle 的 22 图/业务/API/tenant/fault 清理证据可作为此次既有业务覆盖；不得以旧 bundle 满足当前 HEAD 的 strict-current 消费合同。

A196 migration 的 `captureSourceIdentity` 只包含入口、migration-head/health/process helpers、Maven/配置及全部迁移。独立按相同路径集合和 JSON 序列化静态重建，**137 文件、SHA `15b976ea439f4c2318468f8a5d7fe1d54389184fcbbacb88fa3c3ac7a2298316`**，与 R8 child 完全一致；该集合不含 R9 guard/auth。其 wrapper 的 guard pin 已变化，故只说窄迁移 source 当前，不能说 wrapper 整体当前。

R9 `guard-02-result.json` 的五个最终 pins 与当前文件全相等，21 份归档 SHA/bytes 全一致；`source-applicability.json` 明确原 component boundary 未变，descriptorIdentity bigint 差异由真实 guard-02 覆盖。R9 的54保护/4普通FD、真实HTTP/无头Chromium和签名收尾用于说明基础设施改动的直接覆盖，不增加ERP业务必要脚本PASS或full次数。

两份成功 selected 父都有全部收尾字段通过；suite 管理员实际是 disabled reusable tombstone，不能称为所有 principal 删除。原 runtime-final 均为当时的健康/PID/cwd记录，本审查没有新发起运行探测。

## 精确集合与交付边界

机器核对旧 plan 的 33 项 + A151 1 项 + 岗位 1 项 = 35 个互异入口；与剩余 62 项不交，合并恰为必要 97。此次六项均在62内且互异，承接后41，差集56。最终full仍包括全部172项，不因必要覆盖承接减少入口。主A220仍2/10提交、full0/1、原18包12/18、未验收。

随附 `/tmp/a220-resume-after-r9-credit-review.json` 包含每项精确script/parent/child标识、来源SHA、当前变化、清理依据、证据限制和56项差集。`/tmp/a220-resume-after-r9-source-review.json` 保存两项静态source摘要比较。建议 root 在新plan04冻结时采用这6项既有PASS与明确限制，保留原FAIL/缺结果，不执行旧plan03，不为无变化通过项重复区域运行。
