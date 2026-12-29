<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref, watch } from "vue"
import { drawingGesture, matrix, hitTest, normalizedToViewport, viewportToNormalized,
  type Page, type Balloon, type Point, type Rotation, type ViewState } from "./drawingCanvas"
import "./quality.css"

const props = defineProps<{ page: Page; src: string; markers: Balloon[]; selected?: string; editable?: boolean }>()
const emit = defineEmits<{ select: [id: string]; add: [p: Point]; move: [p: Balloon]; rotate: [angle: Rotation] }>()
const svg = ref<SVGSVGElement>()
const view = reactive<ViewState>({ ...props.page, scale: 1, offsetX: 0, offsetY: 0 })
const compact = ref(false)
// Scale the artwork with the short edge of a phone thumbnail, independently of hitTest.
// Zooming back in restores the regular mobile size. Keep single digits at least 8px.
const markerScale = computed(() => {
  const shortEdge = Math.min(view.naturalWidth, view.naturalHeight) * view.scale
  return compact.value ? Math.min(1, Math.max(0.68, shortEdge / 260)) : 1
})
let fitScale = 1
const interaction = drawingGesture()
const { pointers } = interaction
function fit() {
  interaction.cancel()
  if (!svg.value) return
  const { clientWidth: w, clientHeight: h } = svg.value
  if (Math.min(w,h) <= 40) return
  const { naturalWidth: a, naturalHeight: b } = view
  const [width,height] = view.rotation % 180 ? [b,a] : [a,b]
  compact.value = w <= 440 && !!svg.value.closest(".quality-sheet, .qw.hand")
  const margin = compact.value ? 0 : 40
  view.scale = fitScale = Math.min((w-margin)/width, (h-margin)/height)
  view.offsetX = (w-width*view.scale)/2
  view.offsetY = (h-height*view.scale)/2
}
function rotate() {
  interaction.cancel()
  view.rotation = ((view.rotation + 90) % 360) as Rotation
  fit()
  if (props.editable) emit("rotate", view.rotation)
}
function center(id: string, onlyOutside = false) {
  const marker = props.markers.find(m => m.id === id)
  if (!marker || !svg.value) return
  const p = normalizedToViewport(marker.nx, marker.ny, view)
  const {clientWidth:w,clientHeight:h}=svg.value
  if(!w || !h || onlyOutside && p.x>=14 && p.x<=w-14 && p.y>=14 && p.y<=h-14)return
  interaction.cancel()
  view.offsetX += svg.value.clientWidth/2 - p.x
  view.offsetY += svg.value.clientHeight/2 - p.y
}
defineExpose({ center })
type XY = { x: number; y: number }
function zoom(factor: number) {
  interaction.cancel()
  transform(factor)
}
function transform(factor: number, from = { x: svg.value!.clientWidth/2, y: svg.value!.clientHeight/2 }, to = from) {
  const scale = Math.min(fitScale*64, Math.max(fitScale/2, view.scale*factor))
  view.offsetX = to.x + (view.offsetX-from.x)*scale/view.scale
  view.offsetY = to.y + (view.offsetY-from.y)*scale/view.scale
  view.scale = scale
}
function wheel(e: WheelEvent) {
  if (pointers.size || !e.deltaY) return
  const pixels = e.deltaY * (e.deltaMode === 0 ? 1 : e.deltaMode === 1 ? 16 : 100)
  transform(Math.exp(-Math.max(-200,Math.min(200,pixels))/500),local(e))
}
function local(e: PointerEvent | WheelEvent) {
  const rect = svg.value!.getBoundingClientRect()
  return { x: e.clientX-rect.left, y: e.clientY-rect.top }
}
function down(e: PointerEvent) {
  if (e.button !== 0 || pointers.size >= 2) return
  svg.value!.setPointerCapture(e.pointerId)
  const start = local(e)
  interaction.begin(e.pointerId, start, hitTest(start.x, start.y, props.markers, view))
}
function gesture() {
  const [a,b] = pointers.values()
  return { midpoint: { x: (a.x+b.x)/2, y: (a.y+b.y)/2 }, span: Math.max(1,Math.hypot(a.x-b.x,a.y-b.y)) }
}
function move(e: PointerEvent) {
  const old = pointers.get(e.pointerId)
  if (!old) return
  const p = local(e)
  if (pointers.size === 2) {
    const before = gesture()
    pointers.set(e.pointerId,p)
    const after = gesture()
    transform(after.span/before.span, before.midpoint, after.midpoint)
    return
  }
  const drag = interaction.drag(e.pointerId,p)
  if (!drag) return
  const { target, start } = drag
  if (props.editable && target) {
    const origin = normalizedToViewport(target.nx,target.ny,view)
    const point = viewportToNormalized(origin.x+p.x-start.x,origin.y+p.y-start.y,view,true)
    if (point) emit("move", { id: target.id, ...point })
  } else transform(1,old,p)
}
function up(e: PointerEvent) {
  const tap = interaction.end(e.pointerId)
  if (!tap) return
  const { target, start } = tap
  if (target) emit("select",target.id)
  else if (props.editable) {
    const point = viewportToNormalized(start.x,start.y,view)
    if (point) emit("add",point)
  }
}
let observer: ResizeObserver
onMounted(() => {
  window.addEventListener("resize", interaction.cancel)
  window.addEventListener("blur", interaction.cancel)
  observer = new ResizeObserver(() => {
    fit()
    if (props.selected && svg.value?.clientWidth) center(props.selected,true)
  })
  observer.observe(svg.value!)
  fit()
})
onUnmounted(() => {
  window.removeEventListener("resize", interaction.cancel)
  window.removeEventListener("blur", interaction.cancel)
  observer.disconnect()
})
watch(() => [props.src, props.page.rotation, props.page.naturalHeight, props.page.naturalWidth], () => {
  interaction.cancel()
  Object.assign(view, props.page)
  fit()
})
</script>

<template>
  <div class="quality-canvas">
    <svg ref="svg" :style="{ aspectRatio: view.rotation % 180 ? view.naturalHeight+'/'+view.naturalWidth : view.naturalWidth+'/'+view.naturalHeight }" aria-label="检验图纸" @wheel.prevent="wheel" @pointerdown="down" @pointermove="move" @pointerup="up"
      @lostpointercapture="interaction.end($event.pointerId)" @pointercancel="interaction.end($event.pointerId)">
      <g :transform="'matrix(' + matrix(view).join(' ') + ')'">
        <image :href="src" :width="view.naturalWidth" :height="view.naturalHeight" preserveAspectRatio="none" />
        <g v-for="(m,i) in markers" :key="m.id"
          :transform="'translate('+m.nx*view.naturalWidth+' '+m.ny*view.naturalHeight+') rotate('+(-view.rotation)+') scale('+(markerScale/view.scale)+')'">
          <circle v-if="selected === m.id" :r="compact ? 11 : 12" fill="none" stroke="#fff" stroke-width="3" stroke-dasharray="4 2" />
          <circle v-if="selected === m.id" :r="compact ? 11 : 12" fill="none" stroke="#982700" stroke-width="1.5" stroke-dasharray="4 2" />
          <circle :r="compact ? 8 : 9" fill="none" stroke="#fff" stroke-opacity=".85" stroke-width="3" />
          <circle :r="compact ? 8 : 9" fill="none" :stroke="selected === m.id ? '#982700' : '#103d85'" stroke-width="1.5" />
          <text text-anchor="middle" dy=".35em" :font-size="Math.max(8 / markerScale, compact ? 9.5 : 10)" font-weight="700" fill="#102950"
            :textLength="(m.bubble ?? i+1) >= 100 ? 12 : undefined" lengthAdjust="spacingAndGlyphs"
            paint-order="stroke" stroke="#fff" stroke-opacity=".9" stroke-width="1.4" stroke-linejoin="round">{{ m.bubble ?? i+1 }}</text>
        </g>
      </g>
    </svg>
    <div>
      <button type="button" @click="rotate">转 90°</button>
      <button type="button" aria-label="缩小" @click="zoom(0.75)">−</button>
      <button type="button" aria-label="放大" @click="zoom(1.5)">＋</button>
      <button type="button" @click="fit">适应屏幕</button>
      <slot />
    </div>
  </div>
</template>
