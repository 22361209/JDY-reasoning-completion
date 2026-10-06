# A220-R12 首次 PG 失败的精确 schema 收束审查

结论：**A220_R12_PG_FAILURE_CLOSURE_STATIC_ACCEPTED**。唯一提出的冻结行证明缺口已在 prepare03 关闭；当前具体收束候选无剩余静态阻断。接受仅限 root 在临执行全部 fresh/CAS/原资源/旧 writer 已终结前置成立后，执行一次该随机测试 schema 的精确 DROP 收束。不是恢复原业务 cleanup COMMIT，不把原 PG FAIL 改成 PASS，也不代表收束已经执行。

## 最终绑定

| 对象 | SHA-256 |
| --- | --- |
| failure-closure-plan-safe-03.json | `37fceab3344cd356219d743c23a9be5c27a48b7b7191e016cde87a083f77445f` |
| /tmp/a220-r12-close-pg-failure-once.py | `99687b4b994647ea18f71e5abb419b7bd97926f55a6a871549574ff0075e42ac` |
| /tmp/a220-r12-prepare-pg-failure-closure-03.py | `3fea760b50e993bb7c67a5cb9916f5b4937f4e8550852061ac9ec2dafe06cd94` |

只读上述当前源码、prepare02→03差异及本批公开 safe/失败终态。未读 private 原行/SQL、实际 owner、runtime 私有基线，未执行任何测试、DB/API/进程动作，未改 repo。

原 run `1407385bb11742e485766c83f302fe3d`；公开 result SHA `f0a7560f871f33cfeadd3a80b57165a3985e16d3ecc0227d77cd7d211d4cc87d` 保持 ok=false/created=true/commitAttempted=false/removed=false/unknown=true，实际只记录首个模型初始检查完成。原 child terminal SHA `33035e69ec5e91a7b68044f5ab34c573f43437e5ab9b9a4b092535bea2d55803` 为 child28755、exit1、物理终结、0.750827708秒；wrapper failure SHA `886e1cbecdbc935847ab2527d53424d8049cee5d75d26786b6b7f842415ce247` 保留锁/不重放。公开收束计划记录首 negative 的真实 status1、精确 A112_CONTEXT_CAS_REFUSAL；原候选错误要求 status3 的失败仍为事实，未虚构后续七项通过。

## 冻结模型与修正闭合

仅目标 `a112_contract_c497d8d85c5706fc`，12 张计划明确列出的测试表。初始 schema OID/owner/表集合和完整 metadata 来自原 `0003-initial.json`，原 public105 baseline 来自原 intent；原7份私有 journal 的 SHA 已进入公开 plan，执行器逐份复核。本代理只核该公开绑定和源码检查，没有阅读这些私有内容。

prepare03 对 fresh 完整自有行逐一等值原 initial；保护行不再仅凭 count或另一次当前表读取得到的摘要：它从**同一份 frozen fresh.rows JSON**按精确 owned ID 排除后，用 PG 的 JSONB字符串/排序方式生成 count+SHA，与 initial.protected 全表等值，再从同一 JSON生成完整12表 model digest。由此关闭“fresh非自有行与后读摘要跨时点混证”的具体缺口。新的公开 plan 仍为 mutationExecuted=false。

## 临执行与事务收束

- wrapper 固定计划/builder/review、SQL hash/bytes、原 journal、helper、SuiteClaim源码、完整 HEAD `827b3235d8694de9f2c020f4945c50ccb2a97858`；intent 已存在即拒绝再次尝试。
- 重新确认旧 PID28755/28708不存在，原 claim owner hash、完整 owner、dev/inode及目录仅 owner.json 都相符；读取 SQL 得到的完整 fresh graph 必须等于已经验证的冻结 fresh，然后再次验证环境及归属，才落 intent并尝试唯一 DROP 事务。
- DROP SQL 47217字节，绑定 SHA `f1542f95d540a2c6ae62a4c61097808efe66eb46e4a16a31df8fd2746be9d3ef`；锁12个精确自有测试表，锁内复核 public context/metadata、原105完整行摘要、初始自有 OID/owner/metadata、完整12表行摘要，再显式 DROP TABLE列表 RESTRICT / DROP SCHEMA RESTRICT。没有 DROP CASCADE、原public写入、原业务cleanup生成器重放或临时库存修正。
- 原105表在本方案中做完整前后只读保护，**并非宣称105表全被本事务锁住**。事务只写新测试schema；任何原数据变化都会拒绝前置或后验，不将差异吸收到新 baseline。
- COMMIT 后才输出 removed=true/tables12；wrapper要求完整准确 receipt，再做只读 after，证明 schemaCount0且原context/public105完全相等。若提交/transport/解析/后验失败，保留证据和尚持有的 claim，不自动重试DROP、业务COMMIT或清理。

## 运行态与原锁

复用已审原 wrapper 中固定 resources/listeners/health 源码，且该源码 SHA仍硬绑定 `8bc7bab6546c2880b56033ca22fc0080c6d5e914808f2be5141d7782c052cf0a`。原8容器11卷/daemon及SQL目标、注册app-state/runtime SHA、公开恢复proof `977c9454064dbf74dda1201e465f5e39683eda325088b6804d1cdd6cc87774b2` 的精确 listener 身份和既有fingerprint均前后复核；不停止或重启应用。

旧 owner 不写回、不换 pid。仅在全部 after/资源证明成立后，将已核原 owner 与 dev/inode交给既有 SuiteClaim.release 的精确归属验证并释放；未达成证明保留旧锁。这里是失败事故的专用收束授权，不是一般性接管死 owner 机制。

必须继续保存原 PG FAIL/首 negative status1及原 full FAIL。新 PG 的任何修后执行需单独冻结来源并等待本次实际收束 PASS；主 A2209/10、full2/2、R12 full0和标准selected尚未验收边界不变。
