<script setup lang="ts">
import { PERMISSIONS } from "../../shared/standards/permissions/permissionCatalog.generated.ts"
import { computed, nextTick, onBeforeUnmount, ref, useId, watch } from "vue"
import { useSessionStore } from "../../stores/session"
import { readScope } from "../../services/readScope"
import { staffChoices, type ReferenceChoice, type ReferenceSearch } from "./referenceChoices"

const props=defineProps<{
  kind:import("../ui/referenceSearch").ReferenceKind
  readonly?:boolean; preventClear?:boolean; size?:"compact"|"regular"|"cell"; placeholder?:string
  onChoice?:(row?:ReferenceChoice)=>void; context?:string
  label:string; modelValue:string; search?:ReferenceSearch; disabled?:boolean; required?:boolean; testId?:string
}>()
const canClear=computed(()=>!props.preventClear && !props.required)
const emit=defineEmits<{"update:modelValue":[value:string,code:string]}>()
const session=useSessionStore(), list=useId(), reads=readScope()
const readonly=computed(()=>props.readonly || ((props.kind==="employee" || props.kind==="department") &&
  (!session.accountSetId.value || !session.hasPermission(PERMISSIONS.MASTER_DATA_MANAGE))))
const input=ref<HTMLInputElement>(), menu=ref<HTMLElement>()
const open=ref(false), query=ref(""), message=ref(""), cursor=ref(-2)
const choices=ref<ReferenceChoice[]>([]), selected=ref<ReferenceChoice>()
const labelFor=(row:ReferenceChoice)=>props.kind==="department"?row.name:row.code+" · "+row.name
const snapshot=(row:ReferenceChoice)=>row.snapshot??row.name
const display=computed(()=>selected.value && snapshot(selected.value)===props.modelValue?labelFor(selected.value):props.modelValue)
const notice=ref<HTMLElement>()
let timer:ReturnType<typeof setTimeout>|undefined
function hideHint() {
  clearTimeout(timer)
  notice.value?.hidePopover?.()
}
function hint() {
  const node=notice.value, rect=input.value?.getBoundingClientRect?.()
  if (!node || !rect) return
  node.style.left=Math.max(4,Math.min(rect.left,window.innerWidth-260))+"px"
  node.style.top=Math.min(rect.bottom+3,window.innerHeight-50)+"px"
  node.showPopover?.()
  timer=setTimeout(hideHint,2400)
}
let generation=0
function close() {
  generation++
  reads.cancel()
  open.value=false
  query.value=""
  cursor.value=-2
  choices.value=[]
  menu.value?.hidePopover?.()
  window.removeEventListener("resize",position)
  window.removeEventListener("scroll",position,true)
}
function onBlur(event:FocusEvent) {
  const next=event.relatedTarget
  if (!open.value || next===input.value || (next instanceof Node && menu.value?.contains(next))) return
  if (query.value.trim()) hint()
  close()
}
function reset() { hideHint(); close(); selected.value=undefined }
watch([session.accountSetId,session.masterDataSessionKey,session.permissionCodes,()=>props.kind,()=>props.context],reset,{flush:"sync"})
watch(()=>props.modelValue,value=>{ if(!selected.value || snapshot(selected.value)!==value) reset() })
watch(()=>props.disabled || readonly.value,value=>{ if(value) reset() })
onBeforeUnmount(reset)
function position() {
  if (!input.value || !menu.value) return
  const box=input.value.getBoundingClientRect()
  const width=Math.min(window.innerWidth-16,Math.max(264,box.width))
  const above=window.innerHeight-box.bottom<230 && box.top>window.innerHeight-box.bottom
  Object.assign(menu.value.style,{
    width:width+"px",left:Math.max(8,Math.min(box.left,window.innerWidth-width-8))+"px",
    top:above?"auto":box.bottom+3+"px",bottom:above?window.innerHeight-box.top+3+"px":"auto",
    maxHeight:Math.max(60,Math.min(248,(above?box.top:window.innerHeight-box.bottom)-12))+"px"
  })
}
async function suggest(value:string) {
  hideHint()
  if (props.disabled || readonly.value || input.value?.matches(":disabled")) return
  const ticket=++generation
  open.value=true
  query.value=value
  choices.value=[]
  cursor.value=-2
  message.value="正在查找…"
  window.addEventListener("resize",position)
  window.addEventListener("scroll",position,true)
  position()
  menu.value?.showPopover?.()
  const q=value.trim().slice(0,200), account=session.accountSetId.value
  try {
    const rows=await reads.run(signal=>{
      if(props.kind==="employee" || props.kind==="department") return staffChoices(props.kind,account,q,signal)
      return props.search!(q,signal)
    })
    if (ticket!==generation) return
    choices.value=rows??[]
    message.value=!rows?"读取超时，请重试":rows.length?"":"没有匹配资料"
  } catch (error) {
    if(ticket!==generation) return
    const detail=(error as {message?:unknown})?.message
    message.value=typeof detail==="string" && detail.trim() ? detail : "读取失败，请刷新后重试"
  }
}
function onInput(event:Event) {
  const value=(event.target as HTMLInputElement).value
  if ((event as InputEvent).isComposing) {
    generation++
    reads.cancel()
    query.value=value
    choices.value=[]
    cursor.value=-2
    message.value=""
    return
  }
  // Some browsers dispatch another input immediately after compositionend.
  if (event.type==="compositionend" || value!==query.value) void suggest(value)
}
function choose(row?:ReferenceChoice) {
  if (row && !choices.value.includes(row)) return
  if ((!row && !canClear.value) || readonly.value || !open.value || props.disabled || input.value?.matches(":disabled")) return
  const value=row?snapshot(row):""
  const previous=props.modelValue
  selected.value=row
  props.onChoice?.(row)
  emit("update:modelValue",value,row?.code??"")
  // Parent validation can reject a choice. Async multi-field writers notify the grid on commit.
  if (previous!==value) void nextTick(()=>{
    if (props.modelValue===value) input.value?.dispatchEvent?.(new Event("entry-reference-change",{bubbles:true}))
  })
  close()
  input.value?.blur()
}
function key(event:KeyboardEvent) {
  if(event.isComposing || event.keyCode===229) { event.stopPropagation(); return }
  if (props.size==="cell" && event.key==="Enter" && cursor.value===-2 && !query.value) {
    close()
    return
  }
  if(!open.value || !["Enter","Escape","ArrowUp","ArrowDown"].includes(event.key)) return
  event.preventDefault()
  event.stopPropagation()
  if((event.key==="Escape" || event.key==="Enter") && event.repeat) return
  if(event.key==="Escape") { close(); input.value?.blur(); return }
  if(event.key==="Enter") {
    if(cursor.value===-1 && props.modelValue && canClear.value) choose()
    else if(choices.value[cursor.value]) choose(choices.value[cursor.value])
    return
  }
  const first=props.modelValue && canClear.value ? -1 : 0
  if (!choices.value.length && first===0) return
  if (cursor.value===-2) cursor.value=event.key==="ArrowDown" && choices.value.length ? 0 : first
  else cursor.value=Math.max(first,Math.min(choices.value.length-1,cursor.value+(event.key==="ArrowDown"?1:-1)))
  void nextTick(()=>menu.value?.querySelector('[aria-selected="true"]')?.scrollIntoView({block:"nearest"}))
}
</script>
<script lang="ts">
export default { inheritAttrs:false }
</script>

<template>
  <span class="reference-picker" :data-size="size">
    <input ref="input" :readonly="readonly" role="combobox" autocomplete="off" :disabled="disabled" :required="required && !modelValue"
      :data-testid="testId" :aria-label="label" :aria-expanded="open" :aria-controls="list"
      :aria-activedescendant="cursor===-2?undefined:list+'-'+cursor" :title="display" :placeholder="placeholder || '选择'+label"
      :value="open?query:display" maxlength="200" @focus="!open && suggest('')" @click="!open && suggest('')"
      @input.stop="onInput" @compositionend="onInput" @change.stop @keydown="key" @blur="onBlur" v-bind="$attrs"/>
    <span ref="notice" popover="manual" class="reference-hint" role="status">未选中{{ label }}，已恢复原值</span>
    <span ref="menu" :id="list" popover="manual" class="reference-options" role="listbox"
      :aria-label="label" :class="{shown:open}" tabindex="-1" @keydown="key" @blur.capture="onBlur">
      <button v-if="modelValue && canClear" :id="list+'--1'" type="button" tabindex="-1" role="option" @mousedown.prevent :aria-selected="cursor===-1" @click.stop.prevent="choose()">清空{{ label }}</button>
      <span v-if="message" role="status">{{ message }}</span>
      <span v-if="choices.length>=50" role="status">已显示前 50 条，请缩小搜索范围</span>
      <button v-for="(row,index) in choices" :id="list+'-'+index" :key="row.code+index" type="button" tabindex="-1"
        role="option" @mousedown.prevent :aria-selected="index===cursor" @click.stop.prevent="choose(row)">{{ labelFor(row) }}</button>
    </span>
  </span>
</template>

<style scoped>
.reference-picker { display:block;min-width:0; }
:where(.reference-picker) input { box-sizing:border-box; width:100%; min-width:0; font:inherit; }
:where(.reference-picker:not([data-size="cell"])) input {
  color:#183149; min-height:32px; border:1px solid #65778d; border-radius:4px; padding:4px 8px; background:white;
}
:where(.reference-picker:not([data-size="cell"])) input:is(:disabled,[readonly]) {
  color:#324a64; background-color:#f5f8fb;
}
:where(.reference-picker[data-size="cell"]) { width:100%; height:100%; }
:where(.reference-picker[data-size="cell"]) input {
  min-height:0; height:100%; padding:0 4px; border:0; border-radius:0; background:transparent; color:inherit;
}
:where(.reference-picker[data-size="compact"]) input { min-height:0; height:var(--erp-control-height-compact); }
.reference-hint { position:fixed; inset:auto; margin:0; max-width:250px; padding:6px 10px; pointer-events:none;
  color:var(--erp-color-text); background:white; border:1px solid var(--erp-color-invalid-border); border-radius:4px; }
.reference-picker input::placeholder { color:#526478;opacity:1; }
.reference-picker .reference-options { display:none;position:fixed;inset:auto;margin:0;box-sizing:border-box;overflow:auto;
  background:white;color:#243c53;border:1px solid #687b8f;border-radius:4px;padding:3px;z-index:2000; }
.reference-picker .reference-options.shown { display:block; }
.reference-picker .reference-options :is(button,span) { display:block;text-align:left;width:100%;height:auto;min-height:34px;
  padding:6px 10px;border:0;border-radius:2px;white-space:normal;overflow-wrap:anywhere;color:#243c53;background:white;font:inherit; }
.reference-picker .reference-options button:is(:hover,[aria-selected=true]) { background:#e2efff;color:#103c74; }
</style>
