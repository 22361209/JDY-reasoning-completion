import { createHash } from "node:crypto"
import { readFileSync, readdirSync } from "node:fs"
import { root } from "./search-contract.mjs"
import { cleanSource } from "./ui-constitution-check.mjs"

const baselineRules = new Set(["raw-modal-markup","raw-z-index-number","layout-shift-feedback"])
const control = /<(?:input|form|select|textarea|App(?:Input|Select|Textarea|DateInput|ReferenceInput|NumberInput)|FieldRenderer)\b/i
const tags = /<([a-z][\w.-]*)(?=[\s/>])(?:[^>"'<]|"[^"]*"|'[^']*')*>/gi
const mask = /\b(?:class\s*=\s*(?:"[^"]*(?:modal-mask|backdrop)|'[^']*(?:modal-mask|backdrop))|role\s*=\s*["'](?:alert)?dialog["'])/i
const notice = /\b(?:form-message|form-error|error-bar|[\w-]*notice|sp-error|doc-error|alert-error)\b/i

function contents(source, match) {
  const tag = match[1].replaceAll(".", "\\.")
  const boundary = new RegExp("<(/?)"+tag+"(?=[\\s/>])[^>]*>", "gi")
  const start = boundary.lastIndex = match.index + match[0].length
  let depth = 1, token
  while ((token = boundary.exec(source))) {
    if (!token[0].endsWith("/>")) depth += token[1] ? -1 : 1
    if (!depth) return source.slice(start, token.index)
  }
  return source.slice(start)
}

export function checkOverlay(file, source) {
  const text = cleanSource(source)
  const hits = []
  function add(rule, match) {
    hits.push({ rule, file, index:match.index, text:match[0].trim().replace(/\s+/g," ") })
  }
  if (!file.endsWith(".css")) {
    const native = /(?<![\w$.])(?:(?:window|globalThis|self)\s*(?:\??\.\s*(?:alert|prompt|confirm)\b|(?:\?\.)?\[\s*["'](?:alert|prompt|confirm)["']\s*\])|(?:alert|prompt|confirm)\b)\s*(?:\?\.\s*)?\(/g
    for (const m of text.matchAll(native)) {
      if (/\bfunction\s+$/.test(text.slice(Math.max(0,m.index-32),m.index))) continue
      add("native-browser-dialog",m)
    }
  }
  for (const m of text.matchAll(/\b(?:z-index|zIndex)["']?\s*:\s*["']?\+?0*[1-9]\d+\b/gi))
    add("raw-z-index-number",m)
  if (!text.includes("<")) return hits
  for (const m of text.matchAll(tags)) {
    const [tag, name] = m
    if (file !== "components/ui/AppDialog.vue" && (name.toLowerCase()==="dialog" || mask.test(tag)))
      add("raw-modal-markup",m)
    if (/(?:@|v-on:)click(?:\.[\w-]+)*\.self\b/.test(tag) && !/\.self\s*=\s*["'][\w?.]+\.focus\(\)["']/.test(tag)
      && control.test(contents(text,m)))
      add("unsafe-backdrop-close",m)
    if (/^(?:p|div|section|aside)$/i.test(name) && !/\spopover\s*=\s*["']manual["']/i.test(tag) && /\bv-(?:else-)?if\s*=/.test(tag)
      && (notice.test(tag) || /\brole\s*=\s*["'](?:alert|status)["']/.test(tag)
        || /\bv-(?:else-)?if\s*=\s*["'][\w.]*?(?:error|message|notice)["']/i.test(tag)))
      add("layout-shift-feedback",m)
  }
  return hits
}

export function overlayInventory() {
  const baseline = {}, errors = [], totals = {}
  for (const file of readdirSync(root,{recursive:true}).sort()) {
    if (!/\.(?:vue|html|[cm]?[jt]sx?|css|scss|less)$/i.test(file) || file.endsWith(".test.mjs")) continue
    const source = readFileSync(new URL(file,root),"utf8")
    for (const hit of checkOverlay(file,source)) {
      if (!baselineRules.has(hit.rule)) {
        errors.push([file,source.slice(0,hit.index).split("\n").length,hit.rule,hit.text])
        continue
      }
      const key = hit.rule+":"+createHash("sha256").update(hit.text).digest("hex").slice(0,20)
      ;(baseline[file] ??= []).push(key)
      totals[hit.rule] = (totals[hit.rule] ?? 0)+1
    }
    baseline[file]?.sort()
  }
  return {baseline, errors, totals}
}
