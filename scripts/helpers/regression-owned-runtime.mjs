import { execFileSync } from "node:child_process";
import { accessSync, constants, existsSync, lstatSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import { homedir } from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { setTimeout as sleep } from "node:timers/promises";
import { types } from "node:util";
import { RunResources, repoRoot, requireThat } from "./layered-regression-resources.mjs";
import { resolveCachedMaven, sourceTreeDigest } from "./layered-regression-inputs.mjs";
import { assertOwnedServiceCaller, startOwnedRuntimeServices, verifyOwnedRuntimeServices, closeOwnedRuntimeServices } from "./layered-regression-postgres.mjs";
import { parseOwnedRuntimeDescriptor, deriveOwnedRuntimeTargets } from "./regression-owned-runtime-context.mjs";
import { startOwnedApplication, verifyOwnedApplicationProcess, closeOwnedApplicationProcesses } from "./regression-owned-app-processes.mjs";

const preparedInputs = new WeakMap(), runtimes = new WeakMap();
const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);
const controlSources = [
  "scripts/regression-owned-apps-contract.mjs", "scripts/isolated-app-process.py",
  "scripts/dev-process-identity.sh", "scripts/java-env.sh",
  "scripts/helpers/regression-owned-runtime.mjs", "scripts/helpers/regression-owned-app-processes.mjs",
  "scripts/helpers/regression-owned-vite.mjs", "scripts/helpers/regression-owned-runtime-context.mjs",
  "scripts/helpers/layered-regression-resources.mjs", "scripts/helpers/layered-regression-postgres.mjs",
  "scripts/helpers/layered-regression-inputs.mjs", "scripts/helpers/regression-process-tree.mjs",
  "scripts/helpers/regression-docker-lease.mjs", "scripts/helpers/regression-safe-unlink.py",
  "scripts/helpers/layered-regression-unlink.py", "scripts/helpers/test-stage-timing.mjs",
  "backend/pom.xml", "backend/mvnw", "frontend/package.json", "frontend/package-lock.json",
  "frontend/vite.config.ts", "frontend/index.html",
];

export function captureOwnedApplicationSources() {
  const publicDirectoryPresent = existsSync(path.join(repoRoot, "frontend/public"));
  return { publicDirectoryPresent, ...sourceTreeDigest(repoRoot, controlSources,
    ["backend/src", "backend/.mvn", "frontend/src", ...(publicDirectoryPresent ? ["frontend/public"] : [])]) };
}

function forbiddenOutputSnapshot() {
  const roots = ["backend/target", "frontend/node_modules/.vite", "frontend/node_modules/.vite-temp",
    "verification/a207", "verification/logs"];
  let count = 0;
  const visit = (relative) => {
    let info;
    try { info = lstatSync(path.join(repoRoot, relative)); }
    catch (error) { if (error.code === "ENOENT") return [{ path: relative, absent: true }]; throw error; }
    requireThat(!info.isSymbolicLink() && (info.isDirectory() || info.isFile()), "APPLICATION_OUTPUT_BASELINE_UNSAFE");
    requireThat(++count <= 20000, "APPLICATION_OUTPUT_BASELINE_TOO_LARGE");
    const row = { path: relative, device: info.dev, inode: info.ino, uid: info.uid,
      kind: info.isDirectory() ? "directory" : "file", size: info.size, mtimeMs: info.mtimeMs, ctimeMs: info.ctimeMs };
    return [row, ...(info.isDirectory() ? readdirSync(path.join(repoRoot, relative)).sort().flatMap(name => visit(path.join(relative, name))) : [])];
  };
  return roots.flatMap(visit);
}

/** Read-only preparation is an in-process capability, never a caller-supplied environment. */
export function prepareOwnedRuntimeInputs() {
  const sourceBinding = captureOwnedApplicationSources();
  const home = homedir(), environment = { HOME: home, PATH: "/usr/bin:/bin:/usr/sbin:/sbin", LANG: "C", LC_ALL: "C" };
  const options = { cwd: repoRoot, env: environment, encoding: "utf8", timeout: 30000, maxBuffer: 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"] };
  const javaHome = realpathSync(execFileSync("/bin/bash", ["-c",
    'source "$1"; ensure_project_java; printf "%s\\n" "$JAVA_HOME"', "owned-java",
    path.join(repoRoot, "scripts/java-env.sh")], options).trim());
  requireThat(/^JAVA_VERSION="21(?:[."])/m.test(readFileSync(path.join(javaHome, "release"), "utf8")), "OWNED_JAVA_VERSION_UNSUPPORTED");
  for (const name of ["java", "javac"]) accessSync(path.join(javaHome, "bin", name), constants.X_OK);
  const toolchain = { home, javaHome, cachedMaven: resolveCachedMaven({ mavenUserHome: path.join(home, ".m2") }).executable,
    nodeExecutable: realpathSync(process.execPath) };
  const backendFingerprint = execFileSync("/bin/bash", ["-c",
    'source "$1"; jdy_backend_build_fingerprint "$2" "$3"', "owned-fingerprint",
    path.join(repoRoot, "scripts/dev-process-identity.sh"), repoRoot, path.join(repoRoot, "backend")], options).trim();
  requireThat(/^[0-9a-f]{64}$/.test(backendFingerprint), "OWNED_BUILD_FINGERPRINT_UNPROVEN");
  requireThat(same(captureOwnedApplicationSources(), sourceBinding), "OWNED_APPLICATION_SOURCE_CHANGED");
  const capability = Object.freeze({});
  preparedInputs.set(capability, { toolchain, backendFingerprint, sourceBinding, outputBaseline: forbiddenOutputSnapshot() });
  return capability;
}

async function selectPort(run, role, checkCancellation) {
  const resource = run.intent("port-selection", `port-selection-${role}`, "bounded loopback port selection; released before application bind");
  const server = net.createServer();
  let observedPort;
  try {
    await new Promise((resolve, reject) => { server.once("error", reject); server.listen({ host: "127.0.0.1", port: 0, exclusive: true }, resolve); });
    const address = server.address();
    requireThat(address && typeof address === "object" && address.address === "127.0.0.1", "OWNED_PORT_SELECTION_UNPROVEN");
    observedPort = address.port;
    resource.host = address.address; resource.port = observedPort; resource.status = "CREATED"; run.save();
    checkCancellation();
  } finally {
    if (server.listening) await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    requireThat(!server.listening, "OWNED_PORT_SELECTION_STILL_ACTIVE");
    resource.status = "RELEASED"; run.save();
  }
  return observedPort;
}

function contextFor(run) {
  RunResources.prototype.assertRoot.call(run);
  const context = runtimes.get(run);
  requireThat(context, "OWNED_APPLICATION_CONTEXT_UNPROVEN");
  return context;
}

export async function startOwnedRuntime(run, capability, checkCancellation = () => {}, { onFailure } = {}) {
  assertOwnedServiceCaller(run);
  requireThat(typeof checkCancellation === "function", "OWNED_APPLICATION_INPUT_INVALID");
  requireThat(onFailure === undefined || typeof onFailure === "function" && !types.isProxy(onFailure)
    && !types.isAsyncFunction(onFailure) && !types.isGeneratorFunction(onFailure), "OWNED_APPLICATION_FAILURE_NOTIFY_INVALID");
  const inputs = preparedInputs.get(capability);
  requireThat(inputs && !runtimes.has(run), "OWNED_APPLICATION_INPUTS_UNPROVEN");
  requireThat(same(captureOwnedApplicationSources(), inputs.sourceBinding), "OWNED_APPLICATION_SOURCE_CHANGED");
  const context = { ...inputs, trees: [], descriptor: null, targets: null };
  runtimes.set(run, context);
  run.state.applicationSourceBinding = inputs.sourceBinding;
  run.save();
  for (const relative of ["tmp", "private", "build", "vite-cache"]) {
    checkCancellation(); context.trees.push(run.directory(relative, "A227-03 owned application producer output"));
  }
  const services = await startOwnedRuntimeServices(run, checkCancellation);
  const api = await selectPort(run, "api", checkCancellation), frontend = await selectPort(run, "frontend", checkCancellation);
  context.descriptor = parseOwnedRuntimeDescriptor({ version: 1, kind: "jdy-regression-owned-http-ui", taskId: "A227-03",
    runId: run.state.runId, ports: { api, frontend, postgres: services.postgres.port, redis: services.redis.port },
    containers: { postgres: services.postgres.resource.id, redis: services.redis.resource.id } },
  { expectedTaskId: "A227-03", expectedRunId: run.state.runId });
  context.targets = deriveOwnedRuntimeTargets(context.descriptor,
    { expectedTaskId: "A227-03", expectedRunId: run.state.runId, workspaceRoot: repoRoot });
  const common = { descriptor: context.descriptor, toolchain: context.toolchain, backendFingerprint: context.backendFingerprint };
  let firstApplicationFailure = null;
  const notifyFailure = notification => {
    if (firstApplicationFailure) return;
    firstApplicationFailure = notification;
    // Latch before invoking the owner, including reentrant or throwing callbacks.
    // The application helper enforces the synchronous result contract.
    return onFailure?.(notification);
  };
  const checkLaunch = () => {
    requireThat(!firstApplicationFailure, firstApplicationFailure?.code || "OWNED_APPLICATION_MONITOR_FAILED");
    checkCancellation();
    requireThat(same(captureOwnedApplicationSources(), context.sourceBinding), "OWNED_APPLICATION_SOURCE_CHANGED");
  };
  checkLaunch();
  await startOwnedApplication(run, "backend", { ...common, password: services.env.JDY_DB_PASSWORD },
    { checkCancellation: checkLaunch, onFailure: notifyFailure });
  checkLaunch();
  await startOwnedApplication(run, "frontend", common, { checkCancellation: checkLaunch, onFailure: notifyFailure });
  requireThat(!firstApplicationFailure, firstApplicationFailure?.code || "OWNED_APPLICATION_MONITOR_FAILED");
  return Object.freeze({ apiBase: context.targets.apiBase, frontendBase: context.targets.frontendBase,
    descriptor: context.descriptor, backendFingerprint: context.backendFingerprint });
}

function requestText(base, route) {
  return new Promise((resolve, reject) => {
    let bytes = 0, chunks = [], settled = false, timer;
    const finish = (error, result) => {
      if (settled) return;
      settled = true; clearTimeout(timer); request.destroy();
      if (error) reject(error); else resolve(result);
    };
    const request = http.get(new URL(route, base), { agent: false, headers: { Connection: "close" } }, response => {
      response.on("data", chunk => {
        bytes += chunk.length;
        if (bytes > 65536) finish(Object.assign(new Error("OWNED_HTTP_RESPONSE_TOO_LARGE"), { code: "OWNED_HTTP_RESPONSE_TOO_LARGE" }));
        else chunks.push(chunk);
      });
      response.once("error", error => finish(error));
      response.once("aborted", () => finish(Object.assign(new Error("OWNED_HTTP_ABORTED"), { code: "OWNED_HTTP_ABORTED" })));
      response.once("end", () => finish(null, { status: response.statusCode, text: Buffer.concat(chunks).toString("utf8") }));
    });
    // This absolute deadline also bounds a peer that continually sends tiny chunks.
    timer = setTimeout(() => finish(Object.assign(new Error("OWNED_HTTP_TIMEOUT"), { code: "OWNED_HTTP_TIMEOUT" })), 2000);
    request.once("error", error => finish(error));
  });
}

export async function verifyOwnedRuntime(run, checkCancellation = () => {}) {
  const context = contextFor(run), began = performance.now();
  while (true) {
    checkCancellation();
    const backend = verifyOwnedApplicationProcess(run, "backend"), frontend = verifyOwnedApplicationProcess(run, "frontend");
    if (backend.ready && frontend.ready) break;
    requireThat(performance.now() - began < 180000, "OWNED_APPLICATION_READINESS_TIMEOUT");
    await sleep(250);
  }
  verifyOwnedRuntimeServices(run);
  const api = await requestText(context.targets.apiBase, "/api/system/health");
  const proxy = await requestText(context.targets.frontendBase, "/api/system/health");
  for (const response of [api, proxy]) {
    requireThat(response.status === 200, "OWNED_HEALTH_STATUS_FAILED");
    let body;
    try { body = JSON.parse(response.text); } catch { requireThat(false, "OWNED_HEALTH_BODY_INVALID"); }
    requireThat(body.status === "UP" && body.service === "jdy-erp" && body.devBuildFingerprint === context.backendFingerprint
      && body.testInventoryAdjustmentApi === true, "OWNED_HEALTH_IDENTITY_FAILED");
  }
  const frontend = await requestText(context.targets.frontendBase, "/");
  requireThat(frontend.status === 200 && /<div\s+id=["']app["']/.test(frontend.text)
    && /src\/main\.[jt]s/.test(frontend.text), "OWNED_FRONTEND_SHELL_FAILED");
  checkCancellation();
  for (const role of ["backend", "frontend"]) {
    requireThat(verifyOwnedApplicationProcess(run, role).ready, "OWNED_APPLICATION_NOT_READY");
  }
  verifyOwnedRuntimeServices(run);
  requireThat(same(captureOwnedApplicationSources(), context.sourceBinding), "OWNED_APPLICATION_SOURCE_CHANGED");
  checkCancellation();
  return { apiHealthy: true, proxyHealthy: true, frontendShell: true, sourceUnchanged: true,
    apiPort: context.descriptor.ports.api, frontendPort: context.descriptor.ports.frontend };
}

export async function closeOwnedRuntime(run) {
  const context = runtimes.get(run);
  const errors = [];
  const record = (operation, error) => {
    const row = { operation, code: typeof error?.code === "string" ? error.code : "OWNED_RUNTIME_CLOSE_FAILED" };
    errors.push(row); run.state.recoveryErrors.push(row); run.state.cleanup = "CLEANUP_PENDING";
    try { run.save(); } catch { errors.push({ operation: "close-receipt", code: "OWNED_RUNTIME_RECEIPT_FAILED" }); }
  };
  try { if (run.state.ownedApplications) await closeOwnedApplicationProcesses(run); }
  catch (error) { record("applications-close", error); }
  try { closeOwnedRuntimeServices(run); } catch (error) { record("services-close", error); }
  if (context) {
    try { requireThat(same(captureOwnedApplicationSources(), context.sourceBinding), "OWNED_APPLICATION_SOURCE_CHANGED"); }
    catch (error) { record("application-source-verification", error); }
    try { requireThat(same(forbiddenOutputSnapshot(), context.outputBaseline), "APPLICATION_OUTPUT_ESCAPED_TASK_ROOT"); }
    catch (error) { record("application-output-verification", error); }
    // A directory may already have its exact in-memory identity when the final
    // registration save throws. Use the finite ledger, not only returned values.
    for (const tree of run.state.resources.filter(resource => resource.kind === "tree"
      && ["tmp", "private", "build", "vite-cache"].includes(resource.relative))) {
      try { if (tree.status === "CREATED") run.seal(tree); }
      catch (error) { record("application-output-seal", error); }
    }
  }
  // The outer owner independently attempts file cleanup and lease release even
  // if this method throws. Do not run either operation twice on the normal path.
  if (errors.length) { run.state.cleanup = "CLEANUP_PENDING"; run.save(); }
  return { stopped: errors.length === 0 && run.processesClosed()
    && run.state.resources.filter(resource => resource.kind === "container").every(resource => resource.status === "RELEASED"), errors };
}
