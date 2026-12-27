<template>
  <StandardListPage class="query-page" title="车型字典" :switchable="false" :detail="false" :left-tree="false"
    :busy="busy" :page="page" :pages="Math.max(1, Math.ceil(filtered.length / size))"
    :pagination="{total:filtered.length,size,sizes:[20,50,100],prefix:'vehicle'}" @page="page=$event" @page-size="size=$event">
  <template #filters>
  <div class="query-tools">
    <input :disabled="busy" v-model="keyword" placeholder="搜索车型或别名" />
    <AppButton size="compact" v-if="manage" :disabled="busy || !!draft || !!source" variant="primary" @click="edit()">+ 新建车型</AppButton>
    <AppButton size="compact" :disabled="busy" @click="reload">刷新</AppButton>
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
      <select v-model="target" :disabled="busy" @change="plan = undefined">
        <option :value="undefined">选择目标车型</option>
        <option v-for="model in models.filter(m => m.enabled && m.id !== source?.id)" :key="model.id" :value="model">
          {{ model.nameZh }} / {{ model.nameEn }}
        </option>
      </select>
      <AppButton size="compact" :disabled="busy || !target" @click="merge(false)">合并预览</AppButton>
      <AppButton size="compact" v-if="plan" :disabled="busy" variant="primary" @click="merge(true)">确认合并</AppButton>
      <AppButton size="compact" :disabled="busy" @click="cancel">取消</AppButton>
    </div>
    <template v-if="plan">
      <p>影响 {{ plan.affected.length }} 个物料，重复 {{ plan.duplicates }} 条。保留主条标记，合并备注及别名，停用来源车型。</p>
      <p v-for="note in plan.remarks" :key="note">{{ note }}</p>
    </template>
  </section>
  <p v-if="error" role="alert">{{ error }}</p>
  </template>
  <TableCore class="master-grid" fill-column="aliases" filter-scope="本页" :cell-title="(row,col)=>col.key==='enabled' ? (row.enabled ? '启用' : '停用') : String(row[col.key]??'')" test-id="vehicle-grid" :columns="columns" :rows="filtered.slice((page-1)*size,page*size)">
    <template #cell="{row,column}">
      <template v-if="column.key === 'enabled'">{{ row.enabled ? '启用' : '停用' }}</template>
      <div class="grid-actions" v-else-if="column.key === 'action'">
        <button :disabled="locked" @click="edit(row)">编辑</button>
        <button :disabled="locked" @click="toggle(row)">{{ row.enabled ? '停用' : '启用' }}</button>
        <button v-if="row.enabled" :disabled="locked" @click="source = row">合并</button>
      </div>
      <template v-else-if="column.key === 'aliases'">{{ row.aliases || '—' }}</template>
      <template v-else>{{ row[column.key] }}</template>
    </template>
    <template #overlay><span v-if="!filtered.length" class="query-empty">{{busy ? '加载中…' : '暂无车型'}}</span></template>
  </TableCore>
  </StandardListPage>
</template>
<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import StandardListPage from "../../../components/StandardListPage.vue";
import AppButton from "../../../components/ui/AppButton.vue";
import TableCore from "../../../components/table/TableCore.vue";
import { fitmentApi } from "../../../services/productFitmentApi";

type Model = { id: string; nameZh: string; nameEn: string; aliases: string; enabled: boolean; version: number; [key: string]: unknown };
type Plan = { affected: unknown[]; duplicates: number; remarks: string[]; confirmation: string };
const props = defineProps<{ account: string; manage: boolean; revision?: number }>();
const emit = defineEmits<{ dirty: [value: boolean]; writing: [value: boolean]; saved: [] }>();
const controller = new AbortController();
onBeforeUnmount(() => controller.abort());
const { request } = fitmentApi(props.account, "", controller.signal);
const models = ref<Model[]>([]);
const keyword = ref("");
const page = ref(1), size = ref(20);
watch([keyword,size,models], () => { page.value = 1; });
const source = ref<Model>();
const target = ref<Model>();
const draft = ref<Partial<Model>>();
const plan = ref<Plan>();
const busy = ref(false);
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
  [m.nameZh,m.nameEn,m.aliases].join(" ").toLowerCase().includes(keyword.value.trim().toLowerCase())));
const fields: [string,string,number][] = [["nameZh","中文车型",164],["nameEn","英文车型",200],["aliases","别名",160],["uses","引用物料数",104],["enabled","状态",76]];
if (props.manage) fields.push(["action","操作",148]);
const columns = fields.map(([key,title,width]) => ({ key,title,width,filterable:false }));

function cancel() {
  draft.value = source.value = target.value = plan.value = undefined;
  error.value = "";
}
function edit(row?: Model) { draft.value = row ? { ...row } : {}; }
function reload() {
  if ((!draft.value && !source.value) || window.confirm("放弃当前修改并刷新车型字典？")) void refresh();
}
async function refresh() {
  if (busy.value) return;
  busy.value = true;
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
  finally { busy.value = false; }
}
async function submit(path: string, body: unknown, method = "POST") {
  if (busy.value || !props.manage) return;
  const current = ++seq;
  const writing = path !== "/merge-preview";
  busy.value = true;
  if (writing) emit("writing", true);
  error.value = "";
  try {
    const result = await request<Plan>("models" + path, body, method);
    if (controller.signal.aborted || current !== seq) return;
    if (!writing) {
      plan.value = result;
      return;
    }
    emit("saved");
  } catch (cause) {
    if ((cause as Error)?.name === "AbortError") return;
    plan.value = undefined;
    error.value = "操作失败，请检查重名、停用引用或并发修改，刷新后重试。";
    return;
  } finally {
    if (writing) emit("writing", false);
    busy.value = false;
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
function merge(apply: boolean) {
  void submit(apply ? "/merge" : "/merge-preview", {
    source: source.value!.id, sourceVersion: source.value!.version,
    target: target.value!.id, targetVersion: target.value!.version, confirmation: plan.value?.confirmation
  });
}
void refresh();
</script>
