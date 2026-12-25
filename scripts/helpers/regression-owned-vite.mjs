import { lstatSync, fstatSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { types } from "node:util";
import { RunResources, digest, processSnapshot, repoRoot } from "./layered-regression-resources.mjs";
import { deriveOwnedRuntimeTargets } from "./regression-owned-runtime-context.mjs";
import { ownedApplicationSourcePaths } from "./regression-owned-app-processes.mjs";

const scope = "A227-03";
const noncePattern = /^[0-9a-f]{32}(?![\s\S])/;
const hashPattern = /^[0-9a-f]{64}(?![\s\S])/;
const allowedEnvironment = new Set(["HOME", "PATH", "LANG", "LC_ALL", "TMPDIR", "BLD_WEB_PORT", "BLD_API_BASE", "NODE_ENV"]);
const darwinTextEncodingKey = "__CF_USER_TEXT_ENCODING";
const darwinTextEncodingPattern = /^0x([0-9a-fA-F]{1,8}):0x[0-9a-fA-F]{1,8}:0x[0-9a-fA-F]{1,8}(?![\s\S])/;
const reject = code => { throw Object.assign(new Error(code), { code }); };
const requireThat = (value, code) => { if (!value) reject(code); };
const canonical = value => Array.isArray(value) ? value.map(canonical) : value !== null && typeof value === "object"
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
const equal = (left, right) => JSON.stringify(canonical(left)) === JSON.stringify(canonical(right));

function record(value, keys) {
  requireThat(value !== null && typeof value === "object" && !types.isProxy(value)
    && Object.getPrototypeOf(value) === Object.prototype, "OWNED_VITE_INPUT_INVALID");
  const names = Reflect.ownKeys(value);
  requireThat(names.length === keys.length && names.every(key => typeof key === "string" && keys.includes(key)), "OWNED_VITE_INPUT_INVALID");
  for (const key of keys) {
    const property = Object.getOwnPropertyDescriptor(value, key);
    requireThat(property?.enumerable && Object.hasOwn(property, "value"), "OWNED_VITE_INPUT_INVALID");
  }
  return value;
}

function inputFor(raw) {
  let input;
  try { input = JSON.parse(raw); } catch { reject("OWNED_VITE_INPUT_INVALID"); }
  record(input, ["version", "taskId", "runId", "role", "nonce", "descriptor", "toolchain", "backendFingerprint"]);
  requireThat(input.version === 1 && input.taskId === scope && input.role === "frontend"
    && typeof input.nonce === "string" && noncePattern.test(input.nonce)
    && typeof input.backendFingerprint === "string" && hashPattern.test(input.backendFingerprint), "OWNED_VITE_INPUT_INVALID");
  record(input.toolchain, ["home", "javaHome", "cachedMaven", "nodeExecutable"]);
  for (const value of Object.values(input.toolchain)) requireThat(typeof value === "string" && path.isAbsolute(value)
    && path.resolve(value) === value && !/[\x00-\x1f\x7f]/.test(value), "OWNED_VITE_INPUT_INVALID");
  const targets = deriveOwnedRuntimeTargets(input.descriptor, { expectedTaskId: scope, expectedRunId: input.runId, workspaceRoot: repoRoot });
  return { input, targets };
}

function statIdentity(stat) {
  return { device: stat.dev, inode: stat.ino, uid: stat.uid, nlink: stat.nlink,
    size: stat.size, mtimeMs: stat.mtimeMs, ctimeMs: stat.ctimeMs };
}
function readStable(file, privateFile = false) {
  const before = lstatSync(file);
  requireThat(before.isFile() && !before.isSymbolicLink() && before.nlink === 1 && before.uid === process.getuid()
    && before.size <= 2 * 1024 * 1024 && (!privateFile || (before.mode & 0o077) === 0), "OWNED_VITE_FILE_UNPROVEN");
  const bytes = readFileSync(file), after = lstatSync(file);
  requireThat(after.isFile() && !after.isSymbolicLink() && equal(statIdentity(before), statIdentity(after)), "OWNED_VITE_FILE_CHANGED");
  return { bytes, identity: { ...statIdentity(before), kind: "file", sha256: digest(bytes) } };
}
function jsonFile(file, privateFile = true) {
  const result = readStable(file, privateFile);
  try { return { ...result, value: JSON.parse(result.bytes.toString("utf8")) }; }
  catch { reject("OWNED_VITE_STATE_INVALID"); }
}

function assertAncestry(state, resource, rows) {
  const owner = rows.find(row => row.pid === state.parent?.pid);
  const supervisor = rows.find(row => row.pid === process.ppid), child = rows.find(row => row.pid === process.pid);
  requireThat(owner && equal(owner, state.parent) && supervisor && child
    && resource.groupId === process.ppid && supervisor.pid === supervisor.pgid
    && supervisor.parentPid === owner.pid && child.parentPid === supervisor.pid && child.pgid === supervisor.pgid,
  "OWNED_VITE_PARENT_UNPROVEN");
  const proof = resource.ledger?.filter(row => row.pid === supervisor.pid);
  requireThat(proof?.length === 1 && proof[0].proof === "root" && proof[0].pgidAtProof === supervisor.pgid
    && proof[0].parentPidAtProof === supervisor.parentPid && proof[0].lstart === supervisor.lstart
    && proof[0].commandFingerprint === supervisor.commandFingerprint, "OWNED_VITE_PARENT_UNPROVEN");
}

/** Descriptor validation is data-only. Permission comes from an existing
 * approved run, its live owner/lease, exact supervisor ancestry and the raw
 * launch digest registered before Python forwards this private stdin line.
 * This entry never creates a run, adopts an orphan or accepts writable paths.
 */
function authorize(raw, input, targets) {
  // macOS adds this text-encoding metadata even when Python supplies an exact
  // environment. It grants no options or paths, and must identify this user.
  const systemEncoding = process.env[darwinTextEncodingKey];
  const encodingMatch = typeof systemEncoding === "string" ? systemEncoding.match(darwinTextEncodingPattern) : null;
  const validSystemEncoding = process.platform === "darwin" && encodingMatch
    && encodingMatch[1].toLowerCase() === process.getuid().toString(16);
  requireThat(Object.keys(process.env).every(key => allowedEnvironment.has(key)
    || key === darwinTextEncodingKey && validSystemEncoding)
    && process.env.PATH === "/usr/bin:/bin:/usr/sbin:/sbin" && process.env.LC_ALL === "en_US.UTF-8"
    && (process.env.NODE_ENV === undefined || process.env.NODE_ENV === "development")
    && process.env.HOME === input.toolchain.home && process.env.TMPDIR === targets.paths.tmpDir
    && process.env.BLD_WEB_PORT === String(input.descriptor.ports.frontend) && process.env.BLD_API_BASE === targets.apiBase,
  "OWNED_VITE_ENVIRONMENT_UNPROVEN");
  requireThat(realpathSync(repoRoot) === repoRoot && process.cwd() === path.join(repoRoot, "frontend"), "OWNED_VITE_WORKSPACE_UNPROVEN");
  const file = path.join(targets.paths.runRoot, "resources.json");
  // Prove an existing live regular state before using load, whose separate
  // recovery API can initialize absent state only for a dead owner.
  const initial = jsonFile(file).value;
  const initialResource = initial.resources?.find(resource => resource.kind === "process" && resource.relative === "application-frontend");
  requireThat(initialResource, "OWNED_VITE_LAUNCH_UNPROVEN");
  assertAncestry(initial, initialResource, processSnapshot());
  const run = RunResources.load(input.runId, scope);
  RunResources.prototype.assertRoot.call(run);
  const state = run.state, applications = state.ownedApplications;
  requireThat(applications?.version === 1 && applications.scope === scope && applications.runId === input.runId
    && equal(applications.descriptor, input.descriptor) && equal(applications.toolchain, input.toolchain)
    && applications.backendFingerprint === input.backendFingerprint, "OWNED_VITE_LAUNCH_UNPROVEN");
  const resources = state.resources.filter(resource => resource.kind === "process" && resource.relative === "application-frontend");
  requireThat(resources.length === 1, "OWNED_VITE_LAUNCH_UNPROVEN");
  const resource = resources[0];
  requireThat(resource.scope === scope && resource.owner === input.runId && resource.role === "frontend"
    && resource.nonce === input.nonce && resource.status === "CREATED" && resource.launchIntent === true
    && resource.launchPayloadSha256 === digest(raw), "OWNED_VITE_LAUNCH_UNPROVEN");
  assertAncestry(state, resource, processSnapshot());
  const live = jsonFile(path.join(repoRoot, "verification/runs", scope, "active-run.json"));
  requireThat(state.lease?.status === "CREATED" && equal(live.identity, state.lease.identity)
    && live.value.scope === scope && live.value.runId === input.runId && live.value.token === state.lease.token
    && equal(live.value.owner, state.parent) && equal(live.value.journalIdentity, state.lease.journalIdentity), "OWNED_VITE_LEASE_UNPROVEN");
  for (const relative of ["tmp", "private", "vite-cache"]) {
    const directories = state.resources.filter(entry => entry.kind === "tree" && entry.relative === relative);
    requireThat(directories.length === 1 && directories[0].status === "CREATED", "OWNED_VITE_DIRECTORY_UNPROVEN");
    const directory = RunResources.prototype.path.call(run, directories[0]), stat = lstatSync(directory);
    requireThat(directory === path.join(targets.paths.runRoot, relative) && stat.isDirectory() && !stat.isSymbolicLink()
      && stat.uid === process.getuid() && (stat.mode & 0o077) === 0
      && directories[0].identity?.kind === "directory"
      && ["device", "inode", "uid"].every(key => directories[0].identity?.[key] === ({ device: stat.dev, inode: stat.ino, uid: stat.uid })[key]),
    "OWNED_VITE_DIRECTORY_UNPROVEN");
  }
  requireThat(Array.isArray(applications.sourceBinding) && applications.sourceBinding.length === ownedApplicationSourcePaths.length
    && equal(applications.sourceBinding.map(entry => entry.path), ownedApplicationSourcePaths), "OWNED_VITE_SOURCE_UNPROVEN");
  for (const relative of ownedApplicationSourcePaths) {
    const bindings = applications.sourceBinding.filter(entry => entry.path === relative);
    requireThat(bindings.length === 1, "OWNED_VITE_SOURCE_UNPROVEN");
    record(bindings[0], ["path", "sha256"]);
    requireThat(bindings[0].sha256 === digest(readStable(path.join(repoRoot, relative)).bytes), "OWNED_VITE_SOURCE_UNPROVEN");
  }
  requireThat(realpathSync(input.toolchain.nodeExecutable) === realpathSync(process.execPath), "OWNED_VITE_TOOLCHAIN_UNPROVEN");
}

export async function runOwnedVite() {
  requireThat(process.argv.length === 2 && process.argv[1] === fileURLToPath(import.meta.url)
    && fstatSync(0).isFIFO(), "OWNED_VITE_PRIVATE_INPUT_REQUIRED");
  const chunks = []; let size = 0;
  for await (const chunk of process.stdin) {
    const bytes = Buffer.from(chunk); size += bytes.length;
    requireThat(size <= 16 * 1024, "OWNED_VITE_INPUT_INVALID"); chunks.push(bytes);
  }
  const bytes = Buffer.concat(chunks), text = bytes.toString("utf8");
  requireThat(text.endsWith("\n") && !text.slice(0, -1).includes("\n") && Buffer.from(text).equals(bytes), "OWNED_VITE_INPUT_INVALID");
  const raw = text.slice(0, -1), { input, targets } = inputFor(raw);
  authorize(raw, input, targets);
  let server, stopping = false, firstError = null, stop;
  const stopped = new Promise(resolve => { stop = () => { stopping = true; resolve(); }; });
  process.on("SIGTERM", stop); process.on("SIGINT", stop);
  try {
    const { createServer } = await import("../../frontend/node_modules/vite/dist/node/index.js");
    if (stopping) return;
    server = await createServer({ root: path.join(repoRoot, "frontend"), configFile: path.join(repoRoot, "frontend/vite.config.ts"),
      configLoader: "runner", cacheDir: path.join(targets.paths.runRoot, "vite-cache"),
      server: { host: "127.0.0.1", port: input.descriptor.ports.frontend, strictPort: true, open: false, proxy: { "/api": targets.apiBase } } });
    const config = server.config;
    requireThat(config.root === path.join(repoRoot, "frontend") && config.configFile === path.join(repoRoot, "frontend/vite.config.ts")
      && config.inlineConfig?.configLoader === "runner" && config.cacheDir === path.join(targets.paths.runRoot, "vite-cache")
      && config.server.host === "127.0.0.1" && config.server.port === input.descriptor.ports.frontend
      && config.server.strictPort === true && config.server.open === false
      && equal(config.server.proxy, { "/api": targets.apiBase }), "OWNED_VITE_CONFIG_CHANGED");
    authorize(raw, input, targets);
    if (!stopping) { await server.listen(); await stopped; }
  } catch (error) { firstError = error; }
  finally {
    try { if (server) await server.close(); } catch (error) { firstError ??= error; }
    process.removeListener("SIGTERM", stop); process.removeListener("SIGINT", stop);
  }
  if (firstError) throw firstError;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try { await runOwnedVite(); }
  catch (error) {
    const code = typeof error?.code === "string" && /^OWNED_VITE_[A-Z_]+$/.test(error.code) ? error.code : "OWNED_VITE_START_FAILED";
    process.stderr.write(JSON.stringify({ code }) + "\n"); process.exitCode = 1;
  }
}
