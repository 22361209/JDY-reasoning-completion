<template>
  <div class="home-board wb">
    <div class="wb-status">
      <div data-testid="home-account-set-summary">
        <strong>{{ account }}</strong>
        <span v-if="summary">{{ summary.timeZone }} · {{ summary.today }}</span>
      </div>
      <slot name="search" />
      <details ref="settings" class="wb-settings" @focusout="leave">
        <summary><ShellIcon name="系统设置" :size="16" />自定义工作台</summary>
        <div class="wb-switches">
          <div class="wb-config-head">
            <strong>自定义工作台</strong>
            <button type="button" aria-label="关闭自定义工作台" @click="close">
              <ShellIcon name="关闭" :size="16" />
            </button>
          </div>
          <button type="button" v-for="option in options" :key="option.key" role="switch"
            :aria-checked="visible(option.key)" :disabled="locked" :class="{ sub: option.sub }"
            @click="change(option.key)">{{ option.label }}<i aria-hidden="true" /></button>
          <button type="button" class="wb-reset" :disabled="locked" @click="emit('save',{reset:true})">恢复岗位默认</button>
        </div>
      </details>
    </div>
    <p v-if="layoutError" role="alert">{{ layoutError }} <button type="button" @click="emit('reload')">重新加载</button></p>
    <section v-if="visible('pins')" class="wb-box">
      <h2>我的常用入口</h2>
      <div v-if="pins.length" class="wb-grid">
        <div v-for="entry in pins" :key="entry.id" class="wb-tile"
          :draggable="!locked" @dragstart="start($event,entry.id)" @dragend="dragging=''"
          @dragover.prevent @drop.prevent="drop(entry.id)">
          <button type="button" class="wb-link" @click="emit('open',entry.id)">
            <ShellIcon :name="entry.module" :size="17" /><span>{{ entry.label }}</span>
          </button>
          <PinButton class="wb-unpin" :label="entry.label" pinned :disabled="locked" @toggle="emit('toggle',entry.id)" />
        </div>
      </div>
      <p v-else-if="preferences">在左侧菜单点击功能旁的星标，即可添加常用入口。</p>
    </section>
    <p v-if="summaryError" role="alert">{{ summaryError }} <button type="button" @click="emit('refresh')">重新加载</button></p>
    <p v-else-if="!summary">正在读取今日数据…</p>
    <p v-if="summary && preferences && !anyVisible">所有分区均已隐藏，请在自定义工作台中选择要显示的内容。</p>
    <section v-if="summary && visible('metrics') && shownMetrics.length" class="wb-columns" aria-label="今日核心指标">
      <button type="button" class="wb-box wb-metric" v-for="metric in shownMetrics" :key="metric.key"
        :title="metric.hint || metric.label" @click="emit('open',metric.entry,metric.key==='pending')">
        <span>{{ metric.label }}<ShellIcon name="查看" :size="14"/></span>
        <strong>{{ displayMetric(summary.metrics[metric.key]) }}</strong>
      </button>
    </section>
    <div v-if="summary && visible('deadlines') && shownWarnings.length" class="wb-deadlines" aria-label="交期预警">
      <section v-for="card in shownWarnings" :key="card.id" class="wb-box">
        <h2>
          <span :title="card.workshop?.workshopCode">{{ card.title }}</span>
          <button type="button" @click="emit('open',card.entry,true)">{{ card.workshop ? '全部生产待办' : '查看待办' }}</button>
        </h2>
        <div v-if="card.workshop" class="wb-counts">
          <b class="late">超期 {{ card.workshop.overdueCount }}</b>
          <b>临期 {{ card.workshop.dueSoonCount }}</b>
          <small v-if="card.workshop.totalCount>card.items.length">仅显示最急 {{ card.items.length }} 张</small>
        </div>
        <p v-if="!card.items.length">暂无临期/超期</p>
        <div v-else class="wb-scroll">
          <button type="button" class="wb-row" v-for="row in card.items" :key="row.billNo"
            @click="emit('document',card.key,row.billNo)">
            <span :title="row.billNo">{{ row.billNo }}</span>
            <time>{{ row.date }}</time><b :class="{ late:row.days<0 }">{{ countdown(row.days) }}</b>
          </button>
        </div>
      </section>
    </div>
    <div class="wb-lower">
      <section v-if="visible('approvals') && summary?.approvals" class="wb-box wb-approval">
        <h2>待我审核</h2>
        <p v-if="!summary.approvals.length">暂无待审核单据</p>
        <div v-for="group in summary.approvals" :key="group.type" class="wb-group">
          <strong>{{ group.label }} <small>{{ group.total }} 张</small></strong>
          <div>
            <button type="button" v-for="bill in group.bills" :key="bill"
              @click="emit('document',group.type,bill)">{{ bill }}</button>
            <small v-if="group.total>group.bills.length">仅显示前 {{ group.bills.length }} 张</small>
          </div>
        </div>
      </section>
      <aside v-if="visible('recent') || (visible('reports') && reports.length)">
        <section v-if="visible('recent')" class="wb-box">
          <h2>最近打开</h2>
          <p v-if="!recent.length">本次登录还没有打开过单据或页面</p>
          <button type="button" class="wb-row" v-for="item in recent" :key="item.id" @click="emit('resume',item)">
            <span>{{ item.title }}</span><time>{{ item.billNo }}</time><ShellIcon name="右侧" :size="14"/>
          </button>
        </section>
        <section v-if="visible('reports') && reports.length" class="wb-box">
          <h2>常用报表</h2>
          <div class="wb-reports">
            <button type="button" v-for="entry in reports" :key="entry.id" @click="emit('open',entry.id)">{{ entry.label }}</button>
          </div>
        </section>
      </aside>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import ShellIcon from "../shell/ShellIcon.vue";
import type { HomeNavigationEntry } from "../shell/homeNavigation";
import PinButton from "./PinButton.vue";
import { countdown, displayMetric, metrics, warnings, type Deadline, type Preferences, type Summary, type Recent, type Workshop } from "./model";

const props = defineProps<{
  account: string; entries: HomeNavigationEntry[]; preferences?: Preferences; saving: boolean; summary?: Summary;
  recent: Recent[]; layoutError: string; summaryError: string;
}>();
const emit = defineEmits<{
  open: [id: string, pending?: boolean]; document: [type: string, bill: string]; resume: [item: Recent];
  toggle: [id: string]; move: [id: string, target: string]; save: [prefs: Preferences | { reset: true }];
  refresh: []; reload: [];
}>();
const settings = ref<HTMLDetailsElement>();
watch([() => props.account, () => props.entries, () => Boolean(props.preferences)], () => {
  if (settings.value) settings.value.open = false;
}, { flush: "sync" });
function close() {
  if (!settings.value?.open) return;
  settings.value.open = false;
  settings.value.querySelector("summary")?.focus();
}
function escape(event: KeyboardEvent) {
  if (event.key === "Escape" && settings.value?.open) close();
}
onMounted(() => {
  document.addEventListener("pointerdown", outside, true);
  document.addEventListener("keydown", escape, true);
});
onBeforeUnmount(() => {
  document.removeEventListener("pointerdown", outside, true);
  document.removeEventListener("keydown", escape, true);
});
function outside(event: PointerEvent) {
  if (settings.value?.open && event.target instanceof Node && !settings.value.contains(event.target)) settings.value.open = false;
}
function leave(event: FocusEvent) {
  if (settings.value && event.relatedTarget instanceof Node && !settings.value.contains(event.relatedTarget)) settings.value.open = false;
}
const locked = computed(() => props.saving || !props.preferences);
const visible = (key: string) => props.preferences?.visibleSections[key] !== false;
const menu = computed(() => new Map(props.entries.map(item => [item.id,item])));
const reports = computed(() => props.entries.filter(item => item.mode === "report"));
const pins = computed(() => (props.preferences?.pinnedEntries || []).flatMap(id => menu.value.get(id) ?? []));
const availableMetrics = computed(() => metrics.filter(item => menu.value.has(item.entry) && props.summary?.metrics[item.key] != null));
const availableWarnings = computed(() => warnings.filter(item => menu.value.has(item.entry) && props.summary?.deadlines[item.key]));
const shownMetrics = computed(() => availableMetrics.value.filter(item => visible(item.key)));
type WarningCard = { id:string; key:string; entry:string; title:string; items:Deadline[]; workshop?:Workshop };
const shownWarnings = computed(() => {
  const cards:WarningCard[] = [];
  const summary = props.summary;
  if (!summary) return cards;
  // Both the accessible menu and the authorized summary must include the document.
  const allowed = availableWarnings.value.filter(item => visible(item.key));
  for (const card of allowed.filter(item => item.key !== "productionTask")) {
    cards.push({...card, id:card.key, title:card.label+"临期/超期", items:summary.deadlines[card.key]});
  }
  const task = allowed.find(item => item.key === "productionTask");
  if (!task) return cards;
  const groups = summary.productionTaskDeadlines?.workshops;
  if (!groups?.length) {
    cards.push({...task, id:task.key, title:"生产任务临期/超期", items:summary.deadlines[task.key]});
    return cards;
  }
  const names = new Map<string,number>();
  for (const group of groups) names.set(group.workshopName,(names.get(group.workshopName) ?? 0)+1);
  for (const workshop of groups) {
    const {workshopCode,workshopName,items} = workshop;
    const name = names.get(workshopName)! > 1 ? workshopName+"（"+workshopCode+"）" : workshopName;
    cards.push({...task, id:task.key+":"+workshopCode, title:name+" · 生产任务", items, workshop});
  }
  return cards;
});
const anyVisible = computed(() => visible("pins") || visible("recent") || (visible("reports") && reports.value.length)
  || (visible("approvals") && props.summary?.approvals) || (visible("metrics") && shownMetrics.value.length)
  || (visible("deadlines") && shownWarnings.value.length));
const options = computed(() => {
  const items = [{ key: "pins", label: "我的常用入口", sub: false }];
  for (const [key,label,cards] of [["metrics","今日核心指标",availableMetrics.value],["deadlines","交期预警",availableWarnings.value]] as const) {
    if (!cards.length) continue;
    items.push({ key, label, sub: false });
    items.push(...cards.map(card => ({ key: card.key, label: card.label + (key==="deadlines" ? "临期/超期" : ""), sub: true })));
  }
  if (props.summary?.approvals) items.push({ key: "approvals", label: "待我审核", sub: false });
  items.push({ key: "recent", label: "最近打开", sub: false });
  if (reports.value.length) items.push({ key: "reports", label: "常用报表", sub: false });
  return items;
});

function change(key: string) {
  if (props.preferences) emit("save", { ...props.preferences,
    visibleSections: { ...props.preferences.visibleSections, [key]: !visible(key) } });
}
const dragging = ref("");
function start(event: DragEvent, id: string) {
  dragging.value = id;
  event.dataTransfer?.setData("text/plain", id);
}
function drop(target: string) {
  if (dragging.value) emit("move",dragging.value,target);
  dragging.value = "";
}
</script>
<style scoped src="./workbench.css"></style>
