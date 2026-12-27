<script setup lang="ts">
import { ref, watch } from "vue";
import { modalLayer } from "../workspace/overlayStack";

const props = withDefaults(defineProps<{ title: string; busy: boolean; active?: boolean }>(), { active: true });
const emit = defineEmits<{ close: [] }>();
const panel = ref<HTMLElement>();
function close() {
  if (!props.busy) emit("close");
}
watch([panel, () => props.active], ([element, active], _, cleanup) => {
  if (element && active) cleanup(modalLayer(element, close));
}, { flush: "post" });
</script>

<template>
  <Teleport to="body">
    <div v-show="active" class="modal-mask master-mask" @click.self="close">
      <section ref="panel" class="master-panel query-page" role="dialog" aria-modal="true" :aria-label="title">
        <header><strong>{{ title }}</strong>
          <button type="button" class="uc-link" :disabled="busy" aria-label="关闭" @click="close">✕</button>
        </header>
        <slot />
      </section>
    </div>
  </Teleport>
</template>

<style>
.modal-mask.master-mask { position:fixed; inset:0; display:grid; place-items:center; z-index:1250 }
.master-panel { box-sizing:border-box; width:min(960px,96vw); max-height:94vh; overflow:auto; background:white; color:var(--uc-ink); padding:0 16px 14px; font-size:13px; border-radius:5px }
.master-panel > header { display:flex; justify-content:space-between; align-items:center; position:sticky; top:0; z-index:6; background:white; height:42px; border-bottom:1px solid var(--uc-border); margin-bottom:10px }
.master-panel:has(.price-edit) { width:min(560px,96vw) }
.master-panel :is(.price-form,.price-edit) { display:flex; flex-direction:column; gap:12px }
.master-panel fieldset { display:flex; flex-wrap:wrap; align-items:center; gap:8px; border:0; margin:0; padding:0; min-width:0 }
.master-panel fieldset.body { display:grid; grid-template-columns:minmax(0,1fr) }
.master-panel :is(.price-form,.price-edit) :is(input:not([type=checkbox]),select,textarea) { font:inherit; min-width:0; max-width:100%; padding:5px; border:0; border-bottom:1px solid var(--uc-border); color:var(--uc-ink); background:white }
.master-panel textarea { min-height:58px; resize:both }
.master-panel footer { position:sticky; bottom:-14px; display:flex; gap:8px; justify-content:flex-end; background:white; padding:10px 0; z-index:5 }
.master-panel article { padding-block:10px; border-bottom:1px solid var(--uc-border); overflow-wrap:anywhere }
.master-panel [role=alert] { color:var(--uc-danger) }
</style>
