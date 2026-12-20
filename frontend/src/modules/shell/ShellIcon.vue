<template>
  <svg
    class="shell-icon"
    aria-hidden="true"
    :width="size"
    :height="size"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-linecap="round"
    stroke-linejoin="round"
    stroke-width="1.75"
  >
    <path :d="paths[name] || paths.工作台" />
  </svg>
</template>

<script lang="ts">
const paths: Record<string, string> = {
  工作台: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
  销售管理: "M8 5H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2M9 3h6a1 1 0 0 1 1 1v3H8V4a1 1 0 0 1 1-1ZM8 11h.2m3.8 0h4M8 16h.2m3.8 0h4",
  采购管理: "M2 3h3l3 12h10a2 2 0 0 0 2-1.6L22 7H6M10 20a1.25 1.25 0 1 1-2.5 0 1.25 1.25 0 0 1 2.5 0Zm10 0a1.25 1.25 0 1 1-2.5 0 1.25 1.25 0 0 1 2.5 0Z",
  库存管理: "M3 21V8l9-5 9 5v13H3ZM7 21V11h10v10M7 14.5h10M7 18h10",
  生产管理: "M3 21V3h4l1 9 6-4v4l7-4v13H3ZM7 17h1m3.5 0h1m3.5 0h1",
  委外管理: "M2 17V5h12v12H9m-7 0h2m10 0h1m5 0h2v-5l-4-4h-4M9 18a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0Zm11 0a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0Z",
  基础资料: "M3 7l9-5 9 5v10l-9 5-9-5ZM3 7l9 5 9-5M12 12v10M7.5 4.5l9 5",
  系统设置: "M9.5 2h5l.5 2.6 2 1.2 2.6-.8 2.4 4.2-2 1.8v2l2 1.8-2.4 4.2-2.6-.8-2 1.2-.5 2.6h-5L9 19.4l-2-1.2-2.6.8L2 14.8 4 13v-2L2 9.2 4.4 5l2.6.8 2-1.2ZM15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0Z",
  快捷应用: "M14 2 4 14h7l-1 8L20 10h-7Z",
  账套: "M3 6a9 3.5 0 0 0 18 0 9 3.5 0 0 0-18 0Zm0 0v12a9 3.5 0 0 0 18 0V6M3 12a9 3.5 0 0 0 18 0",
  搜索: "M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0Zm-2 5.5 5 5",
  导航: "M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM9 4v16",
  单据: "M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9l-6-6Zm0 0v6h6M8 13h8m-8 4h5",
  账号: "M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM4 21v-1a5 5 0 0 1 5-5h6a5 5 0 0 1 5 5v1",
  密码: "M6 10h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2ZM7 10V7a5 5 0 0 1 10 0v3M12 14v3",
  退出: "M10 4H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h5M9 12h12m-5-5 5 5-5 5",
  查看: "M4 12h16m-6-6 6 6-6 6",
  新增: "M12 4v16M4 12h16",
  关闭: "M6 6l12 12M6 18 18 6",
  展开: "M6 9l6 6 6-6",
  右侧: "m9 6 6 6-6 6"
};
</script>

<script setup lang="ts">
withDefaults(defineProps<{ name: string; size?: number }>(), { size: 18 });
</script>
