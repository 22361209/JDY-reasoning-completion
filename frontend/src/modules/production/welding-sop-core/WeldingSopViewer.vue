<script setup lang="ts">
import StatusBadge from "../../../components/ui/StatusBadge.vue"
import ActionBar from "../../../components/ActionBar.vue"
import { defineAction } from "../../../components/actions/actionRegistry"
import { computed, onBeforeUnmount, ref, watch } from "vue"
import { pushOverlay } from "../../workspace/overlayStack"
import SopPhoto from "./SopPhoto.vue"
import { linkedParts, requirements, toInspectionChecklist, validate, type Part, type Sop } from "./weldingSopModel"

// Mount a new keyed instance for each authenticated context.
const props = defineProps<{ back?: () => void; busy?: boolean; mobile?: boolean; embedded?: boolean; allowSync?: boolean; contextKey: string; sop: Sop; parts: Part[]; images: Record<string, string> }>()
const emit = defineEmits<{ sync: [items: ReturnType<typeof toInspectionChecklist>] }>()
const showChange = ref(false)
const expanded = ref(false)
let release: (() => void) | undefined
watch(expanded, open => {
  release?.()
  release = open ? pushOverlay(() => { expanded.value = false }) : undefined
}, { flush: "post" })
onBeforeUnmount(() => { release?.(); release = undefined })
const expired = ref(false)
watch(() => props.contextKey, () => {
  expired.value = true
  expanded.value = false
}, { flush: "sync" })
const child = ref("")
const selected = ref(-1)
const linked = computed(() => linkedParts(props.parts, child.value))
const available = computed(() => !expired.value && props.sop.status === "PUBLISHED"
  && !validate({ ...props.sop, status: "DRAFT" }, props.parts, true))
watch(() => props.sop, () => { child.value = ""; selected.value = -1 })
</script>

<template>
  <article class="welding" :class="{ expanded }">
    <div v-if="back && (!available || !sop.steps.length)" class="row">
      <ActionBar desk :actions="[defineAction('showList', { label: '返回列表', enabled: !busy, run: () => back?.() })]" />
    </div>
    <p v-if="!expired && !sop.steps.length" class="panel">本版暂无焊接步骤，请联系工艺人员补充并重新发布。</p>
    <p v-else-if="!available" role="alert">暂无可用的现行作业指导书，请联系工艺人员核对。</p>
    <template v-else>
      <header class="row">
        <template v-if="!embedded || expanded"><StatusBadge status="welding.ACTIVE" /><strong>V{{ sop.version }}</strong></template>
        <h1><template v-if="!embedded || expanded">{{ sop.productCode }} · </template> {{ sop.productName }}</h1>
        <strong class="fixture-code">焊具 {{ sop.fixtureCode }}</strong>
        <ModalClose v-if="expanded" aria-label="关闭全屏预览" @close="expanded = false" />
        <Teleport v-else-if="mobile" to="#mw-actions"><button @click="expanded=true">全屏</button></Teleport>
        <ActionBar desk v-else :actions="[
          defineAction('fullscreen', { run: () => expanded=true }),
          defineAction('showList', { label: '返回列表', visible: !!back, enabled: !busy, run: () => back?.() })
        ]" />
      </header>
      <button v-if="mobile && sop.changeReason" class="change" :aria-expanded="showChange" @click="showChange=!showChange">本版变更 · {{ sop.changeReason }}</button>
      <p v-else-if="sop.changeReason">本版变更 · {{ sop.changeReason }}</p>
      <div class="guide">
      <section>
        <h2>01　待焊子件</h2>
        <div class="cards parts">
          <div v-for="part in parts" :key="part.lineNo" class="panel part" :class="{ active: linked.includes(part) }">
            <img v-if="sop.childPhotos?.[part.childProductCode] && images[sop.childPhotos[part.childProductCode]]"
              :src="images[sop.childPhotos[part.childProductCode]]" :alt="part.childProductName">
            <img v-else-if="part.thumbnail" :src="part.thumbnail" :alt="part.childProductName">
            <span v-else>暂无首图</span>
            <div><strong>{{ part.childProductCode }}</strong><br>{{ part.childProductName }} {{ part.childProductSpec }}
              <br>单耗 {{ part.unitUsageText }} {{ part.unit }}</div>
          </div>
        </div>
      </section>
      <section>
        <h2>02　焊具装夹</h2>
        <div class="cards fixtures">
          <div v-for="(photo,n) in sop.fixturePhotos" :key="n" class="panel">
            <SopPhoto :src="images[photo.photoId]" :alt="'装夹图 '+(n+1)" :points="photo.markers"
              :selected="photo.markers.findIndex(m => m.childCode === child)" @select="child = photo.markers[$event].childCode"/>
            <div class="row">
              <button v-for="(m,i) in photo.markers" :key="i" type="button" :aria-pressed="child === m.childCode"
                @click="child = m.childCode">{{ i+1 }} · {{ m.childCode }}</button>
            </div>
          </div>
        </div>
        <p v-if="!sop.fixturePhotos.length">本版无装夹图</p>
        <p v-for="p in linked" :key="p.lineNo" role="status">{{ child }} · {{ p.childProductName }} {{ p.childProductSpec }} · 单耗 {{ p.unitUsageText }} {{ p.unit }}</p>
      </section>
      <section>
        <h2>03　焊接顺序</h2>
        <div class="cards">
          <div v-for="step in sop.steps" :key="step.order" class="panel">
            <h3><b>{{ step.order }}</b> {{ step.title }}</h3>
            <img v-if="step.photoId && images[step.photoId]" :src="images[step.photoId]" :alt="step.title">
            <p v-else-if="step.photoId">步骤照片暂不可用</p>
            <p><strong>{{ step.hint }}</strong> {{ step.keyPoints }}</p>
          </div>
        </div>
      </section>
      <section>
        <h2>04　成品表面与焊缝</h2>
        <div v-if="sop.finishedPhotoId" class="pair">
          <SopPhoto :src="images[sop.finishedPhotoId]" alt="成品图" :points="sop.surfaceRequirements"
            :selected="selected" @select="selected = $event"/>
          <div>
            <button v-for="(s,i) in sop.surfaceRequirements" :key="s.bubble" type="button" class="requirement"
              :aria-pressed="selected === i" @click="selected = i">
              <b>{{ s.bubble }}</b> {{ s.location }} · <strong>{{ requirements[s.type] }}</strong> {{ s.detail }}
            </button>
          </div>
        </div>
        <p v-else>本版无成品图</p>
      </section>
      <section>
        <h2>05　焊后非尺寸检验</h2>
        <ol>
          <li v-for="item in sop.inspectionItems" :key="item.order">
            <b>{{ item.order }}</b> <strong>{{ item.name }}</strong> · {{ item.method }}
            <span v-if="item.surfaceBubble">（成品图 {{ item.surfaceBubble }}）</span>
          </li>
        </ol>
        <button v-if="allowSync" class="primary" data-kind="primary" type="button" @click="emit('sync', toInspectionChecklist(sop))">同步至手机日常检验</button>
      </section>
      </div>
    </template>
  </article>
</template>

<style scoped src="./welding.css">.mobile .welding:not(.expanded) header { position:static; margin:0; gap:6px; padding:4px 0; }
.mobile .welding:not(.expanded) h1 { order:-1; flex:1 1 100%; font-size:16px; }
.welding button.change { display:block; width:100%; text-align:left; background:transparent; color:#334155; padding:0; border:0; }
.change[aria-expanded=false] { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
</style>
<style scoped>
.welding:not(.expanded) { padding:12px }
@media (min-width:769px) {
  .welding { font-size:14px }
  .welding section { margin-top:10px }
  .welding h2 { font-size:16px }
  .guide { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:6px 18px }
  .guide > section:last-child { grid-column:1/-1 }
  .guide .fixtures { grid-template-columns:repeat(auto-fit,minmax(min(100%,280px),1fr)) }
  .guide .pair { grid-template-columns:1fr }
  .guide .panel { padding:8px }
  .guide .row { margin:4px 0 }
}
.expanded { position: fixed; inset: 0; z-index: 1000; overflow: auto; }
header { position: sticky; top: 0; background: white; z-index: 2; padding-block: 8px; border-bottom: 1px solid #dce4ee; }
h1 { flex: 1 1 240px; }
.expanded header { padding-right: 52px; }
svg { vertical-align: middle; margin-right: 6px; }
.cards { display: grid; gap: 12px; grid-template-columns: repeat(auto-fit,minmax(min(100%,350px),1fr)); }
.parts { grid-template-columns: repeat(auto-fit,minmax(min(100%,280px),1fr)); }

.fixtures .panel { max-width: 960px; }
.part { display: grid; grid-template-columns: 84px 1fr; align-items: center; gap: 12px; }
.part img { height: 84px; object-fit: contain; }
.part.active, button[aria-pressed=true] { border-color: var(--blue); background: #e4f1ff; box-shadow: inset 0 0 0 1px var(--blue); }
b { display: inline-grid; place-items: center; min-width: 36px; min-height: 36px; background: var(--blue); color: white; border-radius: 50%; }
.requirement { display: block; text-align: left; margin-bottom: 8px; width: 100%; padding: 12px; }
ol { list-style: none; padding: 0; }
li { padding: 10px 0; border-bottom: 1px solid #dce4ee; }
.mobile .welding:not(.expanded) header { position:static; margin:0; gap:6px; padding:4px 0; }
.mobile .welding:not(.expanded) h1 { order:-1; flex:1 1 100%; font-size:16px; }
.welding button.change { display:block; width:100%; text-align:left; background:transparent; color:#334155; padding:0; border:0; }
.change[aria-expanded=false] { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
</style>
