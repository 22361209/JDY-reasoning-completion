# A220-R12 第二 PG 合同实际结果与安全闭合独立审查

A220_R12_PG_ACTUAL_CLOSURE_REVIEW_PASS

结论：实际第二 PG 合同及其闭合通过，0 个阻断。run `72b653d6bac14b7487db6773085462b4`，原 child36693 已 exit0/physicalChildTerminal=true，child 终态计时3.179840834秒；包装器完成后验的计时3.485178584秒（3.485179秒）。8组检查齐全，result 为 created=true/commitAttempted=true/removed=true/unknown=false/originalTables=105；canonical 随后按原 claim 释放。仅只读公开 safe 回执、当前源码和既有独立 review，没有读取 private、原 SQL/行/日志或执行任何测试、DB/API、进程、Docker、浏览器动作。

## 精确实际证据

下列文件均在 `verification/a220-r12/pg-72b653d6bac14b7487db6773085462b4/`，已对实际字节计算 SHA-256：

| 文件 | SHA-256 |
| --- | --- |
| result.json | `acf9749444d890aac1488ff350e34890538b0c425003ab6936ed77ec78965473` |
| wrapper-intent.json | `eb5f7ceae2ddd82df3565945f78972e7c74faae70376c0f66796b92f1564407d` |
| wrapper-child-terminal.json | `6f4790fc0d5141f96064333b5a83109be4895b40977bc57e6e8dcd2e6a7b7312` |
| wrapper-terminal.json | `09b3fac7cdd4451d7fb5c3e9235e4b975baaf8eac3b2869510e549302ac1424f` |
| canonical-release.json | `724f278e317ced5fa01577419d056df55a2fb29121cf721385880a1471774d80` |

所有 run 一致；intent 与 terminal 同为 baseHead `827b3235d8694de9f2c020f4945c50ccb2a97858`。原 child 的 stderr SHA 为标准空内容 SHA `e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855`；只核摘要，未读取双流原文。wrapper 源码先保存 child 原终态，才断言退出码/结果并做后验；最后成功 release 才写当前 canonical-release。公开 release 的 `released=true` 和 `childTerminalAndPgClosureVerifiedBeforeRelease=true` 与该顺序相符，没有把 result.ok 单独当成闭合证明。

## 冻结来源一致

| 实际来源 | SHA-256 |
| --- | --- |
| /tmp/a220-r12-run-pg-contract-02.py | `21e1ac46de880b56297496ebfb66efd5e1961ac190323eb518e3f1e4ef1d66f8` |
| scripts/a112-owned-fixture-pg-contract.mjs | `c95d221a001985af24a5bf4f691cd461713b50b8b7efd5724a37da3d3b738e8a` |
| scripts/helpers/a112-owned-fixture.mjs | `9a25187b8645dbfc777415ce158bb69c80a174477638ccf0b64b199022efdc52` |
| scripts/a112-table-core-scroll-regression.mjs | `1f8ec364f3a4fd86fbdb12edcd39f27b27f731c5f087158b44304cea8fc68724` |
| scripts/helpers/regression-preflight.mjs | `5646d4641a6af881e9a56247703f1566e6cabc4ed7c550d54f49b7e339a5c488` |
| scripts/a112-owned-fixture-contract.mjs | `36bf053edc946d6777ac08d76c5174910d611d9848eb8329f3de8b8704ee69a0` |
| docs/12-当前批次验收清单.md（此次执行冻结版） | `f12dfea19304f3c7359c1037c499017a56a49c146c355b42980c2258ed647330` |
| /tmp/a220-r12-pg-contract-review.md | `9bade9cb9f601a4fb84657de09e9e156932fc217f2cbedb04759723b04741367` |
| /tmp/a220-r12-pg-wrapper-review.md | `7d00a70acafa8e36220decca86c1f49413f890b94a45935a5c8e701c42a7eaff` |

当前源码/两 review 实际 SHA 与 intent 冻结值一致，terminal 六项 sourcePins 与 intent 全等，result.plan 的 script/helper SHA 与两者一致。wrapper 实际 SHA 与被冻结的 wrapper review 接受对象一致。intent 还记录精确 Node `84db1fd4614aca4dd5317f06694a5c42f38597c0efd743de509041bf32daadbc`、SuiteClaim 源 `e4f5bcf58db0e5ea93a594ccef59ebd56ff0e109fce3da79c8924a5d8ff00ae8` 和 runtime proof `977c9454064dbf74dda1201e465f5e39683eda325088b6804d1cdd6cc87774b2`；实际执行代码要求这些值成立，并在 Popen 紧邻再次核来源。这是候选在原 checkpoint HEAD 上的直接合同；后续 source checkpoint 不应改写本次冻结来源。

## 已通过的8组范围

以下由公开 checks 与精确执行源码的断言路径共同支持。未把 private journal 原内容说成本代理直接查看的证据。

1. 空 owned 集合仍保留同表 doc_edit_lock protected sentinel；inv_stock_txn 的 NULL source sentinel 计入 protected，owned RESERVE 仍可精确区分。
2. 错误完整 balance.version 被真实 PostgreSQL 拒绝：固定 psql -c status1、signal=null、首行精确 CONTEXT_CAS marker，并 fresh capture 全图等于 before。
3. 错误 owned 完整行摘要被精确 EXACT_ROW_CAS 拒绝，随后完整图不变。此反例修改 expected 摘要，不声称曾改写原业务行。
4. 精确 owned UUID 外部引用被拒绝；该引用在自有 sentinel 中布置并精确撤回，回到 initial 全图。
5. 实际同一生成器 ROLLBACK 返回 terminal=ROLLBACK/7行/8预留/12模型表，并 fresh 完整图、余额、metadata、编号、actor日志均与 initial 相等。
6. 目标清理 COMMIT 仅尝试一次，完整 terminal=COMMIT 回执为7自有行/8预留/12模型表；after.graph 全零、protected/context/编号/actor日志保持；onHand100保持、reserved18→10、available82→90、version8→9，updated_at 按生成器 transaction_timestamp 前进且执行断言不早于 initial。没有声称恢复旧余额 metadata。
7. 固定105张原 public 表的每表全行计数与排序 JSON 摘要，在正确补偿后与执行前完全一致。
8. 自建 schema 初始 OID/owner、完整metadata和12表当前完整行摘要经 teardown 锁内 CAS 后，精确 DROP TABLE/SCHEMA RESTRICT；核回执、schema不存在及105原表摘要再次保持。

内部清理和 teardown 锁定的是12张自有模型表；105张原 public 表只读、独立前后摘要保护，不能宣称清理事务锁住了105张原业务表。模型的7行与8单位补偿是生成器实测，不能外推为25订单/通知/报价的真实 HTTP 身份登记、完整生产表结构/FK、普通业务生命周期或原全部 UI 已验收。setup、引用反例布置/撤回、schema teardown 各有受控事务，“目标清理 COMMIT 一次”不是整个合同只出现一次 COMMIT。

## 资源、原失败及剩余验收边界

intent.beforeListeners、terminal.beforeListeners/afterListeners 精确一致：backend94725/8080/cwd backend/启动01:20:10，frontend95049/5173/cwd frontend/启动01:20:19。terminal.resources 为8容器/11卷/unchanged=true；执行源码在写 terminal 前重新比较原容器/卷完整身份、注册 app-state/runtime SHA、listener身份与 health fingerprint。canonical-release 在这些检查和原 child 终结后记录成功。本代理未另探运行态。

首次 PG run `1407385bb11742e485766c83f302fe3d` 原 result SHA 仍为 `f0a7560f871f33cfeadd3a80b57165a3985e16d3ecc0227d77cd7d211d4cc87d`，保持 FAIL/unknown=true/commitAttempted=false；原 child-terminal SHA `33035e69ec5e91a7b68044f5ab34c573f43437e5ab9b9a4b092535bea2d55803` 保持 exit1/0.750827708秒。独立 schema 收束 terminal SHA `537fe8804630d6452156511a864c92060546a4a6e104bf575ed30cfa5fff8d9f` 保持1.954655834秒、原目标清理 COMMIT 未尝试；release SHA `758629031ccdcf087c8e9a1912979d834aa4f52fdee1500e32190e6160509b3b` 保持成功。第二次 PASS 不覆盖或补造第一次 negative PASS。

本次 result.budget.full=0/selected=0，wrapper.newStandardFullOrSelected=false。可承接为 R12 新 helper 的必要真实 PG 合同验收证据，支持 root 保存第2源码 checkpoint 后继续既定唯一 A112 selected 准备；不等于 selected 已运行、不等于标准父十项收尾或 R12 最终完成。主 A2209/10、full2/2、原18包12/18及两次 full FAIL 保持，不新增第三 full。
