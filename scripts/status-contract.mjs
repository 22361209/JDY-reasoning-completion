import { readFileSync, readdirSync } from "node:fs"
import { createRequire } from "node:module"
import { STATUS_REGISTRY, statusKey } from "../frontend/src/shared/standards/status/statusRegistry.ts"

const frontend = createRequire(new URL("../frontend/package.json", import.meta.url))
const { parse, parseExpression } = frontend("@babel/parser")
const { parse: template } = frontend("@vue/compiler-dom")
const postcss = frontend("postcss")
const root = new URL("../frontend/src/", import.meta.url)
const privateName = /^(?:(?:[\w]+-)*(?:status-(?:badge|stamp|pill|chip|tag)|doc-status|sp-stamp|kit-badge|uc-stamp|release-tag)|badge|stamp|ir-result|master-data-import-status|master-data-import-row-state)(?:--?[\w-]+)?$/
const banned = /^(?:未审核|待审|已禁用)$/
const needsCode = /resolve(?:Document)?Status|未审核|待审(?!核)|已禁用|\\u|\\x|['"`]\s*\+/
const marker = /data-tone|status|badge|stamp|row-state|release-tag|ir-result|\.welding|&#|&[a-z]+;/i
const relevant = source => marker.test(source) || needsCode.test(source)
const domains = new Set(Object.keys(STATUS_REGISTRY).map(key => key.split(".")[0]))
const syntax = { sourceType:"module", plugins:["typescript"] }
function literal(node) {
  if (node?.type === "StringLiteral") return node.value
  if (node?.type === "TemplateLiteral" && !node.expressions.length) return node.quasis[0].value.cooked
  if (node?.type === "BinaryExpression" && node.operator === "+") {
    const left = literal(node.left), right = literal(node.right)
    if (left !== undefined && right !== undefined) return left + right
  }
  if (node?.type === "TSAsExpression" || node?.type === "TSSatisfiesExpression") return literal(node.expression)
}
const propName = prop => prop.key?.name ?? literal(prop.key)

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
  if (parents.some(x => x.type === "ObjectProperty" && propName(x) === "value")) return false
  if (inTemplate) return true
  return parents.some(ancestor => {
    switch (ancestor.type) {
      case "VariableDeclarator": return /status|state|label|badge|stamp|tone/i.test(ancestor.id.name)
      case "ObjectProperty": return /(?:[Ss]tatus|[Ss]tate|[Ll]abel|[Tt]ext|^[A-Z_]+$)/.test(ancestor.key.name ?? ancestor.key.value ?? "")
      case "FunctionDeclaration": return /status|state|label|badge|stamp/i.test(ancestor.id?.name)
      case "CallExpression": return /^(status|resolveStatus)$/.test(ancestor.callee.name)
      default: return false
    }
  })
}

export function checkStatus(file, source) {
  const hits = []
  const constants = new Map()
  const resolve = node => {
    if (node?.type === "Identifier") return constants.get(node.name)
    if (node?.type === "BinaryExpression" && node.operator === "+") {
      const a=resolve(node.left), b=resolve(node.right)
      if (a !== undefined && b !== undefined) return a+b
    }
    return literal(node)
  }
  const protectedProperty = prop => /^(?:color$|background|--status-|border(?!-?radius|(?:-?(?:top|bottom))?-?(?:left|right)-?radius))/i.test(prop)
  const add = (rule, value) => hits.push({rule, file, value})
  const term = text => { if (banned.test(text?.trim())) add("banned-synonym-status",text) }
  const key = (value, domain) => {
    if (value === undefined) return
    if (!/^(?:[a-zA-Z]+\.)?[a-zA-Z_0-9]+$/.test(value) || domain && !domains.has(domain) || !statusKey(value, domain))
      add("unregistered-status-term", value)
  }
  const staticKeys = (node, domain) => {
    if (node?.type === "ConditionalExpression") {
      staticKeys(node.consequent, domain)
      staticKeys(node.alternate, domain)
    } else if (node?.type === "LogicalExpression") {
      if (node.operator !== "&&") staticKeys(node.left, domain)
      staticKeys(node.right, domain)
    } else if (["TSAsExpression","TSSatisfiesExpression","TSNonNullExpression"].includes(node?.type)) {
      staticKeys(node.expression, domain)
    } else key(literal(node), domain)
  }
  const classes = value => {
    for (const name of value?.split(/\s+/) ?? [])
      if (privateName.test(name.replace(/-+$/,"")) && !/^badge-(?:count|number|unread)$/.test(name)) add("ad-hoc-status-badge",name)
  }
  function classValue(node) {
    if (!node) return
    if (node.type === "BinaryExpression" && node.operator === "+" && resolve(node) === undefined) {
      classValue(node.left)
      classValue(node.right)
    } else if (node.type === "ArrayExpression") node.elements.forEach(classValue)
    else if (["TSAsExpression","TSSatisfiesExpression"].includes(node.type)) classValue(node.expression)
    else if (node.type === "ConditionalExpression") {
      classValue(node.consequent)
      classValue(node.alternate)
    } else if (node.type === "LogicalExpression") {
      if (node.operator !== "&&") classValue(node.left)
      classValue(node.right)
    } else if (node.type === "ObjectExpression") {
      for (const prop of node.properties) {
        if (prop.computed) classValue(prop.key)
        else if (prop.type === "SpreadElement") classValue(prop.argument)
        else classes(propName(prop))
      }
    } else if (node.type === "TemplateLiteral") {
      node.quasis.forEach(part=>classes(part.value.cooked))
      node.expressions.forEach(classValue)
    } else if (node.type === "SpreadElement") classValue(node.argument)
    else classes(resolve(node))
  }
  function inlineStyle(node,standard) {
    if (!node) return
    if (node.type === "ObjectExpression") {
      for (const prop of node.properties) {
        if (prop.type==="SpreadElement") inlineStyle(prop.argument,standard)
        const name = prop.computed ? resolve(prop.key) : propName(prop)
        if (name && (name.startsWith("--erp-status-") || standard && protectedProperty(name))) add("ad-hoc-status-badge",name)
      }
    } else if (node.type==="ArrayExpression") node.elements.forEach(item=>inlineStyle(item,standard))
    else if (node.type==="ConditionalExpression") {
      inlineStyle(node.consequent,standard)
      inlineStyle(node.alternate,standard)
    } else if (node.type==="LogicalExpression") {
      inlineStyle(node.left,standard)
      inlineStyle(node.right,standard)
    } else {
      const css=resolve(node) ?? (node.type==="TemplateLiteral" ? node.quasis.map(q=>q.value.cooked).join("x") : "")
      if (css) style("x{"+css+"}",false,standard)
    }
  }
  function inspect(code, expr = false, mode = "", domain) {
    if (!mode && !needsCode.test(code) && (expr || !marker.test(code) || !/const\s+\w+\s*=\s*["\x27\x60]/.test(code))) return
    const tree = expr ? parseExpression(code,syntax) : parse(code,syntax)
    if (mode === "status") staticKeys(tree,domain)
    if (mode === "class") classValue(tree)
    if (mode.startsWith("style")) inlineStyle(tree,mode==="style-status")
    visit(tree,(node,parents)=>{
      if (!expr && node.type==="VariableDeclarator" && parents.at(-1)?.kind==="const" && node.id.name) {
        const value=resolve(node.init)
        if (value!==undefined) constants.set(node.id.name,value)
      }
      if (mode.startsWith("bind") && node.type === "ObjectExpression") {
        const local = node.properties.find(p=>propName(p)==="domain")
        for (const p of node.properties) {
          if (propName(p)==="style") inlineStyle(p.value,mode==="bind-status")
          if (propName(p)==="class") classValue(p.value)
          if (mode==="bind-status" && propName(p)==="status") staticKeys(p.value,literal(local?.value) ?? domain)
        }
      }
      if (node.type === "CallExpression" || node.type === "OptionalCallExpression") {
        const name = node.callee.name ?? node.callee.property?.name
        if (name === "resolveStatus" || name === "resolveDocumentStatus")
          staticKeys(node.arguments[0],name==="resolveDocumentStatus" ? "doc" : literal(node.arguments[1]))
      }
      const text = literal(node)
      if (mode !== "value" && text && banned.test(text.trim()) && displayLiteral(node,parents,expr)) term(text)
    })
  }
  function style(css, component = false, inline = false) {
    if (!inline && !marker.test(css)) return
    const ast = postcss.parse(css)
    if (file !== "styles/tokens.css") ast.walkDecls(/^--erp-status-/,decl=>add("ad-hoc-status-badge",decl.prop))
    if (component) return
    ast.walkRules(rule=>{
      const selector = rule.selector.replace(/\/\*[\s\S]*?\*\//g,"")
      const target=selector.replace(/:not\([^()]*\)/g,"")
      // Feedback notices are a separate component, never status badges.
      if (file==="components/ui/AppFeedbackHost.vue" && /^\.app-notice\[data-tone=(error|warn|success)\]$/.test(target)) return
      if (inline || /\[data-tone\b|\.erp-status-(?:stamp|badge)\b/.test(target)) {
        rule.walkDecls(decl=>{ if (protectedProperty(decl.prop)) add("ad-hoc-status-badge",decl.prop) })
      }
      for (const [,name] of selector.matchAll(/\.([\w-]+)/g)) {
        // Frozen shell layout hook only. No extra declarations or nested rules.
        if (file === "styles/shell.css" && selector.trim() === ".workbench .standard-doc .document-command-actions .uc-stamp"
            && rule.nodes.map(n=>n.toString()).join(";") === "font-size:14px;padding-inline:4px;margin-inline:2px") continue
        if (!["erp-status-stamp","erp-status-badge","badge"].includes(name)) classes(name)
      }
      if (/\.welding\s+\.tag\b/.test(selector)) add("ad-hoc-status-badge","welding .tag")
    })
  }
  if (file.endsWith(".css")) style(source)
  else if (file.endsWith(".vue")) {
    const component = /^components\/ui\/Status(?:Stamp|Badge)\.vue$/.test(file)
    const html = source.replace(/<!--[\s\S]*?-->/g,"").replace(/<(script|style)\b[^>]*>([\s\S]*?)<\/\1>/gi,(_,tag,code)=>{
      if (tag === "script") inspect(code)
      else style(code,component)
      return ""
    })
    if (component || (!relevant(html) && !constants.size)) return hits
    function scan(node) {
      if (node.type === 2) term(node.content)
      if (node.type === 5) inspect(node.content.content,true)
      if (node.type === 1) {
        const standard = /^status-?(badge|stamp)$/i.test(node.tag)
        const boundDomain = node.props.find(p=>p.name==="bind" && p.arg?.content==="domain")?.exp
        const domain = node.props.find(p=>p.name==="domain")?.value?.content ??
          (standard && boundDomain ? literal(parseExpression(boundDomain.content,syntax)) : undefined)
        const count = node.children.length===1 && /^(?:\d+|(?:\w+\.)*\w*(?:count|total|length))$/i.test(
          (node.children[0].content?.content ?? node.children[0].content ?? "").toString().trim())
        for (const p of node.props) {
          if (p.type === 6) {
            const value = p.value?.content
            if (p.name === "style" && value) style("x{"+value+"}",false,standard)
            if (p.name === "class") classes(count ? value?.split(/\s+/).filter(n=>n!=="badge").join(" ") : value)
            if (standard && p.name === "status") key(value,domain)
            if (["label","status","status-label"].includes(p.name)) term(value)
          } else if (p.exp && p.name === "bind") {
            const attr = p.arg?.content
            const mode = !attr ? (standard ? "bind-status" : "bind") :
              attr === "style" ? (standard ? "style-status" : "style") :
              attr === "class" ? "class" :
              standard && attr === "status" ? "status" : ""
            if (attr !== "value" || needsCode.test(p.exp.content)) inspect(p.exp.content,true,attr==="value" ? "value" : mode,domain)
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
    const borders = [bg,"#f2f5f8","#ffffff"].map(surface=>contrast(border,surface))
    results[tone] = {fg,bg,border,borders,pill:contrast(fg,bg),white:contrast(fg,"#ffffff")}
    if (Math.min(results[tone].pill,results[tone].white)<4.5 || Math.min(...borders)<3)
      throw Error("wcag-status-contrast: "+tone)
  }
  return results
}

export function statusInventory() {
  const hits = []
  for (const file of readdirSync(root,{recursive:true})) {
    if (!/\.(?:vue|css|[cm]?[jt]s)$/.test(file) || file.endsWith(".test.mjs")) continue
    const source = readFileSync(new URL(file,root),"utf8")
    if (relevant(source))
      hits.push(...checkStatus(file,source))
  }
  return hits
}
