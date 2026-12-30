import { readFileSync, readdirSync } from "node:fs"
import { createRequire } from "node:module"
import { STATUS_REGISTRY, statusKey } from "../frontend/src/shared/standards/status/statusRegistry.ts"

const frontend = createRequire(new URL("../frontend/package.json", import.meta.url))
const { parse, parseExpression } = frontend("@babel/parser")
const { parse: template } = frontend("@vue/compiler-dom")
const root = new URL("../frontend/src/", import.meta.url)
const privateName = /^(?:(?:[\w]+-)*(?:status-(?:badge|stamp|pill|chip|tag)|doc-status|sp-stamp|kit-badge|uc-stamp|release-tag)|badge|stamp|ir-result|master-data-import-status|master-data-import-row-state)(?:--?[\w-]+)?$/
const banned = /^(?:未审核|待审|已禁用)$/
const needsCode = /resolveStatus|未审核|待审(?!核)|已禁用/
const domains = new Set(Object.keys(STATUS_REGISTRY).map(key => key.split(".")[0]))
const syntax = { sourceType:"module", plugins:["typescript"] }
const literal = node => node?.type === "StringLiteral" ? node.value :
  node?.type === "TemplateLiteral" && !node.expressions.length ? node.quasis[0].value.cooked : undefined

function visit(node, fn, parents = []) {
  if (!node?.type) return
  fn(node, parents)
  parents.push(node)
  for (const key of Object.keys(node)) {
    if (["loc","leadingComments","trailingComments","innerComments","comments","extra"].includes(key)) continue
    const child = node[key]
    if (Array.isArray(child)) child.forEach(item => visit(item, fn, parents))
    else if (child?.type) visit(child, fn, parents)
  }
  parents.pop()
}

// Raw values used to compare backend results, or as input keys, are not UI labels.
function displayLiteral(node, parents, inTemplate) {
  const p = parents.at(-1)
  if (p?.type === "BinaryExpression" || p?.type === "ObjectProperty" && p.key === node) return false
  if (inTemplate) return true
  return parents.some(ancestor => {
    switch (ancestor.type) {
      case "VariableDeclarator": return /status|state|label|badge|stamp|tone/i.test(ancestor.id.name)
      case "ObjectProperty": return /status|state|label|text|^[A-Z_]+$/i.test(ancestor.key.name ?? ancestor.key.value ?? "")
      case "FunctionDeclaration": return /status|state|label|badge|stamp/i.test(ancestor.id?.name)
      case "CallExpression": return /^(status|resolveStatus)$/.test(ancestor.callee.name)
      default: return false
    }
  })
}

export function checkStatus(file, source) {
  const hits = []
  const add = (rule, value) => hits.push({rule, file, value})
  const term = text => { if (banned.test(text?.trim())) add("banned-synonym-status",text) }
  const key = (value, domain) => {
    if (value === undefined) return
    if (!/^(?:[a-z]+\.)?[a-zA-Z_0-9]+$/.test(value) || domain && !domains.has(domain) || !statusKey(value, domain))
      add("unregistered-status-term", value)
  }
  const staticKeys = (node, domain) => {
    if (node?.type === "ConditionalExpression") {
      staticKeys(node.consequent, domain)
      staticKeys(node.alternate, domain)
    } else key(literal(node), domain)
  }
  const classes = value => {
    for (const name of value?.split(/\s+/) ?? [])
      if (privateName.test(name)) add("ad-hoc-status-badge",name)
  }
  function inspect(code, expr = false, mode = "", domain) {
    if (!mode && !needsCode.test(code)) return
    const tree = expr ? parseExpression(code,syntax) : parse(code,syntax)
    if (mode === "status") staticKeys(tree,domain)
    visit(tree,(node,parents)=>{
      if (node.type === "CallExpression" && node.callee.name === "resolveStatus")
        staticKeys(node.arguments[0],literal(node.arguments[1]))
      const text = literal(node)
      if (mode === "class") {
        classes(text)
        if (node.type === "ObjectProperty") classes(node.key.name)
      }
      if (text && banned.test(text.trim()) && displayLiteral(node,parents,expr)) term(text)
    })
  }
  function style(css) {
    const clean = css.replace(/\/\*[\s\S]*?\*\//g,"")
    for (const [,selector, declarations] of clean.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      for (const [,name] of selector.matchAll(/\.([\w-]+)/g)) {
        // The frozen shell's single compact layout hook has no color declarations.
        if (file === "styles/shell.css" && selector.trim() === ".workbench .standard-doc .document-command-actions .uc-stamp"
            && declarations.trim() === "font-size:14px; padding-inline:4px; margin-inline:2px;") continue
        if (name === "erp-status-stamp" || name === "erp-status-badge") {
          if (/(?:color|background|--status-|border\s*:)/i.test(declarations)) add("ad-hoc-status-badge",name)
        } else classes(name)
      }
      if (/\.welding\s+\.tag\b/.test(selector)) add("ad-hoc-status-badge","welding .tag")
    }
  }
  if (file.endsWith(".css")) style(source)
  else if (file.endsWith(".vue")) {
    const component = /^components\/ui\/Status(?:Stamp|Badge)\.vue$/.test(file)
    const html = source.replace(/<!--[\s\S]*?-->/g,"").replace(/<(script|style)\b[^>]*>([\s\S]*?)<\/\1>/gi,(_,tag,code)=>{
      if (tag === "script") inspect(code)
      else if (!component) style(code)
      return ""
    })
    if (component || !/status|badge|stamp|release-tag|ir-result|未审核|待审(?!核)|已禁用/i.test(html)) return hits
    function scan(node) {
      if (node.type === 2) term(node.content)
      if (node.type === 5) inspect(node.content.content,true)
      if (node.type === 1) {
        const standard = /^status-?(badge|stamp)$/i.test(node.tag)
        const domain = node.props.find(p=>p.name==="domain")?.value?.content
        for (const p of node.props) {
          if (p.type === 6) {
            const value = p.value?.content
            if (p.name === "class") classes(value)
            if (standard && p.name === "status") key(value,domain)
            if (["label","status","status-label"].includes(p.name)) term(value)
          } else if (p.exp && p.name === "bind") {
            const attr = p.arg?.content
            const mode = attr === "class" && /badge|stamp|status|release-tag|ir-result/.test(p.exp.content) ? "class" :
              standard && attr === "status" ? "status" : ""
            inspect(p.exp.content,true,mode,domain)
          }
        }
      }
      node.children?.forEach(scan)
    }
    scan(template(html))
  } else inspect(source)
  return hits
}

export function contrast(a,b) {
  function luminance(hex) {
    const [r,g,b] = hex.slice(1).match(/../g).map(pair=>{
      const c = parseInt(pair,16)/255
      return c <= 0.04045 ? c/12.92 : ((c+0.055)/1.055)**2.4
    })
    return 0.2126*r + 0.7152*g + 0.0722*b
  }
  const x = luminance(a), y = luminance(b)
  return (Math.max(x,y)+0.05)/(Math.min(x,y)+0.05)
}

export function statusPalette(css) {
  const tones = ["pending","success","info","warning","danger","neutral"]
  const results = {}
  const clean = css.replace(/\/\*[\s\S]*?\*\//g,"")
  for (const tone of tones) {
    const [fg,bg,border] = ["fg","bg","border"].map(part=>{
      const tokens = [...clean.matchAll(new RegExp("--erp-status-"+tone+"-"+part+"\\s*:\\s*([^;}]+)","g"))]
      const value = tokens[0]?.[1].trim()
      if (tokens.length !== 1 || !/^#[a-f0-9]{6}$/i.test(value)) throw Error("wcag-status-contrast: "+tone+" "+part)
      return value
    })
    results[tone] = {fg,bg,border,pill:contrast(fg,bg),white:contrast(fg,"#ffffff")}
    if (Math.min(results[tone].pill,results[tone].white)<4.5 || border===bg)
      throw Error("wcag-status-contrast: "+tone)
  }
  return results
}

export function statusInventory() {
  const hits = []
  for (const file of readdirSync(root,{recursive:true})) {
    if (!/\.(?:vue|css|[cm]?[jt]s)$/.test(file) || file.endsWith(".test.mjs")) continue
    const source = readFileSync(new URL(file,root),"utf8")
    if (/status|stamp|badge|release-tag|ir-result|未审核|待审(?!核)|已禁用|\.welding/i.test(source))
      hits.push(...checkStatus(file,source))
  }
  return hits
}
