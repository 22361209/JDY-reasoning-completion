# A224 A119旧后端归档比较契约

唯一活动包ordinal105。前包488b0e7d已独立review并本地提交、bundle恢复核验clean。A224仍5/14，9待验；16次真实业务环境尝试，前包2次只读诊断。PG16 OID及完整129迁移/3真实PBKDF2/零业务seed两阶段已实际验证；旧后端归档前raw inspect比较仍拒绝。

时间/Goal tokens/累计子代理/提交与尝试停等上限均取消，授权user_authorized_20261019_unbounded_completion；并发子代理最多3。计划1提交、1次固定4样本只读Docker诊断、1次新业务尝试、full0，冻结claim各自一次使用。root唯一docs/config/entry负责人；纯比较器与诊断/native集成分别单人写，冻结后独立review。

阶段1：实际Docker Engine29.5.3/commit285b471源码证实Mounts从map生成未排序，但前次实际差异字段未知。固定daemon/旧backend全ID/image/name/owner/terminal身份，独立诊断只读4份inspect；完整raw只在reviewed helper私下处理，不输出Config.Env、Cmd、挂载路径、原始值/摘要或日志。仅投影有限固定字段类别相等布尔/count，严格比较全部字段，未知差异拒绝。不得读旧密码/config/journal/log或修改资源。没有SQL/登录。

阶段2：仅在实际证据支持后局部替换归档比较。Mounts按唯一Destination排序作无损比较，保持每个挂载的全部字段、未知字段，以及Env/Cmd/其他数组顺序不变；禁止删除字段或退回normalized子集。诊断比较不得修改输入。完整原始inspect及日志仍只在原受保护private archive保存，wx/fsync/重新校验/精确rm前置守卫原样。旧backend只有全部接管证明及durable archive/removal intent后可替换。新的归档/删除必须再次真实验证。

当前数据库/OID/129迁移/105表/21种子/83零业务/7序列/PBKDF2及两阶段凭据漂移绑定、鉴权/取消/unknown/清理标准保持。新业务run 0f86beeba0ad445a89a1dff4f38ab3c3；旧资源owner02a626b321de4470bc8be14029a14be3，PG/Redis/2卷/普通bridge复用，新基础资源0；旧exited backend至多替换1，前端1，2新ADMIN、2正常Codex UI登录/注销、2browser/context峰1、旧订单1/行1，端口54276/63276/18276/15276。原2case/8快照/2PNG不改。

前次新private目录和claim、旧秘密与历史unknown均保留，不读取或清理；当前新秘密仅完整业务及清理通过后删除。原工作树只读，禁止reset/覆盖/自动合并/不明清理；不关鉴权、不复制token、不改验收标准、不full/push/合并/部署。A153等前置，A225等A224。

阶段1实际诊断：2026-10-18T22:18:44Z，0.455938秒exit0，8条只读命令全部关闭且无stderr，4样本固定身份通过。对首样本的3个比较均仅5个Mounts排列变化，全部其他字段相等；没有创建或清理资源。证据支持当前样本的Mounts无损排序；未恢复前次失败的原始raw差异，也不代表业务通过。独立实际review后才进入阶段2。

阶段2明确增加删除前守卫：第三次resources返回完整raw必须与已归档after.rawBackend满足相同archiveEquivalent；除Mounts排列外任何字段漂移均拒绝rm并保留durable archive/intent。这是本包新增条件，不声称原流程已有。
