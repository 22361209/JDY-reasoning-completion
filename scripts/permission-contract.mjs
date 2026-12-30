import { readFileSync, readdirSync } from "node:fs"
import { createRequire } from "node:module"
import { createHash } from "node:crypto"
import { generate, target, policy } from "./sync-permission-catalog.mjs"

const root = new URL("../frontend/src/", import.meta.url)
const frontend = createRequire(new URL("../frontend/package.json", import.meta.url))
const { parse, parseExpression } = frontend("@babel/parser")
const { parse: parseVue } = frontend("@vue/compiler-dom")
const syntax = {sourceType:"module", plugins:["typescript"]}
const callPattern = /\b(?:usePermission|useSessionStore|hasPermission|can|canPlatform|canAny|canAll|guardAction|canDoc|defineAction)\b/
const permissionProp = /^(?:can(?:Read|Manage|Write|Edit|Create|Audit|Reverse|Delete|Export|Record|Close|RedReverse|Maintain\w*)|manage|writable|permitted|allowedMasterAction|hasListDocumentAction|hasDocumentPermission|rights|permissions?|.*Permission|.*Guard|PERMISSIONS)$/
const permissionMethods = new Set(["hasPermission","can","canPlatform","canAny","canAll","guardAction","canDoc"])
const name = node => node?.name ?? node?.value
const called = node => name(node?.callee?.property ?? node?.callee)
const call = node => node?.type==="CallExpression" || node?.type==="OptionalCallExpression"
const member = node => node?.type==="MemberExpression" || node?.type==="OptionalMemberExpression"

// A binding retains its declaration scope, even when used inside a callback
// that shadows a name in the initializer. Destructuring acts like member access.
function bind(scope,id,init) {
  if (id?.type==="Identifier") scope[id.name]={init,scope}
  if (id?.type==="AssignmentPattern") bind(scope,id.left,id.right)
  if (id?.type==="ObjectPattern") for (const prop of id.properties) {
    if (prop.value) bind(scope,prop.value,{type:"MemberExpression",object:init,property:prop.key})
  }
}
function declarations(scope,body) {
  for (const statement of body) {
    const node=statement.declaration ?? statement
    if (node.type==="VariableDeclaration") for (const decl of node.declarations) bind(scope,decl.id,decl.init)
    if (node.type==="FunctionDeclaration") bind(scope,node.id,node)
    if (node.type==="ImportDeclaration") for(const spec of node.specifiers)
      scope[spec.local.name]={imported:name(spec.imported) ?? spec.local.name}
  }
}
function origin(node,scope,seen=new Set()) {
  if (!node || seen.has(node)) return
  seen.add(node)
  if (node.type==="Identifier") {
    const binding=scope[node.name]
    if (!binding) return node.name
    return binding.imported ?? origin(binding.init,binding.scope,seen)
  }
  if (call(node)) {
    if (["withDefaults","toRefs"].includes(called(node))) return origin(node.arguments[0],scope,seen)
    return origin(node.callee,scope,seen)
  }
  if (member(node)) return name(node.property)
  return origin(node.expression,scope,seen)
}
function method(node,scope,seen=new Set()) {
  if (!node || seen.has(node)) return
  seen.add(node)
  if (node.type==="Identifier") {
    const binding=scope[node.name]
    if (binding) return method(binding.init,binding.scope,seen)
    if (permissionMethods.has(node.name)) return {key:node.name}
  }
  if (!member(node)) return
  const key=name(node.property)
  if (!permissionMethods.has(key)) return
  const owner=origin(node.object,scope)
  if (owner==="usePermission") return {key,hook:true}
  if (key==="hasPermission" && ["session","user","useSessionStore"].includes(owner ?? name(node.object))) return {key}
  if (key==="can" && ["useSales","useTransfer"].includes(owner)) return {key}
}

function hasRaw(node,scope,seen=new Set()) {
  if (!node || seen.has(node)) return false
  seen.add(node)
  const raw=part=>hasRaw(part,scope,seen)
  if (node.type==="StringLiteral" || node.type==="TemplateLiteral" || node.type==="BinaryExpression" && node.operator==="+") return true
  if (node.type==="Identifier") {
    const binding=scope[node.name]
    return hasRaw(binding?.init,binding?.scope,seen)
  }
  if (call(node)) return raw(node.callee.object) || node.arguments.some(raw)
  if (node.type==="LogicalExpression") return raw(node.left) || raw(node.right)
  if (node.type==="ConditionalExpression") return raw(node.consequent)||raw(node.alternate)
  if (node.type==="ArrayExpression") return node.elements.some(raw)
  if (node.type==="SpreadElement") return raw(node.argument)
  return raw(node.expression)
}

function drives(node,scope,seen=new Set()) {
  if (!node || seen.has(node)) return false
  seen.add(node)
  const check=part=>drives(part,scope,seen)
  if (node.type==="Identifier") {
    const binding=scope[node.name]
    if (binding?.imported || !binding) return permissionProp.test(binding?.imported ?? node.name)
    return drives(binding.init,binding.scope,seen)
  }
  if (call(node)) {
    if (method(node.callee,scope)) return true
    if (called(node)==="computed") return check(node.arguments[0])
    return permissionProp.test(called(node)) && !scope[called(node)]?.init
  }
  if (member(node)) return (["props","defineProps"].includes(origin(node.object,scope)) &&
    permissionProp.test(name(node.property))) || check(node.object)
  if (/Function/.test(node.type)) return check(node.body)
  if (node.type==="BlockStatement") {
    const local=Object.create(scope)
    declarations(local,node.body)
    return node.body.some(s=>s.type==="ReturnStatement" && drives(s.argument,local,seen))
  }
  return ["argument","left","right","test","consequent","alternate","expression"].some(k=>check(node[k]))
}

function fields(node,scope,attrs=new Map(),seen=new Set()) {
  if (!node || seen.has(node)) return attrs
  seen.add(node)
  if (node.type==="Identifier") {
    const binding=scope[node.name]
    return fields(binding?.init,binding?.scope,attrs,seen)
  }
  for(const prop of node.properties??[]) {
    if (prop.type==="SpreadElement") fields(prop.argument,scope,attrs,seen)
    else attrs.set(name(prop.key),prop.value)
  }
  return attrs
}
const reason = v => v && v.type!=="NullLiteral" && v.name!=="undefined" && (v.type!=="StringLiteral" || v.value.trim())

export function checkPermissions(file, source) {
  const hits=[]
  const vue=file.endsWith(".vue")
  const rootScope=Object.create(null)
  const record=(rule,node,offset)=>hits.push({rule,file,line:source.slice(0,offset+node.start).split("\n").length})
  function inspect(ast,offset,setup=false) {
    function visit(node,scope,deferred,parent) {
      if (!node?.type) return
      if (node.type==="Program" || node.type==="BlockStatement") {
        if (node.type!=="Program") scope=Object.create(scope)
        declarations(scope,node.body)
      } else if (/Function|Method/.test(node.type)) {
        deferred=true
        scope=Object.create(scope)
        for(const param of node.params??[]) bind(scope,param)
      } else if (/^For(?:In|Of)?Statement$/.test(node.type)) {
        scope=Object.create(scope)
        declarations(scope,[node.left ?? node.init ?? {}])
      } else if (node.type==="CatchClause") {
        scope=Object.create(scope)
        bind(scope,node.param)
      }
      if (call(node)) {
        const permission=method(node.callee,scope)
        if (permission) {
          if (permission.key!=="canDoc" && hasRaw(node.arguments[0],scope)) record("raw-permission-string",node,offset)
          const reactive=permission.hook && parent?.type==="VariableDeclarator"
          if (setup && !deferred && !reactive) record("non-reactive-permission",node,offset)
        }
        if (called(node)==="defineAction") {
          const attrs=fields(node.arguments[1],scope)
          if ((drives(attrs.get("enabled"),scope) || drives(attrs.get("disabled"),scope)) && !reason(attrs.get("title")))
            record("disabled-perm-no-reason",node,offset)
        }
      }
      for (const key in node) {
        const child=node[key]
        if (Array.isArray(child)) {
          for (const part of child) if (part?.type) visit(part,scope,deferred,node)
        } else if (child?.type) visit(child,scope,deferred,node)
      }
    }
    visit(ast,rootScope,false)
  }
  if (!vue) {
    if (callPattern.test(source)) inspect(parse(source,syntax),0)
    return hits
  }
  if (!callPattern.test(source) && !/disabled\s*=|v-bind\s*=/.test(source)) return hits
  const elements=parseVue(source,{parseMode:"sfc"}).children.filter(node=>node.type===1)
  for (const el of elements.filter(el=>el.tag==="script")) {
    const text=el.children[0]
    if (text) inspect(parse(text.content,syntax),text.loc.start.offset,el.props.some(p=>p.name==="setup"))
  }
  function expression(exp,required=false,handler=false) {
    if (!exp?.content || (!required && !exp.content.includes("("))) return
    const ast=handler ? parse(exp.content,syntax) : parseExpression(exp.content,syntax)
    inspect(ast,exp.loc.start.offset)
    return ast
  }
  function template(node) {
    if(node.type===5) expression(node.content)
    if(node.type===1) {
      const button=/^(?:button|app-?button)$/i.test(node.tag)
      const reasons=node.tag.toLowerCase()==="button" ? ["title"] : ["title","disabled-reason","disabledReason"]
      const attrs=new Map()
      for (const prop of node.props) {
        if (prop.type===7) {
          if (prop.name==="for") {
            expression(prop.forParseResult?.source)
            continue
          }
          if (prop.name==="slot") continue
          const key=prop.arg?.content
          const relevant=button && prop.name==="bind" && (!key || key==="disabled" || reasons.includes(key))
          const value=expression(prop.exp,relevant,prop.name==="on")
          if (relevant && !key) fields(value,rootScope,attrs)
          else if (relevant) attrs.set(key,value)
        } else if (button && prop.value) attrs.set(prop.name,{type:"StringLiteral",value:prop.value.content})
      }
      if (button && drives(attrs.get("disabled"),rootScope) && !reasons.some(k=>reason(attrs.get(k))))
        record("disabled-perm-no-reason",{start:0},node.loc.start.offset)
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
