<script setup lang="ts">
import { ref, watch } from "vue"
import { clampPoint, type Point } from "./weldingSopModel"

const props = defineProps<{
  src?: string; alt: string; points: Point[]; selected?: number; editable?: boolean; disabled?: boolean
}>()
const emit = defineEmits<{ mark: [value: Point]; select: [index: number] }>()
const broken = ref(false)
watch(() => props.src, () => broken.value = false)
function mark(e: MouseEvent) {
  if (props.disabled || !props.editable) return
  const box = (e.currentTarget as HTMLElement).getBoundingClientRect()
  if (box.width && box.height) emit("mark", clampPoint((e.clientX-box.left)/box.width, (e.clientY-box.top)/box.height))
}
function select(index: number) {
  if (props.disabled) return
  emit("select", index)
}
function anchor(p: Point) {
  return { left: p.x * 100 + "%", top: p.y * 100 + "%" }
}
</script>

<template>
  <div v-if="src && !broken" class="map sop-photo">
    <img :src="src" :alt="alt" :class="{ marking: editable && !disabled }" @click="mark" @error="broken = true">
    <button v-for="(p,i) in points" :key="i" type="button" :aria-label="alt+'标点 '+(i+1)"
      :aria-pressed="selected === i" :disabled="disabled" :style="anchor(p)" @click="select(i)">{{ i+1 }}</button>
  </div>
  <p v-else role="status">{{ alt }}暂不可用</p>
</template>

<style scoped>
/* Keep the photo and marker coordinate systems identical. Reserve space outside both. */
.map { position: relative; align-self: start; margin: 21px; }
img { display: block; width: 100%; border-radius: 6px; }
.marking { cursor: crosshair; }
.map.sop-photo button[aria-pressed] {
  position: absolute; transform: translate(-50%,-50%); border-radius: 50%; padding: 0;
  width: 40px; height: 40px; min-height: 40px; border: 2px solid white; background: var(--uc-primary,#095dbd);
  color: white; font: bold 17px/1 sans-serif; box-shadow: 0 0 0 1px #24364d; cursor: pointer;
}
.map.sop-photo button[aria-pressed=true] { background: #fffbe6; color: #24364d; border-color: #24364d; z-index: 1; }
.map button:focus-visible { outline: 3px solid white; outline-offset: 2px; }
</style>
