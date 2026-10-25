import path from "node:path";
import { types } from "node:util";

const taskId = "A227-03";
const kind = "jdy-regression-owned-http-ui";
const uuidV4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}(?![\s\S])/;
const containerId = /^[0-9a-f]{64}(?![\s\S])/;
const portNames = ["api", "frontend", "postgres", "redis"];
const originalPorts = new Set([8080, 5173, 5432, 6379]);

function reject(code) {
  // Never interpolate caller data: descriptors and options are untrusted input.
  throw new TypeError(`OWNED_RUNTIME_${code}`);
}

function record(value, keys, code) {
  if (value === null || typeof value !== "object" || types.isProxy(value)
    || Object.getPrototypeOf(value) !== Object.prototype) reject(code);
  const names = Reflect.ownKeys(value);
  if (names.length !== keys.length || names.some(name => typeof name !== "string" || !keys.includes(name))) {
    reject(code);
  }
  const copy = {};
  for (const name of keys) {
    const property = Object.getOwnPropertyDescriptor(value, name);
    if (!property || !property.enumerable || !Object.hasOwn(property, "value")) reject(code);
    copy[name] = property.value;
  }
  return copy;
}

function expectedIdentity(options, keys) {
  const expected = record(options, keys, "EXPECTED_IDENTITY_INVALID");
  if (expected.expectedTaskId !== taskId || typeof expected.expectedRunId !== "string"
    || !uuidV4.test(expected.expectedRunId)) reject("EXPECTED_IDENTITY_INVALID");
  return expected;
}

function descriptorFor(value, expected) {
  const input = record(value, ["version", "kind", "taskId", "runId", "ports", "containers"], "DESCRIPTOR_INVALID");
  if (input.version !== 1 || input.kind !== kind || input.taskId !== expected.expectedTaskId
    || typeof input.runId !== "string" || !uuidV4.test(input.runId)
    || input.runId !== expected.expectedRunId) reject("IDENTITY_MISMATCH");
  const ports = record(input.ports, portNames, "PORTS_INVALID");
  const usedPorts = new Set();
  for (const name of portNames) {
    const port = ports[name];
    if (!Number.isInteger(port) || port < 1024 || port > 65535
      || originalPorts.has(port) || usedPorts.has(port)) reject("PORTS_INVALID");
    usedPorts.add(port);
  }
  const containers = record(input.containers, ["postgres", "redis"], "CONTAINERS_INVALID");
  if (typeof containers.postgres !== "string" || !containerId.test(containers.postgres)
    || typeof containers.redis !== "string" || !containerId.test(containers.redis)
    || containers.postgres === containers.redis) reject("CONTAINERS_INVALID");
  return Object.freeze({
    version: 1,
    kind,
    taskId,
    runId: input.runId,
    ports: Object.freeze(ports),
    containers: Object.freeze(containers)
  });
}

/**
 * Validate an already-parsed JSON descriptor and return a frozen deep copy.
 * Both expectedTaskId and expectedRunId are mandatory trusted caller inputs.
 * This is only a data contract, not a launch, authentication, or cleanup permit.
 * A later owner adapter must separately prove the task-root/ledger ownership,
 * source and producer identity, Docker daemon and exact resource identities,
 * port mappings and listener processes, and stability while reading. It must
 * bind this description's digest to the suite through the private capability
 * channel before any operational consumer can use these targets.
 * No environment, filesystem, process, container, or network state is inspected.
 */
export function parseOwnedRuntimeDescriptor(value, options) {
  const expected = expectedIdentity(options, ["expectedTaskId", "expectedRunId"]);
  return descriptorFor(value, expected);
}

/**
 * Derive candidate targets from validated data and a trusted workspaceRoot.
 * workspaceRoot is checked only for canonical absolute-path syntax on this
 * platform; it is not resolved against the filesystem or proven to be owned.
 * The returned frozen data grants no execution or cleanup authority. The same
 * external owner-adapter proofs documented above remain mandatory. In this new
 * mode only, one runtime UUID maps to one suite ID by removing its hyphens;
 * this data convention does not change or validate any legacy suite identity.
 */
export function deriveOwnedRuntimeTargets(value, options) {
  const expected = expectedIdentity(options, ["expectedTaskId", "expectedRunId", "workspaceRoot"]);
  const root = expected.workspaceRoot;
  if (typeof root !== "string" || /[\x00-\x1f\x7f]/.test(root)
    || !path.isAbsolute(root) || path.resolve(root) !== root
    || root.split(/[\\/]/).some(part => part === "." || part === "..")) {
    reject("WORKSPACE_ROOT_INVALID");
  }
  const descriptor = descriptorFor(value, expected);
  const runRoot = path.join(root, "verification", "runs", taskId, descriptor.runId);
  const privateDir = path.join(runRoot, "private");
  return Object.freeze({
    runId: descriptor.runId,
    suiteRunId: descriptor.runId.replaceAll("-", ""),
    paths: Object.freeze({
      runRoot,
      tmpDir: path.join(runRoot, "tmp"),
      privateDir,
      artifactsDir: path.join(runRoot, "artifacts"),
      suiteLockDir: path.join(privateDir, "suite.lock")
    }),
    apiBase: `http://127.0.0.1:${descriptor.ports.api}`,
    frontendBase: `http://127.0.0.1:${descriptor.ports.frontend}`,
    postgres: Object.freeze({
      container: descriptor.containers.postgres,
      host: "127.0.0.1",
      port: descriptor.ports.postgres,
      database: "jdy_erp",
      user: "jdy",
      jdbcUrl: `jdbc:postgresql://127.0.0.1:${descriptor.ports.postgres}/jdy_erp`
    }),
    redis: Object.freeze({
      container: descriptor.containers.redis,
      host: "127.0.0.1",
      port: descriptor.ports.redis,
      database: 0
    })
  });
}
