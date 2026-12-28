import { computed, ref } from "vue"

export const TAG_LABELS = { feature: "新功能", improve: "体验优化", fix: "问题修复" } as const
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

export function filterReleases(tag: ReleaseTag | "all", keyword: string) {
  const query = keyword.trim().toLowerCase()
  return RELEASE_NOTES.flatMap(note => {
    const matchesRelease = [note.version, note.date, note.title, note.summary]
      .some(value => value?.toLowerCase().includes(query))
    const items = note.items.filter(item =>
      (tag === "all" || item.tag === tag) &&
      (matchesRelease || [item.module, item.text, TAG_LABELS[item.tag]].some(value => value.toLowerCase().includes(query))))
    return items.length ? [{ ...note, items }] : []
  })
}
