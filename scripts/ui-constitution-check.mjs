import { buttonContract } from "./button-contract.mjs"

export function cleanSource(source) {
  return source.replace(/<!--[\s\S]*?-->|\/\*[\s\S]*?\*\/|^\s*\/\/[^\n]*/gm, comment => comment.replace(/[^\n]/g, ' '))
}

// Pure and incremental: caller supplies a complete file and optionally its changed line numbers.
// Inspect whole tags so changing one line in a multiline button cannot hide a violation.
export function checkConstitution(path, source, changedLines) {
  const changes = changedLines && new Set(changedLines)
  const clean = cleanSource(source)
  const findings = []
  const lineStarts = [0]
  for (const match of clean.matchAll(/\n/g)) lineStarts.push(match.index + 1)
  function line(offset) {
    let lo = 0, hi = lineStarts.length
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1
      if (lineStarts[mid] <= offset) lo = mid
      else hi = mid
    }
    return lo + 1
  }
  function report(rule, match) {
    const start = line(match.index), end = line(match.index + match[0].length - 1)
    for (let i = start; i <= end; i++) {
      if (!changes || changes.has(i)) {
        findings.push({ path, line: i, rule })
        break
      }
    }
  }
  if (!/^(?:frontend\/src\/)?components\/table\/TableCore\.vue$/.test(path)) {
    for (const m of clean.matchAll(/<table(?=[\s/>])/gi)) report('native-table', m)
  }
  for (const m of clean.matchAll(/<(?:app-?button|button)\b(?:[^>"']|"[^"]*"|'[^']*')*?(?:\/>|>[\s\S]*?<\/(?:app-?button|button)>)/gi)) {
    if (/(?:打印|导出|引出|(?:data-action|@click|aria-label|title)\s*=\s*["'](?:print|export)\b|>\s*(?:print|export)\b)/i.test(m[0]) &&
        /(?:variant|data-kind|class)\s*=\s*(?:"[^"]*\bprimary\b[^"]*"|'[^']*\bprimary\b[^']*')/i.test(m[0]))
      report('primary-output', m)
    if (/(?:Document|Form)\.vue$/.test(path) && /(?:data-action=["']create["']|[+＋]\s*新增)/.test(m[0]) &&
        /(?:variant|class|data-kind)=["'][^"']*\bprimary\b/.test(m[0])) report('primary-document-create', m)
    if (/(?:⚙|齿轮|列设置|gear)/i.test(m[0]) && /(?:position\s*:\s*(absolute|fixed)|floating-gear|gear-anchor)/i.test(m[0]))
      report('floating-gear', m)
  }
  for (const m of clean.matchAll(/(?:gear|column-settings|header-dock)[^{}]*\{[^{}]*position\s*:\s*(?:absolute|fixed)/gi)) {
    report('floating-gear', m)
  }
  for (const m of clean.matchAll(/\b(?:crypto\s*(?:\??\.\s*(?:randomUUID\s*(?:\?\.)?\s*\(|subtle\b)|\[\s*['"](?:randomUUID|subtle)['"]\s*\])|navigator\s*(?:\??\.\s*locks\b|\[\s*['"]locks['"]\s*\]))/g)) {
    report('secure-context-api', m)
  }
  for (const m of clean.matchAll(/⚙|&#(?:9881|x2699);|\\(?:u2699|2699\b)/gi)) report('native-gear', m)
  for (const m of clean.matchAll(/(?:复制本?行|entry-copy-line|row-copy|duplicate(?:Row|Line)\(|\bcopyLine\b|@copy-line\b|data-action=["'](?:duplicate|copy)["'])/g))
    report('copy-row', m)
  for (const m of clean.matchAll(/<p\b[^>]*(?:activePendingTodo|activeStockAlertProduct|pageFilterLabels|list-\w+-context)[^>]*>|<p>\s*\{\{\s*definition\.description\s*\}\}|查看全部请从功能导航/g))
    report('list-banner', m)
  for (const m of clean.matchAll(/repeating-linear-gradient\(\s*(?:90deg|to right)[^;{}]*?\d+px\s*\)/gi))
    report('fake-columns', m)
  for (const m of clean.matchAll(/\.(?:work-tab|home-tab|business-tabs)\s*\{[^{}]*\}/g)) {
    if (/flex-shrink:\s*1|overflow-x:\s*(hidden|clip)|flex-wrap:\s*wrap/.test(m[0])) report('tab-collision', m)
  }
  for (const m of clean.matchAll(/(?:\bbackground(?:-color)?|--[\w-]*(?:create|button|btn|primary)[\w-]*)\s*:\s*[^;{}"']+/gi)) {
    if (greenFill(m[0])) report('green-button', m)
  }
  for (const m of clean.matchAll(/<input\b[^>]*\bv-model(?:\.trim)?\s*=\s*["'](?:form|doc)\.(?:remark|planReason)["'][^>]*>/gi))
    report('single-line-document-remark', m)
  for (const m of clean.matchAll(/[^{}]*\[data-field=["']remark["']\][^{}]*\{[^{}]*\}/g)) {
    if (/grid-column\s*:\s*(?!\s*1\s*\/\s*-1\s*[;}])[^;}]+|resize\s*:\s*(?:none|vertical|horizontal)/.test(m[0]))
      report('restricted-document-remark', m)
  }
  if (!path.endsWith(".test.mjs")) buttonContract(path, clean, report)
  return findings
}

// Resolve literal paint values and semantic button tokens. Status text is allowed.
function greenFill(declaration) {
  const value = declaration.slice(declaration.indexOf(':') + 1)
  if (/\b(?:green|limegreen|seagreen|mediumseagreen|forestgreen)\b|var\(\s*--[\w-]*(?:success|green)\b/i.test(value)) return true
  for (const m of value.matchAll(/hsla?\(\s*([\d.]+)(?:deg)?[,\s]+([\d.]+)%[,\s]+([\d.]+)%/gi)) {
    if (+m[1] >= 85 && +m[1] <= 165 && +m[2] >= 30 && +m[3] < 90) return true
  }
  for (const m of value.matchAll(/#([\da-f]{3,8})\b|rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/gi)) {
    const hex = m[1]
    const [r, g, b] = hex ? (hex.length < 5 ? [...hex].map(c => parseInt(c+c,16))
      : hex.match(/../g).map(c => parseInt(c,16))) : m.slice(2).map(Number)
    if (g > r && g > b && g - r > 35 && g - b >= 12) return true
  }
  return false
}
