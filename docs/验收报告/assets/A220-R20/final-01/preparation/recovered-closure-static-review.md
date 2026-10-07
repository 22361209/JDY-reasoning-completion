# A220-R20 只读恢复与补充收尾候选静态审查

A220_R20_RECOVERED_CLOSURE_STATIC_ACCEPTED

结论：本次限定增量 0 阻断。可在 root 将本报告复制并加入补充 reviewPins、最后冻结 `closure-readiness-02.json` 的 accepted/ok 后，仅执行新 close02 一次。当前读取的是 false draft，不把它或尚未执行的 close02 写成实际 PASS；也不授权重新执行业务。

## 精确字节

| 输入/实际回执 | SHA-256 |
| --- | --- |
| `/tmp/a220-r20-readback-02.py` | `48e797bc3be108af49f8e89316b1c1bdbf278693b195c26e2edfa971473d55f7` |
| `/tmp/a220-r20-close-selected-02.py` | `743a58683b7a507fbb254cfa388ecddba2e59f67f951688df3dd30fdfe3c21ca` |
| `verification/a220-r20/closure-readiness-draft-02.json` | `5ea886b082fbd7f2330fba260ab5b5aee5d3d481f739318e53e3837191ae7073` |
| `selected-01/runner-completion-recovered-02.json` | `a9568bcec77f3df1abc3a2e95da5296d55ad6da51eff2a9e03a83018c82ad83e` |
| `selected-01/runtime-after-safe-recovered-02.json` | `bac6de0b08f866f06d15f503bb1e0e3ade28ef83453ba1058d8b180bb23679fc` |
| `selected-01/process.json` | `2c2c8a0c0cc45808a12418e4c48ebf5f0da20de4a58e6cafa23044344f703b3e` |
| `selected-01/process-identity.json` | `c517294f66c62b9f7e1bb017b7485fb90bdc4d443aeb2c01c7835b04e36eb8ef` |
| `selected-01/frozen-plan.json` | `be48e5a9928d00f53a5e84aa35631d570160369244f00fc8fdd95db701325801` |
| `selected-01/frozen-readiness.json` | `3f0da96856cdeb2bb0e2888a399e868caa2a3c7d23591182ef40bb091ff420c9` |
| `/tmp/a220-r20-actual-role-closure-review.md` | `9b4c4ee2267732500fbbc5beceea26755aaa95859947a58a8c58acf12729cb79` |

表中 `selected-01/*` 均在 `verification/a220-r20/` 下。原 close01 SHA 为 `a1bac1b29f691c24a18a64bab994cedb7b9bc7c6830248e78205471bce31f011`，原 run01 SHA 为 `65bfe941e8ebe80859ee557447d36cfd5165b3b7c0422098090d148df4fd8925`，本次未修改。

## 实际 readback 的范围与事实

已读脚本只执行原已冻结 launcher 在首个 `os.umask(0o077);` 前的定义部分。该前缀读 plan/readiness 并定义 verify/runtime，启动、目录创建、Popen、业务执行均在截断点后；当前 readback 没有 Popen、清理或业务重放。其后调用 verify→runtime→verify 是原只读源/HEAD/strictclean、Docker info/inspect/volume、监听身份与健康 GET 检查。它确实写新的证据文件，因此“只读恢复”准确指业务与运行资源不被更改，不是完全不落盘。

原 plan/ready SHA 先与 intent 绑定，原 launcher 字节与 readiness 绑定；执行 verify 核 1050 source pins、18 evidence pins、2 review pins、HEAD/strictclean，runtime 绑定原8容器/11卷、注册应用监听及指纹、原 runtime transition/appstate。随后 parent PID 必须不存在，canonical 必须不存在。私有 process/identity 严格限定公开字段；诊断只接受唯一同 run/同 script、status0、完整 secretReport、redacted-tail 且尾部逐字等于正式父的事件，再保存摘要。这里审的是代码和公开真实回执，没有读取任何私有内容。

实际 recovered completion 为 ok=true，run `0dfe0674eca745d3a8b398226fefd25d`、parentPid44817、exit0、1052.273053秒，与原 terminal 一致；原 launcher 失败保留且 originalLauncherCompletionMissing=true。正式父实际路径/结果 tier 和原计划错误 tier 在同一回执并列保留，没有替换原计划。

15:14:46.484995Z 的公开 runtime-after 回执为 ok=true：原8容器/11卷、监听身份/指纹保持，4健康HTTP200；transition SHA `35ab713e1fc1f44d92487599f79d4ac944837c9abd90951f406361c5e241afca`。本审查未自行再探测运行态或数据库，只接受冻结 readback 源与实际回执相互对应的证据。

## close02 相对原 close01 的增量

逐行 diff 核实只切换正确 actual tier/latest、recovered completion/runtime/private副本/diagnostics 的路径，增加补充 readiness 对新旧 close、readback、recovered completion、baseHead 的 SHA 绑定，以及单独 `executed-closure-assessment-02.py / closure-review-02.json` 产物。原 plan/readiness/intent、错误 latestPath 与 wrapper-failure-safe 均保留，并以 originalExpectedLatestPath 明确绑定原错值。

close02 第6–12行在任何正式结论前要求补充 accepted/ok 与精确 wrapper/recovery SHA；第19–31行要求同一实际 raw formal、run、terminal、时间、原 frozen inputs；第33–42行仍只接受该单一 role entry、原 full4累计、newStandardFull=false、同一真实 command，无重试或第五 full。

第43–63行保留原 parent PID/canonical、HEAD/strictclean/完整 source/evidence/review pins、十项父闭包、sealed nonpartial 调用证据与 runtime-before/after。第66–98行保留唯一 token/native path、父 footer 精确字段、entry时间内、22 pins、28矩阵、失败/未知写入/客户端/自有角色/完整 cleanup/controller、原态检查，以及46 PNG+DOM、8列表CSV+8整单CSV、8真实打印popup的来源/大小/哈希断言。PDF popup 只绑定真实响应事实，仍不声称保存了8份PDF文件；独立视觉审查 pending 保持。

任何 try 内绑定失败会保留 false summary；summary 初始 allPassed/parentSafe/safeToContinue=false，只有原父/子闭合与 selected成功共同成立才变 true。try 前失败直接退出，不能伪造 closure PASS。启动前锁定补充字节、用独立一次性文件保存，不覆盖原 close01 产物。本次只读检查时两个 close 的 executed/closure 文件及 `selected-01/parent-result.json` 均尚不存在，与“原close01未执行、新close02尚待”一致。

## 结论边界

此前单项命名误判由我承担，已有实际安全报告明确纠正；本次接受恢复后的收尾候选，不追改原审查或 launcher 失败。本报告也不是 close02 的实际执行回执。root 完成补充 review pin 冻结后仅执行一次新 close，随后需将其正式结果与本次实际安全报告绑定；失败仍保留，不重跑角色业务。

视觉/CSV/打印审查独立进行；本次不宣布 R20、R18 或主 A220 完成。主11/11、full4/4、原四full失败、12/18不变，无第五full/主12授权；后台不抢窗口、A220完成后整个Goal暂停保持。未运行任何测试、门禁、DB/API、浏览器、Git或运行态检查；未读取私有材料，未改repo/verification。
