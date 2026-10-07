# A220-R17 最终源码与实际离线合同独立审查

A220_R17_SOURCE_AND_DIRECT_CONTRACT_ACCEPTED

2026-10-07。**当前R17实施及本次唯一142项离线合同接受，未发现阻断。** 此标记只覆盖源码与直接合同；后续文档治理、新归档敏感/完整性检查及独立提交仍由root实际完成，未预写其PASS。R16真实selected尚未执行，不能据此将R16/A220或资金业务验收完成。

本审查只读当前diff、docs12、正式contract-01及receipt，复用既有R16静态审查；未运行测试/SQL/API/浏览器/suite/进程或读取private，未编辑仓库。主A220原第四full119PASS/A163FAIL/52未执行、原close null/false、full4/4、main11/11及原18包12/18不改。

## 精确来源与终态

| 来源 | SHA-256 |
|---|---|
| scripts/a210-r8-cleanup-contract.mjs（R17唯一修改源码） | 862625a7ec6052b8593176f3a72f404172f7440074234c8f3a70c629416f4bc7 |
| scripts/a163-cash-transfer-regression.mjs（R16原样） | ad7ad2e1e1ebd72bcbef5afc68182feb48368bf5f86ef70326b4dc185e4dc44f |
| scripts/helpers/regression-owned-account-set-fixture.mjs（原样） | bc1c8e0efe18c2e6f4fed60501964ee33e347f2a71081a5111ec576a7fd525b8 |
| verification/a220-r17/contract-01.json | 02a6c6d74689f15a7e700f23b0f641f6e4b4e5fd2d8458c16471110119d02405 |
| verification/a220-r17/contract-01-receipt.json | 76b41957c68191daf5e7ee4d7653b0666b2353b0814d12e7b1a015bbece524ff |
| verification/a220-r17/contract-01.stderr.txt（0字节） | e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 |

回执真实exitCode=0、elapsedSeconds=0.285765、ok=true、count=142；stdoutSHA与完整160522字节结果匹配。receipt的三个源pin与当前实际字节逐一相同。JSON自身sourceDigests绑定A163及shared helper，VM脚本自身由receipt绑定；不是从结果中缺失的脚本自报SHA凭空推断。

结果cases=142且名称唯一，modes=142且顺序/名称逐项相等；3个actualResultOk=true、139个false、无null。这里false为合同要求的业务模型拒绝，不是139个门禁失败。39个声明injectedAt的场景全部injectionHit=true且actualResultOk=false；37个模式记录CAS拒绝命中。新两条不采用命名事件注入，其injectionHit=false不能误报“故障没命中”，其直接断言和模式行为如下。

## 实现与范围

当前tracked源码diff仅`a210-r8-cleanup-contract.mjs`，其余tracked差异为当前治理docs；A163与shared helper没有修改。源码差异仅两个闭包绑定、一个受控诊断失败模型分支、两条新case及actualSharedFunctions记录，符合docs12允许范围。

- `:101–104`使用既有extract从真实ownedSource抽取完整`sanitizeOwnedCleanupDiagnostic`，与真实cleanupIdentities置于同一VM作用域；没有复制实现、import live auth或放宽诊断白名单。
- `:112`为VM补`lifecycleIntent: harness.options.lifecycleIntent ?? null`。默认null对应A163路径没有发起A214生命周期；pending对象仍被真实drain中原assert拒绝，既有helper源码无改动。
- `:209–215`诊断注入只作用显式identityDiagnostic选项，在actor本次唯一cleanup中抛携带closed=false/principalDeleted=false和诊断的错误，没有把失败伪造成删除完成。其它原actor模型行为保持。

原101与R16新增39的整个case主体，从原第一个case到本次两条case前，与HEAD检查点逐字相同；两段SHA均为`f062965c0f741a8dc5dbbabc5e534fe32cd26b1460fda037459f48c194f9bbfe`。因此原140场景未被删减、复制替代或改宽断言。R16已审的rowText无损外部保护、固定安全错误、原自有精确清理与unknown-write边界按原源码接受本次直接结果；无需重审另一套生产实现。

## 新两条实际证明

1. pending生命周期意图：实际drain因非null意图拒绝，case断言controller.readback未发生、ownershipRecheckPassed未设置、owned actor drain阶段失败、无业务删除。正式mode显示actualResultOk=false、ownedRestoreAccepted=false、modeledAccountRemoved=false，四actor各cleanup一次。没有通过删除guard或强行设置ownership事实取得正常结果。
2. 真实sanitizer：给transferOnly注入失败，stage为会抛错的getter，原message/rawError带独立sentinel。case完成即证明getterReads=0；诊断产生stage=UNKNOWN/tool=PSQL/status3，identitiesClosed=false、无controller.drop、各身份只有一个cleanup owner。正式mode为false、modeledAccountRemoved=false。ownedRestoreAccepted=true仅表示原清理顺序中此前业务恢复可已完成，不冒充失败身份已删或整个账套已移除。

完整公开JSON中不含`PRIVATE_DIAGNOSTIC_PAYLOAD_805bbc`、R16外部payload sentinel或`old_external_actor`。对应case同时检查模型result、recovery和console不泄露；不是给原文本加敏感词后再声称sanitizer安全。

## 证据边界与后续

本次真实执行的是**离线VM合同**，执行真实提取的初始化、请求跟踪、cleanup和顶层finally/错误路径；SQL/HTTP/actor/账套等外部I/O是内存模型，长资金/browser业务在runBusiness边界建模。不能推出真实PG锁、事务/FK、真实资金过账、两视口可见页面、父十项或身份/Redis实际清零。

R16 contract-01在原正常case失败、stdout0字节、旧源诊断只作故障定位，全部历史原样保留。本次R17关闭的是已经确认的抽取上下文缺口，不把之前FAIL改成PASS。

root完成本包一次实际文档治理、新归档完整性/敏感检查、最终报告与独立本地提交后，可按已声明顺序关闭R17并恢复唯一R16；将本次142合同按上述精确三源pin承接为R16直接门禁，**不要因交接再重跑未变142**。R16仍需其原一次冻结来源standard selected及独立真实业务/自有清理/外部整行保持/新图验收。没有新增full或主提交额度，没有升级原18包完成数。
