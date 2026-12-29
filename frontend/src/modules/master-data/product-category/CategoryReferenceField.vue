<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { pushOverlay } from "../../workspace/overlayStack";
import { fetchListRows } from "../../../services/listApi";
import { fetchMasterCandidates } from "../../../services/masterCandidateApi";
import { useSessionStore } from "../../../stores/session";
import type { ProductCategoryFacet } from "../../../components/useProductCategoryFacet";
import { useReadChannel } from "../useReadChannel";
import { parentOptions } from "../product/categoryTree";
import type { MasterDataField } from "../types";

const props = defineProps<{ field: MasterDataField; value?: string; selectedId?: string; self?: string; disabled?: boolean }>();
const emit = defineEmits<{ change: [code:string, id:string] }>();
const session = useSessionStore();
const { run, loading } = useReadChannel(15000);
const context = computed(() => JSON.stringify([session.accountSetId.value,session.masterDataSessionKey.value,
  session.userRoleCode.value,session.userRole.value,session.isPlatformAdmin.value,session.platformRoleCode.value,session.permissionCodes.value]));
const parent = computed(() => props.field.name === "parentCode");
const rows = ref<ProductCategoryFacet[]>([]);
const error = ref("");
const options = computed(() => parent.value ? parentOptions(rows.value,props.self)
  : rows.value.map(row => ({ code:row.code, label:row.name+"（"+row.code+"）" })));
const selected = computed(() => {
  if (props.selectedId && !rows.value.some(row => row.code===props.value && row.id===props.selectedId)) return;
  return options.value.find(row => row.code === props.value)?.label;
});
const query = ref("");
const open = ref(false);
const search = ref<HTMLInputElement>();
const toggle = ref<HTMLButtonElement>();
const matches = computed(() => {
  const term = query.value.trim().toLowerCase();
  return options.value.filter(row => row.code.toLowerCase().includes(term) || row.label.toLowerCase().includes(term));
});
watch(open,(active,_,cleanup) => {
  if (active) cleanup(pushOverlay(() => choose(),toggle.value));
},{flush:"sync"});
watch(() => props.disabled,disabled => { if (disabled) open.value=false; },{flush:"sync"});

function load() {
  const snapshot = context.value;
  rows.value = [];
  error.value = "";
  const key = parent.value ? "product-category-list" : props.field.lookup!.listKey;
  // Parents must include draft and disabled ancestors for a complete cycle check.
  void run(async signal => {
    const list: ProductCategoryFacet[] = [];
    let total: number | undefined;
    const seen = new Set<string>();
    for (let page=1; ; page++) {
      signal.throwIfAborted();
      const request = { keyword:"", page, pageSize:500 };
      const result = parent.value ? await fetchListRows(key,request,{signal})
        : await fetchMasterCandidates(key,request,signal);
      if (!result.ok || !result.data) throw Error(result.message || "资料加载失败");
      total ??= result.data.total;
      if (total !== result.data.total) throw Error("资料已变化，请重新加载");
      for (const item of result.data.rows) {
        const code = String(item.code ?? "");
        if (!code || !item.id || seen.has(code)) throw Error("资料已变化，请重新加载");
        seen.add(code);
        list.push({ id:String(item.id), code, name:String(item.name), parentCode:String(item.parentCode ?? "") });
      }
      if (list.length===result.data.total) return list;
      if (!result.data.rows.length || list.length>result.data.total) throw Error("资料已变化，请重新加载");
    }
  }, list => { if (context.value===snapshot) rows.value=list; }, reason => {
    if (context.value===snapshot) error.value=reason instanceof Error ? reason.message : "资料加载失败";
  });
}
watch([context,() => props.field.name], () => {
  open.value=false;
  load();
}, {immediate:true,flush:"sync"});
function show() {
  if (props.disabled) return;
  open.value=!open.value;
  query.value="";
  if (open.value) void nextTick(() => search.value?.focus());
}
function choose(code?:string) {
  if (props.disabled) return;
  if (code!==undefined) {
    const id=rows.value.find(row => row.code===code)?.id;
    if (code && (!id || !options.value.some(row => row.code===code))) return;
    emit("change",code,id ?? "");
  }
  open.value=false;
  toggle.value?.focus();
}
function selectMatch(event:KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229) return;
  event.preventDefault();
  if (matches.value.length===1) choose(matches.value[0].code);
}
function closeMenu(event:KeyboardEvent) {
  if (!open.value || event.isComposing || event.keyCode === 229 || event.repeat) return;
  event.stopPropagation();
  event.preventDefault();
  choose();
}
function leave(event:FocusEvent) {
  if (!(event.currentTarget as HTMLElement).contains(event.relatedTarget as Node | null)) open.value=false;
}
</script>
<template>
  <div class="category-reference" @focusout="leave" @keydown.esc="closeMenu">
    <span>{{ field.label }}</span>
    <button ref="toggle" type="button" class="selection" :aria-label="[field.label, selected].filter(Boolean).join(' ')" :aria-expanded="open"
      :data-testid="field.testId" :disabled="disabled" :title="selected" @click="show">
      <span>{{ selected || (loading ? '正在加载…' : value ? '请重新选择' : parent ? '一级分类' : '不预设') }}</span>
      <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M3 6l5 5 5-5" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>
    </button>
    <div v-if="open && !disabled" class="choices">
      <input ref="search" class="reference-search" v-model="query" type="search" :placeholder="'按编码或名称搜索'+field.label" :aria-label="'搜索'+field.label"
        @keydown.enter="selectMatch" />
      <button type="button" @click="choose('')">{{ parent ? '清空，设为一级分类' : '清空，不预设' }}</button>
      <button v-if="error" type="button" @click="load">{{ error }}，点击重试</button>
      <span v-else-if="!matches.length">{{ loading ? '正在加载…' : '没有匹配资料' }}</span>
      <button v-for="row in matches" :key="row.code" type="button" :aria-pressed="value===row.code" @click="choose(row.code)">{{ row.label }}</button>
    </div>
  </div>
</template>
<style scoped>
.category-reference { position:relative; min-width:0; display:grid; gap:5px; color:var(--uc-ink) }
.category-reference button, .category-reference .choices input.reference-search { font:inherit; color:inherit; background:white; border:1px solid #738294; border-radius:4px; width:100%; min-width:0; padding:6px 8px; text-align:left }
button { cursor:pointer }
.category-reference button:disabled { opacity:1; background:#f4f6f9; color:#475569; cursor:not-allowed }
.selection { display:flex; align-items:center; justify-content:space-between; gap:4px }
.selection span { overflow:hidden; text-overflow:ellipsis; white-space:nowrap }
.selection svg { flex:none }
.choices { position:absolute; top:100%; width:100%; max-height:210px; overflow:auto; z-index:8; padding:5px; border:1px solid #738294; border-radius:4px; background:white; box-shadow:var(--erp-shadow-popover) }
.choices button { border:none; overflow-wrap:anywhere }
.choices button:is(:hover,[aria-pressed=true]) { color:#134b91; background:#edf4ff }
.category-reference button:focus-visible, .category-reference .choices input.reference-search:focus-visible { outline:2px solid #1751a5; outline-offset:-2px }
</style>
