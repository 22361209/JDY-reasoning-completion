import { readFileSync } from "node:fs"

const baseline = JSON.parse(readFileSync(new URL("../config/button-legacy-baseline.json", import.meta.url)))
// One exemption per existing responsibility. Never exempt an entire file, even
// inside components/ui. ActionBar uses AppButton throughout.
const nativeControls = new Map([
  ["components/ui/AppButton.vue",["app-button menu-trigger","app-button"]],
  ["components/ui/ModalClose.vue",["modal-close"]],
  ["components/EntryRowActions.vue",["emit('add')","emit('remove')"]],
  ["app/App.vue",[
    "navCollapsed = !navCollapsed","selectModule(module.name)","selectWorkTab(tab.id)",
    "switchAccountSetFromMenu","openAccountSetSettings","closeShellMenus(); passwordChangeDialogRef?.openPasswordDialog()",
    "switchWorkspace()","logoutCurrentUser","closeNavigation","layout()","openEntry(apiTokensEntry)",
    "openEntry(entry)","openQueryEntry(entry)","selectWorkTab('home')","scrollTabs(-1)","selectWorkTab(tab.id)",
    "requestTabClose(tab.id)","scrollTabs(1)","tabs.clearOverflow","tabs.cancelClose","closePendingTabWithoutSaving"
  ]],
  ["modules/quality/DrawingBalloonCanvas.vue",["rotate","zoom(0.75)","zoom(1.5)","fit"]],
  ["modules/production/welding-sop-core/SopPhoto.vue",["select(i)"]],
  ["modules/print/PrintLayoutEditor.vue",[
    "preset(key)","rotate","p.copyLabels.splice(i,1);p.copies--;edit()","p.copyLabels.push('第 '+(++p.copies)+' 联');edit()",
    "handle(l.header.fields,i)","handle(t.columns,i)","handle(s.slots,i)","s.slots.splice(i,1);edit()","add"
  ]],
  ["modules/print/PrintTemplateDesigner.vue",[
    "emit('copy')","upgrade","handle(layout.header.fields,i)","balance","handle(layout.table.columns,i)",
    "handle(layout.signatures.slots,i)","addSignatures"
  ]]
])
// Retired names have no budget, even inside files with unrelated legacy classes.
const retired = /(?<![\w-])(?:erp-settings-button|uc-link|kit-link|doc-link|sp-link|grid-link|list-cell-link|report-source-link|source-line-link|downstream-doc-link)(?![\w-])/g
const legacy = /(?<![\w-])(?:uc-btn|primary-action|danger-action|qw-primary|mw-primary|sp-danger)(?![\w-])/g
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

function disabledButton(selector) {
  const target=selector.replace(/\s+&/g,"").replace(/:(?:not|has)\([^)]*\)/gi,"")
    .replace(/:(?:is|where)\(([^()]*)\)(:disabled|\[disabled\])?/gi,
      (_,list,state="")=>list.split(",").map(item=>item+state).join(","))
  return target.split(",").some(part=>{
    if (part.includes("::placeholder")) return false
    const disabled=part.search(/:disabled\b|\[disabled\]/i)
    if (disabled<0) return false
    const element=part.slice(0,disabled).trim().split(/[\s>+~]+/).at(-1)
    return !/^(?:input|textarea|select|option|fieldset)(?![\w-])/i.test(element)
  })
}

function attributes(tag) {
  const attrs=new Map()
  for (const [,key,,quoted,bare] of tag.matchAll(/\s+([^\s=/>]+)(?:\s*=\s*(?:(["'])(.*?)\2|([^\s>]+)))?/gs))
    attrs.set(key.toLowerCase(),quoted ?? bare ?? "")
  return attrs
}

// HTML named references whose decoded characters are in the glyph/close rules.
// Decode once so escaped literal examples such as &amp;phone; stay text.
const symbols = {
  times:"×", phone:"☎", boxbox:"⧉", CirclePlus:"⊕", oplus:"⊕", vellip:"⋮",
  clubs:"♣", clubsuit:"♣", diamondsuit:"♦", diams:"♦", hearts:"♥", heartsuit:"♥",
  spades:"♠", spadesuit:"♠", male:"♂", female:"♀", COPY:"©", copy:"©", REG:"®",
  reg:"®", circledR:"®", TRADE:"™", trade:"™", blacksquare:"▪", squarf:"▪", squf:"▪",
  EmptySmallSquare:"◻", EmptyVerySmallSquare:"▫", FilledSmallSquare:"◼", FilledVerySmallSquare:"▪",
  cudarrr:"⤵", harr:"↔", LeftRightArrow:"↔", leftrightarrow:"↔", hookleftarrow:"↩",
  hookrightarrow:"↪", larrhk:"↩", rarrhk:"↪", UpDownArrow:"↕", updownarrow:"↕", varr:"↕",
  LowerLeftArrow:"↙", swarr:"↙", swarrow:"↙", LowerRightArrow:"↘", searr:"↘", searrow:"↘",
  UpperLeftArrow:"↖", nwarr:"↖", nwarrow:"↖", UpperRightArrow:"↗", nearr:"↗", nearrow:"↗"
}
function decode(text) {
  return text.replace(/&(?:#(x[\da-f]+|\d+)|([a-z]+));/gi,(entity,digits,name)=>{
    if (name) return Object.hasOwn(symbols,name) ? symbols[name] : entity
    const n=/^x/i.test(digits) ? parseInt(digits.slice(1),16) : Number(digits)
    return n<=0x10ffff ? String.fromCodePoint(n) : "\ufffd"
  })
}

function unwrap(value) {
  let text=value.trim()
  while (text.startsWith("(") && text.endsWith(")")) {
    let depth=0
    for (let i=0;i<text.length-1;i++) {
      if (text[i]==="(") depth++
      if (text[i]===")" && --depth===0) return text
    }
    text=text.slice(1,-1).trim()
  }
  return text
}

// Resolve only direct condition matches and negations, never evaluate Vue code.
// An unrelated condition can take either branch while the button is disabled.
function disabledStyles(attrs, value) {
  const conditions=[]
  for (const [key,expr] of attrs) {
    if (!/^(?:(?:v-bind)?:)?(?:disabled|loading)$/.test(key)) continue
    const condition=key.includes(":") ? expr.trim() : "true"
    if (!/^(false|null|undefined|0)$/.test(condition)) conditions.push(condition)
  }
  const css=value.replace(/['"]/g,"").replace(/borderStyle/g,"border-style").replace(/backgroundColor/g,"background-color")
  if (!conditions.length) return false
  if (broken(css)) return true
  for (const [,expr] of css.matchAll(/\bopacity\s*:\s*([^,;{}]+)/gi)) {
    const ternary=unwrap(expr).match(/^([^?]+)\?([^:]+):(.+)$/s)
    if (!ternary) continue
    const [,test,yes,no]=ternary
    const normalize=s=>unwrap(s).replace(/^!\s*(.+)$/s,(_,operand)=>"!"+unwrap(operand))
    const branch=normalize(test)
    const inverse=/^!?[\w$.]+$/.test(branch) ? (branch.startsWith("!") ? branch.slice(1) : "!"+branch) : null
    for (const condition of conditions.map(normalize)) {
      if (condition!==inverse && broken("opacity:"+unwrap(yes))) return true
      if (condition!==branch && broken("opacity:"+unwrap(no))) return true
    }
  }
  return false
}

// Keep the same footer object across intervening wrappers, and discard it when
// that container closes. Attribute quotes may themselves contain '>' in Vue.
function* buttons(text) {
  const stack=[]
  const elements=/<(\/?)([a-z][\w.-]*)(?=[\s/>])(?:[^>"']|"[^"]*"|'[^']*')*>/gi
  for (const match of text.matchAll(elements)) {
    const [tag,closing,raw]=match
    const name=raw.toLowerCase()
    if (closing) {
      const index=stack.findLastIndex(frame=>frame.name===name)
      if (index>=0) stack.length=index
      continue
    }
    const parent=stack.at(-1)
    if (/^(?:button|app-?button)$/.test(name)) {
      const start=match.index+tag.length
      const end=tag.endsWith("/>") ? -1 : text.indexOf("</"+raw+">",start)
      const body=end<0 ? "" : text.slice(start,end)
      yield {tag,body,attrs:attributes(tag),index:match.index,footer:parent?.footer}
      continue
    }
    if (tag.endsWith("/>") || /^(?:input|br|img|hr|source|area|col|link|meta|wbr)$/.test(name)) continue
    const attrs=attributes(tag)
    const classes=attrs.get("class") ?? ""
    const footer=name==="footer" || /dialog-actions|footer|modal-actions|settings-actions/i.test(classes)
    stack.push({name,footer:parent?.footer ?? (footer ? {} : undefined)})
  }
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
  const exemptions=[...(nativeControls.get(file) ?? [])]
  const handles=new Set()
  for (const match of clean.matchAll(/<button(?=[\s/>])(?:[^>"']|"[^"]*"|'[^']*')*>|\b(?:h|createElement|createVNode)\s*\(\s*["']button["']/gi)) {
    const attrs=attributes(match[0])
    const primitive=file==="components/ui/AppButton.vue" || file==="components/ui/ModalClose.vue"
    const key=primitive ? attrs.get("class") : attrs.get("@click") ?? attrs.get("@click.stop") ?? attrs.get("v-bind")
    const i=exemptions.indexOf(key)
    if (i<0) count("raw-button-tag",match)
    else {
      exemptions.splice(i,1)
      if (key.startsWith("handle(")) handles.add(match.index)
    }
  }
  for (const match of clean.matchAll(retired)) report("legacy-button-class",match)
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
      if (broken(declarations) && disabledButton(selector))
        report("broken-disabled-style",{ index, 0:declarations })
      if (boundary === "{" && /\.link(?![\w-])/.test(body.slice(split)))
        report("legacy-button-class",{index:index+split,0:body.slice(split)})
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

  if (!/<(?:button|app-?button)(?=[\s/>])/i.test(clean)) return counts
  for (const {tag,body,attrs,index,footer} of buttons(clean)) {
    const whole={index,0:tag+body}
    const label=decode(body.replace(/<[^>]+>/g,"")).trim()
    for (const style of tag.matchAll(/\bstyle\s*=\s*(?:"[^"]*"|'[^']*')/gi))
      colors(style[0],index + style.index)
    for (const [key,value] of attrs) {
      if (/^(?:(?:v-bind)?:)?style$/.test(key) && disabledStyles(attrs,value))
        report("broken-disabled-style",whole)
    }
    if (attrs.get("class")?.split(/\s+/).includes("link") ||
        /(?:^|['"\x60\s{,])link(?=['"\x60\s:]|$)/.test(attrs.get(":class") ?? attrs.get("v-bind:class") ?? ""))
      report("legacy-button-class",whole)
    const tabClose=attrs.get("class")?.split(/\s+/).includes("tab-close")
    const close=[...attrs].some(([key,value])=>/^(?:(?:v-bind)?:)?(?:aria-label|title)$/.test(key) && /^\s*['"\x60]?\s*关闭/.test(value))
    const icon=/<(?:svg|img|i|[\w-]*icon)\b/i.test(body) || attrs.has("icon") || attrs.has(":icon") || !label
    const standardClose=file==="components/ui/ModalClose.vue" && attrs.get("class")==="modal-close"
    if (!standardClose && !tabClose && (/^[×✕]$/.test(label) || close && (/[×✕]/.test(label) || icon)))
      report("handwritten-modal-close",whole)
    if (!(handles.has(index) && label==="⋮⋮") && /[⌄⌃⧉⊕⚙]|⋮⋮|\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(label))
      report("button-glyph-icon",whole)
    if (!footer) continue
    if (footer.confirm && /^(取消|关闭|我已保存)$/.test(label))
      report("reversed-dialog-footer",{index:footer.confirm.index,0:clean.slice(footer.confirm.index,index+whole[0].length)})
    if (/\b(?:class|variant|data-kind)\s*=\s*["'][^"']*\b(?:primary|confirm|danger)\b/i.test(tag) || /^(?:确定|确认|保存|提交)/.test(label))
      footer.confirm=whole
  }
  return counts
}
