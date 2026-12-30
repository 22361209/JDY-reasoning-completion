import { readFileSync } from "node:fs"

const baseline = JSON.parse(readFileSync(new URL("../config/button-legacy-baseline.json", import.meta.url)))
const rawExceptions = new Set([
  "app/App.vue", "components/EntryRowActions.vue", "modules/quality/DrawingBalloonCanvas.vue",
  "modules/production/welding-sop-core/SopPhoto.vue",
  "modules/print/PrintLayoutEditor.vue", "modules/print/PrintTemplateDesigner.vue"
])
const legacy = /(?<![\w-])(?:uc-btn|erp-settings-button|primary-action|danger-action|qw-primary|mw-primary|sp-danger|kit-link|doc-link|grid-link)(?![\w-])/g
const tags = /<(button|app-?button)(?=[\s/>])(?:[^>"']|"[^"]*"|'[^']*')*>/gi
const hex = /#(?:[\da-f]{8}|[\da-f]{6}|[\da-f]{3,4})\b/gi
function brand(value) {
  const digits = value.slice(1)
  const [r,g,b] = (digits.length < 5 ? [...digits].map(c => c+c) : digits.match(/../g)).map(v => parseInt(v,16))
  return (b > g && b - r >= 40) || (r - Math.max(b,g) >= 40)
}

function broken(css) {
  if (/(?:border(?:-style)?|outline)\s*:[^;{}]*\bdashed\b|background(?:-color)?\s*:\s*var\(\s*--(?:uc|erp-color)-primary\s*[,)]/i.test(css)) return true
  return [...css.matchAll(/\bopacity\s*:\s*([\d.]+)(%?)/gi)].some(([,n,unit]) => +n < (unit ? 90 : .9))
}

// Only three kinds of existing debt have a budget. Every other violation fails
// immediately, even in a file with exempt native controls.
export function buttonContract(path, clean, report) {
  const file = path.replace(/^frontend\/src\//,"")
  const counts = {}
  const allowed = baseline[file] ?? {}
  function count(rule, match) {
    counts[rule] = (counts[rule] ?? 0) + 1
    if (counts[rule] > (allowed[rule] ?? 0)) report(rule, match)
  }
  if (!rawExceptions.has(file) && !file.startsWith("components/ui/")) {
    for (const match of clean.matchAll(/<button(?=[\s/>])(?:[^>"']|"[^"]*"|'[^']*')*>|\b(?:h|createElement|createVNode)\s*\(\s*["']button["']/gi))
      count("raw-button-tag", match)
  }
  for (const match of clean.matchAll(legacy)) count("legacy-button-class", match)

  function colors(text, start) {
    for (const match of text.matchAll(hex)) {
      if (!brand(match[0])) continue
      match.index += start
      count("hardcoded-button-color", match)
    }
  }
  // Inspect style blocks separately: Vue :disabled is a binding, not a selector.
  function styles(css, offset) {
    const parents = []
    for (const match of css.matchAll(/([^{}]*)([{}])/g)) {
      const [, body, boundary] = match
      const split = boundary === "{" ? body.lastIndexOf(";") + 1 : body.length
      const declarations = body.slice(0,split)
      const selector = parents.join(" ")
      const index = offset + match.index
      if (/(?:button|\bbtn\b|data-kind|data-action|\.primary\b|\.danger\b)/i.test(selector) || selector.match(legacy))
        colors(declarations,index)
      const target = selector.replace(/:(?:not|has)\([^)]*\)/g,"")
      if (!target.includes("::placeholder") && /:disabled\b|\[disabled\]/i.test(target) && broken(declarations))
        report("broken-disabled-style",{ index, 0:declarations })
      if (boundary === "{") parents.push(body.slice(split).trim())
      else parents.pop()
    }
  }
  if (/<style\b/i.test(clean)) {
    for (const block of clean.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi))
      styles(block[1],block.index + block[0].indexOf(">") + 1)
  } else if (/\.(?:css|less|scss)$/.test(file) || !/<(?:template|script)\b/i.test(clean)) {
    styles(clean,0)
  }

  const lower = clean.replace(/[A-Z]/g, c => c.toLowerCase())
  let previous
  for (const match of clean.matchAll(tags)) {
    const [tag,name] = match
    const start = match.index + tag.length
    const end = tag.endsWith("/>") ? -1 : lower.indexOf("</"+name.toLowerCase()+">",start)
    const body = end < 0 ? "" : clean.slice(start,end)
    const label = body.replace(/<[^>]+>/g,"").trim()
    const whole = { index: match.index, 0: tag+body }
    for (const style of tag.matchAll(/\bstyle\s*=\s*(?:"[^"]*"|'[^']*')/gi))
      colors(style[0],match.index + style.index)
    if (/^(?:×|✕|&times;|&#(?:215|10005|x(?:d7|2715));)$/i.test(label) ||
        /[×✕]/.test(label) && /(?:aria-label|title)=["']关闭/.test(tag))
      report("handwritten-modal-close",whole)
    const handle = /^modules\/print\/Print(?:TemplateDesigner|LayoutEditor)\.vue$/.test(file) && /\bhandle\(/.test(tag) && label==="⋮⋮"
    if (!handle && /[⌄⌃⧉⊕⚙]|⋮⋮|\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(label))
      report("button-glyph-icon",whole)
    if (previous && /^(取消|关闭|我已保存)$/.test(label) &&
        !/<\/(?:footer|div|form|dialog|section|nav)\b/i.test(clean.slice(previous.end,match.index)) &&
        /<(?:footer\b|[^>]+\bclass=["'][^"']*(?:dialog-actions|footer|modal-actions|settings-actions))/i.test(clean.slice(0,previous.index).split(/<\/(?:footer|dialog)>/i).at(-1)))
      report("reversed-dialog-footer",{ index:previous.index, 0:clean.slice(previous.index,start+body.length) })
    previous = /\b(?:class|variant|data-kind)\s*=\s*["'][^"']*\b(?:primary|confirm|danger)\b/i.test(tag) || /^(?:确定|确认|保存|提交)/.test(label)
      ? { index:match.index, end:start+body.length } : undefined
  }
  return counts
}
