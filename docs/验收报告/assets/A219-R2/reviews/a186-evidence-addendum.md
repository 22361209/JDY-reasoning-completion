# A219-R2 / A186 独立结果保存窄适用性补审

时间：2026-10-05T14:02:03.109249+00:00。仅只读index版本、工作树diff及直接上下文，唯一写入为本/tmp报告；未运行任何测试、DB、API、browser或标准门禁，未改仓库。

## 结论

**未发现本次证据保存增量的P1/P2，窄审查通过。** 先前A186审查与7项直接离线证据可按下述差异适用性承接，不需要因该增量重跑；实际run独立结果保存及父收尾后可读取性仍需由即将执行的真实结果确认。此结论不代表A186业务已通过，不改变旧FAIL或历史根因未知结论。

- 已审index SHA：`6ee0e1be515731f2cc4843af5a5c27ed480e1a00f3a097bd7f41b26c45f7f639`。
- 最终工作树 SHA：`a59c9f103a0a386353813669d69ca217f2d94e1c2b9e9576bf8008e3adee0bac`。
- 实际差异仅在finally的1186–1191行新增独立保存；等待函数、body完成观察、DOM等待、四值断言、88个原assert、mock路由、gate释放及browser close均未改。

## 保存和失败行为

1. runDirectory由固定verificationDir + 固定a186目录 + 第15行randomUUID生成的runId构成；新增resultPath是相对rootDir的`verification/a186/<runId>/result.json`。没有外部输入路径、跨目录写入或覆盖其他运行的命名来源。
2. 新保存位于browser close尝试、afterClose观察快照和completedAt之后，因此与原通用结果包含相同完整evidence，另增加resultPath。先写本run独立文件，再写旧通用结果，避免通用文件恢复旧baseline后失去唯一原文。resultPath追加在evidence末尾，正常console JSON结尾保留当前文件指针，便于从有界stdout tail定位。
3. `mkdir(recursive:true)`后`writeFile(flag:wx)`要求目标文件不存在；碰到同名已有文件将失败，不覆盖旧证据。文件系统错误不会被转换成PASS，会使脚本异常/非零退出；新文件成功后旧通用写入失败时独立文件仍保留。不能仅凭独立JSON内ok=true忽略脚本/父的非零状态。
4. 新增字段只有本run相对路径，没有引入auth/session/password/cookie或额外请求数据。独立原文仍按既有私有证据处理，公开归档采用白名单摘要与SHA；不能直接发布全部raw。

## 对旧审查和离线证据的适用性

`/tmp/a219-r2-a186-review.md`已关闭的两项P2控制函数与诊断/cleanup逻辑未再变；`verification/a219-r2/a186-offline-02/result.json`仍如实绑定旧6ee0…SHA，不改写为新SHA，也不冒称原离线执行过新增文件写入。本次明确差异仅结果持久化，足以承接原函数行为与88原assert保留结论。标准suite intent/source freeze须改为新a59c…SHA，保留此前静态preflight拒绝及全部历史结果。

真实执行后只读确认：父stdout提取的resultPath存在且runId/时间/完整结果与本父script一致；文件在父收束后仍可读取，记录实际SHA；同时核对该脚本status与父八收尾/锁释放。通用旧文件或截断stdout不能替代本run独立原文。无需为此次补审重启任何测试。
