<script setup lang="ts">
import AppSearchTagInput from "../../components/ui/AppSearchTagInput.vue"
import AppSearchEmpty from "../../components/ui/AppSearchEmpty.vue"
import { ref, watch } from "vue";
import { dialogDismiss, showLayer } from "../workspace/overlayStack";
import { fetchMasterCandidates } from "../../services/masterCandidateApi";
import { useReadChannel } from "./useReadChannel";
import type { MasterDataField } from "./types";

const searchBox = ref<InstanceType<typeof AppSearchTagInput>>()
const props = defineProps<{ field: MasterDataField }>();
const emit = defineEmits<{ close: []; select: [row: Record<string, unknown>] }>();
const panel = ref<HTMLDialogElement>();
const keyword = ref<string[]>([]);
const rows = ref<Record<string, unknown>[]>([]);
const error = ref("");
const page = ref(1);
const total = ref(0);
const size = 12;
const read = useReadChannel(15000);

const backdrop = dialogDismiss(close);
function close() {
  read.cancel();
  emit("close");
}

function query(next: number) {
  const lookup = props.field.lookup;
  if (!lookup) return;
  page.value = next;
  error.value = "";
  rows.value = [];
  void read.run(signal => fetchMasterCandidates(lookup.listKey, {
    keyword: "", terms: keyword.value, page: next, pageSize: size
  }, signal), result => {
    if (!result.ok || !result.data) {
      error.value = result.message || "查询失败，请重试。";
      return;
    }
    rows.value = result.data.rows;
    total.value = result.data.total;
  }, reason => { error.value = reason instanceof Error ? reason.message : "查询失败，请重试。"; });
}

watch(panel, (element, _, cleanup) => {
  if (!element) return;
  cleanup(showLayer(element, close));
  query(1);
}, { flush: "post" });
</script>

<template>
  <Teleport to="body">
    <dialog ref="panel" class="master-reference" :aria-label="'选择' + field.label" @cancel.prevent
      @pointerdown.capture="backdrop.pointerdown" @pointercancel="backdrop.pointercancel" @click="backdrop.click">
      <header><strong>选择{{ field.label }}</strong><ModalClose inline @close="close" /></header>
      <form @submit.prevent="searchBox?.submit()">
        <AppSearchTagInput ref="searchBox" v-model="keyword" aria-label="编码或名称" placeholder="编码或名称" @query="query(1)" />
        <AppButton size="sm" variant="primary" type="submit">查询</AppButton>
      </form>
      <p v-if="read.loading.value" role="status">正在查询…</p>
      <p v-else-if="error" role="alert">{{ error }}</p>
      <AppSearchEmpty v-else-if="!rows.length" :terms="keyword" @clear="searchBox?.clear()">没有匹配资料</AppSearchEmpty>
      <button v-for="row in rows" :key="String(row.id)" class="choice" type="button" @click="emit('select', row)">
        <strong>{{ row.code }}</strong><span>{{ row.name }}</span>
      </button>
      <footer>
        <PaginationBar mode="list" :current="page" :pages="Math.ceil(total / size)" :busy="read.loading.value" @change="query">
          第 {{ page }} 页，共 {{ total }} 条
        </PaginationBar>
      </footer>
    </dialog>
  </Teleport>
</template>

<style scoped>
.master-reference { border:0; border-radius:8px; color:#233750; padding:0 16px; width:min(520px,90vw); max-height:88dvh }
.master-reference::backdrop { background:#13274355 }
header, form, footer, .choice { display:flex; align-items:center; gap:10px; padding:8px 0; background:white }
header, footer { position:sticky; justify-content:space-between }
header { top:0 }
footer { bottom:0 }
input { flex:1; min-width:0; padding:6px }
.choice { width:100%; border:0; border-bottom:1px solid #cfdae6; color:inherit; text-align:left; overflow-wrap:anywhere }
.choice:hover, .choice:focus-visible { background:#e6f1ff }
</style>
