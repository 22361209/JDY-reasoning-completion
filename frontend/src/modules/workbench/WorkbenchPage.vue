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
          <div v-for="group in options" :key="group.id" v-bind="landing('panel','sections',group.id)">
            <div v-for="option in group.items" :key="option.key" class="wb-option" :class="{ sub: option.sub }"
              v-bind="option.card ? landing('panel','cards',option.key) : {}">
              <SortHandle v-if="option.card || !option.sub" surface="panel" :group="option.card ? 'cards' : 'sections'"
                :id="option.key" :label="option.label" />
              <button type="button" role="switch" :aria-checked="checked(option.key)" :disabled="locked"
                @click="change(option.key)"><span>{{ option.label }}</span><i aria-hidden="true" /></button>
            </div>
          </div>
          <button type="button" class="wb-reset" :disabled="locked" @click="emit('save',{reset:true})">恢复岗位默认</button>
        </div>
      </details>
    </div>
    <p v-if="layoutError" role="alert">{{ layoutError }} <button type="button" @click="emit('reload')">重新加载</button></p>
    <p v-if="summaryError" role="alert">{{ summaryError }} <button type="button" @click="emit('refresh')">重新加载</button></p>
    <p v-else-if="!summary && !layoutError">正在读取今日数据…</p>
    <p v-if="summary && preferences && !shownSections.length">所有分区均已隐藏，请在自定义工作台中选择要显示的内容。</p>
    <div class="wb-sections" :class="{ paired }">
      <div v-for="id in shownSections" :key="id" class="wb-section" :data-section="id"
        v-bind="landing('home','sections',id)">
        <template v-if="id === 'pins'">
          <section v-if="visible('pins')" class="wb-box">
            <h2><SortHandle surface="home" group="sections" id="pins" label="我的常用入口" />我的常用入口</h2>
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
          <section v-if="summary && visible('metrics') && shownMetrics.length" class="wb-columns" aria-label="今日核心指标">
            <h2 v-if="!visible('pins')"><SortHandle surface="home" group="sections" id="pins" label="今日核心指标" />今日核心指标</h2>
            <button type="button" class="wb-box wb-metric" v-for="metric in shownMetrics" :key="metric.key"
              :title="metric.hint || metric.label" @click="emit('open',metric.entry,metric.key==='pending')">
              <span>{{ metric.label }}<ShellIcon name="查看" :size="14"/></span>
              <strong>{{ displayMetric(summary.metrics[metric.key]) }}</strong>
            </button>
          </section>
        </template>
        <template v-else-if="id === 'deadlines'">
          <h2><SortHandle surface="home" group="sections" id="deadlines" label="交期预警" />交期预警</h2>
          <div class="wb-deadlines" aria-label="交期预警">
            <section v-for="card in shownWarnings" :key="card.id" class="wb-box" v-bind="landing('home','cards',card.id)">
              <h2>
                <SortHandle v-if="card.id !== 'productionTask'" surface="home" group="cards" :id="card.id" :label="card.title" />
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
        </template>
        <template v-else-if="id === 'approvals'">
          <section v-if="visible('approvals') && shownApprovals" class="wb-box wb-approval">
            <h2><SortHandle surface="home" group="sections" id="approvals" label="待我审核" />待我审核</h2>
            <p v-if="!shownApprovals.length">暂无待审核单据</p>
            <div v-for="group in shownApprovals" :key="group.type" class="wb-group">
              <strong>{{ group.label }} <small>{{ group.total }} 张</small></strong>
              <div>
                <button type="button" v-for="bill in group.bills" :key="bill"
                  @click="emit('document',group.type,bill)">{{ bill }}</button>
                <small v-if="group.total>group.bills.length">仅显示前 {{ group.bills.length }} 张</small>
              </div>
            </div>
          </section>
        </template>
        <template v-else>
          <aside v-if="visible('recent') || (visible('reports') && reports.length)">
            <section v-if="visible('recent')" class="wb-box">
              <h2><SortHandle surface="home" group="sections" id="recent" label="最近打开" />最近打开</h2>
              <p v-if="!shownRecent.length">本次登录还没有打开过单据或页面</p>
              <button type="button" class="wb-row" v-for="item in shownRecent" :key="item.id" @click="emit('resume',item)">
                <span>{{ item.title }}</span><time>{{ item.billNo }}</time><ShellIcon name="右侧" :size="14"/>
              </button>
            </section>
            <section v-if="visible('reports') && reports.length" class="wb-box">
              <h2><SortHandle v-if="!visible('recent')" surface="home" group="sections" id="recent" label="常用报表" />常用报表</h2>
              <div class="wb-reports">
                <button type="button" v-for="entry in reports" :key="entry.id" @click="emit('open',entry.id)">{{ entry.label }}</button>
              </div>
            </section>
          </aside>
        </template>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import ShellIcon from "../shell/ShellIcon.vue";
import type { HomeNavigationEntry } from "../shell/homeNavigation";
import PinButton from "./PinButton.vue";
import { useBoardSort } from "./useBoardSort";
import { defaultSections, orderedKeys, countdown, displayMetric, metrics, warnings, type Deadline, type Preferences, type Summary, type Recent, type Workshop } from "./model";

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
  if (event.key !== "Escape") return;
  cancel();
  close();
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
const shownApprovals = computed(() => props.summary?.approvals?.filter(group =>
  group.type !== "productionTask" || props.preferences?.productionReadable));
const shownRecent = computed(() => props.preferences?.productionReadable ? props.recent :
  props.recent.filter(item => item.type !== "productionTask" && item.entryId !== "production-task-form"));
const availableWarnings = computed(() => warnings.filter(item => menu.value.has(item.entry) && props.summary?.deadlines[item.key]
  && (item.key !== "productionTask" || props.preferences?.productionReadable)));
const shownMetrics = computed(() => availableMetrics.value.filter(item => visible(item.key)));
type WarningCard = { id:string; key:string; entry:string; title:string; items:Deadline[]; workshop?:Workshop };
const availableCards = computed(() => {
  const cards:WarningCard[] = [];
  const summary = props.summary;
  if (!summary) return cards;
  // Both the accessible menu and the authorized summary must include the document.
  const allowed = availableWarnings.value;
  for (const card of allowed.filter(item => item.key !== "productionTask")) {
    cards.push({...card, id:card.key, title:card.label+"临期/超期", items:summary.deadlines[card.key]});
  }
  const task = allowed.find(item => item.key === "productionTask");
  if (!task) return cards;
  const groups = summary.productionTaskDeadlines?.workshops;
  if (!groups) {
    cards.push({...task, id:task.key, title:"生产任务临期/超期", items:summary.deadlines[task.key]});
    return cards;
  }
  const nameOf = (group: Workshop) => group.workshopCode ? group.workshopName : "未分配车间";
  const names = new Map<string,number>();
  for (const group of groups) names.set(nameOf(group),(names.get(nameOf(group)) ?? 0)+1);
  for (const workshop of groups) {
    const {workshopCode,items} = workshop;
    if (!workshopCode && !workshop.totalCount) continue;
    const workshopName = nameOf(workshop);
    const name = workshopCode && names.get(workshopName)! > 1 ? workshopName+"（"+workshopCode+"）" : workshopName;
    cards.push({...task, id:task.key+":"+workshopCode, title:name+" · 生产任务", items, workshop});
  }
  return cards;
});
const warningsById = computed(() => new Map(availableCards.value.map(card => [card.id, card])));
const warningCards = computed(() => orderedKeys([...warningsById.value.keys()], props.preferences?.deadlineCardOrder)
  .map(key => warningsById.value.get(key)!));
function selected(card: WarningCard) {
  return visible(card.id) && (!card.workshop || visible("productionTask"));
}
const selectedWarnings = computed(() => warningCards.value.filter(selected));
function checked(key: string) {
  if (key === "deadlines") return visible(key) && selectedWarnings.value.length > 0;
  const card = warningsById.value.get(key);
  return card ? visible("deadlines") && selected(card) : visible(key);
}
const shownWarnings = computed(() => props.preferences && visible("deadlines") ? selectedWarnings.value : []);
const sections = computed(() => orderedKeys(defaultSections, props.preferences?.sectionOrder));
const shownSections = computed(() => sections.value.filter(id => {
  if (id === "pins") return visible(id) || (visible("metrics") && shownMetrics.value.length);
  if (id === "deadlines") return shownWarnings.value.length;
  if (id === "approvals") return visible(id) && shownApprovals.value;
  return visible("recent") || (visible("reports") && reports.value.length);
}));
// Preserve the original two-column footer until the user changes the section order.
const paired = computed(() => sections.value.every((key,i) => key === defaultSections[i])
  && shownSections.value.includes("approvals") && shownSections.value.includes("recent"));
type Option = { key: string; label: string; sub?: boolean; card?: boolean };
const options = computed(() => sections.value.map(id => {
  const items: Option[] = [];
  if (id === "pins") {
    items.push({ key: id, label: "我的常用入口" });
    if (availableMetrics.value.length) {
      items.push({ key: "metrics", label: "今日核心指标", sub: true });
      items.push(...availableMetrics.value.map(({key,label}) => ({ key, label, sub: true })));
    }
  } else if (id === "deadlines" && warningCards.value.length) {
    items.push({ key: id, label: "交期临期 / 超期预警" });
    items.push(...warningCards.value.map(card => ({ key: card.id, label: card.title, sub: true, card: card.id !== "productionTask" })));
  } else if (id === "approvals" && props.summary?.approvals) {
    items.push({ key: id, label: "待我审核" });
  } else if (id === "recent") {
    items.push({ key: id, label: "最近打开" });
    if (reports.value.length) items.push({ key: "reports", label: "常用报表", sub: true });
  }
  return { id, items };
}).filter(group => group.items.length));

const { SortHandle, landing, cancel } = useBoardSort(() => props.preferences, () => locked.value,
  ({ group, surface, all }) => {
    if (group === "sections") {
      if (all) return sections.value;
      return surface === "home" ? shownSections.value : options.value.map(option => option.id);
    }
    const cards = !all && surface === "home" ? shownWarnings.value : warningCards.value;
    return cards.map(card => card.id).filter(id => id !== "productionTask");
  }, change => emit("save", change));
watch([() => props.account, () => props.entries, () => props.summary], cancel, { flush: "sync" });

function change(key: string) {
  if (!props.preferences || locked.value) return;
  const flags = { ...props.preferences.visibleSections };
  const warning = warningsById.value.get(key);
  if (key === "deadlines" && !selectedWarnings.value.length) {
    // Switching the whole section back on after the last individual card was hidden.
    delete flags.deadlines;
    for (const card of warningCards.value) {
      delete flags[card.id];
      if (card.workshop) flags.productionTask = true;
    }
  } else if (warning) {
    // Opening one switch under a disabled section must not turn its siblings back on.
    if (!visible("deadlines")) {
      for (const card of warningCards.value) flags[card.id] = false;
      flags.deadlines = true;
    }
    if (warning.workshop) {
      if (!visible("productionTask")) {
        for (const card of warningCards.value) if (card.workshop) flags[card.id] = false;
      }
      // Explicitly enabling the last workshop must differ from a redacted layout.
      flags.productionTask = true;
    }
    if (checked(key)) flags[key] = false;
    else delete flags[key];
  } else {
    flags[key] = !visible(key);
  }
  emit("save", { ...props.preferences, visibleSections: flags });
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
