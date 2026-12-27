<script setup lang="ts">
import { ref, watch } from "vue";

const props = defineProps<{ message?: string; attempt?: number; persistent?: boolean }>();
const visible = ref(false);
watch(() => [props.message, props.attempt, props.persistent], (_, __, cleanup) => {
  visible.value = !!props.message;
  if (!visible.value || props.persistent) return;
  const timer = window.setTimeout(() => visible.value = false, 3800);
  cleanup(() => window.clearTimeout(timer));
}, { immediate: true });
</script>

<template>
  <Transition name="feedback">
    <div v-if="visible && message" class="doc-toast" :role="persistent ? 'alert' : 'status'">
      {{ message }}
      <button type="button" aria-label="关闭提示" @click="visible = false">×</button>
    </div>
  </Transition>
</template>
