# A220 必要区域与集成门禁计划（只读）

结论：当前 manifest 的 smoke+security+sales+purchase+inventory+production 去重 **90**，加 A95/A104、A38/A39、A119 两项为 **96**；录单 lookup 已实际受影响，纳入 A140 后 **97**。最终 full 为 **172**。旧 89/95/96 是新增 A220 入口前的基数。97 项含 96 条旧入口及 1 条新角色入口；本次没有执行任何门禁，也没有写仓库。

来源：docs/12-当前批次验收清单.md:82–90、150–154；config/regression-manifest.json；HEAD 1f39d8c70654c3345351eb0b413348be52d28d7b 上的当前实际 diff。机器可读逐脚本表见 /tmp/a220-area-acceptance-plan.json（全部172条，97必要+75仅最终full）。manifest SHA256：a3a9367fec560d838551e2bf69d214f3a4062f24afabe76d33a10d4c06bd703e。root仍需按最终角色脚本/文档状态冻结实际执行输入。

## 执行顺序与一次性差集

| 阶段 | tier | 去重条数 |
|---|---|---:|
| 01-a220-role | area:security | 1 |
| 02-smoke | smoke | 13 |
| 03-security-difference | area:security | 29 |
| 04-sales-difference | area:sales | 11 |
| 05-purchase-difference | area:purchase | 9 |
| 06-inventory-difference | area:inventory | 13 |
| 07-production-difference | area:production | 14 |
| 08-lifecycle-direct | area:lifecycle | 2 |
| 09-output-direct | area:print | 2 |
| 10-tenant-lookup-direct | area:system | 3 |

JSON 给出每阶段精确 scripts 和 argv；仅作为计划，不曾调用 runner。先完成新 A220 四域×7岗位的真实证据与独立review，再按上述差集串行执行。role 若已通过且源码适用，不在后续security重复。A95/A104覆盖实际生命周期/锁修改，A38/A39覆盖整单输出R，A119两项覆盖会话/tenant，A140覆盖员工/资金账户lookup和finance.settle兼容。

另有一项不占97/172数字的直接义务：本diff已修改 scripts/a124-lifecycle-contract-scan.mjs，它没有登记在manifest且属于既有独立静态扫描；应由root单独运行一次或绑定其已有当前冻结PASS，不能因不在区域清单而遗漏。这里不新增长期机制或改manifest。

## 承接范围

**A219整条旧脚本PASS抵扣A220必要区域：0条。** App、DataListPage、StandardDocument/DocumentForm/useDocumentModule、模块controller、来源投影、通用生命周期/锁/输出、V131及权限目录同时变化。旧脚本源码未变不等于其产品输入未变；原28条PASS和原full35条PASS只保留其历史业务结论。旧A167/A147/A151等迁移脚本还会进入当前迁移头，不能以旧PASS替代V131后的真实域合同。97条每条理由与历史来源均列入JSON。

本包已通过的直接证据继续按其真实范围承接，不机械重跑：后端131、报表读24、迁移6、实际注册1实例/180路由、独立表单138、来源16、材料报废wrapper27、共享单据224、壳层133+3=136、HTTP5+14=19、最新build06及owned-fixture145。HTTP与壳层两个并集均保留首轮FAIL，不能称原整套重跑全绿；仅有输入变化/新失败/未决证据才补对应范围。HTTP是完整MockMvc，不替代真实TCP/浏览器；离线Vue不替代DOM。原证明不足的真实岗位与区域仍必须新执行。

本次窄核 A56 当前diff已按新协议适配：deniedPermissions同时包含sales.order.read/audit，精确403期望先拒read；DRAFT不变、有权audit、共享角色原断言未改。列入本轮security必跑，静态核对不计PASS。没有仅凭其他旧脚本出现.audit字符串就判失败；如A55旧有效audit经V131映射后读菜单可能仍符合原预期，应以真实运行确认。

## 历史与最终边界

- A219原full run 571b08b32eb64b00a91afee52070b361：35 PASS / A43 FAIL / 135未执行，1/1已用，原记录不变。A219-R3的A43/A44/A45/A49四项后续PASS也不改写原full；本轮对共享页面的新修改回归留给最终full，不额外扩大前置集合。
- A219原A100/A172/A186等历史失败以及R2/R3对应后来通过来源分开保留；generic兼容result可能恢复旧记录，必须用对应parent/run独立证据，不能从旧全局文件制造本轮PASS。
- A210/R17仍待其正式验收；旧5项RedReverse夹具失败/A219-OUT-01、lookup Tab/blur A219-OUT-02、A58继续原独立依赖/A223及最终覆盖归属。本轮任何单项PASS不自动关闭这些任务。
- A220-OUT-01（CSV整单UI下载）是已登记静态问题，真实复现与依赖处理另记；HTTP取得CSV文本不证明浏览器下载。

各阶段用标准runner默认失败即停并核父收束、锁、夹具与原资源；安全收尾后按授权区分当前diff与历史/范围外，不自动重跑整区。直接证据齐全、独立review与干净候选就绪后执行唯一完整172项full（本包0/1待root核），原97前置不抵扣该最终门禁。出现full失败不得自动再跑full。当前结论仅为可执行集合与承接边界，不是A220验收完成或13/18交付。

本审查只读取指定合同、manifest、当前diff和白名单历史结果元数据；未读取/归档认证值或raw日志，未运行测试/API/DB/Docker/浏览器，也未修改仓库。
