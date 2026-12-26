// Pure and incremental: caller supplies a complete file and optionally its changed line numbers.
// Inspect whole tags so changing one line in a multiline button cannot hide a violation.
export function checkConstitution(path, source, changedLines) {
  const changes = changedLines && new Set(changedLines)
  const clean = source.replace(/<!--[\s\S]*?-->|\/\*[\s\S]*?\*\/|^\s*\/\/[^\n]*/gm, comment => comment.replace(/[^\n]/g, ' '))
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
    if (/(?:⚙|齿轮|列设置|gear)/i.test(m[0]) && /(?:position\s*:\s*(absolute|fixed)|floating-gear|gear-anchor)/i.test(m[0]))
      report('floating-gear', m)
  }
  for (const m of clean.matchAll(/(?:gear|column-settings|header-dock)[^{}]*\{[^{}]*position\s*:\s*(?:absolute|fixed)/gi)) {
    report('floating-gear', m)
  }
  for (const m of clean.matchAll(/\b(?:crypto\s*(?:\??\.\s*(?:randomUUID\s*(?:\?\.)?\s*\(|subtle\b)|\[\s*['"](?:randomUUID|subtle)['"]\s*\])|navigator\s*(?:\??\.\s*locks\b|\[\s*['"]locks['"]\s*\]))/g)) {
    report('secure-context-api', m)
  }
  return findings
}
