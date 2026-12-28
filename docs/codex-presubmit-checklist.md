# 提交前 30 秒自检

- [ ] 平台池与租户池分开取连接，事务内没有跨池借用。
- [ ] 账套、库身份和路由版本一致，禁用或切换时拒绝旧请求。
- [ ] 并发写按固定顺序加锁，检查版本及实际更新行数。
- [ ] 重试沿用幂等键，异参冲突，重复请求只回放一次结果。
- [ ] 草稿不动账，审核与反审核在同一事务写流水和余额，校验库存与下游。
- [ ] 服务端按操作和数据范围验权，缺权限或查询失败时拒绝访问。
- [ ] 业务日期按账套时区换算，金额与数量沿用统一精度。
- [ ] 已发布迁移和冻结配置保持原样，新表已登记归属，最小权限可验证。
- [ ] 备份覆盖私有附件，验证摘要、隔离恢复、业务核对与清理闭环。
- [ ] 核对 diff、测试登记、失败记录和本轮进程、容器、卷及临时目录的归属。

## 选择入口

修改 `scripts/` 或门禁配置时，须补跑 `python3 -B -m unittest discover -s scripts/tests -p 'test_*.py'`。

从仓库根目录运行。前端档不使用 Docker。模块档和全量档需要独占隔离环境，CI 只跑原有全量。

```sh
python3 -B scripts/project-gates.py --tier frontend
python3 -B scripts/project-gates.py --tier module --test-filter bom
python3 -B scripts/project-gates.py all
python3 -B scripts/project-gates.py all --resume
```

本地全量失败后，`--resume` 只复用同一干净 HEAD、基线、受控文件字节、渲染解释器、选集和工具锁下连续通过的阶段。仍做预检，重建并核对浏览器所用产物，重跑 Chrome。失败阶段不签收。对照旧路径可在隔离环境运行 `python3 -B scripts/verify-db-per-tenant-slice3a.py --serial --no-template`。

`python3 -B scripts/sync-test-metadata.py` 只读预览。加 `--node` 实跑 Node 核对总数，修改 Node 测试后须带 `--node`。确认后加 `--write` 写入候选并复核 diff。静态边和契约变化须先审阅预览，确认后显式加 `--allow-edge-changes`。新类或多种风险标签需用 `--like 全限定类名.方法名=已有用例ID` 指定参照。表归属先在 `scripts/test_filter.py` 声明，动态依赖、删例和历史迁移单独审查。
