import { watch, reactive, ref } from "vue";
import {
  fetchNotificationProviderSettings,
  saveNotificationProviderSettings,
  type NotificationProviderCode,
  type NotificationProviderSettings
} from "../../../services/systemApi";

export function useNotificationProviderSettingsPage(options: { canManage: () => boolean }) {
  const notificationProviderSettings = ref<NotificationProviderSettings | null>(null);
  const notificationProviderMessage = ref("");
  const notificationProviderForm = reactive<{
    currentPassword: string;
    providerCode: NotificationProviderCode;
    senderName: string;
    endpointUrl: string;
    webhookSecret: string;
    dryRun: boolean;
  }>({
    currentPassword: "",
    providerCode: "LOCAL",
    senderName: "本地通知",
    endpointUrl: "",
    webhookSecret: "",
    dryRun: true
  });

  const defaults = { ...notificationProviderForm };
  const busy = ref(false);
  let revision = 0;
  watch(options.canManage, allowed => {
    ++revision;
    busy.value = false;
    if (allowed) {
      void loadNotificationProviderSettings();
      return;
    }
    notificationProviderSettings.value = null;
    notificationProviderMessage.value = "";
    Object.assign(notificationProviderForm, defaults);
  }, { immediate: true, flush: "sync" });

  async function loadNotificationProviderSettings() {
    if (!options.canManage() || busy.value) return;
    const request = revision;
    busy.value=true;
    const result = await fetchNotificationProviderSettings();
    if (request !== revision || !options.canManage()) return;
    busy.value=false;
    if (!result.ok || !result.data) {
      notificationProviderMessage.value = result.message || "通知渠道设置加载失败。";
      return;
    }
    applyNotificationProviderSettings(result.data);
    notificationProviderMessage.value = "";
  }

  async function saveNotificationProviderSettingsAction() {
    if (!options.canManage()) {
      notificationProviderMessage.value = "当前角色无权维护通知渠道。";
      return;
    }
    if (busy.value) return;
    busy.value=true;
    const request = revision;
    const result = await saveNotificationProviderSettings({
      currentPassword: notificationProviderForm.currentPassword,
      providerCode: notificationProviderForm.providerCode,
      senderName: notificationProviderForm.senderName,
      endpointUrl: notificationProviderForm.endpointUrl,
      webhookSecret: notificationProviderForm.webhookSecret,
      dryRun: notificationProviderForm.dryRun
    });
    if (request !== revision || !options.canManage()) return;
    busy.value=false;
    notificationProviderForm.currentPassword = "";
    notificationProviderForm.webhookSecret = "";
    if (!result.ok || !result.data) {
      notificationProviderMessage.value = result.message || "通知渠道设置保存失败。";
      return;
    }
    applyNotificationProviderSettings(result.data);
    notificationProviderMessage.value = "通知渠道设置已保存";
  }

  function applyNotificationProviderSettings(settings: NotificationProviderSettings) {
    notificationProviderForm.webhookSecret = "";
    notificationProviderForm.currentPassword = "";
    notificationProviderSettings.value = settings;
    notificationProviderForm.providerCode = settings.providerCode;
    notificationProviderForm.senderName = settings.senderName;
    notificationProviderForm.endpointUrl = settings.endpointUrl;
    notificationProviderForm.dryRun = settings.dryRun;
  }

  return {
    busy, notificationProviderSettings,
    notificationProviderMessage,
    notificationProviderForm,
    loadNotificationProviderSettings,
    saveNotificationProviderSettingsAction
  };
}

export function notificationProviderLabel(providerCode: NotificationProviderCode) {
  if (providerCode === "SIMULATED_HTTP") {
    return "模拟接口通知";
  }
  if (providerCode === "SIMULATED_SMTP") {
    return "模拟邮件通知";
  }
  return providerCode === "LOCAL" ? "本地通知" : "未知渠道待核对";
}
