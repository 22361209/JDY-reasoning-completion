import { PERMISSIONS } from "../shared/standards/permissions/permissionCatalog.generated.ts";
import { computed, ref } from "vue";

import { todayIn } from "../app/documentHeader.ts";
const accountTimeZone = ref("Asia/Shanghai");
const calendarClock = ref(Date.now());
const tenantName = ref("");
const accountSetCode = ref("");
const workspaceSwitching = ref(false);
const accountSetId = ref("");
const accountSetEnvironment = ref("");
const accountSetInitialized = ref(false);
const userName = ref("");
const userDepartment = ref("");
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

  const accountToday = computed(() => todayIn(accountTimeZone.value, new Date(calendarClock.value)));
  const minimumDate = computed(() => hasPermission(PERMISSIONS.DOCUMENT_DATE_BACKDATE) ? undefined : accountToday.value);
  return {
    tenantName, accountTimeZone, calendarClock, accountToday, minimumDate,
    accountSetCode,
    accountSetId, workspaceSwitching,
    accountSetEnvironment,
    accountSetInitialized,
    userName, userDepartment,
    authenticatedUsername,
    loginEpoch,
    masterDataSessionKey,
    userRole,
    userRoleCode, isPlatformAdmin, platformRoleCode,
    permissionCodes,
    hasPermission,
  };
}
