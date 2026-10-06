# A223-R1 唯一 A58 targeted wrapper 预执行审查

结论：**STATIC-APPROVED / NOT-READY。** 当前wrapper的单项参数、资源/来源核对及私有取证路径可用于既定一次targeted；发现的运行期verification写入问题已在本轮关闭。旧用户精确恢复、安全运行态回执、文档更正和干净提交仍须在启动前成立。本报告未启动wrapper或runner，不确认这些前置已完成，不增加标准full额度。

仅静态读代码、解析manifest、统计tracked来源及读取指定安全回执路径是否存在；未执行测试、API、DB、Docker、浏览器或进程查询，未读取私有runtime/凭据文件。唯一写入本报告。

## 绑定

| 文件 | SHA256 |
|---|---|
| /tmp/a223-r1-run-targeted-a58.py | 31e860cb2dcae8cc9daa90ab36366c83f2bb3d6e57d3b91738917d7956811299 |
| scripts/run-regression-tier.mjs | 4ef2e291f0b20df394bb74c92fa922f456f03d49c840d78095914983750b7d89 |
| scripts/helpers/regression-script-selection.mjs | a19d7cd94043dae9236cea20cbf9db07e3ebdffca240f93872970dd2204b877b |
| config/regression-manifest.json | a3a9367fec560d838551e2bf69d214f3a4062f24afabe76d33a10d4c06bd703e |

本轮早先wrapper SHA 3e1e0d4b…已被上述31e860cb…取代；以最终SHA和下列行号为准。

## 参数与选择范围已确认

唯一正确argv为：

```text
node scripts/run-regression-tier.mjs full --only scripts/a58-user-management-regression.mjs
```

selection helper:10明确拒绝`--only=...`；:15–18要求独立参数值且拒绝空值/重复项；:23–29要求该完整相对路径真实属于所选tier。裸`a58-user-management-regression.mjs`不是manifest中的路径，不能省略`scripts/`。

当前manifest.full共有172项，A58恰出现一次，不在smoke或任何area。wrapper:4只传一个`--only`；没有continue、list或额外入口。runner:46–57仍按tier=full启用strictClean；:180–182在完整manifest上选择这一项。选择不会关闭标准runner的父级清理/来源保护。

单项suffix由selection helper:33生成，实际结果身份为：

- resultTier：`full-only-a58-user-management-regression`
- latest：`verification/regression-tier-full-only-a58-user-management-regression-latest.json`
- scriptSelection：`{mode:'selected', requestedScripts:['scripts/a58-user-management-regression.mjs'], scripts:['scripts/a58-user-management-regression.mjs']}`

wrapper:5/:70–71与runner:195输出命名及结构一致。`full`在这里是入口所属tier；本次明确selected-only，计一次targeted attempt，A223-R1 standardFullRunsUsed=0、A220原full1/1不变。

## 已关闭的wrapper问题

初稿在Popen后向D写process.json及process-identity.json，可能与runner artifact-baseline并发。最终版:56–63只在P私有目录保存进程证据，并对metadata抓取异常保全；随后等待child.wait。只有得到终态后:64–68才写D公开process/terminal投影。

metadata抓取失败不再直接离开活跃child；runner-completion:83记录processMetadataComplete=false，供root终审拒绝不完整证据。启动前frozen-plan、frozen-task、executed-wrapper、runtime-before、intent已全部写完(:49–54)。不得在运行中再由root/其他代理手写verification进度。

## 启动前置与冻结范围

wrapper明确拒绝D/P已存在、canonical suite lock已存在、NODE_OPTIONS/NODE_PATH非空和dirty worktree(:39–44)。固定单一输出目录、独占canonical runner及无循环/无自动重试，足以约束本次既定一次attempt；预检拒绝也不能擅自复用目录重跑。

旧恢复前置读取固定路径：

- `verification/a223-r1/old-recovery-01/result-safe.json`：ok、commitConfirmed、outcomeUnknown=false、runtimeRestored。
- `verification/a223-r1/old-recovery-01/runtime-after-safe.json`：其SHA进入PLAN，runtime函数反复核验。

本轮检查时两路径尚不存在，因此当前不ready；没有将旧用户引用为空、密码匹配或静态helper通过冒充精确恢复完成。root须先完成其独立恢复和实际回执，再按已批准的准确目标/证据核对，不凭四个布尔替代旧恢复审查。wrapper未把result-safe字节单独复制/哈希进PLAN，最终证据归档时应绑定实际使用的旧恢复回执SHA；这是已有前置的证据绑定，不要求新增业务门禁。

来源selector覆盖tracked scripts/config/backend/src/frontend/src、两端及根package/pom与lockfile、当前docs/12。本轮按完全相同`git ls-files`selector只读统计为**1043个文件**；不是假定“约1050”后硬编码数字。三个A58文件、runner、selection helper、manifest及docs/12均在集合内。执行时PLAN捕获提交HEAD、所有文件SHA、当前taskSHA，前后verify核HEAD不变、完整clean和pins逐项相等。新文件已tracked；最终冻结数字以文档更正后的实际干净提交为准。

本轮docs/12读到的命令仍是旧`--only=a58...`，随后该文档处于修改状态。root已计划在唯一真实运行前更正并commit；wrapper及runner均要求clean，不能从dirty状态启动。

## 运行态核对代码覆盖与未验证边界

wrapper runtime:16–35静态可见以下强绑定：

- 私有原环境baseline先核固定SHA，再比Docker daemon ID、所有容器完整ID集合以及name/status/start/image/mounts；卷全集metadata相等。预期原8容器/11卷来自该已固定baseline，不在本review读取或重查。
- A207 isolated-runtime-state和新application-state的SHA与恢复后transition回执相等。
- 每个已登记listener精确PID、port和cwd一致；8080与5173代理health的service/status/devBuildFingerprint均对恢复后新fingerprint；另核后端actuator与前端HTTP200。
- 启动前和父终态后均执行runtime及source verify。

本review未执行以上命令，不能据代码声称新PID/指纹或8/11现场已经成立。runtime-after-safe必须来自旧恢复完成后的新进程，不能指向旧进程记录；root已约定的实际运行身份核对仍是启动前置。

## 终态验收仍由root一次完整审查

wrapper:69–83保全父latest私有副本，要求新runId（不同于启动前latest）、精确resultTier/selection，绑定latest SHA/bytes、wrapper/plan SHA、parent PID/终态、日志SHA与来源未变。R11 child诊断必须是diagnosticOnly/pending-closure；secretReport不完整时两stream为空，redacted-tail仅在完整secret报告时接受，原诊断保留P私有。

这些回执不是父十项闭合自动验收。尤其runner-completion.ok只由exitCode==0产生；root后续一次完整审查仍需：

- 实际formal父/intent/terminal/diagnostic的新run与时间对应，精确唯一A58 entry、expectedTotal=total=1及该entry真实状态；不能拿恢复过的旧canonical A58 JSON冒领。
- formal strictClean=true、来源完整保持、父十项闭合，另核suiteLock准备/提交释放及canonical lock实际消失、无父子owned进程遗留；processMetadataComplete=false不能略过。
- 唯一新A58 child result/阶段response/关键安全图片及业务、普通用户/creator/session/audit精确清理范围，失败留置必须如实记录。
- 前后runtime安全回执的同一恢复后新进程与原8/11身份保持；private值不进入公开报告。

若父未发布新latest或任一归属断言失败，wrapper保留terminal/私有错误并标requiresObservation，不自动重跑或把旧latest升级为本轮通过。正式父和child结果尚未产生，本报告仅批准准备代码在既定前置满足后用于这一次selected运行。
