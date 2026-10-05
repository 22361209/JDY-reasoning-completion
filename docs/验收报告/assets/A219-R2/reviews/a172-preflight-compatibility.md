# A219-R2 A172 静态预检兼容修正

2026-10-05。targeted-01 由 root 报告在静态 preflight 拒绝，0 脚本启动、无父 published result，canonical lock 已释放。本次仅修正已定位的两个静态合同不匹配；不将其记为业务验证结果。此前实现只审 runtime policy，漏查 preflight 的静态模块和 argv 允许合同，是本子代理的审查遗漏。

## 已确认原因

- `scripts/helpers/regression-preflight.mjs:612-634` 的 dockerInvocationIsProven 仅接受可解析的 ArrayLiteral，跳过显式 -e 对后，容器位置不能为 SpreadElement。旧 asyncSql 的条件 spread 导致 unsafe child_process 分类；并非 spawn 本身被禁止。
- 同文件 `:55-78,102-105,771-783` 仅允许已审核本地模块集合；新增 A172 helper 未在集合内，故导入被拒绝。不能为本包修改共享集合。
- `scripts/helpers/regression-child-process-guard.mjs:2114-2158` 已提供受控异步 spawn；`:2226-2235` 明确禁止 execFile，故不能用 promisify(execFile) 替代。

## 实际最小修正

- 主脚本 `:8-218` 内联原 helper 的纯函数实现；严格断言命名 barrierAssert，SQL literal 命名 barrierLiteral。与此前已冻结、暂存的 helper 对比，除这两个绑定名及 export 去除外逐字一致。
- 主脚本 `:390-397` source pins 删除 helper，Java 索引改为 1/2。
- 主脚本 `:401-414` 根据是否指定 applicationName 选择两条直接 spawn，每条均显式 Docker/psql argv 数组；原异步 close 等待、输出限制、timeout、SQL屏障和 finally 收束保持。
- 删除本包新建的 `scripts/helpers/a172-lock-barrier.mjs`。没有增加或放宽任何共享 guard、preflight、runner 合同。
- `scripts/tests/a172-lock-barrier.test.mjs` 读取主脚本唯一精确标记纯块，只在离线测试 vm 内注入断言和 setTimeout；不导入/执行主脚本入口，不复制实现。跨 realm 数组用宿主 Array.from 比较。

## 离线检查（本修正后各一次）

- 两份文件 node --check：PASS。
- node --test scripts/tests/a172-lock-barrier.test.mjs：7/7 PASS，0 FAIL，79.429625ms。
- 调用现有 classifyRunScopedAdminUsage 对实际主脚本源码分类：violations=[]。
- 调用现有 staticRegressionLocalDependencies：仅 scripts/helpers/regression-auth.mjs。
- 纯块与原暂存 helper 归一化一致检查：PASS。
- git diff --check 授权三路径：PASS。
- 独立只读 delta review：无 P1/P2，确认静态 argv、去除 helper runtime import、pins 索引、纯块及业务/收束未变。

没有运行真实 API/DB/Docker/浏览器/标准 runner，没有 commit。这些检查不替代真实 PostgreSQL/JDBC 三方硬等待链及 private fence 收束验收。

## 新冻结 SHA256

| 文件 | SHA256 |
|---|---|
| scripts/a172-purchase-planning-concurrency-regression.mjs | ee224b201ab64997e81470c681eddc974edd872463e6a76e3ab16c395a10a444 |
| scripts/tests/a172-lock-barrier.test.mjs | 6309fd30842e05660a07ddc7667365a47160598efbc5673155af2585a41f5d8f |

新 helper 已从工作树删除；index 当前仍为 AD（此前 root 已暂存新增），root 须同步暂存其删除并重冻结真实输入。主脚本 MM、测试 AM 也需纳入新冻结版本。其余真实验收清单沿 `/tmp/a219-r2-a172-implementation.md`，将三文件 SHA 清单替换为以上两文件及 helper 删除，不改旧 targeted-01 结论。
