import { createHash } from "node:crypto"
import { readFileSync, readdirSync } from "node:fs"

export const root = new URL("../frontend/src/", import.meta.url)
export const obsolete = /(?:空格|空白)\s*(?:分隔|分开|拆分|拆词|区分|隔开)|多(?:个)?(?:条件|关键词|关键字)[^，。\n]{0,12}空格/
const tags = /<(?:input|app-input|AppInput)\b(?:[^"'<>]|"[^"]*"|'[^']*')*>/gi
const searchLabel = /搜索|查找|查询(?!助手|人|日期|次数|(?:方案|模板|预设|条件)(?:名称|名|标题))|检索|关键[词字]|(?:^|[^\w])(?:search|keyword|query)\b/i
const searchField = /^(?:q|(?:\w*?)(?:search|query|keyword|filter)(?:text|input|value|word|term|key|draft|str|s)?)$/i

export function inputs(source) {
  const result = []
  for (const [tag] of source.replace(/<!--[\s\S]*?-->/g, "").matchAll(tags)) {
    const attrs = Object.fromEntries([...tag.matchAll(/\s([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)]
      .map(([, key, a, b, c]) => [key.replace(/^:|^v-bind:/, "").split(".")[0], a ?? b ?? c]))
    const type = (attrs.type ?? "text").replace(/['"]/g,"").toLowerCase()
    if (/^(?:checkbox|radio|number|date|password|file|hidden|time|submit|button|range|color)$/.test(type)) continue
    const field = attrs["v-model"] ?? attrs["model-value"] ?? attrs.modelValue ?? attrs.value ?? ""
    const label = [attrs.placeholder,attrs["aria-label"],attrs.title]
      .filter(value => value && !/^(?:例如|如[ ：]|示例)/.test(value)).join(" ")
    if (type === "search" || attrs.enterkeyhint === "search" || searchLabel.test(label) ||
      [field.split(".").at(-1),attrs.name,attrs.id,attrs.ref].some(key => key && searchField.test(key)) ||
      /(?:^|[\s_-])(?:search|keyword|query|filter)(?:$|[\s_-])/i.test(attrs.class ?? "") ||
      Object.entries(attrs).some(([name, handler]) => /^@(?:search|keyup|keydown|input)$/.test(name) && (
        /\b(?:do|handle|submit|run|apply|on)?(?:search|keyword)\b/i.test(handler) ||
        (!field && /\b(?:do|handle|submit|run|apply|on)?query\b/i.test(handler)))))
      result.push(tag.replace(/\s+/g," "))
  }
  return result
}

export function scan(read = file => readFileSync(new URL(file,root),"utf8")) {
  const manual = {}, stale = []
  for (const file of readdirSync(root,{recursive:true}).sort()) {
    if (!/\.(?:vue|html|[cm]?[jt]sx?)$/.test(file) || file.endsWith(".test.mjs")) continue
    const source = read(file)
    if (obsolete.test(source)) stale.push(file)
    const hits = file === "components/ui/AppSearchTagInput.vue" ? [] : inputs(source)
    if (hits.length) manual[file] = hits.map(tag => createHash("sha256").update(tag).digest("hex").slice(0,20)).sort()
  }
  return { manual, stale }
}

// An exception covers a particular control in one file, never the whole file.
export function onlyRemovals(current, previous) {
  for (const [file, hashes] of Object.entries(current)) {
    const remaining = [...(previous[file] ?? [])]
    for (const hash of hashes) {
      const index = remaining.indexOf(hash)
      if (index < 0) return false
      remaining.splice(index, 1)
    }
  }
  return true
}
