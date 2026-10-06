# A220 plan10 / v10 / full-v4 增量静态审查

结论：**plan10 与 v10 静态 PASS，阻断 0，可按既定流程启动唯一 08b（隔离回归后 A140）。full-v4 与 readiness-v2 连接静态 PASS，但仍 NOT_READY，不得运行 full 或预支97/97。** 本报告承接刚完成的两测试修复 review 和已审 v9/full-v3，只审计划、来源、应用身份过渡及直接连接差异，不重新审历史全部业务。

`A220_PLAN10_V10_REVIEW_PASS_READY_FOR_08B`

`A220_FINAL_FULL_V4_AND_READINESS_V2_STATIC_APPROVED_NOT_READY`

本次仅只读 Git、源文件/计划/公开安全回执及精确 pins，写本 `/tmp` 报告；没有运行候选程序、测试、API、DB、服务、进程探针或浏览器，没有读 private/凭据/原日志，没有改 repo/verification。

## 精确批准对象

| 对象 | SHA256 / HEAD |
|---|---|
| 当前 HEAD | `34a1e44e523b1f9aabae1fd5e163c089bd8c62f1` |
| verification/a220/resume-area-plan-10.json | `81dc95bfc7a0c49cf696a2c1694aa05b506490af3ad005741261231a4b3558ec` |
| /tmp/a220-run-remaining-batch-v10.py | `fd13b6e588d1ff4a0f54096799afdfd71c017dca54386951358cdf604ac87fe5` |
| /tmp/a220-close-remaining-batch-v10.py | `90353f36632b9db5c615e05c963d440bcb91ff716c48de3238acdad48e1cec03` |
| /tmp/a220-run-final-full-v4.py | `92c44fdef7235fa9e7282121fb3c706433515ba840f0ee4738dae1dc574dc91e` |
| /tmp/a220-close-final-full-v4.py | `e89ae03072681420aa46f3692dd36bae9e118c60d7e52290269a3c18aed340cc` |
| /tmp/a220-build-final-full-readiness-v2.py | `c6b1ab9a16b0108791da4459556cc58410c5842de3af79a2ec439965d1aadc83` |

旧比较基线是获审 v9 run `a4ed106d7d16d8c74ee2a390e93a5246395af2726a61519c77b2d15340dbeb83`、close `870e68d8bdfbdb8c73e78214d995dea652ce55ab42b9f3afc5755d267dc5d1d1`，full-v3 run `e1b3cee5acebe9f8273adc3b335b9280488db85b508133d0dc7fb7078f8d50b5`、close `549bc773c30f07fecf1bb3a11a8dd9a9b754d954f8b95a5005199e9973ebe733`。没有扩大此前正确守卫的复审范围。

## 当前来源与95项承接

实际 HEAD 与计划精确相符；含全部 untracked 的 Git 状态为空。172 entry + 868 shared + docs12 共 **1041** 个路径，精确等于 plan.sourceSelectors 的当前 tracked 集合，实际 SHA 全相符。172 entries 相对 plan09 完全不变、逐项顺序等于 manifest.full/finalFull.scripts；manifest SHA仍 `a3a9367fec560d838551e2bf69d214f3a4062f24afabe76d33a10d4c06bd703e`。172+868 中只有两个已审测试 SHA 改变；docs12 独立钉住当前 SHA `d13625e506a1aeecbd3184e9e6768ebe90d0dfad4376549f9b5ded0917df7bfd`。

86 evidence pins 路径唯一且实际 SHA 全匹配；原67项无删改，新增19项为 checkpoint06 的承接/原失败/修复审查、四批 closure/review 及本次 runtime 过渡引用。95项=原88+plan09新7项：05d A217/A218、06 A95/A104、07 A38/A39、08 account-set-switch-ui。新增承接记录明确 currentWholeExecutionIdentityFresh=false、finalFullStillRequired=true，不把跨运行承接冒称当前全集已重跑。

95去重集合与08b两脚本无交集，并集精确等于原 necessary97；necessaryScripts 原样不变。08b唯一顺序为：

1. `scripts/a119-full-isolation-regression.mjs`
2. `scripts/a140-employee-financial-account-regression.mjs`

plan.finalFull 仍全172，75个 full-only 仍是待最终执行而非豁免。两测试实际 SHA 精确等于获审修复：生产 `8b1cd17d965e40ec40d54415f91cc85f67218691ede22e8755a21a9204a7563e`、销售 `fae231db89a9d9eceff8f60acffd001f46b838860abb0d377111c903bebfd900`。归档修复 review SHA `8c0dbc02fc76c7abeba2e6239e49d40e967cf2f1f9e7d010ee7ce3a57627595a` 与我方此前批准完全相同；其中95/A147承接按原限制保留，不重跑未受行为影响入口。

旧08 closure 仍 run=`9661f4ec33a443948d990ed06eec8ab7`、exit1、safe=true/allPassed=false，passed仅 account-set-switch-ui，failed仅 full-isolation，unexecuted仅 A140；原 failure-safe 的8类合计34 tests、2 failures保持。没有将旧失败回执改成通过或把未执行算FAIL。

用户新授权 `user_authorized_20261006_commit_threshold_continuation` 与 commitsUsedAtPreparation=8 已写入计划并由 v10 明确核验。它仅取消本轮提交70%停等；max10/full1仍保留。旧修复review中当时70%提示作为历史文字保留，已由此次用户新授权及当前docs12说明承接，不修改旧报告。

## 一次隔离应用刷新证据

目录 `verification/a220/isolation-contract-runtime-refresh-01/`：

| 文件 | 实读 SHA256 |
|---|---|
| intent.json | `03ce03a05f1e9c039f5d4314a387c0d5339af7f0c6660d63a658e488a6480651` |
| before-safe.json | `6dd096cd1e580880048101a58393119bf2c85985b177e8bedbe5d7c520f1308f` |
| down-terminal.json | `a89d99721cd31d74d1da7c4fbdbca57337e64c8dd671069a90cb67b2dd16fe46` |
| up-terminal.json | `8580fdc5073b02aa6db87e9bd429cfaee2fb81a77e8981f8d5c23dca4a2ecd7e` |
| refresh-wrapper-terminal.json | `69732ce7daefc57a6970c18d751f7c546e92f3a9bce69e4dc46bbdd92e8a629d` |
| after-safe.json | `13a946fd6a0ff9a0cfffe0a54a6297d11805e53df50771421754366d67f23688` |
| executed-wrapper.py | `f7aba5af19385ae176ff46eb78290428524d78ab73d3af919ce18118e587481b` |
| frozen-plan-before-refresh.json | `561b1a5be615ba3343a44dc0356ea6a252165d84f2ec267c31101461c0cac834` |

intent/terminal 固定的 wrapper SHA 与实际执行器一致；刷新前计划 SHA 与实际 frozen-plan 及当前 runtimePreparation 引用相同。该刷新前后计划只改变 preparedAt、evidencePins、applicationRuntimeTransition/priorApplicationRuntimeTransition/runtimePreparation，未在刷新时重建源或业务承接集合。

公开 process/terminal 与源码固定串行两步吻合：down PID59569于12:44:24.432446Z开始、12:44:24.931818Z exit0；up PID59644于12:44:25.152483Z开始、12:44:49.388004Z exit0。命令各一次 `bash scripts/dev-down.sh --isolated` / `dev-up.sh --isolated`；一Popen/一wait每步，非0即拒绝，无自动重试。本次显式 PYTHONDONTWRITEBYTECODE=1，wrapper原exit0，runtimeVerified=true；没有沿用上次缓存导致exit1的结论。

before 12:44:23.328590Z 固定旧backend66436/frontend66825与旧fingerprint `2df54ed2362a9aa488a387476ffd1ef7f5e91dd2ad212986c4807b6293c5e887`；after 12:44:49.708173Z固定：

| 角色 | 端口 | 新PID | cwd |
|---|---:|---:|---|
| backend | 8080 | 61224 | 项目根/backend |
| frontend | 5173 | 61531 | 项目根/frontend |

新fingerprint=`1123fefb5b7d54a5c0fbd684b9aec349f4309479926cd98333f9e7d850504505`，精确等于intent.expectedNewFingerprint、after及plan10；plan.listeners也逐项等于after。before/after均记录四HTTP200、原8容器11卷及daemon/container/mount/volume字段保持；A207 isolated runtime-state SHA两次仍 `38e9612503d5141378f4864e18819d5d246ec62621ef80a80704c15ef0ed0d3d`。application-state有意换为新SHA `dede45df6b3d98326a0c29713e30ac869550a08b505cd7f763d4c65960f2e41a`；不能将应用PID注册表更新混称原基础设施基线更新。after记录 unchangedFrozenInputs/canonicalLockAbsent=true，耗时25.551169959秒。

上述是本次已执行的公开安全证据及源码控制流绑定。本 reviewer 未重探现场、未解析A207状态或私有基线。v10/full-v4 的 runtime 函数相对旧版无改动：仍要求同一原私有baseline SHA `fcd903261cb63dcaec2dbd31e98e396695ed5b04569d33576ae6bda1edde6adf`，逐项核daemon/全部container/全部volume；只是通用函数从新plan读取此次after SHA、PID和fingerprint，执行前后还会再次核验。没有“刷新应用即接受新Docker基线”的放宽。

## v10 的必要差异

run相对v9只改plan/输出目录、97/95/2和唯一08b前置；close只改v10目录和plan10路径。原选定脚本suffix、selected真实latest、默认fail-fast、私有双流、terminal优先、latest-after在诊断/来源前保留、PID/时间/诊断身份、十闭合与清理合同均保留。

08b前置明确要求旧08安全FAIL、十闭合、准确run/failed/unexecuted、只承接原1PASS，并核原34/2失败统计、精确修复review及两个批准测试SHA。这些文件均在本计划evidence/source pins中，因此不是仅凭存在性解除旧失败。只允许08b，对应仅两项，不重复 account-set-switch-ui或其他95项。

## full-v4 与 readiness-v2 连接

full run相对v3只换plan10、95/2、credited95和remaining-v10目录；close只换plan10路径。全172顺序、无only/continue、tier/[]/空suffix/full latest、strictClean=true、setup/termination条件、十闭合、parentResultSHA等值、一次attempt、terminal优先和失败不重跑全部保留。

readiness-v2 硬钉本次plan和full-v4两个SHA，从唯一08b目录读取 parent/closure；要求实际allPassed/safe/exit0/无failed或unexecuted，parent原SHA与closure相同，每entry顺序及status0。保存同runId/parentSha/closureSha/独立reviewPath+SHA，95与新2互斥补足97。full-v4再核这些实际文件与reviewSHA，并仍要求 `closure.parentResultSHA == evidence.parentSha256`。

builder改为读取 `/tmp/a220-plan10-08b-review.md`，缺少实际报告时不能生成；输出仍是候选readiness而非自动授权。直接pins在原22项基础上新增归档测试修复review，加3份适用性/本报告/A217业务review与A217唯一新child，预期27项；v2单字段适用性和A217新响应证据保持，当前test-only修复用独立review说明95承接。生成后另行独立审查实际对象，不能用directEvidenceReviewed=true代替该步骤。

readiness仍排他写同一路径，full启动须显式传入其实际SHA并在运行前后/close复核。固定full公共/私有目录须不存在，只有一Popen/wait；启动child即used1，失败、零entry或缺latest不重置额度。safe与allPassed分开，不将未执行172或95跨run承接计成full PASS。

审查时 `remaining-v10-batch-08b`、实际readiness、final-full-01、final-full-prep及08b独立review均不存在。当前可以按已授权流程执行08b；full-v4和builder继续静态NOT_READY，需等待08b实际完成/闭合/独立审查，再由root在suite全生命周期结束后生成实际readiness并另审。suite运行期间不人工写verification或tracked进度。
