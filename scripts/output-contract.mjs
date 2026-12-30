import { readFileSync, readdirSync } from "node:fs"
import { createHash } from "node:crypto"
import { createRequire } from "node:module"
import { execFileSync } from "node:child_process"
import assert from "node:assert/strict"

const frontend = createRequire(new URL("../frontend/package.json",import.meta.url))
const { parse } = frontend("@babel/parser")
const { parse:template } = frontend("@vue/compiler-dom")
const root = new URL("../frontend/src/",import.meta.url)
const syntax = { sourceType:"module", attachComment:false, plugins:["typescript","jsx"] }
const outputs = /createObjectURL|download|createElement|print|\+|\[|\$\{|saveAs|runOutputTransfer|\\[ux]|&#|\.(csv|xlsx?|pdf|zip|docx?|json|html?)\b/i
const filename = /\.(?:csv|xlsx?|pdf|zip|docx?|json|html?)$/i
const global = new Set(["window","globalThis","self","document.defaultView","top","parent"])
const previewQuota = new Map([
  ["features/shipment-photo/usePhotoPreview.ts",1],
  ["modules/master-data/MasterDataRecordPage.vue",1],
  ["modules/mobile/qrScanner.ts",1],
  ["modules/mobile/useProduct.ts",1],
  ["modules/production/welding-sop-core/WeldingDesk.vue",2],
  ["modules/quality/InspectionReport.vue",3],
  ["modules/quality/MobileInspectionSheet.vue",1],
  ["modules/quality/QualityWorkbench.vue",2],
  ["modules/sales/catalog-core/CatalogPage.vue",1]
])
function walk(node, visit) {
  if (!node?.type || typeof node.type !== "string") return
  visit(node)
  for (const key in node) {
    if (key==="loc" || key==="extra" || key.endsWith("Comments") || key==="comments" || key==="tokens") continue
    const child = node[key]
    if (Array.isArray(child)) child.forEach(item => walk(item, visit))
    else if (child?.type) walk(child, visit)
  }
}

export function checkOutput(file, source) {
  if (file === "services/outputPipeline.ts" || !outputs.test(source)) return []
  const hits = [], aliases = new Map(), values = new Map(), objects = new Map()
  let previews = previewQuota.get(file) ?? 0
  const unwrap = n => ["TSNonNullExpression","TSAsExpression","TSSatisfiesExpression","TSTypeAssertion"].includes(n?.type) ? unwrap(n.expression) : n
  function literal(node) {
    const n = unwrap(node)
    if (n?.type==="Identifier") return values.get(n.name)
    if (n?.type==="StringLiteral") return n.value
    if (n?.type==="NumericLiteral") return String(n.value)
    if (n?.type==="TemplateLiteral") return n.quasis.map((x,i)=>x.value.cooked +
      (i<n.expressions.length ? literal(n.expressions[i])??"#" : "")).join("")
    if (n?.type==="BinaryExpression" && n.operator==="+") return (literal(n.left)??"#")+(literal(n.right)??"#")
  }
  const key = (n, computed) => computed ? literal(n) : n?.name ?? literal(n)
  function name(node) {
    const n = unwrap(node)
    if (!n) return ""
    if (n.type==="Identifier") return aliases.get(n.name) ?? n.name
    if (n.type.endsWith("MemberExpression")) return name(n.object)+"."+key(n.property,n.computed)
    if (n.type==="SequenceExpression") return name(n.expressions.at(-1))
    if (n.type.endsWith("CallExpression")) {
      const path = name(n.callee)
      if (path==="Object.assign") return name(n.arguments[0])
      if (path.endsWith(".bind")) return name(n.callee.object)
      if (/(?:^|\.)createElement(?:NS)?(?:\.call|\.apply)?$/.test(path)) {
        const {method,args} = invocation(n,path)
        if (literal(args[method==="createElementNS"?1:0])?.toLowerCase()==="a") return "@anchor"
      }
    }
    return ""
  }
  function bind(left, path) {
    if (left.type==="Identifier" && path) aliases.set(left.name,path)
    if (left.type==="AssignmentPattern") bind(left.left,path)
    if (left.type==="ObjectPattern") for (const p of left.properties)
      if (p.type==="ObjectProperty") bind(p.value,path+"."+key(p.key,p.computed))
  }
  function invocation(n,path) {
    const parts = path.replace(/\.(?:call|apply|bind)$/,"").split(".")
    const args = path.endsWith(".apply") ? unwrap(n.arguments[1])?.elements ?? [] :
      /\.(call|bind)$/.test(path) ? n.arguments.slice(1) : n.arguments
    return {method:parts.pop(), owner:parts.join("."), args}
  }
  function browserPrint(path) {
    if (path==="print") return true
    if (!path.endsWith(".print")) return false
    const owner = path.slice(0,-6)
    return global.has(owner) || /^(?:(?:window|globalThis|self)\.)+(?:window|globalThis|self)$/.test(owner) ||
      /(?:^|\.)(?:defaultView|contentWindow|top|parent|frames\.[^.]+)(?:\.(?:window|globalThis|self))*$/.test(owner)
  }
  function staticNavigation(node) {
    const n = unwrap(node)
    if (n.type!=="StringLiteral" && !(n.type==="TemplateLiteral" && !n.expressions.length)) return false
    const raw = literal(n)
    if (!/^(?:\/(?!\/)|https?:\/\/)/i.test(raw)) return false
    let url
    try { url = new URL(raw, "https://erp.local") }
    catch { return false }
    const isOutput = part => /(?:^|[/_-])(?:export|download|print)(?:[._/?#-]|$)/i.test(part) ||
      /\.(?:csv|xlsx?|pdf|zip|docx?|json|html?)(?:$|[/?#])/i.test(part)
    if (/\/api(?:\/|$)/i.test(url.pathname) || isOutput(url.pathname) || isOutput(url.hash.slice(1))) return false
    for (const [key,value] of url.searchParams) if (isOutput(key) || isOutput(value)) return false
    return true
  }
  function carriesDownload(node, seen=new Set()) {
    const n = unwrap(node)
    if (!n || seen.has(n)) return false
    seen.add(n)
    if (n.type==="Identifier") return carriesDownload(objects.get(n.name),seen)
    if (n.type==="ConditionalExpression") return carriesDownload(n.consequent,seen) || carriesDownload(n.alternate,seen)
    if (n.type==="LogicalExpression") return carriesDownload(n.left,seen) || carriesDownload(n.right,seen)
    return n.type==="ObjectExpression" && n.properties.some(p=>p.type==="SpreadElement"
      ? carriesDownload(p.argument,seen) : key(p.key,p.computed)==="download")
  }
  function inspect(code, directive) {
    if (directive!=="script" && !outputs.test(code) && !/export/i.test(code) &&
        ![...aliases.keys(),...values.keys(),...objects.keys()].some(k=>code.includes(k))) return
    let ast
    try { ast = parse(code,syntax) }
    catch (error) { throw Error(file+" "+code.slice(0,180)+" "+error.message) }
    const add = (rule,n) => hits.push({rule,file,value:code.slice(n.start,n.end).slice(0,140)})
    if (directive && ast.program.body.length===1) {
      const expr = ast.program.body[0].expression
      if (directive==="on" && browserPrint(name(expr))) add("raw-window-print",expr)
      if (directive==="spread" && carriesDownload(expr)) add("raw-blob-download",expr)
    }
    walk(ast,n=>{
      if (n.type==="FunctionDeclaration" && n.id?.name==="print") aliases.set("print","@local.print")
      if (n.type==="VariableDeclarator" || n.type==="AssignmentExpression") {
        const left = n.id ?? n.left, right = n.init ?? n.right
        if (left.type.endsWith("MemberExpression") && key(left.property,left.computed)==="download") add("raw-blob-download",n)
        if (right) {
          if (left.type==="Identifier" && ["ObjectExpression","ConditionalExpression","LogicalExpression"].includes(unwrap(right).type))
            objects.set(left.name,unwrap(right))
          if (left.object?.type==="Identifier" && key(left.property,left.computed)==="href" &&
              ["@anchor","@navigation"].includes(name(left.object))) {
            aliases.set(left.object.name, staticNavigation(right) ? "@navigation" : "@anchor")
          }
          const value = literal(right)
          if (left.type==="Identifier" && value!==undefined) values.set(left.name,value)
          bind(left,name(right))
        }
      }
      if (n.type==="ImportSpecifier") bind(n.local,n.imported.name)
      if (n.type==="JSXAttribute" && n.name.name==="download") add("raw-blob-download",n)
      if (!n.type.endsWith("CallExpression")) return
      const {method,owner,args} = invocation(n,name(n.callee))
      if (browserPrint(owner ? owner+"."+method : method)) add("raw-window-print",n)
      if (method==="createObjectURL") {
        const marked = /\/\* image-preview \*\/\s*$/.test(code.slice(Math.max(0,n.start-32),n.start))
        if (marked && previews>0) previews--
        else add("raw-blob-download",n)
      }
      if (method==="setAttribute" && literal(args[0])?.toLowerCase()==="download" ||
          method==="assign" && owner==="Object" && args.slice(1).some(arg=>carriesDownload(arg)) ||
          method==="click" && (owner==="@anchor" || name(n.arguments[0])==="@anchor"))
        add("raw-blob-download",n)
      function staticName(node, seen=new Set()) {
        const item = unwrap(node)
        if (!item || seen.has(item)) return false
        seen.add(item)
        if (item.type==="Identifier" && objects.has(item.name)) return staticName(objects.get(item.name),seen)
        if (item?.type==="ConditionalExpression") return staticName(item.consequent,seen) || staticName(item.alternate,seen)
        if (item?.type==="ObjectExpression") return item.properties.some(p=>
          p.type==="SpreadElement" ? staticName(p.argument,seen) :
            /^(fileName|filename|name|originalName|title)$/.test(key(p.key,p.computed)) && staticName(p.value,seen))
        const value = literal(item)
        return filename.test(value??"") && !value.includes("/")
      }
      if (/download|export|saveAs|runOutputTransfer/i.test(method) &&
          !/^(formatOutputFilename|parseContentDispositionFilename)$/.test(method) &&
          args.some((arg,i)=>!(i===0 && method==="download" && args.length>1 && /\/|^export\./.test(literal(arg)??"")) && staticName(arg)))
        add("raw-export-filename",n)
    })
  }
  if (!file.endsWith(".vue")) inspect(source)
  else {
    const html = source.replace(/<script\b[^>]*>([\s\S]*?)<\/script>/gi,(_,body)=>{inspect(body,"script");return ""})
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi,"")
    function scan(node) {
      if (node.type===5) inspect("("+node.content.content+")")
      for (const p of node.props ?? []) {
        if (p.name==="download" || p.arg?.content==="download" && p.name==="bind")
          hits.push({rule:"raw-blob-download",file,value:p.loc.source})
        if (p.exp && ["on","bind","if","else-if","show"].includes(p.name)) {
          const spread = p.name==="bind" && !p.arg && node.tag==="a"
          inspect(p.name==="on" ? p.exp.content : "("+p.exp.content+")",spread ? "spread" : p.name)
        }
      }
      node.children?.forEach(scan)
    }
    if (outputs.test(html) || aliases.size || values.size || objects.size) scan(template(html))
  }
  return hits
}

export function outputInventory() {
  const hits = []
  for (const file of readdirSync(root,{recursive:true})) {
    if (!/\.(vue|[mc]?[jt]sx?)$/.test(file) || file.endsWith(".test.mjs")) continue
    hits.push(...checkOutput(file,readFileSync(new URL(file,root),"utf8")))
  }
  return hits
}

export const anchor = "a8a244ef8a3f96b60880bb795e36a1830679b6f0"
const baseline = "scripts/output-baseline.json"
const zero = {"raw-blob-download":0,"raw-window-print":0,"raw-export-filename":0}
const git = (...args)=>execFileSync("git",args,{cwd:new URL("../",import.meta.url),encoding:"utf8"})
export function checkHistory(run=git, working=readFileSync(new URL("../"+baseline,import.meta.url),"utf8")) {
  assert.equal(run("rev-parse","--is-shallow-repository").trim(),"false","输出门禁需要完整历史 fetch-depth: 0")
  run("merge-base","--is-ancestor",anchor,"HEAD")
  const states = new Map()
  function compare(snapshot, parents) {
    const now = JSON.parse(snapshot)
    for (const parent of parents)
      assert.ok(parent && Object.keys(zero).every(k=>now[k]<=parent[k]),"不得超过任一父提交")
    assert.deepEqual(now,zero)
    return now
  }
  // Simplified parents connect only revisions affecting this path. A merge
  // from a branch without the baseline must not invent a missing parent.
  const lines = run("rev-list","--full-history","--simplify-merges","--reverse","--topo-order","--parents","HEAD","--",baseline).trim()
  const first = "bbc7d1f089ca9c5e7432ddcd588b47bf127cead7"
  for (const line of lines.split("\n").filter(Boolean)) {
    const [id,...parents] = line.split(" ")
    const snapshot = run("show",id+":"+baseline)
    if (!parents.length) {
      assert.equal(id,first,"基线根提交不符")
      run("merge-base","--is-ancestor",anchor,id)
      assert.equal(createHash("sha256").update(snapshot).digest("hex"),
        "7587ba80efe2dcdffd07cf6f2e05fec3902c0e8b2420a0cea4736fbf0bbd6400","根快照不符")
    }
    states.set(id,compare(snapshot,parents.map(p=>states.get(p))))
  }
  assert.ok(states.has(first),"历史断链")
  compare(working,[compare(run("show","HEAD:"+baseline),[])])
}
