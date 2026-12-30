import { computed, ref } from "vue"
import { STATUS_REGISTRY } from "../../shared/standards/status/statusRegistry.ts"

export const TAG_LABELS = {
  feature: STATUS_REGISTRY["release.FEATURE"].label,
  improve: STATUS_REGISTRY["release.IMPROVE"].label,
  fix: STATUS_REGISTRY["release.FIX"].label
} as const
export type ReleaseTag = keyof typeof TAG_LABELS
export type ReleaseNote = {
  version: string
  date: string
  title: string
  summary?: string
  items: readonly { tag: ReleaseTag; module: string; text: string }[]
}

// 新版本排在最前。同一天多次发布时，末尾序号越大越新。
export const RELEASE_NOTES: readonly ReleaseNote[] = [
  {
    version: "2026.12.30-13",
    date: "2026-12-30",
    title: "单据提示不再挤动明细",
    items: [
      { tag: "improve", module: "单据", text: "锁定、重试和库存提示不再挤动分录表。销售订单的执行明细和价差放在分录表下方，查看时更稳定。" },
      { tag: "fix", module: "按钮", text: "修复「速览 / 连审」等按钮文字底部被切边的问题。" },
      { tag: "fix", module: "列表", text: "空列表按原条件刷新时保留空白提示，不再闪过空白网格。" },
      { tag: "improve", module: "操作提示", text: "平板或收起协同栏时，右侧提示会避开操作按钮。" }
    ]
  },
  {
    version: "2026.12.30-12",
    date: "2026-12-30",
    title: "统一权限提示和按钮状态",
    items: [
      { tag: "improve", module: "岗位权限", text: "没有操作权限时，按钮会提示需要哪项权限。管理员调整岗位后，页面会在同步权限时立即更新，减少填完表单才发现不能保存的情况。" },
      { tag: "feature", module: "出货货照", text: "只负责拍照的员工也可以在电脑上打开出货货照，选择货照任务并上传照片。" }
    ]
  },
  {
    version: "2026.12.30-11",
    date: "2026-12-30",
    title: "打印和导出的文件更好找了",
    items: [
      { tag: "improve", module: "单据、列表、报表与工作台", text: "打印和导出统一走同一条通道。文件名自动带上中文名称和日期，单据带单号，列表和报表带时间，减少重名覆盖。订单附件保留原名。" },
      { tag: "improve", module: "下载提示", text: "下载开始时，右上角会提示文件名。遇到权限不足、登录失效或网络异常，也能在这里看到原因。" }
    ]
  },
  {
    version: "2026.12.30-10",
    date: "2026-12-30",
    title: "列表状态和单据印章统一颜色与叫法",
    items: [
      { tag: "improve", module: "单据与资料", text: "单据保存后显示草稿，在审核队列里显示待审核。资料启停统一显示已启用、已停用。" },
      { tag: "fix", module: "焊接工艺与单据", text: "焊接工艺的草稿、现行版和已作废分别用琥珀色、绿色和红色。单据冻结、关闭和反审核后，列表与详情的颜色一致。" }
    ]
  },
  {
    version: "2026.12.30-9",
    date: "2026-12-30",
    title: "表格数字更好对照，日期时间统一显示",
    items: [
      { tag: "improve", module: "全站表格", text: "数量、单价和金额都靠右排，数字一样宽，上下对照明细和合计更方便。" },
      { tag: "improve", module: "日期时间", text: "日期统一用横杠分隔，时间按账套时区用 24 小时制显示，例如 2026-12-30 08:30:00。" },
      { tag: "improve", module: "查询和列表", text: "表格加载时会先显示浅色占位条。没有结果时会提示下一步怎么查，多个搜索条件也能一键清空。" }
    ]
  },
  {
    version: "2026.12.30-8",
    date: "2026-12-30",
    title: "全站弹窗和抽屉统一操作，误点也能保住草稿",
    items: [
      { tag: "improve", module: "弹窗和抽屉", text: "按 Esc 就能退出最上层弹窗。表单有未保存的修改时，点到遮罩或按 Esc 会先询问，选继续编辑就能接着填。" },
      { tag: "fix", module: "操作提示", text: "确认操作和填写原因都在系统里完成，不再弹出浏览器提示框。常用页面的报错和成功提示浮在上方，不会把表格和按钮往下挤。" }
    ]
  },
  {
    version: "2026.12.30-7",
    date: "2026-12-30",
    title: "填单时按中文或编码选资料，减少手填出错",
    items: [
      { tag: "improve", module: "全站表单", text: "统一了输入框和选单。仓库、供应商、物料、分类、单位和来源单等 20 多处改成从候选里选。输入中文或编码就能查找，没选就离开会恢复原值。BOM 分类直接从下拉框选。" },
      { tag: "fix", module: "填单提示", text: "填错的地方有红框，必填项有红星，只读内容用灰底显示。填写优先级、套数和交期时，滚动鼠标不会改掉数字。" }
    ]
  },
  {
    version: "2026.12.30-6",
    date: "2026-12-30",
    title: "输词回车套小方框，越搜越准",
    items: [
      { tag: "improve", module: "全站搜索", text: "单据和资料列表、目录、报表、选单选料弹窗和工作台都能逐个加条件。输一个词按回车或点查询，就套上一个小方框，再输一个继续缩小范围。英文不分大小写，TOYOTA CAMRY 这样的词组会保留在一起。" },
      { tag: "improve", module: "搜索条件", text: "最多叠加 8 个条件。点方框 × 或在空输入框按退格键可删掉一个，点右侧清空按钮可全部重搜。多个条件查不到结果时，页面会提醒你放宽条件。" }
    ]
  },
  {
    version: "2026.12.30-5",
    date: "2026-12-30",
    title: "表格操作更紧凑，常用按钮更好找",
    items: [
      { tag: "improve", module: "表格", text: "每行的编辑、查看、选入等操作统一用蓝色文字，删除、作废、移除和吊销用红色提醒。按钮不再把表格行撑高。" },
      { tag: "improve", module: "系统设置", text: "账套、接口密钥、用户、权限、编号规则和资料导入这六页统一了按钮和弹窗。取消在左，确认在右。" },
      { tag: "fix", module: "常用操作", text: "调价、货照审核、外贸单证和调拨签收只突出当前最重要的一步。返回、查找等次要按钮改用白底灰框，去掉了多余的淡蓝底色。" }
    ]
  },
  {
    version: "2026.12.30-4",
    date: "2026-12-30",
    title: "弹窗、翻页和查询按钮更好认了",
    items: [
      { tag: "improve", module: "常用操作", text: "常用弹窗底部左边是取消或关闭，右边是确认。删除、作废和吊销的确认按钮用红色提醒。列表翻页和查询按钮也统一了大小。" },
      { tag: "fix", module: "单据与车间", text: "暂时不能点的按钮会变灰，文字仍能看清。手机顶栏也能看出哪些操作暂时不可用。" }
    ]
  },
  {
    version: "2026.12.30-3",
    date: "2026-12-30",
    title: "业务工作台的常用按钮放在了前面",
    items: [
      { tag: "improve", module: "业务工作台", text: "调拨、工艺路线、焊接指导书、套装、单证、货照、目录、询价、核价、质检和库存期初等页面统一了按钮位置和大小。保存、新增排在前面，窗口较窄时可从「更多」找到其余操作。" },
      { tag: "fix", module: "检验报告", text: "新建报告时可以直接点保存。还没选物料时会浮动提示，填写区域保持原位。反审核按钮也换成了完整名称。" },
      { tag: "improve", module: "打印模板", text: "保存草稿和发布放在一起，克隆、设为默认、恢复默认和修订历史都在「更多」里。" }
    ]
  },
  {
    version: "2026.12.30-2",
    date: "2026-12-30",
    title: "单据和列表的操作按钮统一了",
    items: [
      { tag: "improve", module: "单据与列表", text: "统一了 21 类标准单据、资料详情和列表的按钮顺序与高度。保存放在首位，主要操作用蓝色，暂不可用的操作显示为灰色。" },
      { tag: "fix", module: "销售与采购", text: "8 张销售、采购单据的打印和引出集中到右侧的“打印导出”，不再重复显示，也不会排在保存前面。" },
      { tag: "improve", module: "小屏电脑", text: "在 1200 和 1024 像素宽的屏幕上，常用操作优先在同一行显示，空间不足时可从“更多”打开其他操作。" }
    ]
  },
  {
    version: "2026.12.30-1",
    date: "2026-12-30",
    title: "手机也能收发协同待办，审核后自动更新",
    items: [
      { tag: "feature", module: "手机工作台", text: "可发起任务和知会、回复、确认收到或撤销。检验不合格提醒可直接打开检验报告。" },
      { tag: "improve", module: "协同待办", text: "任务、关注消息和发起记录分别计数和翻页。长内容可展开，平板上可随时收起待办抽屉。" },
      { tag: "fix", module: "协同待办", text: "同事改名后仍可准确回复。在途任务保留，接收人无法处理时会提示发起人撤销。" },
      { tag: "improve", module: "销售订单", text: "接口创建的销售订单可从待办打开。审核后自动办结，反审核后恢复，作废或删除后在已撤销中查看。" }
    ]
  },
  {
    version: "2026.12.29-17",
    date: "2026-12-29",
    title: "老板一键看经营晨报，采购、生产、委外和质检都能查",
    summary: "开放接口和 AI 助理已补齐全站 26 项经营查询能力。晨报按授权展示今天、本周或本月至今的经营情况。",
    items: [
      { tag: "feature", module: "采购", text: "可看供应商排名、同比和准交率，查采购逾期、退货及同单位、同币种的入库单价变化。" },
      { tag: "feature", module: "生产与委外", text: "可查车间产量、逾期任务、委外在制和外协厂毛坯池结存。材料报废、完工终废、委外报废和毛坯池报废分开统计。" },
      { tag: "feature", module: "质检", text: "可看检验合格率，找出高频不良型号和超差检测项，跟进未闭环的不合格待办。" }
    ]
  },
  {
    version: "2026.12.29-16",
    date: "2026-12-29",
    title: "按月、按季看销售变化，查库存积压和生产缺料",
    items: [
      { tag: "feature", module: "销售分析", text: "可对比去年同期，查看畅销和滞销型号、分类占比、报价转订单情况、按期交付率、逾期订单和退货情况。" },
      { tag: "feature", module: "库存与生产", text: "可查安全库存预警、长期无动销的物料、参考货值和进销存流水。按物料清单试算能做多少，也能查生产计划和任务还缺哪些料。" },
      { tag: "feature", module: "往来分析", text: "按客户看销售出库净额，按供应商看采购入库净额，均不含收付款核销。参考毛利用于估算，不能替代财务成本账。各项查询按密钥和角色共同授权的范围开放，价格权限单独控制。" }
    ]
  },
  {
    version: "2026.12.29-15",
    date: "2026-12-29",
    title: "按型号查还缺多少货，也能看销量和客户变化",
    items: [
      { tag: "feature", module: "开放接口", text: "可以让 AI 助理按型号、仓库查可用库存和未交订单，算出现在发货还缺多少，再看扣除有权查看的采购在途和生产在制后还差多少。" },
      { tag: "feature", module: "销售统计", text: "按日期、型号或客户查销量、销售额、订单数和型号数，能对比去年同期或指定时段，查看客户销售额榜、销量榜和增长、下滑名单。不同币种分开列示。" },
      { tag: "improve", module: "订单查询", text: "销售和采购订单可以按型号、日期筛选，查看订单总行数和明细，每单最多显示 50 行。库存和生产任务也会显示规格型号。" }
    ]
  },
  {
    version: "2026.12.29-14",
    date: "2026-12-29",
    title: "生产和采购表格更清爽了",
    items: [
      { tag: "improve", module: "生产、采购", text: "生产计划、生产任务和跟踪表、领料、退料、报废、入库、齐套分析及采购报表都去掉了重复的“现名参考”列。单据上的原名称照常保留，查看、打印和导出时表格更紧凑。" }
    ]
  },
  {
    version: "2026.12.29-13",
    date: "2026-12-29",
    title: "可以让 AI 助理查库存、查订单和开草稿了",
    items: [
      { tag: "feature", module: "系统设置", text: "系统管理员可以在“开放接口”里给外部工具发密钥。每把密钥只管一个账套，默认只能查。单独授权后，助理可以建销售和采购订单草稿，系统会提醒同事审核。密钥不用了可随时吊销。" }
    ]
  },
  {
    version: "2026.12.29-12",
    date: "2026-12-29",
    title: "检验报告可以边看图边录数，多张报告来回对照",
    items: [
      { tag: "improve", module: "检验报告", text: "电脑点“检验报告”直接新建，选物料后点图上的气泡就能填读数，按回车跳到下一项。电脑和手机都不用再填炉批号。" },
      { tag: "feature", module: "检验报告", text: "点旁边的“查询”查历史报告。每张报告单独打开，切回来能接着填。没测完可以先保存，点“保存并新增”接着做下一张。" },
      { tag: "feature", module: "检验报告", text: "测完点“审核”得出结论，能按 A4 打印。管理员可以反审重录或作废，原来未处理的不合格待办也会撤回。" }
    ]
  },
  {
    version: "2026.12.29-11",
    date: "2026-12-29",
    title: "开单时就能看库存",
    items: [
      { tag: "improve", module: "采购、委外、生产", text: "采购申请和订单、委外加工和发料、生产计划、任务和领料单，选好物料就能看即时、锁定、可用和在途库存。换物料或仓库会自动更新，没指定仓库时看全仓合计。单子还没保存也能点“更新库存”查最新数量。" }
    ]
  },
  {
    version: "2026.12.29-10",
    date: "2026-12-29",
    title: "工作台上的提醒和分区可以自己排顺序了",
    items: [
      { tag: "improve", module: "工作台", text: "按住标题旁的六个点，就能把冲压车间拖到焊接车间前面，也能把销售、采购提醒和车间提醒放在一起排。常用入口、交期预警、待我审核和最近打开也能上下移动。" },
      { tag: "improve", module: "工作台", text: "在“自定义工作台”里也能拖动，选中六个点后还可以按方向键调顺序。松手就按当前账套保存。点“恢复岗位默认”会一起还原常用入口、显示开关和顺序。" }
    ]
  },
  {
    version: "2026.12.29-9",
    date: "2026-12-29",
    title: "选物料时能直接看单位和分类了",
    items: [
      { tag: "improve", module: "单据录入", text: "录单时输入物料或按 F7，列表都按编码、名称、规格、单位、物料分类排列。可以按单位或分类找物料，有条码的物料也能继续用条码查找。" }
    ]
  },
  {
    version: "2026.12.29-8",
    date: "2026-12-29",
    title: "物料分类自动编号，改名更方便",
    items: [
      { tag: "improve", module: "物料分类", text: "新建分类时编码留空就能自动编号，列表按数字从小到大排。输入中文就能找上级分类，清空后就是一级分类。" },
      { tag: "improve", module: "物料分类", text: "已经在用的分类也能直接改名。关联物料会跟着更新，过去的单据和已选的目录显示设置都保持不变。" }
    ]
  },
  {
    version: "2026.12.29-7",
    date: "2026-12-29",
    title: "开单少填一栏，选人选车间少出错",
    items: [
      { tag: "improve", module: "仓库和车间", text: "仓管员和车间负责人从在用员工里选，搜姓名或编码都行。遇到同名会提醒核对，还没定人可以留空。" },
      { tag: "improve", module: "开单", text: "销售、采购、其他出入库和盘点等 12 种单据自动带出制单人所在部门，没分部门也能开单。老单保留原部门。领料和产品入库的车间跟着生产任务走。" },
      { tag: "improve", module: "员工档案", text: "所属部门从公司部门里选，上下级看得清。岗位仍可自己填。" },
      { tag: "improve", module: "工艺路线", text: "本厂做的工序，按名称或编码选在用车间，避免写错责任车间。" }
    ]
  },
  {
    version: "2026.12.29-6",
    date: "2026-12-29",
    title: "现场开单更简单，图纸尺寸看得更清楚",
    items: [
      { tag: "improve", module: "日常检验", text: "电脑打开后先看检验记录，点右上角“新建检验单”，查到并选中物料后才显示图纸。确认检验范围后在右上角开单，炉批号可填可不填。" },
      { tag: "improve", module: "图纸", text: "图纸上的编号圈缩小了，圈内透明，手指点选的范围依然够大。" },
      { tag: "feature", module: "检验记录", text: "电脑和手机上都能在“检验记录”里删除自己的草稿。管理员也能删除他人的草稿，删除已提交的记录时要写明原因，方便日后核对。" }
    ]
  },
  {
    version: "2026.12.29-5",
    date: "2026-12-29",
    title: "工作台可按车间选择生产任务提醒",
    items: [
      { tag: "improve", module: "工作台", text: "打开“自定义工作台”，就能逐个选择要看的车间。比如只留冲压和焊接，其他车间的急单就不再显示。每个人的选择分账套保存，新启用的车间默认显示。" }
    ]
  },
  {
    version: "2026.12.29-4",
    date: "2026-12-29",
    title: "工作台按车间看急单，另有十处操作改进",
    items: [
      { tag: "feature", module: "工作台", text: "首页工作台生产任务临期/超期预警按车间（冲压车间、焊接车间等）独立分卡展示，各车间急单互不遮挡。每个车间列出最急的 8 张，点单号就能查看原单。" },
      { tag: "fix", module: "生产任务", text: "从首页交期预警或顶部页签切回已打开的任务单，原单号、审核状态、物料和工艺指引都还在。" },
      { tag: "fix", module: "销售订单", text: "系统导出的产品目录 Excel 可以直接上传为订单附件，无需另存。" },
      { tag: "improve", module: "销售订单", text: "1440 宽屏展开协同栏时，保存草稿后操作按钮仍然平铺，更新库存也能直接点。" },
      { tag: "improve", module: "销售订单", text: "移除销售订单顶栏冗余的“PO 填满空行”按钮，统一通过“客户订单号”列头一键批量填充。只补当前可见的空白行，保留已有订单号。" },
      { tag: "improve", module: "单据操作", text: "客户、供应商、仓库等单据表头选择框只留一条底线，点进去整条线变蓝，右边的“…”仍可打开选择窗口。" },
      { tag: "improve", module: "单据操作", text: "精简全站常规单据表头，去掉与“制单人员”重复的只读“经办人”栏位。历史单据和打印数据仍保留。" },
      { tag: "improve", module: "单据操作", text: "统一全站单据顶部工具栏按钮高度与视觉风格。从“更多”移出来的按钮也和旁边的按钮一样高、一样齐。" },
      { tag: "improve", module: "工作台", text: "常用入口卡片去掉了左右箭头。直接拖动卡片就能排序，鼠标移上去点星标可取消钉选。" },
      { tag: "improve", module: "调拨签收", text: "部分签收后再扫旧跟车码，会提示重打最新跟车联，也可以直接从待签收清单收余货。" },
      { tag: "improve", module: "生产任务", text: "生产车间可以按名称查找和选择，也能直接填完整名称。遇到重名，按编码选就行。" }
    ]
  },
  {
    version: "2026.12.29-3",
    date: "2026-12-29",
    title: "生产管理新增轻量工艺路线，做完送哪里一看就懂",
    items: [
      { tag: "feature", module: "工艺路线", text: "把下料、焊接、外协、装配排好顺序，写清谁来做、做完送哪里。同类配件可以一次勾选，共用一套模板。模板改一次，所有绑定的配件跟着更新。" },
      { tag: "feature", module: "工艺指引", text: "在物料、生产任务、调拨单和跟车联上都能看工序。手机扫码签收时能看收货后下一步干啥，也能随时按配件编码或名称查整条路线。" }
    ]
  },
  {
    version: "2026.12.29-2",
    date: "2026-12-29",
    title: "标准两步调拨上线：拆清「调拨出库单」与「调拨入库单」，手机扫码直生正式入库单",
    items: [
      {
        tag: "feature", module: "调拨出库单",
        text: "发货时，在「调拨出库单」表头选好调出仓库和调入仓库，明细只填物料和实发数量，单价、金额都不用填。审核后，货物从调出仓扣减，转为在途库存，还能打印跟车码。"
      },
      {
        tag: "feature", module: "调拨入库单",
        text: "可以从已审核的出库单一键下推「调拨入库单」，也可以在入库单上点「选源单」挑选调拨出库单。每行都能看清应到数量、本次实收数量和差异说明。货物分批到就分批收，有差异可核销，系统按发货成本自动分摊，最后一批补齐尾差。"
      },
      {
        tag: "improve", module: "跨厂扫码签收",
        text: "仓管用手机扫跟车码，确认实收数量后，系统自动开出正式的「调拨入库单」并显示单号。电脑上马上就能查到并打印。原来的调拨单仍可查看，不能再改。"
      }
    ]
  },
  {
    version: "2026.12.29-1",
    date: "2026-12-29",
    title: "产品目录全面瘦身、物料批量改属性、导出模板自由配、单据新增「保存并新增」",
    items: [
      {
        tag: "feature", module: "物料资料",
        text: "新增「是否在产品目录中显示」开关，成品默认显示，零配件默认隐藏。在物料列表勾选多行，点「批量修改属性」可一次改 9 组常用属性，只改你勾选的项。已审核的物料如果已被单据使用，影响原有业务的修改会自动跳过，并说明原因。"
      },
      {
        tag: "improve", module: "产品目录",
        text: "顶部只留一个搜索框，输入物料编码、品名、车型或 OE 号都能找。点「中文」或「English」切换目录内容，点每行的「适配/OE」就能改适用车型和 OE 号。底部可点页码，也可在「跳至第 N 页」填入页码直达。点「导出目录」就能一次导出全部查询结果。"
      },
      {
        tag: "feature", module: "系统设置",
        text: "在「导出模板管理」里，可以为中文、英文目录分别建多套 Excel 模板。哪些列要导出、先后怎么排、是否带目录价和装箱包装信息，都能自己选。公司抬头、Logo 和联系方式也能换。"
      },
      {
        tag: "improve", module: "单据工具栏",
        text: "「保存」旁的「新增」换成了「保存并新增」。改过的草稿先检查，保存成功才开新单。没保存成功时，刚填的内容会留在原单上。电脑上能放下的按钮都直接显示，放不下的才收进「更多」。"
      }
    ]
  },
  {
    version: "2026.12.28-5",
    date: "2026-12-28",
    title: "工作台换新了，常用菜单随手钉，三类交期一起看",
    items: [
      {
        tag: "feature", module: "首页工作台",
        text: "首页分成四区，分别看常用入口、今日核心指标、交期预警，以及待我审核和最近打开的单据。点「自定义工作台」就能开关分区和卡片，常用入口还能拖动排序。每个人的设置按账套分别保存，点「恢复岗位默认」就能一键还原。"
      },
      {
        tag: "feature", module: "左侧菜单",
        text: "把鼠标移到左侧菜单里你能用的功能上，点一下旁边的星标，就能把它钉到首页「我的常用入口」。再点一下就能取消。"
      },
      {
        tag: "feature", module: "交期预警",
        text: "销售订单、生产任务、采购订单各有一张预警卡，并排看就知道哪些单子最急。红色标出已超期几天，琥珀色提醒今天到期或未来三天内到期。点单号就能打开原单处理。"
      }
    ]
  },
  {
    version: "2026.12.28-4",
    date: "2026-12-28",
    title: "晚间升级",
    items: [
      {
        tag: "feature", module: "销售单据",
        text: "一张单能填多个客户订单号（PO）了。按明细行填写，用「PO 填满空行」补齐空白。发货通知单、销售出库单、销售退货单和打印明细都会逐行带出，无需在表头合填。"
      },
      {
        tag: "feature", module: "销售订单",
        text: "保存草稿后，可在明细下方的「订单附件」增删多份客户原始 PO 和合同。支持 PDF、图片、Excel 和 Word，每份不超过 10 MB。审核后只读，仍可下载，PDF 和图片还能预览。"
      },
      {
        tag: "feature", module: "销售与采购",
        text: "先选客户或供应商，再在明细行输入「客户料号」或「供应商料号」，即可带出本厂物料编码、名称、规格、单位和约定单价。未选往来单位时，料号栏不可填。"
      },
      {
        tag: "feature", module: "单据与打印",
        text: "表头按单据编号、单据日期、往来编码、往来名称、制单人员、币种、汇率、打印次数排列。委外单据同时显示供应商编码和全名。实际打印自动计次，补填早于今天的日期需有「允许选择本日之前单据日期」权限。"
      },
      {
        tag: "improve", module: "明细录入",
        text: "录入物料编码、客户料号、供应商料号或仓库时，选择按钮都在输入框内，点进格子后蓝色边框连成一圈。"
      }
    ]
  },
  {
    version: "2026.12.28-3",
    date: "2026-12-28",
    title: "下午升级",
    items: [
      {
        tag: "improve", module: "登录速度",
        text: "登录页压缩后按需加载，首次打开时传输的数据量减少约 95%，等待时间更短。"
      },
      {
        tag: "feature", module: "手机工作台",
        text: "深蓝灰顶栏高 58 像素，左上角打开菜单，右上角点「扫一扫」识别二维码。扫码出错时提示更醒目，进入子页后可用底部的「返回」。"
      },
      {
        tag: "fix", module: "单据与货照",
        text: "单据和出货货照 PDF 自带开源中文字体，海外客户电脑没装中文字体也能看。已审核单据打印时显示实际客户和仓库名，8.5 MB 高清图纸上传更稳定，账套高风险开关仅平台超级管理员可操作。"
      }
    ]
  },
  {
    version: "2026.12.28-2",
    date: "2026-12-28",
    title: "上午升级",
    items: [
      {
        tag: "feature", module: "A4 打印",
        text: "销售、采购单据默认分别打印 10 列、11 列。销售出库选「仅客户视角」，物料和订单信息只显示客户料号、客户品名和客户订单号，隐藏本厂编码和内部品名。账套还可设置默认时区。"
      },
      {
        tag: "improve", module: "选源单",
        text: "「选源单」已移到工具栏，点浅蓝色按钮即可拉单，不用再打开「更多」。"
      },
      {
        tag: "fix", module: "导入与导出",
        text: "修复了 12 项问题。空列表导出也有中文表头，物料名称导入出错会标明行号，单据导出不再乱码，询价图纸包的文件名更易读，出货货照状态也改为中文。"
      }
    ]
  }
]

export const LATEST_RELEASE_VERSION = RELEASE_NOTES[0].version
export const SEEN_VERSION_KEY = "bld.erp.changelog.seenVersion"

export function hasUnreadRelease(seen: string | null, latest = LATEST_RELEASE_VERSION) {
  return seen !== latest
}

const seenVersion = ref<string | null>(null)
let memorySeenVersion: string | null = null
export const unread = computed(() => hasUnreadRelease(seenVersion.value))

export function refreshSeenVersion() {
  if (memorySeenVersion === LATEST_RELEASE_VERSION) return
  try {
    seenVersion.value = localStorage.getItem(SEEN_VERSION_KEY)
  } catch { /* 存储不可用时沿用当前窗口的已读状态。 */ }
}

export function markReleaseSeen() {
  memorySeenVersion = LATEST_RELEASE_VERSION
  seenVersion.value = LATEST_RELEASE_VERSION
  try {
    localStorage.setItem(SEEN_VERSION_KEY, LATEST_RELEASE_VERSION)
  } catch { /* 禁用存储时也允许阅读。 */ }
}

export function filterReleases(tag: ReleaseTag | "all", keyword: string | string[]) {
  const terms = typeof keyword === "string" ? [keyword.trim()] : keyword
  return RELEASE_NOTES.flatMap(note => {
    const fields = [note.version, note.date, note.title, note.summary]
    const items = note.items.filter(item =>
      (tag === "all" || item.tag === tag) &&
      terms.every(term => [...fields, item.module, item.text, TAG_LABELS[item.tag]].some(value => value?.toLowerCase().includes(term.toLowerCase()))))
    return items.length ? [{ ...note, items }] : []
  })
}
