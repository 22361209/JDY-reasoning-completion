<script setup lang="ts">
import { computed, ref, watch } from "vue";
import KitDialog from "./KitDialog.vue";

const props = defineProps<{ photo?: string; name: string }>();
const open = ref(false), broken = ref(false);
// The host supplies a scoped image URL, never an arbitrary remote image.
const src = computed(() => {
  if (!props.photo || broken.value) return;
  try {
    const url = new URL(props.photo, location.href);
    if (url.origin === location.origin && ["http:", "https:", "blob:"].includes(url.protocol)) return url.href;
  } catch { return; }
});
watch(() => props.photo, () => { broken.value = false; open.value = false; });
</script>
<template>
  <AppButton size="xs" variant="link" v-if="src" type="button" :aria-label="'预览' + name" @click="open = true">
    <img class="kit-photo" :src="src" :alt="name" @error="broken = true" />
  </AppButton>
  <span v-else class="kit-photo-placeholder">暂无图</span>
  <KitDialog v-if="open && src" :title="name" @close="open = false">
    <img :src="src" :alt="name" style="display:block;width:100%;max-height:70vh;object-fit:contain" />
  </KitDialog>
</template>
