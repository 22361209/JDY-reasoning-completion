import test from "node:test"
import assert from "node:assert/strict"
import {
  RELEASE_NOTES, LATEST_RELEASE_VERSION, TAG_LABELS, SEEN_VERSION_KEY,
  filterReleases, hasUnreadRelease, markReleaseSeen, refreshSeenVersion, unread
} from "../../frontend/src/modules/changelog/releaseNotes.ts"
import { mobileRights, safePage } from "../../frontend/src/modules/mobile/mobileModel.ts"

function mockStorage(t, value) {
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage")
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value })
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "localStorage", original)
    else delete globalThis.localStorage
  })
}

test("更新按日期和当天发布序号倒序，版本号唯一", () => {
  assert.ok(RELEASE_NOTES.length >= 3)
  assert.equal(LATEST_RELEASE_VERSION, RELEASE_NOTES[0].version)
  assert.equal(new Set(RELEASE_NOTES.map(note => note.version)).size, RELEASE_NOTES.length)
  for (const [index, note] of RELEASE_NOTES.entries()) {
    assert.equal(new Date(note.date).toISOString().slice(0, 10), note.date)
    assert.match(note.version, /^\d{4}\.\d{2}\.\d{2}-[1-9]\d*$/)
    assert.equal(note.version.split("-")[0], note.date.replaceAll("-", "."))
    const previous = RELEASE_NOTES[index - 1]
    if (previous) assert.ok(previous.date > note.date || (previous.date === note.date &&
      Number(previous.version.split("-")[1]) > Number(note.version.split("-")[1])))
  }
})

test("每条升级均有中文标题、模块和内容，不展示开发标识", () => {
  function check(text) {
    assert.match(text, /\p{Script=Han}/u)
    assert.doesNotMatch(text, /\/api\/|\b(?:SQL|API|commit|V\d+|[a-f0-9]{7,40})\b|\p{Extended_Pictographic}/iu)
  }
  for (const note of RELEASE_NOTES) {
    check(note.title)
    if (note.summary !== undefined) check(note.summary)
    assert.ok(note.items.length)
    for (const item of note.items) {
      assert.ok(Object.hasOwn(TAG_LABELS, item.tag))
      check(item.module)
      check(item.text)
    }
  }
})

test("首次提醒，打开后持久化，发布新版本再次提醒", async t => {
  const data = new Map()
  mockStorage(t, {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value)
  })
  refreshSeenVersion()
  assert.equal(unread.value, true)
  markReleaseSeen()
  assert.equal(unread.value, false)
  assert.equal(data.get(SEEN_VERSION_KEY), LATEST_RELEASE_VERSION)
  refreshSeenVersion()
  assert.equal(unread.value, false)
  assert.equal(hasUnreadRelease(data.get(SEEN_VERSION_KEY), "2027.01.01-1"), true)
  data.set(SEEN_VERSION_KEY, RELEASE_NOTES[1].version)
  refreshSeenVersion()
  assert.equal(unread.value, false)
  const newWindow = await import("../../frontend/src/modules/changelog/releaseNotes.ts?new-window")
  newWindow.refreshSeenVersion()
  assert.equal(newWindow.unread.value, true)
})

test("存储可读但写满时，重开手机抽屉不会重新亮起蓝点", async t => {
  const notes = await import("../../frontend/src/modules/changelog/releaseNotes.ts?quota")
  let writes = 0
  mockStorage(t, {
    getItem: () => RELEASE_NOTES[1].version,
    setItem() { writes++; throw new DOMException("存储已满", "QuotaExceededError") }
  })
  notes.refreshSeenVersion()
  assert.equal(notes.unread.value, true)
  notes.markReleaseSeen()
  assert.equal(writes, 1)
  assert.equal(notes.unread.value, false)
  notes.refreshSeenVersion()
  assert.equal(notes.unread.value, false)
})

test("浏览器禁止本地存储时仍可阅读，手机无业务权限也可进入", async t => {
  const notes = await import("../../frontend/src/modules/changelog/releaseNotes.ts?denied")
  const denied = () => { throw new Error("存储已禁用") }
  mockStorage(t, { getItem: denied, setItem: denied })
  notes.refreshSeenVersion()
  assert.equal(notes.unread.value, true)
  notes.markReleaseSeen()
  notes.refreshSeenVersion()
  assert.equal(notes.unread.value, false)
  assert.equal(safePage("changelog", mobileRights(() => false, () => false)), "changelog")
})

test("类型和关键词按明细交叉筛选，忽略大小写与首尾空格，不留下空卡片", () => {
  assert.deepEqual(filterReleases("all", "  "), RELEASE_NOTES)
  const features = filterReleases("feature", "  po  ")
  assert.ok(features.some(note => note.items.some(item => item.module === "销售单据")))
  for (const note of features) {
    assert.ok(note.items.length)
    for (const item of note.items) {
      assert.equal(item.tag, "feature")
      assert.match(item.text, /po/i)
    }
  }
  assert.equal(filterReleases("improve", "登录速度")[0].items[0].module, "登录速度")
  assert.deepEqual(filterReleases("fix", "查无此内容448"), [])
  assert.deepEqual(filterReleases("fix", "晚间升级").filter(note => note.version === "2026.12.28-4"), [])
  assert.deepEqual(filterReleases("all", LATEST_RELEASE_VERSION), [RELEASE_NOTES[0]])
})
