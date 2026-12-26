<script setup lang="ts">
import RecordPager from "../shared/ui-constitution/RecordPager.vue";

defineProps<{ title: string; detail: boolean; switchable: boolean; busy: boolean; page: number; pages: number; leftTree: boolean }>();
defineEmits<{ switchView: []; page: [value: number] }>();
</script>

<template>
  <div class="data-list-page standard-list" :class="{ 'with-tree': leftTree }">
    <h2 class="semantic-title">{{ title }}</h2>
    <slot name="before" />
    <div class="list-command-line">
      <slot name="filters" />
      <div v-if="switchable" class="view-pair" role="group" aria-label="单据视图">
        <button v-for="item in [false,true]" :key="String(item)" type="button"
          :aria-pressed="detail === item" :disabled="busy || detail === item"
          :data-testid="detail !== item ? 'list-detail-view-toggle' : undefined"
          @click="$emit('switchView')">{{ item ? '明细' : '整单' }}</button>
      </div>
      <RecordPager v-if="leftTree" :current="page" :total="pages" :busy="busy" show-count @change="$emit('page',$event)" />
    </div>
    <slot />
  </div>
</template>
