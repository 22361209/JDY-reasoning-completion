---
taskKind: governance
roadmapItemIds: []
roadmapGateId: null
taskState: completed
taskId: A220-R20
title: 岗位浏览器后台完整Chromium与普通菜单交互
timeBudgetMinutes: unbounded
goalTokenBudget: unbounded
goalTokenAuthorization: user_authorized_20261003_unbounded_tokens_agents
maxCommits: 10
commitThresholdPolicy: report-without-stop
commitThresholdAuthorization: user_authorized_20261006_commit_threshold_continuation
maxConcurrentSubagents: 3
maxTotalSubagents: unbounded
maxFullGateRuns: 0
outOfScopePolicy: record-and-package
outOfScopeAuthorization: user_authorized_20261003_out_of_scope_continuation
---

# A220-R20 岗位浏览器后台完整Chromium与普通菜单交互

## 实际验收终态

28/28岗位、46PNG/DOM、16CSV、8PDF响应/blob事实和父/自有清理独立接受；137副本/1071引用归档通过，来源172/172。原launcher命名错误及原R18/四full FAIL保留；本次第2/10验收保存，full0。实际报告[本轮验收](../验收报告/验收报告-A220-R20-后台岗位28组合与46图验收-20261007.md)。保存后R18仅归档覆盖，主11/11/full4/4/12of18不变，主12尚无授权，A220后Goal暂停。

以下为冻结实施合同。

唯一活动包。激活UTC 2026-10-07T14:43:30.940245+00:00，基线7f7629bb100a930328e6aaa94050b0b4e2cb1316；R18失败检查点第4/10已保存，实际前9通过/岗位11组失败及安全闭合如实保留。R18等待本必要依赖，不双激活。用户要求后台不抢窗口，A220完成后Goal暂停，不启动A221/A210/A213-R1等后续任务。主11/11/full4/4、18包12/18不变，无第五full或主12授权，不push上线。

继承 user_authorized_20261003_unbounded_tokens_agents、user_authorized_20261003_unbounded_compactions、user_authorized_20261006_commit_threshold_continuation、user_authorized_20261003_out_of_scope_continuation；时间/Goal/累计代理/压缩无限、root外并发3/最多10提交/full0，70%提交仅报告。复用两既有只读代理不spawn；root唯一共享写者。预计20—35分钟（含真实岗位和独立图像/文件收束，置信度中）；变化后的直接守卫合同与唯一岗位标准selected，不重复其余171无变化业务入口。

## 目标

1. A220浏览器唯一launch改为headless:true/channel:'chromium'，使用包固定revision的完整Chromium新headless，真实PDF viewer保持；取消A220 headed能力，用户Chrome和OS焦点不操作。
2. 仅A220 exact bootstrap/entry允许canonical完整浏览器与原完整headless默认argv。其他entry仍原headless shell，保留revision/路径/realpath/摘要/owner/profile/env/stdio/owned进程与精确拒绝保护；不全局开放channel、args或其他binary。
3. 菜单使用App现有普通click并等待panel/entry实际可见，不force/注入state/屏蔽断言/无限重试。原失败根因只确认不可见超时，不推定用户鼠标或权限产品缺陷。

## 允许路径

允许源仅 scripts/a220-document-role-regression.mjs、scripts/helpers/regression-preflight.mjs、scripts/helpers/regression-child-process-guard.mjs、scripts/regression-admin-credential-contract.mjs、scripts/regression-child-process-guard-contract.mjs；现行docs09/12、R20plan/总表/新报告和assets/README，以及ignored verification/a220-r20、run-owned角色/父标准夹具和必要/tmp。直接读取frontend/src/app/App.vue但不改产品。

## 明确不做

JDY仅为业务术语与交互参考，本包是当前ERP验收依赖，不扩展JDY功能。生产/api/权限/库存/生命周期/数据库迁移/manifest/config不变，历史报告/四full/原R18失败不改。

## 验收与停止条件

一次直接源syntax/静态review；两个受影响守卫contract必须覆盖A220完整headless允准与headed拒绝、所有其他entry/browserrevision/alias/profile/env/args/漂移反例；两个原直接contract各执行一次（它们不属于manifest，不扩大清单），随后标准selected只失败A220岗位。若可承接未变化的守卫集成，声明来源适用性，不用mock代替真实PDF/角色链。

真实28岗位组合、46当轮PNG+DOM、8列表CSV+8整单CSV与8真实PDF响应/blob popup事实，原定义股票/单据/日志/角色/8actors/账套/锁及父十项安全收尾完整；一次独立实际文件/可见图像复核、精确归档/敏感检查/当前治理与本地提交。未通过原样保存并按必要依赖独立处理，不重试同源门禁、不降低合同。

172入口来源覆盖允许不同run，已有171须明确guard共享改动的适用性与直接受影响两项复测，不能声称原1050pin全部不变；四full仍FAIL，本轮full0。新业务取舍/原数据破坏/发布或主第12额度仍单独确认。必要R20独立验收后恢复R18仅归档覆盖，主A220最终具体可审查结果形成后再处理主保存额度；用户A220后整个Goal暂停指令保持。
