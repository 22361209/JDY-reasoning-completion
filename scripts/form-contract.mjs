import { createHash } from "node:crypto"
import { readdirSync, readFileSync } from "node:fs"
import { root } from "./search-contract.mjs"

const controls=/<(input|select|textarea)(?=[\s/>])(?:[^"'<>]|"[^"]*"|'[^']*')*>/gi
const reference=/(?:(?:warehouse|supplier|customer|workshop|department|employee|category|unit|product|material|childBom|sourceBill)(?:Code|Id|No)|defaultWorkshop)\b/i
const dateType=/^(?:date|datetime-local|month|week|time)$/i

function referenceTarget(file,expr,attrs) {
  const target=expr.trim().replace(/\[\s*(['"])(\w+)\1\s*\]/g,".$2")
  if (file==="modules/sales/kit-core/KitRecipe.vue" && target==="kit.customerCode") return false
  // Dynamic form and column keys can carry any master reference.
  if (reference.test(target)) return true
  const dynamic=/^(.*)\[\s*([\w$.]+)\s*\]$/.exec(target)
  if (!dynamic) return false
  const [,owner,key]=dynamic
  if (/^\d+$/.test(key)) return false
  // A generic row[key] may be a text column. Require reference evidence for it.
  if (owner==="row" && key==="key") return Object.values(attrs).some(value=>
    reference.test(value) || /仓库|供应商|客户档案|车间|部门|职员|分类|单位|物料|子件BOM|来源单/.test(value))
  return /^(?:field(?:\.name|\.key)?|column\.key|fieldName|fieldKey)$/.test(key) ||
    /(?:^|\.)(?:line|row|form|values|record|model|item|draft|lines|rows|items)(?:\[[^\]]+\])*$/.test(owner)
}

function attributes(tag) {
  const result={}
  for (const [,name,a,b,c] of tag.matchAll(/\s+([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) {
    const key=name.toLowerCase().replace(/^v-bind:/,":").replace(/^v-on:/,"@").split(".")[0]
    result[key]=a??b??c??""
  }
  return result
}

function possibleDate(file,attrs) {
  if (dateType.test(attrs.type?.trim())) return true
  const expr=attrs[":type"]?.trim()
  if (!expr) return false
  if (file==="components/ui/AppInput.vue" && expr==="type") return false
  // A literal or both arms of a conditional must prove the type is safe.
  return expr.split(/\s*:\s*/).some(part=>{
    const value=part.slice(part.lastIndexOf("?")+1).trim()
    const literal=/^(['"\x60])([\w-]+)\1$/.exec(value)
    return !literal || dateType.test(literal[2])
  })
}

export function checkForms(file,source) {
  const hits=[]
  const add=(rule,control)=>hits.push({rule,control})
  const text=source.replace(/<!--[\s\S]*?-->/g,"")
  const styles=/\.(?:css|scss|less)$/i.test(file)?text:
    [...text.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map(m=>m[1]).join("\n")
  for (const [pseudo] of styles.replace(/\/\*[\s\S]*?\*\//g,"").matchAll(/:readonly\b/gi))
    add("invalid-readonly-pseudo",pseudo)
  const template=file.endsWith(".vue") ? text.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi,"") : text
  for (const [raw,element] of template.matchAll(controls)) {
    const tag=raw.replace(/\s+/g," ")
    const attrs=attributes(raw)
    if (element.toLowerCase()==="input") {
      if (possibleDate(file,attrs)) add("native-date-input",tag)
      const fixed=["disabled","readonly"].some(key=>key in attrs || attrs[":"+key]==="true")
      // Conditions like !line.productCode ? '' : line.qty don't edit productCode.
      const value=(attrs[":value"]??"").replace(/(?:^|:)[^?:]*\?(?!\.)/g,"")
      const writes=["@input","@change","@update:model-value"].filter(key=>key in attrs)
      const writesReference=writes.some(key=>{
        const assignment=attrs[key].match(/^([^=]+)=(?!=|>)/)
        return assignment && referenceTarget(file,assignment[1],attrs)
      })
      const writableValue=writes.length && referenceTarget(file,value,attrs)
      if (!fixed && (referenceTarget(file,attrs["v-model"]??"",attrs) || writableValue || writesReference))
        add("free-text-reference-field",tag)
      if ((attrs.type??attrs[":type"]??"").toLowerCase().replace(/['"]/g,"").trim()==="number")
        add("native-number-input",tag)
    }
    add("raw-form-control",tag)
  }
  return hits
}

// Standard editors own exactly one native element. Ratchet every other raw tag by hash.
const editors=new Map([
  ["components/ui/AppInput.vue", /^<input .*class="app-input" .*v-model="text" /],
  ["components/ui/AppTextarea.vue", /^<textarea v-model="text" class="app-textarea" /],
  ["components/ui/AppNumberInput.vue", /^<input .*class="app-number" .*type="text" inputmode="decimal" /]
])
export function formInventory() {
  const errors=[], baseline={}
  for (const file of readdirSync(root,{recursive:true}).sort()) {
    if (!/\.(?:vue|html|css|scss|less|[cm]?[jt]sx?)$/i.test(file) || file.endsWith(".test.mjs")) continue
    const hits=checkForms(file,readFileSync(new URL(file,root),"utf8"))
    const editor=editors.get(file)
    const raw=hits.filter(hit=>hit.rule==="raw-form-control")
    if (editor && (raw.length!==1 || !editor.test(raw[0].control)))
      errors.push({file,rule:"standard-editor-root"})
    for (const {rule,control} of hits) {
      if (editor && rule==="raw-form-control") continue
      if (rule==="native-number-input" || rule==="raw-form-control") {
        const hash=createHash("sha256").update(control).digest("hex").slice(0,20)
        ;(baseline[file]??=[]).push(rule+":"+hash)
      } else errors.push({file,rule,control})
    }
  }
  for (const entries of Object.values(baseline)) entries.sort()
  return {errors,baseline}
}
