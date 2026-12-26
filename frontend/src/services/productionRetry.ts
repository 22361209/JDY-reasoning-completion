import { sha256 } from "@noble/hashes/sha2.js";
import { clientUuid } from "./clientUuid.ts";
// Retain only the digest of an unacknowledged command. Never replay a write automatically.
type Attempts = Map<string, { digest: string; requestId: string }>;
const standalone = {};
let owner = () => standalone;
let byOwner = new WeakMap<object, Attempts>();

export function bindProductionOwner(current: () => object) {
  owner = current;
  return () => { if (owner === current) owner = () => standalone; };
}
function currentAttempts() {
  const key = owner();
  if (!byOwner.has(key)) byOwner.set(key, new Map());
  return byOwner.get(key)!;
}
let epoch = 0;
export function resetProductionDraft(type: string) {
  const resource: Record<string,string> = {
    productionPlan:"plans", productionTask:"tasks", materialIssue:"material-issues",
    materialReturn:"material-returns", materialScrap:"material-scraps", productIn:"product-ins"
  };
  const base = "/api/production/" + resource[type];
  const attempts = currentAttempts();
  for (const key of attempts.keys()) {
    if (key === base || key.startsWith(base + "/")) attempts.delete(key);
  }
}
export function resetProductionAttempts() {
  epoch++;
  byOwner = new WeakMap();
}
export async function productionAttempt(path: string, body: Record<string, unknown>) {
  const start = epoch;
  const attempts = currentAttempts();
  const { requestId: supplied, ...command } = body;
  const data = new TextEncoder().encode(JSON.stringify(command));
  const subtle = globalThis.crypto?.subtle;
  const bytes = await (subtle ? subtle.digest("SHA-256", data) : sha256(data));
  if (start !== epoch || attempts !== currentAttempts()) throw new Error("操作上下文已变化");
  const digest = Array.from(new Uint8Array(bytes)).join(".");
  const previous = attempts.get(path);
  const requestId = previous?.digest === digest ? previous.requestId
    : typeof supplied === "string" && supplied ? supplied : clientUuid();
  attempts.set(path, { digest, requestId });
  return {
    body: { ...command, requestId },
    settle() {
      if (attempts.get(path)?.requestId === requestId) attempts.delete(path);
    }
  };
}

export function productionDraftId(): string {
  return clientUuid();
}
