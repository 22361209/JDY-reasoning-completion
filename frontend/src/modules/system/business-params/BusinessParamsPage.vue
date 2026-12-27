<script setup lang="ts">
import FeedbackToast from "../../../components/FeedbackToast.vue";
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { useSessionStore } from "../../../stores/session";
import { useTabStore } from "../../../stores/tabs";
import { accountRequest, AccountConflict, VersionConflict } from "./businessParamsApi";
import { ParameterInputError, type BusinessParams } from "./businessParamsModel";
import BusinessParamsView from "./BusinessParamsView.vue";

const props = defineProps<{ paused: boolean }>();
const session = useSessionStore();
const tab = useTabStore().tabs.value.find(item => item.id === "business-params");
const account = session.accountSetId.value;
const controller = new AbortController();
const current = () => !controller.signal.aborted && account === session.accountSetId.value;
const api = accountRequest(account, controller.signal, () => session.accountSetId.value);
const canManage = computed(() => session.hasPermission("system.businessParams.manage")
  && (session.userRoleCode.value === "ADMIN" || session.isPlatformAdmin.value));
const params = ref<BusinessParams>();
const busy = ref(false), blocked = ref(false), retry = ref(false);
const message = ref("");
function dirty(value:boolean) { if (tab && current()) tab.dirty = value; }
async function sync(input?: BusinessParams) {
  if (!current() || busy.value || props.paused || blocked.value || (input && !canManage.value)) return;
  busy.value = true;
  if (tab && input) tab.pendingWrites = 1;
  message.value = "";
  retry.value = false;
  try {
    const result = await api.params(input);
    if (!current()) return;
    params.value = result;
    if (input) {
      message.value = "已保存，后续单据按新参数校验。";
      window.dispatchEvent(new Event("purchase-policy-changed"));
    }
  } catch (error) {
    if (!current()) return;
    message.value = error instanceof Error ? error.message : "请求失败，请重试。";
    if (error instanceof AccountConflict) blocked.value = true;
    else if (error instanceof VersionConflict) {
      try {
        const latest = await api.params();
        if (current()) { params.value = latest; message.value = ""; }
      } catch (readError) {
        if (!current()) return;
        blocked.value = readError instanceof AccountConflict;
        retry.value = !blocked.value;
        message.value = blocked.value ? "账套已切换，请刷新工作台。" : "版本冲突，读取最新参数失败。";
      }
    } else retry.value = !(error instanceof ParameterInputError);
  } finally {
    if (tab && input) tab.pendingWrites = 0;
    busy.value = false;
  }
}
onMounted(() => sync());
onBeforeUnmount(() => controller.abort());
</script>
<template>
  <div class="params-page">
    <FeedbackToast :message="message || (!params ? '正在读取账套参数…' : '')" :persistent="retry || blocked" />
    <button v-if="retry" class="doc-retry" type="button" :disabled="busy || paused" @click="sync()">重新读取</button>
    <BusinessParamsView v-if="params" :params="params" :can-manage="canManage && !blocked"
      :busy="busy || paused" @save="sync" @dirty-change="dirty" />
  </div>
</template>
<style scoped>
.params-page { display:flex; flex-direction:column; height:100%; min-height:0; overflow:auto; }
</style>
