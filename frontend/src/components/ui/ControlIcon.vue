<script lang="ts">
const paths = {
  cross: "M3 3l8 8M11 3l-8 8",
  clearSearch: "M13 7a6 6 0 1 1-12 0 6 6 0 1 1 12 0M5 5l4 4M9 5 5 9",
  star: "m7 1 1.8 3.8 4.2.6-3 3 .7 4.1L7 10.6l-3.7 1.9.7-4.1-3-3 4.2-.6Z",
  info: "M12.5 7a5.5 5.5 0 1 1-11 0 5.5 5.5 0 1 1 11 0 M7 6.5v3 M7 4.5v.1",
  warning: "M7 1.5 13 12H1Z M7 5.5v2.7 M7 10.2v.1",
  urgent: "M8 1 2 8h4l-1 5 7-8H8Z",
  fullscreen: "M2 5V2h3 M9 2h3v3 M12 9v3H9 M5 12H2V9",
  external: "M3 11 11 3 M4.5 3H11v6.5",
  horizontal: "M1 7h12 M4 4 1 7l3 3 M10 4l3 3-3 3",
  up: "M3.5 8.5 7 5l3.5 3.5",
  left: "M8.5 3.5 5 7l3.5 3.5",
  first: "M3 3v8 M10.5 3.5 7 7l3.5 3.5",
  last: "M11 3v8 M3.5 3.5 7 7l-3.5 3.5",
  copy: "M5 5h7v7H5z M2 9V2h7",
  add: "M2 7h10 M7 2v10",
  down: "M3.5 5.5 7 9l3.5-3.5",
  right: "M5.5 3.5 9 7l-3.5 3.5",
  pushDown: "M7 2v10 M3 8l4 4 4-4",
  refresh: "M12 6a5 5 0 1 0-.6 3.5 M12 2v4H8",
  audit: "m2 7 3 3 7-7",
  reverse: "M2 5h6a4 4 0 0 1 0 8 M5 2 2 5l3 3",
  delete: "M2 7h10",
  export: "M7 1v8 M4 6l3 3 3-3 M2 9v3h10V9",
  print: "M4 5V1.5h6V5 M4 10H1.5V5h11v5H10 M4 8h6v4.5H4Z",
  edit: "M2 9 10 1l3 3-8 8-3 1Z M8 3l3 3",
  more: "M2.5 7v.1 M7 7v.1 M11.5 7v.1",
  action: "M7 1 13 7 7 13 1 7Z"
};
</script>

<script setup lang="ts">
defineProps<{ name: string }>();
</script>

<template>
  <svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor"
    stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
    <path :d="Object.hasOwn(paths, name) ? paths[name as keyof typeof paths] : paths.action" />
  </svg>
</template>

<style scoped>
svg { flex: none; vertical-align: -0.15em; }
</style>
