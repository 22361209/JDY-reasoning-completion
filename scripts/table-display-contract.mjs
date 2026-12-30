import { createHash } from "node:crypto"
import { readFileSync, readdirSync } from "node:fs"
import { root } from "./search-contract.mjs"

const fixedPaper = new Set(["modules/print/printMillimeters.ts", "modules/print/PrintLayoutEditor.vue"])
const legacy = new Set(["ad-hoc-empty-class", "raw-loading-text"])
const numeric = /(?:qty|quantity|amount|price|cost|total|stock|balance|rate|percent)$/i
const loading = /正在加载|加载中(?:\.{3}|…)?|正在查询(?:\.{3}|…)|查询中(?:\.{3}|…)/g
const literal = /\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|\x60(?:\\[\s\S]|[^\x60\\])*\x60/g
const blank = text => text.replace(/[^\n]/g, " ")

// Keep positions for the diagnostic and for checking the original string
// literal at a known property. Template interpolations contain executable JS.
function mask(source) {
  return source.replace(literal, (token, i) => {
    if (token.startsWith("\x60"))
      return token.replace(/(\$\{[^}]*\})|[\s\S]/g, (part, expr) => expr ? mask(expr) : blank(part))
    if (/^["'](?:toFixed|toLocale(?:Date|Time)?String|toISOString)["']$/.test(token)
        && /\[\s*$/.test(source.slice(Math.max(0,i-20),i))) return token
    return blank(token)
  })
}

export function checkTableDisplay(file, source) {
  const hits = []
  function add(rule, index, text) {
    hits.push({ rule, file, index, text:text.trim().replace(/\s+/g," ") })
  }
  function inspect(code, offset) {
    if (!/DateTimeFormat|toFixed|toLocale(?:Date|Time)?String|toISOString|(?:key|field)\s*:/.test(code)) return
    const clean = mask(code)
    if (file !== "shared/ui-constitution/dateFormat.ts") {
      for (const call of clean.matchAll(/\bIntl\s*\.\s*DateTimeFormat\s*\)*\s*(?:\?\.\s*)?\(/g))
        add("raw-locale-date",offset+call.index,call[0])
    }
    for (const match of clean.matchAll(/(?:\.\s*|\[\s*["'])(toFixed|toLocale(?:Date|Time)?String|toISOString)(?:["']\s*\])?\s*(?:\)\s*)*(?:\?\.\s*)?\(/g)) {
      const fixed = match[1] === "toFixed"
      if (fixed && fixedPaper.has(file)) continue
      // Only the POST body for the expiry instant is an ISO transport field.
      if (match[1] === "toISOString" && file === "modules/system/api-tokens/ApiTokensPage.vue" &&
          /constoptions=post\(\{\.\.\.f,scopes,expiresAt:f\.expiresAt\?newDate\(ts\)$/.test(clean.slice(Math.max(0,match.index-130),match.index).replace(/\s/g,""))
          && /^\(\):null\}\)/.test(clean.slice(match.index+match[0].length-1).replace(/\s/g,""))) continue
      add(fixed ? "raw-to-fixed" : "raw-locale-date", offset+match.index, match[0])
    }
    // Only sibling properties can declare a column's numeric presentation.
    if (!/\b(?:key|field)\s*:/.test(clean)) return
    const stack = []
    for (const brace of clean.matchAll(/[{}]/g)) {
      if (brace[0] === "{") {
        stack.push({index:brace.index,children:[]})
        continue
      }
      const item = stack.pop()
      if (!item) continue
      const end = brace.index + 1
      stack.at(-1)?.children.push([item.index,end])
      if (end-item.index > 4096) continue
      let cursor = item.index
      let siblings = ""
      for (const [start,stop] of item.children) {
        siblings += clean.slice(cursor,start) + " ".repeat(stop-start)
        cursor = stop
      }
      const properties = siblings + clean.slice(cursor,end)
      if (!/\b(?:title|width|headerMinWidth)\s*:/.test(properties)) continue
      const field = /\b(?:key|field)\s*:/.exec(properties)
      if (!field) continue
      const raw = code.slice(item.index,end)
      const key = raw.slice(field.index).match(/^(?:key|field)\s*:\s*["']([\w.-]+)["']/)?.[1]
      if (!key || !numeric.test(key)) continue
      const declared = [...properties.matchAll(/\b(?:valueType|align|cellClass)\s*:/g)].some(prop =>
        /^(?:valueType\s*:\s*["'](?:quantity|unitPrice|amount|percent)["']|align\s*:\s*["']right["']|cellClass\s*:\s*["'][^"']*\buc-num\b)/.test(raw.slice(prop.index)))
      if (!declared) add("numeric-col-no-tabular",offset+item.index,raw)
    }
  }
  if (!/\.(?:vue|html)$/.test(file)) {
    inspect(source,0)
    return hits
  }
  const html = source.replace(/<!--[\s\S]*?-->/g,blank)
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi,(block,tag,index)=>{
      if (tag === "script") inspect(block,index)
      return blank(block)
    })
  if (["components/ui/AppEmpty.vue","components/ui/AppLoading.vue","components/ui/AppSearchEmpty.vue"].includes(file)) return hits
  for (const tag of html.matchAll(/<([a-z][\w.-]*)(?=[\s/>])(?:[^>"'<]|"[^"]*"|'[^']*')*>/gi)) {
    if (/^(?:div|p|span|section|article|aside|li|td|small)$/i.test(tag[1]) &&
        /\s(?:v-bind:|:)?class\s*=\s*(?:"[^"]*(?<![a-z0-9])(?:empty|no-data)(?![a-z0-9])|'[^']*(?<![a-z0-9])(?:empty|no-data)(?![a-z0-9]))/i.test(tag[0]))
      add("ad-hoc-empty-class",tag.index,tag[0])
    for (const attr of tag[0].matchAll(/\s(?:[:@]|v-)[\w:.-]+\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
      const value = attr[1] ?? attr[2]
      inspect(value,tag.index+attr.index+attr[0].length-value.length-1)
    }
  }
  for (const expr of html.matchAll(/\{\{([\s\S]*?)\}\}/g)) inspect(expr[1],expr.index+2)
  const text = html.replace(/<(?:AppLoading|app-loading|AppButton|app-button)\b(?:[^>"']|"[^"]*"|'[^']*')*?(?:\/>|>[^<]*<\/(?:AppButton|app-button)>)/g,blank)
  // A literal tooltip is metadata. Dynamic labels and feedback still render.
  const nodes = text.replace(/<[a-z][\w.-]*(?=[\s/>])(?:[^>"'<]|"[^"]*"|'[^']*')*>/gi,
    tag => tag.replace(/\s[\w.-]+\s*=\s*(?:"[^"]*"|'[^']*')/g,blank))
  for (const hit of nodes.matchAll(loading)) {
    const start = text.lastIndexOf("\n",hit.index)+1
    const end = text.indexOf("\n",hit.index)
    add("raw-loading-text",hit.index,text.slice(start,end < 0 ? undefined : end))
  }
  return hits
}

export function tableInventory() {
  const baseline = {}, errors = []
  for (const file of readdirSync(root,{recursive:true}).sort()) {
    if (!/\.(?:vue|html|[cm]?[jt]sx?)$/.test(file) || file.endsWith(".test.mjs")) continue
    const source = readFileSync(new URL(file,root),"utf8")
    if (!/DateTimeFormat|toFixed|toLocale|toISOString|empty|no-data|加载|查询中|正在查询|(?:key|field)\s*:/.test(source)) continue
    for (const hit of checkTableDisplay(file,source)) {
      if (legacy.has(hit.rule)) {
        const id = createHash("sha256").update(hit.text).digest("hex").slice(0,20)
        ;(baseline[file] ??= []).push(hit.rule+":"+id)
      } else errors.push(hit)
    }
    baseline[file]?.sort()
  }
  return { errors, baseline }
}
