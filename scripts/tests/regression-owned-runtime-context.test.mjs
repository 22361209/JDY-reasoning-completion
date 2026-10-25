import assert from "node:assert/strict";
import test from "node:test";
import {
  parseOwnedRuntimeDescriptor,
  deriveOwnedRuntimeTargets
} from "../helpers/regression-owned-runtime-context.mjs";

// In-memory data only: no files, environment mutation, processes, timers,
// sockets, containers, application requests, or ownership claims.
const runId = "01234567-89ab-4cde-8fab-0123456789ab";
const otherRunId = "11234567-89ab-4cde-8fab-0123456789ab";
const expected = () => ({ expectedTaskId: "A227-03", expectedRunId: runId });
const targetOptions = () => ({ ...expected(), workspaceRoot: "/workspace/JDY 推理补完" });
const descriptor = () => ({
  version: 1,
  kind: "jdy-regression-owned-http-ui",
  taskId: "A227-03",
  runId,
  ports: { api: 43891, frontend: 43892, postgres: 43893, redis: 43894 },
  containers: { postgres: "a".repeat(64), redis: "b".repeat(64) }
});

function rejected(value, options = expected()) {
  assert.throws(() => parseOwnedRuntimeDescriptor(value, options), /^TypeError: OWNED_RUNTIME_[A-Z_]+$/);
}

test("valid descriptors are detached frozen copies and cannot gain authority through later mutation", () => {
  const input = descriptor();
  const parsed = parseOwnedRuntimeDescriptor(input, expected());
  assert.deepEqual(parsed, input);
  assert.notEqual(parsed, input);
  assert.notEqual(parsed.ports, input.ports);
  assert.notEqual(parsed.containers, input.containers);
  for (const value of [parsed, parsed.ports, parsed.containers]) assert(Object.isFrozen(value));
  input.ports.api = 8080;
  input.containers.postgres = "c".repeat(64);
  input.verified = true;
  assert.equal(parsed.ports.api, 43891);
  assert.equal(parsed.containers.postgres, "a".repeat(64));
  assert.throws(() => { parsed.ports.api = 8080; }, TypeError);
  assert.throws(() => { parsed.verified = true; }, TypeError);
  assert.deepEqual(parseOwnedRuntimeDescriptor(parsed, expected()), parsed);
});

test("candidate targets derive canonical local endpoints and one task root with Chinese names and spaces", () => {
  const input = descriptor();
  const targets = deriveOwnedRuntimeTargets(input, targetOptions());
  const root = `/workspace/JDY 推理补完/verification/runs/A227-03/${runId}`;
  assert.deepEqual(targets, {
    runId,
    suiteRunId: "0123456789ab4cde8fab0123456789ab",
    paths: {
      runRoot: root, tmpDir: `${root}/tmp`, privateDir: `${root}/private`,
      artifactsDir: `${root}/artifacts`, suiteLockDir: `${root}/private/suite.lock`
    },
    apiBase: "http://127.0.0.1:43891",
    frontendBase: "http://127.0.0.1:43892",
    postgres: {
      container: "a".repeat(64), host: "127.0.0.1", port: 43893,
      database: "jdy_erp", user: "jdy", jdbcUrl: "jdbc:postgresql://127.0.0.1:43893/jdy_erp"
    },
    redis: { container: "b".repeat(64), host: "127.0.0.1", port: 43894, database: 0 }
  });
  for (const value of [targets, targets.paths, targets.postgres, targets.redis]) assert(Object.isFrozen(value));
  input.ports.api = 8080;
  input.containers.redis = "c".repeat(64);
  assert.equal(targets.apiBase, "http://127.0.0.1:43891");
  assert.equal(targets.redis.container, "b".repeat(64));
  assert.throws(() => { targets.paths.runRoot = "/elsewhere"; }, TypeError);
});

test("both callers must supply the exact expected task and run identity", () => {
  for (const options of [undefined, {}, { expectedTaskId: "A227-03" }, { expectedRunId: runId },
    { ...expected(), expectedTaskId: "A227-02" }, { ...expected(), expectedRunId: otherRunId },
    { ...expected(), expectedRunId: 123 }, { ...expected(), verified: true }]) {
    assert.throws(() => parseOwnedRuntimeDescriptor(descriptor(), options), /^TypeError: OWNED_RUNTIME_[A-Z_]+$/);
  }
  assert.throws(() => deriveOwnedRuntimeTargets(descriptor()), /EXPECTED_IDENTITY_INVALID/);
  assert.throws(() => deriveOwnedRuntimeTargets(descriptor(), expected()), /EXPECTED_IDENTITY_INVALID/);
  assert.throws(() => deriveOwnedRuntimeTargets(descriptor(), { ...targetOptions(), expectedRunId: otherRunId }), /IDENTITY_MISMATCH/);
});

test("the new-mode identity rejects legacy IDs, other versions, wrong UUID versions and variants", () => {
  for (const [name, value] of [
    ["version", "1"], ["version", 2], ["kind", "shared-runtime"], ["taskId", "A227-02"],
    ["runId", otherRunId], ["runId", runId.toUpperCase()], ["runId", runId.replaceAll("-", "")],
    ["runId", runId.replace("4cde", "1cde")], ["runId", runId.replace("8fab", "7fab")],
    ["runId", `${runId}\n`], ["runId", { toString() { throw new Error("must not coerce"); } }]
  ]) rejected({ ...descriptor(), [name]: value });
});

test("only ordinary JSON objects are accepted at every record boundary", () => {
  const invalid = [null, undefined, [], "{}", 1, true, new Date(0), Object.create(null), Object.create({ inherited: true })];
  for (const value of invalid) {
    rejected(value);
    rejected({ ...descriptor(), ports: value });
    rejected({ ...descriptor(), containers: value });
    assert.throws(() => parseOwnedRuntimeDescriptor(descriptor(), value), /EXPECTED_IDENTITY_INVALID/);
  }
});

test("extra, missing, symbolic and non-enumerable keys cannot carry hidden authority", () => {
  for (const extra of ["ready", "verified", "skipGuard", "password", "cookie", "apiBase", "runRoot"]) {
    rejected({ ...descriptor(), [extra]: "untrusted" });
  }
  for (const name of Object.keys(descriptor())) {
    const value = descriptor();
    delete value[name];
    rejected(value);
  }
  for (const pick of [value => value, value => value.ports, value => value.containers]) {
    for (const property of ["hidden", Symbol("hidden")]) {
      const value = descriptor();
      Object.defineProperty(pick(value), property, { value: true });
      rejected(value);
    }
    const value = descriptor();
    const target = pick(value);
    Object.defineProperty(target, Object.keys(target)[0], { enumerable: false });
    rejected(value);
  }
});

test("accessor fields are rejected without evaluating getters, including trusted-argument containers", () => {
  let reads = 0;
  const accessor = { enumerable: true, get() { reads++; throw new Error("secret getter"); } };
  for (const [pick, name] of [[value => value, "ports"], [value => value.ports, "api"], [value => value.containers, "postgres"]]) {
    const value = descriptor();
    Object.defineProperty(pick(value), name, accessor);
    rejected(value);
  }
  const options = expected();
  Object.defineProperty(options, "expectedRunId", accessor);
  rejected(descriptor(), options);
  const targets = targetOptions();
  Object.defineProperty(targets, "workspaceRoot", accessor);
  assert.throws(() => deriveOwnedRuntimeTargets(descriptor(), targets), /EXPECTED_IDENTITY_INVALID/);
  assert.equal(reads, 0);
});

test("proxies and revoked proxies are rejected before reflective traps can execute", () => {
  let traps = 0;
  const proxy = value => new Proxy(value, {
    getPrototypeOf() { traps++; throw new Error("trap"); },
    ownKeys() { traps++; throw new Error("trap"); },
    getOwnPropertyDescriptor() { traps++; throw new Error("trap"); },
    get() { traps++; throw new Error("trap"); }
  });
  rejected(proxy(descriptor()));
  rejected({ ...descriptor(), ports: proxy(descriptor().ports) });
  rejected({ ...descriptor(), containers: proxy(descriptor().containers) });
  rejected(descriptor(), proxy(expected()));
  const revoked = Proxy.revocable(descriptor(), {});
  revoked.revoke();
  rejected(revoked.proxy);
  assert.equal(traps, 0);
});

test("old service ports cannot be mixed into any dynamic role", () => {
  for (const role of ["api", "frontend", "postgres", "redis"]) {
    for (const port of [8080, 5173, 5432, 6379]) {
      const value = descriptor();
      value.ports[role] = port;
      rejected(value);
      assert.throws(() => deriveOwnedRuntimeTargets(value, targetOptions()), /PORTS_INVALID/);
    }
  }
});

test("port collisions, coercible values and out-of-range numbers are rejected", () => {
  for (const port of [0, -1, 1023, 65536, 43891.5, NaN, Infinity, "43891", null, new Number(43891)]) {
    const value = descriptor();
    value.ports.api = port;
    rejected(value);
  }
  for (const role of ["frontend", "postgres", "redis"]) {
    const value = descriptor();
    value.ports[role] = value.ports.api;
    rejected(value);
  }
  const bounds = descriptor();
  bounds.ports.api = 1024;
  bounds.ports.frontend = 65535;
  assert.deepEqual(parseOwnedRuntimeDescriptor(bounds, expected()).ports, bounds.ports);
});

test("container selectors require distinct full IDs and never accept original service names", () => {
  for (const id of ["jdy-erp-postgres", "jdy-erp-redis", "a".repeat(12), "a".repeat(63), "a".repeat(65),
    "A".repeat(64), "g".repeat(64), `${"a".repeat(64)}\n`, null, 123]) {
    const value = descriptor();
    value.containers.postgres = id;
    rejected(value);
  }
  const duplicate = descriptor();
  duplicate.containers.redis = duplicate.containers.postgres;
  rejected(duplicate);
});

test("workspace roots must already be canonical absolute paths without traversal or control characters", () => {
  for (const workspaceRoot of ["", "workspace", "./workspace", "/workspace/../elsewhere", "/workspace/./project",
    "/workspace//project", "/workspace/", "//workspace", "/workspace/..", "/workspace/\u0000private",
    "/workspace/\nprivate", "http://127.0.0.1/project", null, new String("/workspace")]) {
    assert.throws(() => deriveOwnedRuntimeTargets(descriptor(), { ...targetOptions(), workspaceRoot }), /WORKSPACE_ROOT_INVALID/);
  }
  assert.equal(deriveOwnedRuntimeTargets(descriptor(), { ...targetOptions(), workspaceRoot: "/" }).paths.runRoot,
    `/verification/runs/A227-03/${runId}`);
});

test("all rejection diagnostics omit arbitrary caller text and secret-shaped material", () => {
  const secret = "private-token-must-never-appear-5381";
  const operations = [
    () => parseOwnedRuntimeDescriptor({ ...descriptor(), [secret]: secret }, expected()),
    () => parseOwnedRuntimeDescriptor({ ...descriptor(), runId: secret }, expected()),
    () => parseOwnedRuntimeDescriptor(descriptor(), { ...expected(), expectedRunId: secret }),
    () => deriveOwnedRuntimeTargets(descriptor(), { ...targetOptions(), workspaceRoot: secret }),
    () => parseOwnedRuntimeDescriptor({ ...descriptor(), containers: { postgres: secret, redis: secret } }, expected())
  ];
  for (const operation of operations) {
    assert.throws(operation, error => {
      assert(error instanceof TypeError);
      assert.match(error.message, /^OWNED_RUNTIME_[A-Z_]+$/);
      assert.equal(String(error).includes(secret), false);
      assert.equal(error.cause, undefined);
      return true;
    });
  }
});
