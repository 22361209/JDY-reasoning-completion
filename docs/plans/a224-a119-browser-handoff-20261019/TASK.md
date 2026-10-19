# A119 浏览器请求交接与清理契约

当前唯一活动包。沿用用户无人值守、登录密码由Codex操作、取消次数/范围停等的授权；本包先做无凭据的隔离浏览器合同，不运行真实业务。

时间与Goal tokens不设上限，累计子代理不设上限，同时最多3个子代理；预计1提交，无硬提交上限，full额度0。原工作树、全部历史失败、14/17/9资源和未知状态保持。新资源仅一个本机loopback假页面服务、最多一个native浏览器/context；不得访问真实后端、凭据、数据库或Redis。

先用固定Chromium/Playwright与未改late helper重现held GET后整页reload。根据真实浏览器事件证据处理请求交接，保留15秒、原Request终态、精确自有旧单和目标空列表标准；补可信固定阶段/布尔诊断。另核固定后端两次ADMIN grant upsert与工具version预期，修正明确契约缺陷并保持全归属/CAS。没有证据时不更改产品、不把missing事件计成功。

每阶段只运行一次新定向合同；因新修改或失败只复验受影响合同。review、验收和本地commit独立。停止于具体不可自主执行步骤并先推进其他独立工作；不得伪造最终完成。原A119仍失败，A224为5/14，A153/A225等待。

第一次固定浏览器实验已复现：1.57秒内reload/session/fulfill完成，但原Request无终态事件，15秒失败。进入第二个独立阶段：暂存移到自有frontend代理，原浏览器GET真实continue，仍要求真实原Request结束；最多同时2个纯synthetic loopback服务（上游及代理），浏览器/context仍各1，真实业务/凭据/DB仍0。新探测独立claim，旧探测/回执不得改写或复用。

第二次synthetic也未通过：代理在95ms内观察自然断开并释放，但原Playwright Request仍无终态，15秒超时。保留两次失败及原冻结；第三阶段仅检查固定浏览器事件路径，可增加不读headers/body/凭据的CDP Network有限事件诊断，以独立新claim执行。没有原请求真实终态的证据仍不能通过，不能用proxy关闭替代。
