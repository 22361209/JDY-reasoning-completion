---
status: verified
owner: project-governance
---

# A201 Git worktree回归预检兼容验收报告

原extensions.worktreeconfig阻塞已解除：预检先检查common/local，再检查worktree配置，两层均使用原危险配置拒绝规则并进入操作前后摘要。未修改用户Git配置、执行基线结构或业务代码；扩展开关仍为true。本项仅关闭Git配置兼容问题，不代表原五项发布门禁已完成。

## 验收证据

- `node scripts/regression-execution-integrity-contract.mjs`一次通过：普通仓库、显式关闭扩展、主worktree及真实linked worktree成功；12种危险配置在common/worktree两层共24组均于捕获和复核时拒绝，执行标记未产生；两层在捕获/复核期间变化共4组均被拒绝。原文件内容、索引、硬链接、未跟踪脚本、持久化所有权和私有能力合同全部通过。
- 当前真实worktree捕获/复核成功：基线HEAD `81f3f273e14fe0b86f542e3a3faaa80bd3143ddb`加本项工作区diff，1229个受跟踪文件、16065569字节，执行rootDigest `ce5e54014415faf8fecfb3f2a67b9ed578b67a6acc9681f8e4ff45691bacacf0`。该摘要对应归档前的工作区，不能当成提交后的完整回归证据。
- `node scripts/run-regression-tier.mjs smoke --list`一次退出0，经过真实bootstrap/基线复核/manifest加载，列出13项；0项业务脚本运行、无runId。不将列表成功称为smoke通过。
- 独立阶段review：复核两层检查顺序、继承开关、--no-includes、危险设置拒绝、固定Git环境与操作前后摘要；原拒绝规则均保留，无未关闭当前diff问题。主执行者独立阶段完成，无子代理。
- 首次docs治理发现任务包标题/必需小节格式遗漏，已补齐；最终docs治理与git diff --check通过；详细本机证据为verification/a201/contract.json、real-worktree.json、smoke-list.json。

## 预算、边界和下一项

起始2026-09-15 18:09:17，收尾18:13:08，实施与定向验证3分51秒，归档提交另计。Goal未启用/token未计量（声明上限15,000,000），本地提交1/10，full0/0、子代理0、压缩0、范围外失败0。只改两个框架文件及当前文档/报告/归档索引；不push，不改用户Git配置，不接触原容器或数据卷。

完整smoke/area尚未执行，A153历史证据仍属独立发布事项。按本轮授权，下一项A202验证项目内备份目录并提供默认保存位置配置；目录与项目同盘，不宣称独立主机灾备。
