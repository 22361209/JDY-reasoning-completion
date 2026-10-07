# A220-R20 五源独立静态审查

结论：0 个阻断，接受本次五源限定实现。**A220_R20_SOURCE_ACCEPTED**。这是源码静态接受，不是两个直接合同、岗位 selected 或 A220 最终验收通过。

审查方式仅为公开文件阅读、补丁逐段语义核对、内存反向重建旧字节和内容 SHA256 比较；未使用 Git、未运行被审代码/门禁/浏览器/DB/API/进程探测，未读取 private，未修改仓库或 verification。

## 精确来源

根提供的 `/tmp/a220-r20-five-source.diff` SHA256 为 `af9f54f3c1e952f082458c11311b3b542f9a41093d87b1b7564556f45f77e64b`。将补丁逐段从当前五文件在内存反向还原，五个旧 SHA 均精确等于先前设计审查与 R18 selected-02 frozen-plan 的原来源；每段新字节和上下文亦与当前文件相符。没有执行实现脚本。

| 路径 | 当前 SHA256 | 还原旧 SHA256 |
| --- | --- | --- |
| scripts/a220-document-role-regression.mjs | 041ed0e5611dca046ea23653cee8b19c2e6689a11466c79954ae402af1672c36 | e4115ee4b419bf8e44cdd7d0ea8f0008a955098dfd3eb3915bc698a54828243b |
| scripts/helpers/regression-preflight.mjs | 916441a269fa6d132cb6e5b1fbbed8bd1ac3825550e61451985c26e3b8c5b026 | 5646d4641a6af881e9a56247703f1566e6cabc4ed7c550d54f49b7e339a5c488 |
| scripts/helpers/regression-child-process-guard.mjs | 31e149ef85bd32f1a93245509b8c66055e201ae29e5bd56ee9c0e46b83e7d364 | f7ed04ec1a499e89b32d8cd1bd6619a138807ecf0623e2ba4cc5ac9d8a147c27 |
| scripts/regression-admin-credential-contract.mjs | 33651096ef2755840ef76772beb5f99ceb79a9a623f80a5d8ebc0009690443be | 6ff9d9ee092b5e3a35084172526ce5686f19466d55447da64e51ad3442c63698 |
| scripts/regression-child-process-guard-contract.mjs | 07612d5f3ea025fd88d696014eedcfa3203d007a8e5071b18e645aad763ac4a0 | 80e9b4b677192703b20651936c6ffc415aced0b016cde1fe4e8f84e5f39781b9 |

设计报告 `/tmp/a220-r20-background-design-review.md` 为 `a4ad09a4f3a4278ead6196f149882e0d2dd88ad98eac0fe823e9b1d742c1ba2b`。当前 docs12 与 R20 plan 均为 `3a0d41351876e3f03badf326bef5a4cd7624d83499aeafcda23c3cd935ebd3b1`，已经采用“两个原 direct 各一次，再标准 selected 仅 A220 一次”的准确方式。

与 `verification/a220-r18/selected-02/frozen-plan.json` 的 1050 个来源逐项内容比较，仅 docs12 与上述五源变化；其余 1044 个 pin 相等。这里是该既定来源集合的比较，不宣称全仓库无任何其他文档变化。生产源码、frontend、auth、runner 和 manifest 在该集合中保持；`frontend/src/app/App.vue` 为 `20623050d59c76b7261486f54e3b7d97d292a0ca4a06b0d19771ec61efbcf0b6`，manifest 为 `a3a9367fec560d838551e2bf69d214f3a4062f24afabe76d33a10d4c06bd703e`。

## 实际实现与安全边界

1. A220 主脚本唯一 launch（当前约 850 行）为 `{ headless: true, channel: 'chromium' }`。preflight 约 854—875 行只给精确 A220 路径新增这两个字面量属性的组合，接受属性顺序互换；computed/spread/重复属性/非字面量/channel 变体/额外属性均拒绝。原 `{ headless: false }` 不再准入。普通 headless:true 与原 A140 单项 disable-gpu 静态规则未变。
2. 运行守卫约 211/1004/1135—1204 行仍在 import 时冻结精确 bootstrap+entry。只有该证明成立才解析 regular Chromium 的包 registry revision 和平台 canonical binary。realpath、文件类型/owner/权限/硬链接/元数据与内容摘要身份核对保持；非 A220 不解析或开放 regular binary。
3. regular 分支采用完整默认 headless argv，严格顺序/长度匹配并保留四项 `--headless`、`--hide-scrollbars`、`--mute-audio`、固定 blink-settings。该分支在 shell 的 disable-gpu 兼容处理之前返回，因此 regular+extra GPU、缺任一 headless flag、headed argv、额外开关/URL或改尾部均拒绝。原 headless-shell 的完整参数和原尾部 disable-gpu 兼容逻辑保持。profile 临时目录/名称/owner/私有权限/非符号链接/realpath、workspace cwd、detached/五 stdio、环境净化和 owned process group 路径未放宽。
4. admin 合同保留原全部 15 个 headed 反例，另补精确 full-headless 正例/属性逆序正例，以及错误 entry、channel、重复/计算/模板属性、额外 args/env/executable/profile 等反例。child guard 合同仍抽取唯一真实守卫函数在 VM 中执行，预期 argv 是独立固定协议；原 headed 协议保留为负例。四个平台组合 regular-full-headless、原 shell/原 GPU 正例均在；新增四个逐项缺 flag 拒绝；regular extra GPU/重复 flag、regular-headed、shell-headed 和原 entry/env/revision/alias/profile/argv/文件漂移反例保留。此判断来自源码，不是声称合同已运行通过。
5. 三处导航仅将 hover 改为普通 click：系统设置、openDocument、outputUi；均等待实际 module-panel visible，两处 query 还显式等 visible 后普通 click。系统设置 entry.click 本身仍执行 Playwright 原可见/可操作检查。与 App.vue 的 click→selectModule→显示 panel 的既有用户路径相符；未 force、注入组件状态、调用产品内部函数、添加重试/固定 sleep 或提高原 20 秒超时。原后续 tab/单据/权限等待、CSV/PDF 响应与下载/弹窗断言、28 组合检查、失败取证、drain/fence/完整 own cleanup/原数据保护未变化。

菜单原有抑制时间逻辑没有被绕过；本次静态审查不能证明真实菜单一定成功。完整 Chromium 新 headless 的实际 PDF/blob popup 和后台不抢前台窗口，也须由本次真实运行证明；VM 并未代替它们。原失败只能保持“入口不可见超时”的事实，不能据此推定用户鼠标或权限产品错误。

## 实测前置及来源适用性

两个 direct 脚本在当前 manifest 中出现次数均为 0；A220 是 full[171]。因此不能执行“标准 selected 三项”或扩 manifest。准确计划是 root 将两份原直接合同各运行一次并保全来源/原终态；二者通过并形成新的干净 HEAD、具体 plan/readiness/运行包装器后，仅执行标准 selected A220 一次。此报告没有批准重试、第五 full 或主第12提交。

已有171入口的各自原来源/结果及限制继续原样承接：共享 guard 的变化需要披露，但非 A220 的静态准入与 shell 运行分支均保持原行为，未形成机械重跑171的理由。本次 direct 证明改变的精确守卫分支，最后一次 A220 selected 承担完整28组合、46当轮图/DOM、8列表CSV+8整单CSV+8真实PDF响应/blob popup、全部定义自有清理/原数据保护及父十项收尾。真实父子绑定、文件/图像和清理结果仍待独立验收；当前没有新的岗位 PASS。

原四 full 和 R18 失败保留；主11/11、full4/4、18包12/18不变。R20 full0；完成 A220 后遵循用户 Goal 暂停指令，不据此激活后续包。
