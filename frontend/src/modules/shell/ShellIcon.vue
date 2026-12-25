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
    stroke-width="1.8"
  >
    <template v-if="name === '销售管理'">
      <path vector-effect="non-scaling-stroke" d="M3 17l6-6 4 4 8-8" />
      <path vector-effect="non-scaling-stroke" d="M15 7h6v6" />
    </template>
    <template v-else-if="name === '采购管理'">
      <path vector-effect="non-scaling-stroke" d="M6 7h12l1 13H5L6 7Z" />
      <path vector-effect="non-scaling-stroke" d="M9 7V5a3 3 0 0 1 6 0v2" />
      <path vector-effect="non-scaling-stroke" d="m9.5 13.5 2 2 3.5-3.5" />
    </template>
    <template v-else-if="name === '库存管理'">
      <path vector-effect="non-scaling-stroke" d="m12 3 8 4.5v9L12 21l-8-4.5v-9L12 3Z" />
      <path vector-effect="non-scaling-stroke" d="m12 12 8-4.5" />
      <path vector-effect="non-scaling-stroke" d="M12 12v9" />
      <path vector-effect="non-scaling-stroke" d="M12 12 4 7.5" />
    </template>
    <template v-else-if="name === '资金管理'">
      <rect vector-effect="non-scaling-stroke" x="3" y="5" width="18" height="14" rx="2.5" />
      <path vector-effect="non-scaling-stroke" d="M3 10h18" />
      <circle vector-effect="non-scaling-stroke" cx="16.5" cy="14.5" r="1.5" />
    </template>
    <template v-else-if="name === '生产管理'">
      <path vector-effect="non-scaling-stroke" d="M3 20V9l6 4V9l6 4V6h6v14H3Z" />
      <path vector-effect="non-scaling-stroke" d="M7 17h2M12 17h2M17 17h1M17 11h1" />
    </template>
    <template v-else-if="name === '委外管理'">
      <path vector-effect="non-scaling-stroke" d="M17 4l3 3-3 3" />
      <path vector-effect="non-scaling-stroke" d="M4 11V9a2 2 0 0 1 2-2h14" />
      <path vector-effect="non-scaling-stroke" d="M7 20l-3-3 3-3" />
      <path vector-effect="non-scaling-stroke" d="M20 13v2a2 2 0 0 1-2 2H4" />
    </template>
    <template v-else-if="name === '基础资料'">
      <path vector-effect="non-scaling-stroke" d="m12 3 9 4.5-9 4.5-9-4.5L12 3Z" />
      <path vector-effect="non-scaling-stroke" d="m3 12 9 4.5 9-4.5" />
      <path vector-effect="non-scaling-stroke" d="m3 16.5 9 4.5 9-4.5" />
    </template>
    <template v-else-if="name === '系统设置'">
      <path vector-effect="non-scaling-stroke" d="M4 7h9M17 7h3" />
      <circle vector-effect="non-scaling-stroke" cx="15" cy="7" r="2" />
      <path vector-effect="non-scaling-stroke" d="M4 17h3M11 17h9" />
      <circle vector-effect="non-scaling-stroke" cx="9" cy="17" r="2" />
    </template>
    <path vector-effect="non-scaling-stroke" v-else :d="paths[name] || paths.工作台" />
  </svg>
</template>

<script lang="ts">
const paths: Record<string, string> = {
  工作台: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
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
