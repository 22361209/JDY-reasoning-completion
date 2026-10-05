# A220-R3 browser01 库存RD失败归因

结论：**这是既有岗位脚本的RD正向夹具前提错误，后端409符合当前历史库存保护规则；不是R3勾选循环修正引入。** R3已实际跨过销售→采购→库存三次RA设置；本轮整体仍FAIL/18组，子清理失败、锁保留，不能以局部功能通过替代完整收尾。本报告不审恢复或改业务规则。

只读来源：`verification/a220/roles/36b77dadd1008cdb/result.json`、它精确指向的0554-final-diagnostics.json（SHA匹配）、当前岗位脚本、BillLifecycleService和指定历史版本。未运行浏览器、API/DB、恢复或测试，未修改仓库；唯一写入为本报告。未复制凭据或角色原行。

## 实际失败

父131ac27b3bb34e929bbbfe1d67d74ddc、子36b77dadd1008cdb。子结果ok=false、phase=domain-inventory，`POST /api/document-lifecycle/otherStockIn/QTRK000004/void`实际409，脚本期待200。私有browser RECEIPT的message/reason均为“已有下游影响，禁止作废：已动库存”。

完整matrix18/28：销售7、采购7、库存R/RC/RA/RV共4；66条已记断言、31张截图。当前expected中QTRK000004为DRAFT/version3，但以该单ID关联的库存流水有2条，qty_delta分别+1/-1，净值为0。不是未知请求或未解析响应：unknownWrite=false、recoveryFailed=false、clientsClosed=true。所有记录源码SHA与当前文件一致；sourcePinsUnchanged字段未形成，不能把它写成原结果自带true。

## 现有规则与夹具链

- 岗位脚本 `exerciseDomain:638–642`分别创建拒权用draft/audited；第662行只在RC/ADMIN重新创建working。第670行RC/RA/RV/RD共享working，所以库存RC保存、RA审核、RV反审后，RD拿到的仍是已发生过库存过账的单据。
- `positiveUI:615–622`完成原工作单审核/反审；第623–632行RD的void分支用默认200执行后再确认VOID。它只检查当前状态为DRAFT，并没有保证“从未过账”这一后端作废前提。
- `BillLifecycleService:991–1011`的downstreamImpact对一般单据先调用hasInventoryTxn；第1099–1100行查询任意匹配该billNo/source_bill_id的库存流水，判断是否存在历史记录，不按净数量计算。第529–533行对非空downstream明确记录失败并抛409。DRAFT/净零不能消除历史流水。
- 第998–1008行退料/报废有各自特例，但本轮otherStockIn不进入特例；后续materialIssue同样走一般历史库存检查，不能把退料的“只检查未冲销正向过账”规则挪给它。
- 整个positiveUI、exerciseDomain函数与fd985f82逐字相同；BillLifecycleService整文件也与fd985f82相同。R1下载、R2负零、R3勾选循环均未引入本轮不合法的RD夹具前提。

## R3实际跨域证据

本轮同一自有RA角色有三组真实browser INTENT/RECEIPT，均HTTP200，提交与响应该角色权限精确为：

1. sales.order.read + sales.order.audit。
2. purchase.order.read + purchase.order.audit。
3. inventory.other_stock_in.read + inventory.other_stock_in.audit。

三次均有matrix-salesOrder-RA、matrix-purchaseOrder-RA、matrix-otherStockIn-RA截图，且脚本只有通过勾选数2、C/V/D未选、精确body与exactRole后才截图。销售/采购完整组及库存RA/RV随后继续完成，说明动态定位器旧失败点确已跨过。生产matrix尚未到达，不外推为四域全部通过。

## 最小未来夹具修正

对库存/生产领料的RD正向作废，使用独立、从未审核或过账的自有DRAFT，由现有fixture.admin经原makeDraft→confirmDocumentWrite/adopt创建并登记。RD角色仍仅R+D，不能给RD补CREATE权限，也不能直接SQL构造或删除历史流水。原RC→RA→RV工作单、正反库存流水、来源数量和所有断言保留，由原精确清理收束。

不建议直接拿公共denial-draft作废：后续EMPTY/ADMIN仍使用它做有效状态的拒权/读取覆盖，提前变VOID会改变那些夹具前提。若采用统一的RD独立草稿策略，应明确只改变正向目标选择，不动原拒权draft/audited、其他角色链或权限断言。

必要核对仅围绕该夹具：RD动作前实际状态DRAFT、该新ID历史库存流水0且数量/来源有效；真实RD仍经原密码/原因UI、HTTP200和VOID断言；库存余额、新增流水0、source数量不变及角色精确权限全部原样校验。保留本轮历史单409证据，不改后端限制、不把409放宽成正向成功、不跳过RD或清理。

## 清理边界

子cleanup.errors为release-locks、fixture-preserved，cleanup.ok=false；loggedOut/drained=true，但businessRemoved/identitiesClosed/schemaRemoved未成立，ownedRolesRemoved=false。root提供当前canonical锁保留，正在准备精确恢复；本报告未执行或验收恢复，不根据unknownWrite=false推导已恢复。后续必须先完成实际安全收尾，原run仍保留FAIL/18组，再按独立范围修正夹具。
