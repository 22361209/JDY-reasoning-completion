---
taskKind: governance
taskId: A223
taskState: verified
timeBudgetMinutes: unbounded
goalTokenBudget: 15000000
maxCommits: 10
maxConcurrentSubagents: 3
maxTotalSubagents: unbounded
maxFullGateRuns: 0
---

# A223 认证部署与备份恢复演练：云端实施

## 2026-10-09 后续收口回执（源码及隔离验收verified）

父线程已按既有risk-based规则接受原A223条款定向覆盖。原18包16/18，A210/A224未完成、A225另排；正式主仓A223未写回、正式部署未完成，commit/push/restart/full新增0。原25路径内只准备新的文档候选，等待本机有效直接确认后重验before才能写；不把父消息当写回授权。

真实DR由本机直接授权执行，run `b2d7641c7b3adb27f528ef485e18c8eb`，冻结RESULT/REVIEW的PASS_WITH_LIMITS/0阻断保持；RTO368.147秒，DB1.209秒，故障/业务可用时快照年龄89.465/457.612秒；105表/1附件、597源码构建输入、四链/五页与快照后库存9→12而恢复9事实通过。两Python最终以Mac28项及10实际树检查、实际DR使用的字节为准，不能写回旧v0排序缺陷。

浏览器6项/44次mock请求补验通过，headed Chromium/生产UI/原fetch；focus注入边界及前两次失败保留。云端精确跨账套3/3是父回执，真实controller/service、Jdbc/事务替身；不是原真Jdbc集成类或Mac跨schema实测。本机不重新运行这些验收。各层具体范围与原area:security/system、必要smoke的risk-selected/未整tier状态统一见[当前验收清单](../12-当前批次验收清单.md)。

24小时调度、30天自动删除未启用；正式CSRF/TLS/cookie、自然TTL、异机/空白机冷启动与生产SLA未驗。A221/A222及历史失败保留，未改冻结结果或原包。下面是原云端导出时点，旧“Mac未执行／27测试／字节尚未对齐”不能冒充当前状态。

## 原云端检查点（当时taskState=in_progress）

2026-10-09，基线为83471162导出及已完成A221/A222增量。云端无Git历史，不自动commit；实际commit0/full0。墙钟与累计子代理不设上限，同时最多3；本包Goal token15000000、最多10提交，但当前未获提交许可。

## 精确范围

正式认证链在dev-open-api关闭时仍支持真实登录、退出、匿名401和低权限403；开发开关在正式profile防误启。核验已有登录并发保护与前端过期响应竞态。完整备份保留匹配应用版本、提供24小时/30天策略的可操作配置与失败证据，独立目标恢复演练记录端到端用时/RPO及四业务来源关系。只使用隔离测试源/目标，不以同盘目录冒充异机灾备。

## 现有实现与已查缺口

- Spring Security在dev-open-api=false时阻断所有未建立Spring Security身份的/api，包括自有登录链；应用实际使用SessionAuthInterceptor和CurrentSessionService。application.yml默认true。
- erp-backup.py已有PG16校验、独立system_identifier/不存在目标库守卫、源码指纹、迁移集合、逐表与附件摘要核对、临时库验证后原子改名。没有随备份保存匹配应用包；没有24小时调度/30天策略。
- useShellSession的focus/session异步结果缺请求代次保护，可能迟到覆盖新登录/退出；按现有A213遗留记录定向复核。

## 边界及验收

允许代码/离线测试及必要隔离验证准备；Mac targeted由父线程协调。不得修改正式配置、启用定时任务、创建凭据/用户/持久授权、删除用户备份、操作真实业务库、push/部署或重跑full。真实隔离恢复和认证UI必须以单独证据验收，不把离线合同记为真实恢复通过。共享09/12/总计划及manifest由本任务负责人协调后单写，其他人不得争写。只交付准确增量before/after，保留原80敏感文件脱敏差异，特别不得用云端V20覆盖Mac或已有DB。


## 云端实现和验收检查点（2026-10-09）

- 正式dev=false链桥接自有DB会话；公共例外共享WriteAccess政策，prod/production混合profile误启拒绝。58新认证链/政策/上下文、5失败计数、25既有受影响守卫，共88独立离线用例通过。真实HTTP+Redis保存/fence时序仍待Mac。
- useShellSession代次与focus序号、跨卸载fetch包装器迟到401保护。真实Vue mounted30通过；原源码同套测试2通过28失败。前端build通过；现有大chunk提示保持。
- v2保留精确源码和构建输入，v1兼容；新目录源码恢复、应用指纹/文件清单、防路径/篡改、timestamp/RPO标记、只读24h/30天状态；27项最终离线通过。不包含已验证可离线启动二进制，实际重建/启动待Mac。
- backend package通过；未运行full/整片smoke或area，Mac实际恢复未运行。未修改DB/创建身份/启用计划/自动删除/提交/推送/上线。
- 两路独立review已接受。备份审查发现源内提取会污染集合、异常JSON类型导致status退出的两项P2均修复并测；额外.env路径拒绝与launchd PATH占位已核对。

保留首次失败：备份首轮21测试有10FAIL/2ERROR（mkdir parents中间目录未私有，已改逐层私有创建）；认证首轮27公共政策通过、其余被云端Mockito自附着限制阻断，使用缓存官方jar作仅test JVM javaagent后通过；前端首次harness中断后修正，原源码负向28FAIL作为回归证据，不能混记产品最终失败。治理首轮本包元数据/标题错误已修复；最终旧8个导出缺失附件仍失败，不能造证据关闭。

## Mac已批准与待执行

2026-10-09用户明确允许父线程所述两套仅本机临时PG环境、各自数据库账号/随机口令及管理员/低权限测试身份；合成数据、源停止后独立恢复/重建验证、仅清本轮环境/账号/口令并保留私有备份/脱敏报告。不扩大为正式部署/配置、外部网络、定时任务或自动删除。源备份必须来自Mac原始源码/迁移，云端脱敏V20禁止上Mac或已有库。云端本包未消费该Mac执行授权。

## 交付基线

A222五份终态文档未单独应用Mac，故本包累计携带该终态并推进A223，before沿A222终态manifest实际Mac摘要。其他修改before逐项对应原始未脱敏来源；application.yml仅受控单行文本替换，强校验Mac原beforeSHA，不携带云端整文件。新增文件须不存在；不force覆盖。正式源码/配置写回和演练复制区严格区分，是否主工作区写回由父线程协调授权。


## 2026-10-09 本机直接授权后的源码写回回执

本机原用户已直接允许已验收A223共25路径写回，包括开发认证开关默认true→false，并知悉前端可能热更新。25项原候选已实际写入并逐项静态复核通过，12既有文件的原字节/权限和13原不存在状态已保存私有回滚记录；本节为其后的文档回执，最终25摘要以本机 `a223-main-writeback-20261009/WRITEBACK-RESULT.json` 为准。A221/A222既有改动和备份保留，HEAD/暂存区/后端编译守卫保持；未commit/push/build/restart/deploy，未操作数据库、账号、调度或自动删除。前端可能热更，后端尚未通过重建/重启加载本轮源码，不把源码写回称为正式部署完成。

A223源码及约定隔离验收verified，原18包16/18，A210/A224未完成、A225独立另排；risk-selected/未整tier/full新增0、自然TTL/真Jdbc跨schema及正式CSRF/TLS/cookie/异机冷启动等边界保持。上方或旧章节的“主仓未写回／等待直接确认”是写回前检查点，当前主仓状态由本回执与最终静态校验结果替代；原失败与冻结DR报告不覆盖。
