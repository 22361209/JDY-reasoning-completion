import { readFileSync, readdirSync } from "node:fs"
import { createRequire } from "node:module"
import { createHash } from "node:crypto"
import { generate, target, policy } from "./sync-permission-catalog.mjs"

const root = new URL("../frontend/src/", import.meta.url)
const frontend = createRequire(new URL("../frontend/package.json", import.meta.url))
const { parse, parseExpression } = frontend("@babel/parser")
const { parse: parseVue } = frontend("@vue/compiler-dom")
const syntax = {sourceType:"module", plugins:["typescript"]}
const callPattern = /\b(?:hasPermission|can|canAny|canAll|guardAction|canDoc|defineAction)\b/
const permission = /^(?:can(?:Read|Manage|Write|Edit|Create|Save|Audit|Reverse|Delete|Export|Record|Close|RedReverse|Maintain\w*)|manage|writable|hasPermission|can|canAny|canAll|permitted|allowedMasterAction|hasListDocumentAction|hasDocumentPermission|rights|permissions?|.*Permission|.*Guard|PERMISSIONS)$/i
const name = node => node?.name ?? node?.value
const called = node => name(node?.callee?.property ?? node?.callee)
const call = node => node.type==="CallExpression" || node.type==="OptionalCallExpression"

function walk(node, fn, deferred=false, parent) {
  if (!node?.type) return
  fn(node,deferred,parent)
  deferred ||= /Function|Method/.test(node.type)
  for (const key in node) {
    const child=node[key]
    if (Array.isArray(child)) {
      for (const part of child) if (part?.type) walk(part,fn,deferred,node)
    } else if (child?.type) walk(child,fn,deferred,node)
  }
}

export function checkPermissions(file, source) {
  const hits=[]
  const vue=file.endsWith(".vue")
  const variables=new Map(), hooks=new Set(), methods=new Set()
  const record=(rule,node,offset)=>hits.push({rule,file,line:source.slice(0,offset+node.start).split("\n").length})
  function hasRaw(node,seen=new Set()) {
    if (!node || seen.has(node)) return false
    seen.add(node)
    if (node.type==="StringLiteral" || node.type==="TemplateLiteral" || node.type==="BinaryExpression" && node.operator==="+") return true
    if (node.type==="Identifier") return hasRaw(variables.get(node.name),seen)
    if (node.type==="LogicalExpression") return hasRaw(node.left,seen) || hasRaw(node.right,seen)
    if (node.type==="ConditionalExpression") return hasRaw(node.consequent,seen)||hasRaw(node.alternate,seen)
    if (node.type==="ArrayExpression") return node.elements.some(el=>hasRaw(el,seen))
    if (node.type==="SpreadElement") return hasRaw(node.argument,seen)
    return hasRaw(node.expression,seen)
  }
  function drives(node, seen=new Set()) {
    if (!node || seen.has(node)) return false
    seen.add(node)
    if (node.type==="Identifier") return permission.test(node.name) || drives(variables.get(node.name),seen)
    if (call(node)) return permission.test(called(node)) || called(node)==="computed" && drives(node.arguments[0],seen)
    if (node.type==="ArrowFunctionExpression") return drives(node.body,seen)
    return ["object","property","argument","left","right","test","consequent","alternate","expression"].some(k=>drives(node[k],seen))
  }
  const permissionMethods = new Set(["hasPermission","can","canAny","canAll","guardAction","canDoc"])
  const aliases = new Set()
  const hook = node => called(node)==="usePermission" || hooks.has(name(node))
  function inspect(ast,offset,setup=false) {
    walk(ast,(node,deferred,parent)=>{
      if (node.type==="VariableDeclarator" && !deferred) {
        if(node.id.name) {
          variables.set(node.id.name,node.init)
          if(permissionMethods.has(name(node.init?.property))) aliases.add(node.id.name)
        }
        for(const prop of node.id.properties??[]) {
          if(permissionMethods.has(name(prop.key))) aliases.add(name(prop.value))
        }
        if (hook(node.init)) {
          if (node.id.name) hooks.add(node.id.name)
          for (const p of node.id.properties??[]) methods.add(name(p.value))
        }
      }
      if (!call(node)) return
      const method=called(node)
      if (permissionMethods.has(method) || aliases.has(method)) {
        if (method!=="canDoc" && hasRaw(node.arguments[0])) record("raw-permission-string",node,offset)
        const reactive=(hook(node.callee.object) || methods.has(method)) && parent?.type==="VariableDeclarator"
        if (setup && !deferred && !reactive) record("non-reactive-permission",node,offset)
      }
      if (method==="defineAction") {
        const props=node.arguments[1]?.properties??[]
        const field=key=>props.find(p=>name(p.key)===key)?.value
        if ((drives(field("enabled")) || drives(field("disabled"))) &&
            ![field("title"),field("disabledReason")].some(v=>v && !["NullLiteral"].includes(v.type) &&
              (v.type!=="StringLiteral" || v.value.trim()) && v.name!=="undefined"))
          record("disabled-perm-no-reason",node,offset)
      }
    })
  }
  if (!vue) {
    if(callPattern.test(source)) inspect(parse(source,syntax),0)
    return hits
  }
  if (!callPattern.test(source) && !/disabled\s*=/.test(source)) return hits
  const sfc=parseVue(source,{parseMode:"sfc"})
  const elements=sfc.children.filter(node=>node.type===1)
  for (const el of elements.filter(el=>el.tag==="script")) {
    const text=el.children[0]
    if (text && callPattern.test(text.content)) inspect(parse(text.content,syntax),text.loc.start.offset,el.props.some(p=>p.name==="setup"))
  }
  function expression(exp) {
    if (!exp?.content || !callPattern.test(exp.content)) return
    // Vue event handlers can contain multiple statements.
    inspect(parse(exp.content.startsWith("{")?"("+exp.content+")":exp.content,syntax),exp.loc.start.offset)
  }
  function template(node) {
    if(node.type===5) expression(node.content)
    if(node.type===1) {
      const attrs=new Map()
      for (const prop of node.props) {
        if (prop.type===7) {
          if(prop.name==="bind") attrs.set(prop.arg?.content,prop.exp)
          expression(prop.exp)
        } else attrs.set(prop.name,prop.value)
      }
      const disabled=attrs.get("disabled")
      if (/^(?:button|app-?button)$/i.test(node.tag) && disabled?.type===4 &&
          !["title","disabled-reason","disabledReason"].some(k=>attrs.get(k)?.content?.trim() && !/^(?:''|""|null|undefined)$/.test(attrs.get(k).content.trim())) &&
          drives(parseExpression(disabled.content,syntax))) {
        record("disabled-perm-no-reason",{start:0},disabled.loc.start.offset)
      }
    }
    for(const child of node.children??[]) template(child)
  }
  for(const el of elements.filter(el=>el.tag==="template")) template(el)
  return hits
}

export function parity(java, generated, consumer) {
  // The adapter must use the generated table unchanged, including special actions and lock semantics.
  if (createHash("sha256").update(consumer).digest("hex")!=="cbce92868aa627f4e4113056a56e76195f7da8b8dd73a00ac8803b700856ce63" ||
      generated!==generate(java)) return [{rule:"doc-policy-parity",file:"app/documentPermissions.ts"}]
  return []
}

// Frozen at 1b2d64e9. Only the existing quality draft watcher is exempt.
// Any source change (including a second literal) invalidates this exemption.
export function sitePermissions(file,source) {
  const hits=checkPermissions(file,source)
  if (file==="app/LoginShell.vue" && hits.length===1 &&
      hits[0].rule==="raw-permission-string" && hits[0].line===54 &&
      createHash("sha256").update(source).digest("hex")==="35f4f1a8c1954dec85f8fd0273c0c98fc01d29b4afed027fcf6332fd75033050") return []
  return hits
}

export function permissionInventory() {
  const read=url=>readFileSync(url,"utf8")
  const issues=parity(read(policy),read(target),read(new URL("app/documentPermissions.ts",root)))
  for (const file of readdirSync(root,{recursive:true})) {
    if (!/\.(?:vue|[cm]?[jt]sx?)$/.test(file) || file.endsWith(".test.mjs") || new URL(file,root).href===target.href) continue
    issues.push(...sitePermissions(file,read(new URL(file,root))))
  }
  return issues
}
