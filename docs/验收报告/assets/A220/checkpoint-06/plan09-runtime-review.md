# A220 plan09 / v9 与 full-v3：应用运行身份过渡增量审查

结论：**plan09/v9 PASS，0 项阻断，可按既定流程启动05d；full-v3静态PASS但仍NOT_READY，不得启动full。** 本次只审已审plan08/v8和full-v2之后的运行身份/路径增量、实际过渡回执和冻结绑定，没有重审旧业务或完整wrapper框架。旧05c启动拒绝、刷新wrapper exit1、原05b A217业务FAIL均保留。

`A220_PLAN09_V9_REVIEW_PASS_READY_FOR_05D`

`A220_FINAL_FULL_V3_STATIC_APPROVED_NOT_READY`

## 精确批准字节

| 对象 | SHA-256 / HEAD |
| --- | --- |
| 实际HEAD | `9fd582a411c618a91116fc683b90a16032628600` |
| verification/a220/resume-area-plan-09.json | `08ad39a85eb829b78e2ac88cbb855246bd08a4dd7e5727f0c3e3bc820b74c8d2` |
| /tmp/a220-run-remaining-batch-v9.py | `a4ed106d7d16d8c74ee2a390e93a5246395af2726a61519c77b2d15340dbeb83` |
| /tmp/a220-close-remaining-batch-v9.py | `870e68d8bdfbdb8c73e78214d995dea652ce55ab42b9f3afc5755d267dc5d1d1` |
| /tmp/a220-run-final-full-v3.py | `e1b3cee5acebe9f8273adc3b335b9280488db85b508133d0dc7fb7078f8d50b5` |
| /tmp/a220-close-final-full-v3.py | `549bc773c30f07fecf1bb3a11a8dd9a9b754d954f8b95a5005199e9973ebe733` |

full增量基线为已审v2 run `ff75c6e12083b6855eaff6bedf3720f5e466660a57182afb7574e411496a2aae` / close `67d0dee846e7a4b2eae27d0a7339fc29cc7fa41c27cb90f94beb24acb14e91e7`；已读 `/tmp/a220-final-full-v2-review.md`，其SHA `1f15f9b8e39a51b75c7e330793b23575950bc5e64a057b553b4af8fb22c51cd7`，结论static-approved-not-ready，与实际v2字节匹配。

## 实际来源与范围未变

只读Git确认HEAD与计划一致，含全部untracked的状态为空。172 entry+868 shared+docs12共1041个输入：路径精确等于当前sourceSelectors tracked集合，每个SHA实际匹配，172与868数组相对plan08原样不变。docs12/manifest和necessary/credited/finalFull对象也未变。

67个evidence pin路径唯一、实际SHA全部匹配；原51项原样保留，恰新增16项：plan08、05c七份拒绝/终态/runtime/独立审查证据、刷新八份intent/before/after/down/up/wrapper终态/缓存清理/executed-wrapper。没有覆盖旧plan08或将旧拒绝改成通过。

credited88与剩余9互异不相交，并集精确necessary97。首批只从05c改为05d，A217→A218的两个脚本、顺序、tier、argv、count2均不变；随后06生命周期2、07打印2、08系统3的完整对象不变。当前四个v9输出/私有目录均不存在，不复用旧attempt；标准fail-fast、仅余9、不重跑88的边界保持。

## 一次应用过渡的真实回执

目录 `verification/a220/projection-runtime-refresh-01/`：

| 证据 | SHA-256 |
| --- | --- |
| intent.json | `af5b07967a5e1b1bf191e5889a0f5dd0fd4b6b12b7fffd5a8a43182d0865e2e1` |
| before-safe.json | `12b36359a3909f68fc8b7203264c4b8e5db75f4f1d44d276c0177b910a58c5f6` |
| down-terminal.json | `fbe479586b9fdd34243301a2cc82b9ff02c911b1f33e1dd0368d5fa7966408a2` |
| up-terminal.json | `68333de2f940babc6d42f6f789c00a8a99231ec8a230f3813d70ae5c309cf33f` |
| refresh-wrapper-terminal.json | `a7df652a8d4e93273c5324c20655c8b72722500fcac17205a08b7604879f00ef` |
| generated-cache-cleanup.json | `4e74662a38db75ab40f74ea03161806eaebfa6fd91f867ff9c5d2067f9166a58` |
| after-safe.json | `8da16bf7b48fd794798a67a533840a5f863754605319e5cffca26c76647c707a` |
| executed-wrapper.py | `1654f109d7dc4e58a90fef47ee1a31c1c3efb3295dadefc3818c553c03acf8f4` |

实际命令只有一次 `bash scripts/dev-down.sh --isolated` 和一次 `bash scripts/dev-up.sh --isolated`。down进程64836在07:18:03.179176Z启动，07:18:03.802346Z exit0；up进程64945在07:18:04.029410Z启动，07:18:23.784752Z exit0。命令与intent及process记录完全一致，时间串行；before在07:18:02.896606Z，intent在07:18:03.176642Z。executed-wrapper是固定两步for循环，每步只有一Popen/wait，exit非0即拒绝，无循环重试；down后验证应用state消失与两监听释放，每步验证原runtime-state及Docker不变。

刷新wrapper最终确实是exit1，公开terminal保留reason为launcher生成 `scripts/__pycache__/` 后被干净树检查拒绝，downUpCommandsExitCodes=[0,0]、restartRepeated=false。该失败没有被after.ok覆盖。

精确清理回执仅列一个新文件 `scripts/__pycache__/erp-isolated-runtime.cpython-311.pyc`：48631字节、SHA `b8895478ac137cded8209ba900f9bebd273ecac3be33e90f2b91ada3852d52a7`、createdInRestartWindow=true，并记录先私有保留后只删该文件。当前该路径确实不存在，Git干净，1041输入无变化。源码中dev-down/up的isolated路径使用 `isolated-app-process.py`，其按文件加载 `erp-isolated-runtime.py` 的import机制与生成此Python缓存一致。精确删除前时间/字节归属采用root公开回执，本审查没有读取或重新计算私有保留副本；不把这项回执升级成自己对私有文件的直接检查。

07:19:48.340137Z的after-safe是缓存移除后的新只读观察：ok=true、applicationRestartCommandsPassed=true、refreshWrapperExitCode=1、observationAfterGeneratedCacheRemoval=true，精确关联上述缓存清理SHA；没有第二次启动命令。其应用身份为：

| 角色 | 端口 | 旧PID | 新PID | cwd |
| --- | --- | --- | --- | --- |
| backend | 8080 | 8707 | 66436 | `/Users/linzhenyue/Projects/JDY 推理补完/backend` |
| frontend | 5173 | 9005 | 66825 | `/Users/linzhenyue/Projects/JDY 推理补完/frontend` |

旧fingerprint `2daf7c07f7c6369039e1614f705a03b85b76667a672bd720d238b60ac535c726`，新fingerprint `2df54ed2362a9aa488a387476ffd1ef7f5e91dd2ad212986c4807b6293c5e887`。后者精确等于旧05c预检记录的当前源码期望值、刷新intent.expectedNewFingerprint、after及plan09，不是降低预检期望来接受旧应用。

before/after均记录原8容器/11卷及daemon/container状态/mounts/volumes不变。A207 isolated-runtime-state SHA前后仍为 `38e9612503d5141378f4864e18819d5d246ec62621ef80a80704c15ef0ed0d3d`；本次仅读原字节计算实际SHA，匹配intent/after/plan，不解析其内容。实际A207 application-state新字节SHA `ca229fedf368065b19c7fd5d7dcf8e8d2b77e6f24bab19872207b65f24e41763` 匹配after，这是应用PID注册表的有意过渡，不能与基础设施runtime-state混为一谈。after还记录四HTTP200、canonical absent、冻结输入不变；本审查没有重新探测实时服务。

## v9的运行身份绑定没有篡改原基线

v9 runtime仍从同一个原私有路径读取基线，并要求原固定SHA `fcd903261cb63dcaec2dbd31e98e396695ed5b04569d33576ae6bda1edde6adf`。Docker daemon ID、全部container IDs、names/status/startedAt/image/mounts以及全部volume inspect字段仍与原baseline精确比较。这段代码与v8完全一致；没有重建Docker基线、增加排除列表或把新状态直接写成原始状态。本审查不读取该私有baseline内容，结论依据已冻结原SHA绑定、实际执行回执及代码增量。

变化仅限应用：读取 `PLAN.applicationRuntimeTransition`，先核afterPath的实际SHA，两个health响应都须为UP/jdy-erp且新fingerprint，lsof须匹配计划钉住的66436/66825及各自项目cwd。当前plan.listeners逐项等于after.listeners，两端口/角色/cwd均正确；afterSha也在67项evidence pins内，启动前/后全pins核验继续保护它。返回字段改成registeredApplicationListenersUnchanged / registeredApplicationFingerprintVerified，并保留原container/volume数量与runtimeTransitionSha，不再谎称新PID等于旧PID。

首批05d仍要求旧05b exact run、安全FAIL、failed=A217/unexecuted=A218、passed5、直接单测5与fixReview；只追加旧05c公开拒绝前置：safe=true/allPassed=false、executedBusinessScripts0、PID/canonical absent、输入/runtime保持、同HEAD。旧05c和其独立审查均有精确evidence SHA；不洗成业务结果。后续批要求当前plan09直接前批safe/allPassed。close-v9仅换目录/plan路径，原十闭合、来源/PID/终态/latest/诊断合同无改动。

私有双流、一次Popen/wait、terminal优先、latest-after先于诊断和来源断言、排他新目录、noAutomaticRetryOrRecovery均沿已审v8原样保留。原baseline应用PID已过时的事实通过显式过渡记录解决，没有放宽标准runner对当前workspace fingerprint的检查。

## full-v3单独结论：静态PASS / NOT_READY

相对精确已审full-v2，run只换plan08→09、前置目录v8→v9，并采用与上述v9逐字相同的runtime函数变化；close只换plan路径。没有改变全172、无only/continue、tier/[]/空suffix/full latest、strictClean=true、十闭合、setup/termination条件、一次attempt及失败不重跑。

full仍须实际readiness逐项绑定plan09四批05d/06/07/08的完整parent/closure/review SHA，保留 `closure.parentResultSHA == evidence.parentSha256`，逐项allPassed/safe/exit0/十收尾，与原88互斥补足97，并完成直接证据审查。运行身份修复本身不能代替这些业务前置。

当前实际readiness文件、`verification/a220/final-full-01`、既定full私有目录均不存在，full未启动，额度仍0/1；该候选不得现在执行。plan09的余9没有被本审查计为通过，A220/A210均未因本报告关闭。

本次只读Git、实际文件/安全回执、67 pins与1041源字节及窄diff；只写本报告。未读private凭据/原日志/恢复快照，未运行wrapper/生成器、tests、DB、API、服务、进程探测或浏览器，未改repo/verification，未重做归档敏感扫描。05d完整suite生命周期仍禁止人工写verification进度或tracked输入，进度用commentary或/tmp。
