<template>
  <StandardListPage class="query-page" title="车型字典" :switchable="false" :detail="false" :left-tree="false"
    :busy="busy" :page="page" :pages="Math.max(1, Math.ceil(filtered.length / size))"
    :pagination="{total:filtered.length,size,sizes:[20,50,100],prefix:'vehicle'}" @page="page=$event" @page-size="size=$event">
  <template #filters>
  <div class="query-tools">
    <AppButton size="compact" v-if="manage" :disabled="busy || !!draft || !!source" variant="create" @click="edit()">+ 新建车型</AppButton>
    <AppButton size="compact" :disabled="busy" @click="reload">刷新</AppButton>
    <AppSearchTagInput ref="searchBox" :disabled="busy" v-model="keyword" aria-label="搜索车型或别名" placeholder="车型或别名" />
  </div>
  <form v-if="draft && manage" class="query-tools" @submit.prevent="save">
    <input :disabled="busy" v-model.trim="draft.nameZh" required maxlength="160" placeholder="中文车型" />
    <input :disabled="busy" v-model.trim="draft.nameEn" required maxlength="160" placeholder="英文车型" />
    <input :disabled="busy" v-model="draft.aliases" placeholder="别名，逗号分隔" />
    <AppButton size="compact" :disabled="busy" variant="primary" type="submit">保存车型</AppButton>
    <AppButton size="compact" type="button" :disabled="busy" @click="cancel">取消</AppButton>
  </form>
  <section v-if="source && manage">
    <div class="query-tools">
      将 {{ source.nameZh }} / {{ source.nameEn }} 合并到
      <select v-model="target" :disabled="busy || previewing" @change="plan = undefined">
        <option :value="undefined">选择目标车型</option>
        <option v-for="model in models.filter(m => m.enabled && m.id !== source?.id)" :key="model.id" :value="model">
          {{ model.nameZh }} / {{ model.nameEn }}
        </option>
      </select>
      <AppButton size="compact" :disabled="busy || previewing || !target" @click="previewMerge">{{ previewing ? "预览中…" : "合并预览" }}</AppButton>
      <AppButton size="compact" v-if="plan" :disabled="busy || previewing" variant="primary" @click="confirmMerge">确认合并</AppButton>
      <AppButton size="compact" :disabled="writing" @click="cancel">取消</AppButton>
    </div>
    <template v-if="plan">
      <p>影响 {{ plan.affected.length }} 个物料，重复 {{ plan.duplicates }} 条。保留主条标记，合并备注及别名，停用来源车型。</p>
      <p v-for="note in plan.remarks" :key="note">{{ note }}</p>
    </template>
  </section>
  <p v-if="error" role="alert">{{ error }}</p>
  </template>
  <TableCore :loading="busy" class="master-grid" fill-column="aliases" filter-scope="本页" :cell-title="(row,col)=>col.key==='enabled' ? (row.enabled ? '已启用' : '已停用') : String(row[col.key]??'')" test-id="vehicle-grid" :columns="columns" :rows="filtered.slice((page-1)*size,page*size)">
    <template #cell="{row,column}">
      <StatusBadge v-if="column.key === 'enabled'" appearance="text" :status="row.enabled ? 'master.ENABLED' : 'master.DISABLED'" />
      <div class="grid-actions" v-else-if="column.key === 'action'">
        <AppButton size="xs" variant="link" :disabled="locked" @click="edit(row)">编辑</AppButton>
        <AppButton size="xs" variant="link" :disabled="locked" @click="toggle(row)">{{ row.enabled ? '停用' : '启用' }}</AppButton>
        <AppButton size="xs" variant="link" v-if="row.enabled" :disabled="locked" @click="source = row">合并</AppButton>
      </div>
      <template v-else-if="column.key === 'aliases'">{{ row.aliases || '—' }}</template>
      <template v-else>{{ row[column.key] }}</template>
    </template>
    <template #overlay><AppEmpty variant="table" v-if="!filtered.length" class="query-empty"><AppSearchEmpty :terms="busy ? [] : keyword" @clear="searchBox?.clear()">暂无车型</AppSearchEmpty></AppEmpty></template>
  </TableCore>
  </StandardListPage>
</template>
<script setup lang="ts">
import StatusBadge from "../../../components/ui/StatusBadge.vue"
import AppEmpty from "../../../components/ui/AppEmpty.vue"
import { appFeedback } from "../../../components/ui/useAppFeedback.ts";
import AppSearchTagInput from "../../../components/ui/AppSearchTagInput.vue"
import AppSearchEmpty from "../../../components/ui/AppSearchEmpty.vue"
import { matchesTerms } from "../../../components/ui/searchTerms.ts"
import { computed, onBeforeUnmount, ref, watch } from "vue";
import StandardListPage from "../../../components/StandardListPage.vue";
import AppButton from "../../../components/ui/AppButton.vue";
import TableCore from "../../../components/table/TableCore.vue";
import { useReadChannel } from "../useReadChannel";
import { fitmentApi } from "../../../services/productFitmentApi";

type Model = { id: string; nameZh: string; nameEn: string; aliases: string; enabled: boolean; version: number; [key: string]: unknown };
type Plan = { affected: unknown[]; duplicates: number; remarks: string[]; confirmation: string };
const searchBox = ref<InstanceType<typeof AppSearchTagInput>>()
const props = defineProps<{ account: string; manage: boolean; revision?: number }>();
const emit = defineEmits<{ dirty: [value: boolean]; writing: [value: boolean]; saved: [] }>();
const controller = new AbortController();
onBeforeUnmount(() => controller.abort());
const { request } = fitmentApi(props.account, "", controller.signal);
const models = ref<Model[]>([]);
const keyword = ref<string[]>([]);
const page = ref(1), size = ref(20);
watch([keyword,size,models], () => { page.value = 1; });
const source = ref<Model>();
const target = ref<Model>();
const draft = ref<Partial<Model>>();
const plan = ref<Plan>();
const loading = ref(false);
const writing = ref(false);
const busy = computed(() => loading.value || writing.value);
const preview = useReadChannel();
const previewing = preview.loading;
const error = ref("");
let seq = 0;
let refreshPending = false;
watch([() => props.revision, busy, draft, source], ([revision], [previous]) => {
  if (revision !== previous) refreshPending = true;
  if (refreshPending && !busy.value && !draft.value && !source.value) {
    refreshPending = false;
    void refresh();
  }
});
const locked = computed(() => busy.value || !!draft.value || !!source.value);
watch([draft,source], () => emit("dirty", !!draft.value || !!source.value));
const filtered = computed(() => models.value.filter(m =>
  matchesTerms(keyword.value, [m.nameZh,m.nameEn,m.aliases])));
const fields: [string,string,number][] = [["nameZh","中文车型",164],["nameEn","英文车型",200],["aliases","别名",160],["uses","引用物料数",104],["enabled","状态",76]];
if (props.manage) fields.push(["action","操作",148]);
const columns = fields.map(([key,title,width]) => ({ key,title,width,filterable:false }));

watch(previewing, (pending, _, cleanup) => {
  if (!pending) return;
  const timer = setTimeout(() => {
    preview.cancel();
    error.value = "合并预览超时，请重试。";
  }, 15_000);
  cleanup(() => clearTimeout(timer));
}, { flush: "sync" });

function cancel() {
  if (writing.value) return;
  preview.cancel();
  draft.value = source.value = target.value = plan.value = undefined;
  error.value = "";
}
function edit(row?: Model) { draft.value = row ? { ...row } : {}; }
async function reload() {
  if ((!draft.value && !source.value) || await appFeedback.confirm({ title: "确认操作", message: "放弃当前修改并刷新车型字典？", danger: true })) void refresh();
}
async function refresh() {
  if (busy.value) return;
  loading.value = true;
  cancel();
  const current = ++seq;
  try {
    const rows = await request<Model[]>("dictionary");
    if (controller.signal.aborted || current !== seq) return;
    models.value = rows.map(model => ({
      ...model, aliases: Array.isArray(model.aliases) ? model.aliases.join("，") : model.aliases === "[]" ? "" : model.aliases
    }));
  }
  catch (cause) { if ((cause as Error)?.name !== "AbortError") error.value = "车型读取失败，请刷新。"; }
  finally { loading.value = false; }
}
async function submit(path: string, body: unknown, method = "POST") {
  if (busy.value || previewing.value || !props.manage) return;
  const current = ++seq;
  writing.value = true;
  emit("writing", true);
  error.value = "";
  try {
    await request("models" + path, body, method);
    if (controller.signal.aborted || current !== seq) return;
    emit("saved");
  } catch (cause) {
    if ((cause as Error)?.name === "AbortError") return;
    plan.value = undefined;
    error.value = "操作失败，请检查重名、停用引用或并发修改，刷新后重试。";
    return;
  } finally {
    writing.value = false;
    emit("writing", false);
  }
  if (!controller.signal.aborted) await refresh();
}
function toggle(row: Model) {
  void submit("/" + row.id, { enabled: !row.enabled, expectedVersion: row.version }, "PATCH");
}
function save() {
  if (busy.value || !draft.value) return;
  const row = draft.value;
  void submit(row.id ? "/" + row.id : "", {
    nameZh: row.nameZh, nameEn: row.nameEn, aliases: (row.aliases || "").split(/[,，]/), expectedVersion: row.version
  }, row.id ? "PATCH" : "POST");
}
function mergePair() {
  if (!props.manage || busy.value || previewing.value || !source.value || !target.value) return;
  return {
    source: source.value.id, sourceVersion: source.value.version,
    target: target.value.id, targetVersion: target.value.version
  };
}
function previewMerge() {
  const pair = mergePair();
  if (!pair) return;
  plan.value = undefined;
  error.value = "";
  return preview.run(
    signal => fitmentApi(props.account, "", signal).request<Plan>("models/merge-preview", pair, "POST"),
    result => { plan.value = result; },
    cause => {
      if ((cause as Error)?.name !== "AbortError") error.value = "合并预览失败，请刷新后重试。";
    }
  );
}
function confirmMerge() {
  const pair = mergePair();
  if (!pair || !plan.value) return;
  return submit("/merge", { ...pair, confirmation: plan.value.confirmation });
}
void refresh();
</script>
