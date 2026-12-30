import { createHash } from "node:crypto"
import { readFileSync, readdirSync } from "node:fs"
import { root } from "./search-contract.mjs"
import { cleanSource } from "./ui-constitution-check.mjs"

const baselineRules = new Set(["raw-modal-markup","raw-z-index-number","layout-shift-feedback"])
const control = /<(?:input|form|select|textarea|App(?:[A-Za-z-]*Input|Select|Textarea)|[A-Za-z][\w-]*(?:Input|Picker|Editor|Select)|FieldRenderer)\b/i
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

// Keep source offsets while ignoring literals and comments. A quoted property
// key on a global is a member access, not an inert message string.
function nativeDialogs(code,aliases) {
  const clean = code.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|\x60(?:\\[\s\S]|[^\x60\\])*\x60/g,
    (s,i) => {
      if (/^["'](?:alert|prompt|confirm)["']$/.test(s) && /\[\s*$/.test(code.slice(Math.max(0,i-12),i))) return s
      if (s.startsWith("\x60")) return s.replace(/(\$\{[^}]*\})|[\s\S]/g,(part,expr)=>expr??" ")
      return " ".repeat(s.length)
    })
  const hits=[]
  const native=/(?<![\w$.])(?:(?:window|globalThis|self)\s*(?:\??\.\s*(?:alert|prompt|confirm)\b|(?:\?\.)?\[\s*["'](?:alert|prompt|confirm)["']\s*\])|(?:alert|prompt|confirm)\b)\s*(?:\?\.\s*)?(?:\(|\.(?:call|apply)\s*\()/g
  for (const m of clean.matchAll(native)) {
    if (!/\bfunction\s+$/.test(clean.slice(Math.max(0,m.index-32),m.index))) hits.push(m)
  }
  for (const m of clean.matchAll(/\b(?:const|let|var)\s*\{([^{}]+)\}\s*=\s*(?:window|globalThis|self)\b/g)) {
    for (const field of m[1].split(",")) {
      const alias=field.match(/^\s*(?:alert|prompt|confirm)\s*:\s*([\w$]+)/)
      if(alias) aliases.add(alias[1])
    }
  }
  for (const m of clean.matchAll(/(?<![\w$.])([\w$]+)\s*=\s*(?:(?:window|globalThis|self)\s*(?:\??\.\s*|\[\s*["']))?([\w$]+)(?![\w$])(?:["']\s*\])?(?!\s*(?:\(|\?\.\s*\())/g)) {
    if (/^(?:alert|prompt|confirm)$/.test(m[2]) || aliases.has(m[2])) aliases.add(m[1])
  }
  if (aliases.size) for (const m of clean.matchAll(/(?<![\w$.])([\w$]+)\s*(?:\?\.\s*)?(?:\(|\.(?:call|apply)\s*\()/g))
    if (aliases.has(m[1])) hits.push(m)
  return hits
}

export function checkOverlay(file, source) {
  const text = cleanSource(source)
  const hits = []
  function add(rule, match) {
    const fragment=match[0].trim().replace(/\s+/g," ")
    // Adding the native close settlement to the pre-existing confirmation
    // panel must retain its original Git fingerprint and multiplicity.
    const normalized=file==="components/ActionConfirm.vue" && rule==="raw-modal-markup"
      ? fragment.replace(' @close="!panel?.open && finish()"','') : fragment
    hits.push({ rule, file, index:match.index, text:normalized })
  }
  if (!file.endsWith(".css") && /\b(?:alert|prompt|confirm)\b/.test(text)) {
    const aliases=new Set()
    const inspect = (code,offset) => {
      for (const hit of nativeDialogs(code,aliases)) add("native-browser-dialog",{index:offset+hit.index,0:hit[0]})
    }
    if (/<(?:template|script)\b/i.test(text) || /^\s*</.test(text)) {
      // Vue templates can precede script setup. Resolve script aliases first.
      const fragments=[...text.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>|(?:@|v-|:)[\w.:_-]+\s*=\s*(?:"([^"]*)"|'([^']*)')|\{\{([\s\S]*?)\}\}/gi)]
      for (const m of fragments.sort((a,b)=>Number(!!b[1])-Number(!!a[1]))) {
        const code=m[1]??m[2]??m[3]??m[4]
        if (code) inspect(code,m.index+m[0].indexOf(code))
      }
    } else inspect(text,0)
  }
  for (const m of text.matchAll(/\b(?:z-index|zIndex)["']?\s*:\s*["']?\+?0*[1-9]\d+\b/gi))
    add("raw-z-index-number",m)
  if (!text.includes("<")) return hits
  for (const m of text.matchAll(tags)) {
    const [tag, name] = m
    if (file !== "components/ui/AppDialog.vue" && (name.toLowerCase()==="dialog" || mask.test(tag)))
      add("raw-modal-markup",m)
    if (/(?:@|v-on:)(?:click|pointerdown)(?:\.[\w-]+)*\.self\b/.test(tag) && !/\.self\s*=\s*["'][\w?.]+\.focus\(\)["']/.test(tag)
      && control.test(contents(text,m)))
      add("unsafe-backdrop-close",m)
    if (/^(?:p|div|section|aside)$/i.test(name) && !/\spopover\s*=\s*["']manual["']/i.test(tag) && /\bv-(?:(?:else-)?if|show)\s*=/.test(tag)
      && (notice.test(tag) || /\brole\s*=\s*["'](?:alert|status)["']/.test(tag)
        || /\bv-(?:(?:else-)?if|show)\s*=\s*["'][\w.]*?(?:error|message|notice)["']/i.test(tag)))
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
