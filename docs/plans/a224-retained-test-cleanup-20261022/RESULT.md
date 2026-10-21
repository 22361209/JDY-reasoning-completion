# A224 已保留测试环境清理结果

57 个测试容器、48 个专用卷和 24 个专用网络已精确清理，独立复核通过。A224 14/14 接纳结果、历史失败及三个 UNKNOWN 未改动。

## 实际结果

- 清理前：65 个容器（59 运行、6 停止）、59 个卷、30 个网络。
- 清理后：8 个容器（主 ERP PostgreSQL、Redis 两个 healthy 且运行；原 6 个保持停止）、11 个卷、6 个网络。
- 受保护原 8C/11V/6N 的身份、配置、挂载和运行状态与基线一致；主服务 PID、StartedAt 未变。
- 单次执行共 186 个唯一变更：57 次正常 stop、57 次 rm、48 次卷删除、24 次网络删除。无强杀、重启、重试、扩围或悬而未决命令。
- 从开始变更到最终复核约 9.73 分钟。

## 准入与修正

按原始创建记录、精确 ID、镜像、挂载和资源归属核齐 24 套测试环境。新鲜只读检查确认 24 个 PG 集群身份一致、无活动事务/外部连接，24 个 Redis 无外部连接，宿主机无测试端口连接。每次变更前后核对全局资源，全部停止后才进行删除。

仅修本次定向驱动：兼容缺省 inspect 字段；特殊历史 PG 按既有身份绑定取角色；Redis 自连接按同一连接的精确 CLIENT ID 排除；增加 O_EXCL/O_NOFOLLOW 原子一次性执行声明。离线正负例及独审通过；原错误和修前源文件保留，不补写历史成功。未新建通用框架。

## 保留内容与剩余问题

- 46 个只读 VM 句柄仍由原 PID 73835 持有，设备/inode/FD/路径等身份与前次相同。30 个 REG、16 个 DIR 对应路径均已不存在。未观察到释放；实际 I/O 是否继续为 UNKNOWN。Docker 资源删除不等于 VM 句柄释放。
- 本次没有删除宿主机文件。此前识别的至少 9 个旧测试根目录、私有配置及保留证据不属于已删除结论，不能宣称私有内容已擦除。
- 如需继续释放句柄，另请用户批准一次 Docker 维护。当前受影响的运行容器仅主 ERP 两个，维护期间其数据库/Redis 连接会中断；6 个停止容器保持停止。详见 TWO-SERVICE-RESTART-PROPOSAL.json，状态为未授权、未执行。

## 证据与边界

原始证据根目录：/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-retained-test-cleanup-20261021T180202Z

- evidence/CLEANUP-VERIFY.json：终态完整库存及删除统计。
- evidence/CLEANUP-STATE.json、CLEANUP-EVENTS.jsonl、CLEANUP-EXECUTION-CLAIM.json：精确步骤、命令闭合和一次执行保护。
- FINAL-REVIEW.json：独立实际清理及句柄复核。
- evidence/POST-CLEANUP-OWNED-HANDLES.json：全局只读句柄元数据复核。
- PLAN.json、PROVENANCE.json、ADMISSION.json：范围、原始归属和准入。

本包 1 次清理、0 次业务/全量回归、0 次 Docker 重启、0 次强杀，最多 10 个本地提交，计划本地归档提交 1 次。不 push/合并/部署，不启动 A225/A226，不恢复小时汇报。没有新建 Goal，无法单独量化本维护包 Goal token 消耗。
