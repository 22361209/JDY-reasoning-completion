# 测试现状与工程检查

2026-12-13 项目已撤销原有业务测试和验收规则，尚未建立替代体系。[回归清单](../../config/regression-manifest.json)只记录停用状态与空归属。[既有交付记录](../../config/feature-delivery-status.json)不表示当前版本已复测。

## 保留的工程检查

- `node scripts/feature-delivery-status-scan.mjs` 核对审批范围、生成物、目录归属、历史记录与整改顺序。
- `node scripts/docs-governance-check.mjs --current` 检查现行文档。历史缺链见[说明](../README.md#文档检查)。
- `npm --prefix frontend run build` 构建前端。
- `./scripts/backend-test.sh` 默认只选择架构、Spring 上下文、健康响应与进程身份四个工程类。Spring 上下文需要独立开发环境。
- `node --test scripts/tests/test-stage-timing.test.mjs` 检查单次计时与清理记录。

这些检查各自报告结果。没有业务覆盖时，业务验证状态是未执行。旧报告中的命令、档位、耗时额度和等级不能直接用于新任务。

## 耗时与资源

2026-12-12 已取消逐文件耗时及源码指纹登记，见[历史索引](../archive/README.md#2026-12-12-退出全项目耗时登记)。仅记录实际执行、耗时、失败及[资源清理](codex-execution-policy.md#临时资源与清理)情况。未知用量不填 0。
