# A220-R7 最终独立代码差异审查

结论：**未发现当前diff引入的可操作问题；本次最小代码改动及局部合同审查通过。** 此结论只覆盖下列实际源码和既有日志读取，不代表A153导航已通过、真实guard修后性能已验证或主A220已验收。

本次只读查看git diff HEAD、当前新test、OUT计划及root已生成日志；未运行门禁、应用、DB、Docker或浏览器，未改仓库。只写本审查记录。

## 实际范围与最小性

生产diff仅 `scripts/helpers/regression-execution-integrity.mjs`：3个私有常量、必要注释、stableFileBytes的2个调用替换，共8 insertions/2 deletions。private open仍固定O_RDONLY|O_NOFOLLOW；private close只在同次open返回的const descriptor的finally执行。原始函数、FD、任意flags或适配器都没有新增导出。

相对HEAD核对，guard、process-tree、A153入口、current-browser没有diff；定时1000ms、导航20s、进程归属与逐信号前复核因此未改变。所有完整baseline前后检查、Git/roster、lstat/fstat、UID/nlink、读前后dev/inode/size/mtime/ctime、完整字节SHA及expected对比均未删改。persist/read/create/consume capability代码未替换为新增raw函数。

guard静态依赖integrity，后安装FS boundary，再导入manifest的已核加载顺序支持原始primitive的私有捕获。公开fs wrapper仍独立安装并同步CJS/ESM；这次改动固定的是受信任函数引用，不是文件内容或验证结果，未引入完整性缓存或公共绕过入口。

## 局部证据准确性

读取 `/tmp/a220-r7-readonly-after-02.tap`：Node汇总9/9 PASS、fail0、skip0、todo0；实际为8个子测试加父组。新test验证完整before/after每个tracked文件都实际打开、原始只读flags、没有重复进入mutation-boundary realpath、内容漂移/软链/硬链/同字节inode替换拒绝、打开FD正确回收、预先打开sentinelFD身份保持、公开wrapper及路径写保护保持、persist/capability仍受原边界、namespace不泄露raw能力。

测试使用原生产FS boundary源码在真实fs上安装，观察器只用于记录原生open/close与realpath计数。它没有伪造目录/FD解析使保护测试变绿。此为FS组件合同；不能把它称为完整child guard或标准A153执行。

读取 `/tmp/a220-r7-existing-integrity-contract.log`：ok=true，含24个Git配置scope拒绝、4个scope drift拒绝，原内容/硬链/roster、未tracked执行源、persisted ownership及私有capability合同通过。审查者没有重复执行这些门禁。

## 原FAIL与OUT处置

原严格合同 `/tmp/a220-r7-readonly-original-contract.mjs` 仍含公开protectedFD close必须拒绝的原断言；before和after-01两份FAIL仍在。before有两个子项失败（性能与旧descriptor缺口），after-01仅保留旧descriptor缺口失败。不能把Node父组计数误当作额外独立故障。

新版R7测试准确改为“private校验不误关外部FD、公开wrapper及路径保护不扩大”，且源码注释明确OUT-01未修复；没有用平台skip、TODO或expected-allow将旧缺口标记安全成功。`docs/plans/a220-r9-protected-descriptor-boundary.md`保持planned，明确来源A220-R7-OUT-01、原失败前后相同、独立调查修复、主A220最终验收前必须处理。责任划分与当前diff一致。

## 本次审查来源SHA256

- integrity：`2a3fd0925c73f3adecca9beccd7e791ad237b6bda7b3dbcf7fab9b5763c1d791`
- 新test：`713e5c84dcedf7f90dcc94afc07f1aec8665f871aa0af64458eba18ac77ae174`
- 未改guard：`9778b8f404a7eaa890460c433ce214060bcd9eb011b7deeced4d35e4a20c953e`
- 原严格合同：`e3bf4ad843f6062d4d175b2ec0122a31557cad51b09d3e2f8708098cd6e43aa1`
- before FAIL：`831ed7ae21fdcc1318ef126ac8bd7cb9694295f38a532b55f5ce8716333dc15a`
- after-01 FAIL：`879e9060cd5ddea0855581e904399e45530585338a4290fdb76b969a1e7d746d`
- after-02 PASS：`5f2cefcc326637e49b397c10082ea5e6f76b812d46b4fa59f1bf961490b68698`
- 既有integrity合同日志：`293edac05a3903eaa575f37494fd96880f88efe6fff1948f88b9a959fe89404e`

代码review无待关闭发现。真实guard修后计时及标准A153 fault→formal仍待root执行与实际结果闭包，本报告不预记PASS；R9旧descriptor缺口仍待独立处理。
