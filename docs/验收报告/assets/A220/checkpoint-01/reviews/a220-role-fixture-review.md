# A220 自有岗位 fixture 四文件独立静态审查

结论：PASS（仅当前窄 diff 静态审查；未执行测试/API/DB）。

- `scripts/helpers/regression-owned-account-set-fixture.mjs:88–114` 只增加 exact `a220_main`；所有 code/name/environment/schema/directory 有独立 A220 前缀，不借 A219 或旧 R6。纳入 manualActivation 分支继承 initialize+manual、pending intent、完整 registry/编号空态拒绝；347–350 明确不能登记保留编号。没有增加 role 管理或泛化 API/SQL 能力。
- `scripts/regression-owned-account-set-fixture-contract.mjs:419–437、500` 增加完整生命周期归空、未决生命周期拒绝、非空编号拒绝及 a220_fault/isolation/main_extra 拒绝；测试期望独立写死，新 label 无隐式通配。只能支撑离线模型合同，不能声称真实 PG 收尾成立。
- `scripts/helpers/regression-preflight.mjs:83–92` importer 仅多一个完整路径 `scripts/a220-document-role-regression.mjs`；旧允许集与 direct role SQL mutator 声明未扩大。
- `scripts/regression-admin-credential-contract.mjs:897–904` 对真实新入口源码验证 credential classifier，另拒绝 a220-other / a220-copy，未改变 classifier 正确答案或绕开 source 检查。

无阻断发现。新岗位脚本尚须 root 按实际 CAS 角色删除实现单独审查，并且只给该脚本新增 role SQL mutator 声明；不能从以上 import 许可推定角色删除或任意 SQL 已授权。当前真实源文件存在性与 credential 合同执行需待新增脚本落盘后验证。本代理未执行 root 报告的145项结果，保留其“root真实执行、离线范围”的归属。
