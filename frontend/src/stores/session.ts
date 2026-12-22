import { computed, ref } from "vue";

const tenantName = ref("");
const accountSetCode = ref("");
const accountSetId = ref("");
const accountSetEnvironment = ref("");
const accountSetInitialized = ref(false);
const userName = ref("");
const authenticatedUsername = ref("");
const loginEpoch = ref(0);
const masterDataSessionKey = computed(() => authenticatedUsername.value
  ? JSON.stringify([authenticatedUsername.value, loginEpoch.value]) : "");
const userRole = ref("");
const userRoleCode = ref("");
const isPlatformAdmin = ref(false);
const platformRoleCode = ref("");
const permissionCodes = ref<string[]>([]);

export function useSessionStore() {
  const permissionSet = computed(() => new Set(permissionCodes.value));
  const hasPermission = (permissionCode?: string) => !permissionCode || permissionSet.value.has(permissionCode);

  return {
    tenantName,
    accountSetCode,
    accountSetId,
    accountSetEnvironment,
    accountSetInitialized,
    userName,
    authenticatedUsername,
    loginEpoch,
    masterDataSessionKey,
    userRole,
    userRoleCode, isPlatformAdmin, platformRoleCode,
    permissionCodes,
    hasPermission,
  };
}
