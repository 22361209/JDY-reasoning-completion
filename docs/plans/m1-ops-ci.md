# M1-OPS 开发隔离与 CI

独立工作树任务。墙钟不限，Goal 15,000,000 tokens，最多 1 次本地提交，并发子代理 0，累计策略不限，本轮不委派，full 0。仅处理凭据、默认账号检查与空白门禁。不触碰业务、迁移、范围和共享交接文件，不运行容器或连接数据库，不发布。
本 worker 负责 verification/runs/m1-ops/ci 下的临时索引、夹具和 Python 缓存及本次新建的 backend/target，验证后精确清理。

## 验收记录

- README 记录环境变量、回环端口和非本地禁用流程。scripts/check-default-accounts.sql 只读阻断启用的 V20 账号。未连接数据库，SQL 只做静态核对，待部署环境执行。未运行 Docker、线上 CI 或业务回归。
- Java 21.0.11 缓存 Maven 离线 test-compile 成功（3.132 秒）。Python、Bash、Node 语法、YAML 解析及无口令退出 64 检查通过（合计 0.35 秒）。内存夹具 Python 39 项、Node 62 项通过（0.21、2.18 秒），登录目标补充限制后 Node 相关 42 项通过（2.34 秒）。
- 原始 Git 报告 724 行尾和 16 末尾空白。运行 `python3 scripts/check-whitespace.py 83471162 9c135b45` 匹配 101 个路径与 blob（PASS，0.66 秒）。临时索引新增两类空白、登记 CSV 仅追加干净行均 FAIL 退出 2（共 0.40 秒）。临时索引、对象、编译输出和缓存已清理。
- 按墙钟估算开发 0.04、测试 0.004、环境与旧脚本处理 0.01、验收 0.01 人时。Goal token 实耗不可见，提交额度使用 1/1，未委派，未跑 full。
