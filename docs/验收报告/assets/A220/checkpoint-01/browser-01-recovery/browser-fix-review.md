# A220 首轮新岗位脚本窄补丁独立静态审查

当前结论：**原P2已按明确授权窄改，静态闭合**；三项补丁范围可接受。以下保留首审发现与初始补丁SHA，末尾记录本次修正。补丁未应用，未执行测试/浏览器/API/DB/服务。release脚本保持冻结。

输入：`/tmp/a220-browser-script-fix.patch`，SHA256 `751074c4e37f11d8dbf1c3b54eae90be47344e28de16adbc2cab10f0896fc322`。当前仓库脚本SHA仍为 `198af1d6de4fc79206c1634e2e619d3dd53da538899765628607fb031fe158de`。

## 首审P2（现已静态关闭）：最后阶段的新增诊断仍可能永不落盘

补丁给 `rememberFailure` 新增累积 `privateFailures`，但只有既有 `persist()` 调用写该数组。原脚本 `scripts/a220-document-role-regression.mjs:805–810` 的孤立 actor cleanup、最终 protected/publicLog/sourcePins 检查都位于 `cleanup-complete` 之后；若最终检查在 `assertProtected('final')` 内持久化之前抛错，或者在该持久化之后的 publicLog/sourcePins 校验抛错，catch仅 `rememberFailure(error)`，随即生成公开 result，再无 `persist()`。

具体后果：首个UI错误会继续作为首错保留，而最终保护失败/迟到清理次错只留在内存，私有journal仍缺这条错误；未完全满足本次“保留每阶段诊断”的直接修复目标。

最小建议：在最终保护catch之后、生成result之前增加一次独立私有final-diagnostics落盘；其自身IO失败保持recoveryFailed/整体失败、不递归重试，不覆盖privateFailure，不把完整privateFailures公开打印。此次真正SQL清理异常位于cleanupFixture内，补丁会经cleanup-complete保存到数组，该路径已修；上述是明确剩余遗漏。

## 静态通过范围

1. **实际菜单入口**：补丁在原`:505–509` 增加真实 `list-more-actions.hover()`，随后仍由Playwright普通click触发真实 `list-export`，等待真实download并读文件。`DataListPage.vue:114–118` 和 `base.css:1858–1874` 明确菜单默认隐藏、容器hover/focus-within展开。没有force click、DOM/CSS修改、伪造下载；表单CSV的OUT-01原失败条件不变。运行时是否成功仍待后续真实门禁，不把静态审查当通过。
2. **仅当前批次内部引用豁免**：补丁在原`:738–754` 只对 `fk.schema===fixture.account.schemaName && fk.table===table` 添加 `AND id NOT IN(currentBatchIds)`。当前批次来自原expected前40条，每个UUID校验、事务内全行JSONB CAS、目标表ACCESS EXCLUSIVE锁、行数核验保持；其它表、其它schema或批外ID仍拒绝。没有忽略整张任务表、扩大DELETE、禁用FK、新增CASCADE或修改业务源行。
3. **首次错误保留及通常清理诊断**：`privateFailure ||= detail`仍保留首错；SQL helper原始stderr在被通用错误替换前进入累积数组，cleanupFixture新增 `cleanup/<stage>` 标签并保留原cleanup错误字段；数组随现有safe()在0700目录、0600/wx文件里序列化，未进入公开result。此项只有上列最终落盘缺口需要补齐。

范围：仅本次新验收脚本的三项修复，无产品/API/授权边界变更；不要求新增业务能力或替产品补CSV下载。原首轮FAIL及后续恢复失败证据必须保留。完成上述P2窄改后可做静态关闭复核，当前不应用/运行。

## 授权修正与静态关闭复核

最新补丁 SHA256：`e15c0a437e75307c9adefd073e8883b801610b190dbac3456aa02f61c3a943f2`。仅在原脚本`:808–813`的最终保护/publicLog/sourcePins检查catch之后、result.ok等结果字段计算之前新增：

```js
try { await persist('final-diagnostics'); }
catch (error) { rememberFailure(error, 'persist/final-diagnostics'); failure ||= error; }
```

前面累积的SQL原错、cleanup阶段错误和最终保护错误此时统一写入私有journal。persist自身仍由原函数置recoveryFailed并throw；新增catch继续记录错误，`failure ||= error`保留首个failure且确保后续result.ok为false。没有递归persist，没有公开privateFailures。若该最终IO本身失败，不承诺已成功写下该条IO错误；原private日志保留，公开结果显示失败/recoveryFailed，满足失败闭合。此次是按首审发现进行的作者窄改与静态自查，不冒称新增运行证据。

仓库原脚本SHA仍为 `198af1d6de4fc79206c1634e2e619d3dd53da538899765628607fb031fe158de`；补丁未应用。原菜单、自引用守卫与其它既有拒绝/完整CAS/真实下载路径没有新增变化。

## release与精确7 targets只读接线核对

- release脚本仍为SHA `23f352ab6124cc64e4e028d8cd9fa4de37474b4ad402964b538b1e3213a0fd6f`，未修改。最终checker实际SHA `bca922d70777b8e5ad4cfc6ff48f36d7d117f0cf37b60059e1f7f6bb2bd1ee14`。
- checker `loadFinalAuthorization:131–143` 调用严格quarantineProof并将其附到返回proof；`quarantineProof:37–52`固定绑定原business授权及原失败证据，仅接受owned admin sessionGeneration 2→3，其余投影保持。
- `originalContext:68–74`先要求原6 targets等于原business auth，再仅加入已绑定proof中的同一admin generation3，要求精确7。没有任何generation通配或任意增补入口。
- release `:46–57`使用该load返回的proof，调用originalContext，再把`context.targets`原样交给acquireRegressionSuiteRecoveryClaim；自身没有写死6或自行推导代际。后续currentClaim/proveFinalClosure仍校验同一context targets。
- 因此现有release与新checker的7-target接口静态兼容，**无需修改release**。这仅是源码接线结论，不表示final清理或release已执行通过。
