<script setup lang="ts">
import { computed, ref } from "vue";
import { arrivalPercent, groupRelayRows, lights } from "./plantTransferModel";
import type { Filter, RelayBoard } from "./plantTransferModel";

const props = defineProps<{ board: RelayBoard; warehouse?:string; largeScreen?: boolean }>();
const filter = ref<Filter>("ALL");
const groups = computed(() => groupRelayRows(props.board.rows, props.largeScreen ? "ALL" : filter.value));
const rows = computed(() => Object.values(groups.value).flat());
const bottlenecks = computed(() => {
  const ids = new Set(props.board.bottlenecks);
  return props.board.rows.filter(row => ids.has(row.productId)).map(row => row.material);
});
</script>

<template>
  <section class="relay" :class="{ screen: largeScreen }" aria-label="齐套接力看板">
    <header>
      <div>源厂备货 <span>→</span> 在途运输 <span>→</span> {{warehouse || "目标仓"}}</div>
      <h1>{{ board.parentCode }} · 齐套接力</h1>
    </header>
    <dl class="metrics">
      <div><dt>任务目标（套）</dt><dd>{{ board.targetSets }}</dd></div>
      <div class="now"><dt>当前可开工（套）</dt><dd>{{ board.readySets }}</dd></div>
      <div><dt>含在途预计（套）</dt><dd>{{ board.projectedSets }}</dd></div>
    </dl>
    <p :class="{ blocked: bottlenecks.length }">
      {{ !board.rows.length ? "暂无用料数据" : bottlenecks.length ? "卡脖子缺件 · " + bottlenecks.join("、") : "目标已齐套，可开工" }}
    </p>
    <nav v-if="!largeScreen" aria-label="按齐套状态筛选">
      <button type="button" :aria-pressed="filter === 'ALL'" @click="filter = 'ALL'">全部</button>
      <button v-for="(name, light) in lights" :key="light" type="button" :aria-pressed="filter === light"
        @click="filter = light">{{ name }}</button>
    </nav>
    <div class="parts">
      <article v-for="row in rows" :key="row.productId" :class="row.light">
        <div class="part">
          <h2>{{ row.material }}</h2>
          <b>{{ lights[row.light] }}</b>
        </div>
        <dl>
          <div><dt>源仓可用</dt><dd>{{ row.sourceWarehouseQty }}</dd></div>
          <div><dt>在途运送</dt><dd>{{ row.inTransitQty }}</dd></div>
          <div><dt>目标仓可用</dt><dd>{{ row.targetWarehouseQty }}</dd></div>
        </dl>
        <div class="track" role="progressbar" :aria-label="row.material + ' 到仓进度'"
          :aria-valuenow="Number(row.requiredQty)===0 ? 100 : arrivalPercent(row.targetWarehouseQty, row.requiredQty)">
          <div :style="{ width: (Number(row.requiredQty)===0 ? 100 : arrivalPercent(row.targetWarehouseQty, row.requiredQty)) + '%' }"></div>
        </div>
        <footer>
          <span>需求 {{ row.requiredQty }}</span>
          <strong>到仓缺口 {{ row.gapQty }}</strong>
        </footer>
      </article>
    </div>
    <div v-if="!rows.length">暂无符合条件的子件</div>
  </section>
</template>

<style scoped>
.relay, .relay * { box-sizing: border-box; min-width: 0; overflow-wrap: anywhere; }
.relay {
  min-height: 0;
  padding: clamp(14px, 2vw, 36px); background: #f1f5f7; color: #182e40;
  font: 16px/1.4 system-ui, sans-serif; font-variant-numeric: tabular-nums;
}
.screen { min-height: 100vh; font-size: clamp(18px, 1.35vw, 36px); background: #0c2335; color: white; }
header, .part, nav, footer { display: flex; align-items: center; flex-wrap: wrap; gap: .5em; }
header, .part, footer { justify-content: space-between; }
header div { font-weight: bold; letter-spacing: .05em; }
header span { color: #38617a; margin: 0 .4em; }
h1, h2 { margin: 0; font-size: 1.3em; }
dl { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: .5em; margin: 1em 0; }
.metrics div { padding: .9em; background: #20435d; border-radius: .7em; color: white; }
.metrics .now { background: #0b539e; }
dd { margin: .12em 0 0; font-size: 1.35em; font-weight: bold; }
.metrics dd { font-size: 2em; }
p { padding: .7em 1em; border-radius: .5em; background: #ecf5ff; color: #065941; font-weight: bold; }
.blocked { background: #ffe5df; color: #922211; }
nav { margin: 1em 0; }
button {
  color: inherit; font: inherit; background: white; border: 1px solid #92aab6;
  border-radius: .5em; padding: .55em .9em; cursor: pointer;
}
.screen header span { color: #9ec4dc; }
button[aria-pressed=true], button[aria-pressed=true]:enabled:hover { background: #20435d; color: white; }
.parts { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 21em), 1fr)); gap: 1em; }
article { padding: 1em; border-radius: .65em; background: white; color: #182e40; border-top: .3em solid var(--lamp); }
.SHORT { --lamp: #cf3526; --ink: #a12317; }
.IN_TRANSIT { --lamp: #edae16; --ink: #7d5000; }
.READY { --lamp: #079365; --ink: #006149; }
b, strong { color: var(--ink); }
b::before { content: ""; display: inline-block; width: .75em; height: .75em; border-radius: 50%; margin-right: .4em; background: var(--lamp); }
.track { background: #e1e9ee; border-radius: 1em; margin-bottom: .7em; }
.track div { height: .65em; border-radius: inherit; background: var(--lamp); }
</style>
