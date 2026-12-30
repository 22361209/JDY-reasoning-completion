import { readFileSync, readdirSync } from "node:fs"
import { createRequire } from "node:module"
import { execFileSync } from "node:child_process"
import assert from "node:assert/strict"

const frontend = createRequire(new URL("../frontend/package.json",import.meta.url))
const { parse } = frontend("@babel/parser")
const { parse:template } = frontend("@vue/compiler-dom")
const root = new URL("../frontend/src/",import.meta.url)
const syntax = { sourceType:"module", plugins:["typescript","jsx"] }
const relevant = /createObjectURL|download|createElement|print|['"`]\s*\+|saveAs|runOutputTransfer|export|\\[ux]|&#/i
const outputs = /createObjectURL|download|createElement|print|['"`]\s*\+|saveAs|\\[ux]|&#|\.(csv|xlsx?|pdf|zip|docx?)\b/i
const filename = /\.(?:csv|xlsx?|pdf|zip|docx?|html?)$/i
const global = new Set(["window","globalThis","self","document.defaultView"])
function walk(node, visit) {
  if (!node?.type || typeof node.type !== "string") return
  visit(node)
  for (const key in node) {
    if (/^(loc|extra|.*[Cc]omments|tokens)$/.test(key)) continue
    const child = node[key]
    if (Array.isArray(child)) child.forEach(item => walk(item, visit))
    else if (child?.type) walk(child, visit)
  }
}

export function checkOutput(file, source) {
  if (file === "services/outputPipeline.ts" || !outputs.test(source)) return []
  const hits = [], aliases = new Map(), values = new Map()
  const unwrap = n => ["TSNonNullExpression","TSAsExpression","TSSatisfiesExpression","TSTypeAssertion"].includes(n?.type) ? unwrap(n.expression) : n
  function literal(node) {
    const n = unwrap(node)
    if (n?.type==="Identifier") return values.get(n.name)
    if (n?.type==="StringLiteral") return n.value
    if (n?.type==="TemplateLiteral") return n.quasis.map(x=>x.value.cooked).join("#")
    if (n?.type==="BinaryExpression" && n.operator==="+") return (literal(n.left)??"#")+(literal(n.right)??"#")
  }
  const key = (n, computed) => computed ? literal(n) : n?.name ?? literal(n)
  function name(node) {
    const n = unwrap(node)
    if (!n) return ""
    if (n.type==="Identifier") return aliases.get(n.name) ?? n.name
    if (n.type.endsWith("MemberExpression")) return name(n.object)+"."+key(n.property,n.computed)
    if (n.type==="SequenceExpression") return name(n.expressions.at(-1))
    if (n.type.endsWith("CallExpression") && name(n.callee).endsWith(".bind")) return name(n.callee.object)
    return ""
  }
  function bind(left, path) {
    if (left.type==="Identifier" && path) aliases.set(left.name,path)
    if (left.type==="AssignmentPattern") bind(left.left,path)
    if (left.type==="ObjectPattern") for (const p of left.properties)
      if (p.type==="ObjectProperty") bind(p.value,path+"."+key(p.key,p.computed))
  }
  function inspect(code) {
    if (!relevant.test(code) && ![...aliases.keys()].some(k=>code.includes(k))) return
    let ast
    try { ast = parse(code,syntax) }
    catch (error) { throw Error(file+" "+code.slice(0,180)+" "+error.message) }
    const add = (rule,n) => hits.push({rule,file,value:code.slice(n.start,n.end).slice(0,140)})
    walk(ast,n=>{
      if (n.type==="VariableDeclarator" || n.type==="AssignmentExpression") {
        const left = n.id ?? n.left, right = n.init ?? n.right
        if (left.type.endsWith("MemberExpression") && key(left.property,left.computed)==="download") add("raw-blob-download",n)
        if (right) {
          const value = literal(right)
          if (left.type==="Identifier" && value!==undefined) values.set(left.name,value)
          bind(left,name(right))
        }
      }
      if (n.type==="ImportSpecifier") bind(n.local,n.imported.name)
      if (n.type==="JSXAttribute" && n.name.name==="download") add("raw-blob-download",n)
      if (!n.type.endsWith("CallExpression")) return
      const path = name(n.callee).replace(/\.(?:call|apply|bind)$/,"")
      const parts = path.split("."), method = parts.pop(), owner = parts.join(".")
      if (method==="print" && (!owner || global.has(owner) || /(?:^|\.)(?:defaultView|contentWindow)$/.test(owner)))
        add("raw-window-print",n)
      const args = n.arguments
      if (method==="createObjectURL" && !/\/\* image-preview \*\/\s*$/.test(code.slice(Math.max(0,n.start-32),n.start)) ||
          method==="setAttribute" && literal(args[0])?.toLowerCase()==="download" ||
          method==="createElement" && literal(args[0])?.toLowerCase()==="a") add("raw-blob-download",n)
      function staticName(node) {
        const item = unwrap(node)
        if (item?.type==="ConditionalExpression") return staticName(item.consequent) || staticName(item.alternate)
        if (item?.type==="ObjectExpression") return item.properties.some(p=>/^(fileName|filename|name|originalName)$/.test(key(p.key,p.computed)) && staticName(p.value))
        const value = literal(item)
        return filename.test(value??"") && !value.includes("/") && !/^\d{8}/.test(value) && !/\d{8}(?:-\d{4})?\./.test(value)
      }
      if (/download|export|saveAs|runOutputTransfer/i.test(method) &&
          !/^(formatOutputFilename|parseContentDispositionFilename)$/.test(method) &&
          args.some((arg,i)=>!(i===0 && method==="download" && args.length>1 && /\/|^export\./.test(literal(arg)??"")) && staticName(arg)))
        add("raw-export-filename",n)
    })
  }
  if (!file.endsWith(".vue")) inspect(source)
  else {
    const html = source.replace(/<script\b[^>]*>([\s\S]*?)<\/script>/gi,(_,body)=>{inspect(body);return ""})
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi,"")
    function scan(node) {
      if (node.type===5) inspect("("+node.content.content+")")
      for (const p of node.props ?? []) {
        if (p.name==="download" || p.arg?.content==="download" && p.name==="bind")
          hits.push({rule:"raw-blob-download",file,value:p.loc.source})
        if (p.exp && ["on","bind","if","else-if","show"].includes(p.name) &&
            (outputs.test(p.exp.content) || [...aliases.keys()].some(k=>p.exp.content.includes(k))))
          inspect(p.name==="on" ? p.exp.content : "("+p.exp.content+")")
      }
      node.children?.forEach(scan)
    }
    if (outputs.test(html) || aliases.size) scan(template(html))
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
  const states = new Map([[anchor,zero]])
  function compare(snapshot, parents) {
    const now = JSON.parse(snapshot)
    for (const parent of parents)
      assert.ok(parent && Object.keys(zero).every(k=>now[k]<=parent[k]),"不得超过任一父提交")
    assert.deepEqual(now,zero)
    return now
  }
  // The first delivery's SHA cannot be embedded in itself. Pin its exact parent.
  const lines = run("rev-list","--reverse","--topo-order","--parents",anchor+"..HEAD").trim()
  for (const line of lines.split("\n").filter(Boolean)) {
    const [id,...parents] = line.split(" ")
    assert.ok(parents.length,"历史断链")
    states.set(id,compare(run("show",id+":"+baseline),parents.map(p=>states.get(p))))
  }
  const head = run("rev-parse","HEAD").trim()
  compare(working,[states.get(head)])
}
