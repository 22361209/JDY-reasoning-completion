import { useSessionStore } from "../../stores/session";

/** Only layout metadata belongs here. Filters, rows and session tokens never persist. */
export function columnScope(key: string) {
  const session = useSessionStore();
  return "bld:layout:v1:" + JSON.stringify([
    session.authenticatedUsername.value,
    session.accountSetId.value || session.accountSetCode.value,
    key
  ]);
}
