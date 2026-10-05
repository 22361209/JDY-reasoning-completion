# A220 print browser 窄修独立审查

**结论：未发现 P1/P2，可冻结为未验收检查点。** 不代表打印问题已经真实通过，不改变第二轮FAIL、CSV依赖或A220剩余97/full验收义务。

审查对象：`scripts/a220-document-role-regression.mjs` SHA256 `0a352827122fa105bedee63fa294d2d1729fcdd727786978caec8a6c34b80174`。仅使用当前 `git diff -- scripts/a220-document-role-regression.mjs` 读取相对已暂存版本的未暂存差分（根任务标明基线afd4），并读直接相关上下文。未执行测试、DB、API、浏览器或服务，未改仓库；仅写本/tmp报告。

- 第801–802行把默认headless shell切换为headed Chromium，其余browserSetup、真实角色、fixture和矩阵逻辑没有变化。该选择用于下一次实际PDF viewer验收；静态审查不预认headed模式足以令打印通过。
- 第508–533行输出业务断言未在本diff改动：列表/表单真实下载与A220-OUT-01保留，打印仍等待实际print.pdf响应，断言HTTP200、response.finished、原body `%PDF-` 魔数、真实context新page和blob URL，之后才记录actual-print-popup并关闭。没有伪造PDF/Blob或跳过popup等待。
- 第806–818行先 `rememberFailure(error); failure=error` 保存主失败，再枚举当前context最后最多3页。每页记录URL和closed；screenshot显式timeout3000，成功才记录PNG路径/字节SHA，截图异常仅写captureError，继续下一页，不把截图成功改写为业务成功。该timeout限各次Playwright截图调用，不宣称整个finally或所有文件IO只有9秒全局期限。
- 诊断位于第823行browser.close之前，没有fill/click/API等业务动作。随后原drain→browser.close→再次drain→fixture清理顺序保持；诊断不修改unknown/recovery状态或放宽清理门槛。
- 第836、839–843行仍要求无主failure、无已记录业务failures、businessComplete和全部cleanup通过，失败仍exitCode=1。failurePages的URL/captureError最终通过既有safe(result)序列化后进入wx/0600的run专属result；stdout保持安全摘要。新增PNG限当前唯一run artifact目录，与原截图证据同一范围。

根任务提供的运行事实：原恢复已闭合，第二轮parent仍为1 FAIL/0跳过，child unknown=false/cleanup全部true、父8项收尾通过、canonical锁不存在。本次未重新执行或独立认证这些运行事实，仅以其作为该窄修背景。检查点可保存；CSV实证依赖须独立激活处理，之后仍按任务合同完成A220真实验收。
