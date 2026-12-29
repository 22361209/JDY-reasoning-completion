// A native modal makes document.body outside the dialog unfocusable.
export async function copyNumber(value:string, parent:HTMLElement) {
  if (window.isSecureContext && navigator.clipboard?.writeText) {
    try { await navigator.clipboard.writeText(value); return true }
    catch { /* A denied clipboard permission may still allow a user gesture. */ }
  }
  const previous=document.activeElement
  const field=document.createElement("textarea")
  field.readOnly=true
  field.value=value
  field.style.cssText="position:fixed;inset:0 auto auto 0;opacity:0;width:1px;height:1px"
  parent.append(field)
  try {
    field.focus({preventScroll:true})
    field.select()
    field.setSelectionRange(0,value.length)
    return document.execCommand("copy")
  } catch { return false }
  finally {
    field.value = ""
    field.remove()
    if (previous instanceof HTMLElement) previous.focus({preventScroll:true})
  }
}
