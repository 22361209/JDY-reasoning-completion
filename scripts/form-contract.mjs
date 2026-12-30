import { createHash } from "node:crypto"
import { readdirSync, readFileSync } from "node:fs"
import { root } from "./search-contract.mjs"

const controls=/<(input|select|textarea)(?=[\s/>])(?:[^"'<>]|"[^"]*"|'[^']*')*>/gi
const reference=/(?:warehouse|supplier|customer|workshop|department|employee|category|unit|product|material|childBom|sourceBill)(?:Code|Id|No)\b/i

export function checkForms(file,source) {
  const hits=[]
  const add=(rule,control)=>hits.push({rule,control})
  const text=source.replace(/<!--[\s\S]*?-->/g,"")
  const styles=/\.(?:css|scss|less)$/i.test(file)?text:
    [...text.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map(m=>m[1]).join("\n")
  for (const [pseudo] of styles.replace(/\/\*[\s\S]*?\*\//g,"").matchAll(/:readonly\b/gi))
    add("invalid-readonly-pseudo",pseudo)
  for (const [raw,element] of text.matchAll(controls)) {
    const tag=raw.replace(/\s+/g," ")
    const attrs=Object.fromEntries([...raw.matchAll(/\s([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)]
      .map(([,key,a,b,c])=>[key.toLowerCase().replace(/^:|^v-bind:/,"").split(".")[0],a??b??c]))
    if (element.toLowerCase()==="input") {
      const type=(attrs.type??"text").toLowerCase().replace(/['"]/g,"").trim()
      if (/^(?:date|datetime-local|month)$/.test(type)) add("native-date-input",tag)
      if (reference.test(attrs["v-model"]??"")) add("free-text-reference-field",tag)
      if (type==="number") add("native-number-input",tag)
    }
    add("raw-form-control",tag)
  }
  return hits
}

export function formInventory() {
  const errors=[], baseline={}
  for (const file of readdirSync(root,{recursive:true}).sort()) {
    if (!/\.(?:vue|html|css|scss|less|[cm]?[jt]sx?)$/i.test(file) || file.endsWith(".test.mjs")) continue
    for (const {rule,control} of checkForms(file,readFileSync(new URL(file,root),"utf8"))) {
      if (rule==="native-number-input" || rule==="raw-form-control") {
        const hash=createHash("sha256").update(control).digest("hex").slice(0,20)
        ;(baseline[file]??=[]).push(rule+":"+hash)
      } else errors.push({file,rule,control})
    }
  }
  for (const entries of Object.values(baseline)) entries.sort()
  return {errors,baseline}
}
