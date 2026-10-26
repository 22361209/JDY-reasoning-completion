import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, Stats } from "node:fs";
import { execFileSync } from "node:child_process";
import { createHash, createPublicKey, verify } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { types } from "node:util";
import { Socket } from "node:net";
import { Readable } from "node:stream";
import { EventEmitter } from "node:events";
import { parseOwnedRuntimeDescriptor, deriveOwnedRuntimeTargets } from "./regression-owned-runtime-context.mjs";
import { selectRegressionProcessOwnershipMembers, classifyRegressionProcessGroupLedger } from "./regression-process-tree.mjs";

// Capture only private read-only primitives before the child guard synchronizes builtins.
// Importing this module in legacy auth does no filesystem, descriptor, process or network I/O.
const native = Object.freeze({ close: closeSync, fstat: fstatSync, lstat: lstatSync, open: openSync,
  read: readSync, exec: execFileSync, publicKey: createPublicKey, verify });
const jsonParse = JSON.parse.bind(JSON), jsonStringify = JSON.stringify.bind(JSON);
const objectKeys = Object.keys.bind(Object), ownDescriptor = Object.getOwnPropertyDescriptor.bind(Object);
const getPrototype = Object.getPrototypeOf.bind(Object), hasOwn = Object.hasOwn.bind(Object);
const entries = Object.entries.bind(Object), fromEntries = Object.fromEntries.bind(Object), objectPrototype = Object.prototype;
const ownKeys = Reflect.ownKeys.bind(Reflect), isArray = Array.isArray.bind(Array), isProxy = types.isProxy.bind(types);
const freeze = Object.freeze.bind(Object), isInteger = Number.isSafeInteger.bind(Number);
const timingNow = performance.now.bind(performance), timingFinite = Number.isFinite.bind(Number);
const join = path.join.bind(path), resolve = path.resolve.bind(path), dirname = path.dirname.bind(path);
const parsePath = path.parse.bind(path), separator = path.sep, string = String, number = Number;
const bufferFrom = Buffer.from.bind(Buffer), bufferAlloc = Buffer.alloc.bind(Buffer), isBuffer = Buffer.isBuffer.bind(Buffer);
const bufferString = Function.call.bind(Buffer.prototype.toString), regexTest = Function.call.bind(RegExp.prototype.test);
const bufferIndexOf = Function.call.bind(Buffer.prototype.indexOf), bufferSlice = Function.call.bind(Buffer.prototype.subarray);
const regexExec = Function.call.bind(RegExp.prototype.exec), split = Function.call.bind(String.prototype.split);
const trim = Function.call.bind(String.prototype.trim), replace = Function.call.bind(String.prototype.replace);
const startsWith = Function.call.bind(String.prototype.startsWith), slice = Function.call.bind(String.prototype.slice);
const endsWith = Function.call.bind(String.prototype.endsWith);
const file = Function.call.bind(Stats.prototype.isFile), directory = Function.call.bind(Stats.prototype.isDirectory);
const link = Function.call.bind(Stats.prototype.isSymbolicLink), compare = Function.call.bind(String.prototype.localeCompare);
const fifo = Function.call.bind(Stats.prototype.isFIFO), socket = Function.call.bind(Stats.prototype.isSocket);
const NativeSocket = Socket, NativePromise = Promise, NativeError = Error;
const streamOn = Function.call.bind(Readable.prototype.on), streamResume = Function.call.bind(Readable.prototype.resume);
const streamListeners = Function.call.bind(EventEmitter.prototype.rawListeners), streamUnref = Function.call.bind(Socket.prototype.unref);
const streamState = freeze(fromEntries(["readable", "readableEnded", "readableFlowing", "readableEncoding", "destroyed", "closed"]
  .map(key => [key, Function.call.bind(ownDescriptor(Readable.prototype, key).get)])));
const createDigest = createHash.bind(null), hashProbe = createDigest("sha256");
const hashUpdate = Function.call.bind(hashProbe.update), hashDigest = Function.call.bind(hashProbe.digest);
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../.."), SCOPE = "A227-03";
const SCOPE_ROOT = join(ROOT, "verification/runs", SCOPE), A86 = "scripts/a86-other-stock-in-regression.mjs";
const PID = process.pid, UID = process.getuid?.(), argv = [...process.argv], execArgv = [...process.execArgv];
const execPath = process.execPath, cwd = process.cwd.bind(process), processReference = process, stdin = process.stdin;
const READ_FLAGS = constants.O_RDONLY | constants.O_NOFOLLOW;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}(?![\s\S])/;
const HEX32 = /^[0-9a-f]{32}(?![\s\S])/, HEX64 = /^[0-9a-f]{64}(?![\s\S])/;
const APP_SOURCES = freeze([
  "scripts/helpers/regression-owned-app-processes.mjs", "scripts/isolated-app-process.py",
  "scripts/helpers/regression-owned-vite.mjs", "scripts/helpers/regression-owned-runtime-context.mjs",
  "scripts/helpers/layered-regression-resources.mjs", "scripts/helpers/regression-process-tree.mjs",
  "scripts/helpers/layered-regression-postgres.mjs", "frontend/vite.config.ts", "frontend/package-lock.json",
  "frontend/node_modules/vite/package.json", "frontend/node_modules/vite/dist/node/index.js"
]);
const AUTH_SOURCES = freeze([
  "scripts/helpers/regression-owned-auth-context.mjs", "scripts/helpers/regression-auth.mjs",
  "scripts/helpers/regression-execution-integrity.mjs", "scripts/helpers/regression-child-bootstrap.mjs",
  "scripts/helpers/regression-child-process-guard.mjs", "scripts/helpers/regression-detached-spawn-ledger.mjs",
  "scripts/helpers/regression-suite-lock.mjs", A86
]);
const OWNER_KEYS = freeze(["acquiredAt", "artifactBaseline", "childDetachedSpawnLedger", "childPid",
  "childProcessFingerprint", "childProcessGuardToken", "childProcessLedger", "diagnosticError", "childScript",
  "executionBaseline", "latestPublication", "ownerRevision", "parentProcessFingerprint", "pid",
  "requestFenceControlDigest", "requestFenceGeneration", "runId", "secretDir", "state", "tier", "updatedAt", "userId", "username"]);
const OWNER_STATES = freeze(["creating", "baseline-ready", "preflight", "fixture-created", "running", "running-child", "cleanup",
  "docker-closure-incomplete", "process-ownership-incomplete", "artifact-residue", "release-ready"]);
const psOptions = freeze({ encoding: "utf8", timeout: 10000, maxBuffer: 2 * 1024 * 1024,
  env: freeze({ PATH: "/usr/bin:/bin:/usr/sbin:/sbin", LANG: "en_US.UTF-8", LC_ALL: "en_US.UTF-8" }),
  stdio: freeze(["ignore", "pipe", "pipe"]) });
let mode = null, parentRun = null, assertParentRoot = null, runtimeId = null, coreBinding = null;
let suiteBinding = null, pendingFrame = null, childBinding = null, baseline = null, baselineTaken = false;
let approvedTargets = null;
let bootstrapAttempted = false, gateBytes = "", gateOpened = false;
let ownedControl = null, gateResolve = null, gateReject = null, gateWaitAttempted = false;
// Diagnostic counters are consumed only by the parent owner. Initialization
// probes count too; child authorization never enables or publishes them.
let parentTimingEnabled = false;
const authTiming = {
  recheck: { callCount: 0, failedCount: 0, durationMs: 0 },
  ps: { callCount: 0, failedCount: 0, durationMs: 0 },
  lsof: { callCount: 0, failedCount: 0, durationMs: 0 }
};
function timingReading() {
  try { const value = timingNow(); return timingFinite(value) && value >= 0 ? value : null; }
  catch { return null; } // Diagnostics must never replace an authentication outcome.
}
function finishTiming(row, startedAt, failed) {
  if (!row) return;
  row.callCount += 1;
  if (failed) row.failedCount += 1;
  const endedAt = timingReading();
  if (startedAt !== null && endedAt !== null && endedAt >= startedAt) {
    const total = row.durationMs + endedAt - startedAt;
    if (timingFinite(total)) row.durationMs = total;
  }
}

function revokeOwnedChild() {
  mode = "failed"; gateOpened = false; pendingFrame = null; baseline = null;
  const reject = gateReject; gateResolve = null; gateReject = null;
  if (reject) reject(new NativeError("OWNED_AUTH_CONTEXT_UNPROVEN"));
}

function controlIdentity(descriptor) {
  const info = native.fstat(descriptor);
  need(fifo(info) || socket(info));
  return { device: info.dev, inode: info.ino, mode: info.mode };
}

function assertOwnedControlLifetime() {
  need((mode === "prepared" || mode === "child") && ownedControl
    && process === processReference && processReference.stdin === stdin);
  for (const row of ownedControl.streams) {
    const current = controlIdentity(row.descriptor);
    need(current.device === row.identity.device && current.inode === row.identity.inode && current.mode === row.identity.mode
      && streamState.readable(row.stream) === true && streamState.readableEnded(row.stream) === false
      && streamState.readableFlowing(row.stream) === true && streamState.readableEncoding(row.stream) === null
      && streamState.destroyed(row.stream) === false && streamState.closed(row.stream) === false);
  }
  for (const { stream, event, listener } of ownedControl.listeners) {
    const installed = streamListeners(stream, event);
    need(installed.filter(value => value === listener).length === 1);
  }
  need(mode === "prepared" || mode === "child");
}

function installOwnedControlLifetime() {
  need(processReference.env.JDY_REGRESSION_PARENT_WATCHDOG_FD === "6" && ownedControl === null);
  const stdinIdentity = controlIdentity(0), watchdogIdentity = controlIdentity(6);
  const watchdog = new NativeSocket({ fd: 6, readable: true, writable: false });
  ownedControl = { streams: [{ descriptor: 0, stream: stdin, identity: stdinIdentity },
    { descriptor: 6, stream: watchdog, identity: watchdogIdentity }], listeners: [] };
  const listen = (stream, event, listener) => {
    ownedControl.listeners.push({ stream, event, listener }); streamOn(stream, event, listener);
  };
  listen(stdin, "data", chunk => {
    if (mode === "failed") return;
    if (!isBuffer(chunk) || chunk.length > 6 || gateBytes.length + chunk.length > 6) { revokeOwnedChild(); return; }
    gateBytes += bufferString(chunk, "utf8");
    if (!startsWith("start\n", gateBytes)) { revokeOwnedChild(); return; }
    gateOpened = gateBytes === "start\n";
    if (gateOpened && gateResolve) { const resolveGate = gateResolve; gateResolve = null; gateReject = null; resolveGate(); }
  });
  listen(watchdog, "data", revokeOwnedChild);
  for (const stream of [stdin, watchdog]) {
    for (const event of ["end", "error", "close"]) listen(stream, event, revokeOwnedChild);
    streamResume(stream);
  }
  // FD0 keeps the pre-start child alive until bootstrap's import finally.
  // Only the private secondary watcher is unreferenced from its creation.
  streamUnref(watchdog);
  delete processReference.env.JDY_REGRESSION_PARENT_WATCHDOG_FD;
  assertOwnedControlLifetime();
}

// These two reused pure classifiers use their module's ordinary primordials.
// Reject replacement before entering them after the manifest starts; never
// repair globals or give the manifest another process/command capability.
const classifierGlobals = ["Number", "String", "Array", "Map", "Set", "RegExp", "Object", "Boolean", "Symbol"]
  .map(key => ({ target: globalThis, key, descriptor: ownDescriptor(globalThis, key) }));
const classifierObjects = [[Number, ["isInteger"]], [Array, ["isArray"]],
  [String.prototype, ["trim", "replace"]], [RegExp.prototype, ["test", "exec", Symbol.replace]],
  [Map.prototype, ["get", "set", "has", "values", "size"]], [Set.prototype, ["add", "has", "size"]]]
  .flatMap(([target, keys]) => keys.map(key => ({ target, key, descriptor: ownDescriptor(target, key) })));
function classifierPrimordials() {
  for (const { target, key, descriptor } of [...classifierGlobals, ...classifierObjects]) {
    const current = ownDescriptor(target, key);
    // The existing guard freezes Array.prototype; descriptor mutability changes
    // are harmless, but changed values/getters/setters are not.
    need(current && current.value === descriptor.value && current.get === descriptor.get && current.set === descriptor.set);
  }
}

function fail(code = "OWNED_AUTH_CONTEXT_UNPROVEN") { throw Object.assign(new Error(code), { code }); }
function need(value) { if (!value) fail(); }
function noArgs(args) { need(args.length === 0); }
function hash(value) { const digest = createDigest("sha256"); hashUpdate(digest, value); return hashDigest(digest, "hex"); }
// Never invoke an inherited toJSON supplied by the subsequently loaded manifest.
function encode(value) {
  if (isArray(value)) return `[${value.map(encode).join(",")}]`;
  if (value && typeof value === "object") return `{${objectKeys(value).sort()
    .map(key => `${jsonStringify(key)}:${encode(value[key])}`).join(",")}}`;
  need(value === null || ["string", "number", "boolean"].includes(typeof value));
  return jsonStringify(value);
}
function same(a, b) { return encode(a) === encode(b); }
function plain(value, keys = null) {
  need(value && typeof value === "object" && !isArray(value) && !isProxy(value)
    && getPrototype(value) === objectPrototype);
  const names = ownKeys(value);
  need(names.every(key => typeof key === "string" && ownDescriptor(value, key)?.enumerable
    && hasOwn(ownDescriptor(value, key), "value")));
  if (keys) need(names.length === keys.length && names.every(key => keys.includes(key)));
  return value;
}
function pid(value) { need(isInteger(value) && value > 1); return value; }
function identity(info) { return { device: info.dev, inode: info.ino, uid: info.uid,
  kind: directory(info) ? "directory" : file(info) ? "file" : "other" }; }
function expectedIdentity(value) {
  plain(value); need(isInteger(value.device) && isInteger(value.inode) && isInteger(value.uid)
    && ["file", "directory"].includes(value.kind));
  return { device: value.device, inode: value.inode, uid: value.uid, kind: value.kind };
}
function metadata(info) { return { ...identity(info), nlink: info.nlink, mode: info.mode, size: info.size,
  mtimeMs: info.mtimeMs, ctimeMs: info.ctimeMs }; }
function ancestors(target) {
  need(resolve(target) === target && startsWith(target, ROOT + separator));
  let at = parsePath(target).root;
  for (const part of split(slice(target, at.length), separator)) {
    at = join(at, part); const info = native.lstat(at);
    need(directory(info) && !link(info));
  }
}
function ownedDirectory(target, expected = null, privateMode = true) {
  ancestors(target); const info = native.lstat(target);
  need(directory(info) && !link(info) && info.uid === UID && (!privateMode || (info.mode & 0o777) === 0o700));
  if (expected) need(same(identity(info), expectedIdentity(expected)));
  return identity(info);
}
function privateMetadata(info, privateMode) {
  need(file(info) && !link(info) && info.uid === UID && info.nlink === 1
    && (!privateMode || (info.mode & 0o777) === 0o600));
}
function bytes(target, expected = null, limit = 1024 * 1024, privateMode = true) {
  ancestors(dirname(target));
  const beforePath = native.lstat(target); privateMetadata(beforePath, privateMode);
  if (expected) need(same(identity(beforePath), expectedIdentity(expected)));
  const fd = native.open(target, READ_FLAGS);
  try {
    const before = native.fstat(fd); privateMetadata(before, privateMode);
    need(same(metadata(beforePath), metadata(before)) && before.size >= 0 && before.size <= limit);
    const result = bufferAlloc(before.size); let offset = 0;
    while (offset < result.length) { const count = native.read(fd, result, offset, result.length - offset, offset); need(count > 0); offset += count; }
    need(same(metadata(before), metadata(native.fstat(fd))) && same(metadata(before), metadata(native.lstat(target))));
    if (expected?.sha256 !== undefined) need(regexTest(HEX64, expected.sha256) && hash(result) === expected.sha256
      && expected.nlink === before.nlink && expected.size === before.size
      && expected.mtimeMs === before.mtimeMs && expected.ctimeMs === before.ctimeMs);
    return result;
  } finally { native.close(fd); }
}
function readJson(target, expected = null) { return plain(jsonParse(bufferString(bytes(target, expected), "utf8"))); }
function unique(rows, key, value) {
  need(isArray(rows)); const found = rows.filter(row => plain(row)[key] === value); need(found.length === 1); return found[0];
}
function resource(value, kind, id) { need(value.kind === kind && value.scope === SCOPE && value.owner === id && value.status === "CREATED"); }
function probe(executable, args) {
  const row = parentTimingEnabled ? executable === "/bin/ps" ? authTiming.ps
    : executable === "/usr/sbin/lsof" ? authTiming.lsof : null : null;
  const startedAt = row ? timingReading() : null;
  let failed = false;
  try { return native.exec(executable, args, psOptions); }
  catch (error) { failed = true; throw error; }
  finally { finishTiming(row, startedAt, failed); }
}
function processRow(processId, command = false) {
  pid(processId);
  const output = probe("/bin/ps", ["-ww", "-p", string(processId), "-o",
    `pid=,ppid=,pgid=,state=,lstart=,${command ? "command" : "comm"}=`]);
  const lines = split(output, /\r?\n/).filter(line => trim(line)); need(lines.length === 1);
  const match = regexExec(/^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(\S+\s+\S+\s+\d+\s+\S+\s+\d+)\s+(.+)$/, lines[0]);
  need(match && !startsWith(match[4], "Z") && number(match[1]) === processId);
  return { pid: processId, parentPid: number(match[2]), pgid: number(match[3]), lstart: replace(match[5], /\s+/g, " "),
    commandFingerprint: hash(match[6]) };
}
function fullFingerprint(processId) {
  const description = trim(probe("/bin/ps", ["-p", string(pid(processId)), "-o", "lstart=", "-o", "command="]));
  need(description && !regexTest(/[\r\n]/, description)); return hash(description);
}
function verifyCwd(processId, expected = ROOT) {
  const output = probe("/usr/sbin/lsof", ["-a", "-p", string(pid(processId)), "-d", "cwd", "-Fn"]);
  const names = split(output, /\r?\n/).filter(line => startsWith(line, "n")); need(names.length === 1 && names[0] === `n${expected}`);
}
function applicationSnapshot() {
  const output = probe("/bin/ps", ["-ww", "-axo", "pid=,ppid=,pgid=,state=,lstart=,comm="]);
  const rows = split(output, /\r?\n/).filter(line => trim(line)).flatMap(line => {
    const match = regexExec(/^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(\S+\s+\S+\s+\d+\s+\S+\s+\d+)\s+(.+)$/, line);
    need(match); if (startsWith(match[4], "Z")) return [];
    return [{ pid: number(match[1]), parentPid: number(match[2]), pgid: number(match[3]),
      lstart: replace(match[5], /\s+/g, " "), commandFingerprint: hash(match[6]) }];
  });
  need(rows.some(row => row.pid === PID)); return rows;
}
function applicationClassification(row, rows) {
  need(isArray(row.ledger) && row.ledger.length > 0 && row.ledger.length <= 4096);
  classifierPrimordials();
  const members = selectRegressionProcessOwnershipMembers({ members: rows, groupId: row.groupId,
    persistedPids: row.ledger.map(entry => entry.pid), persistedProcessGroups: row.ledger.map(entry => entry.pgidAtProof) });
  const observed = classifyRegressionProcessGroupLedger({ ledger: row.ledger, members, groupId: row.groupId });
  need(observed.drifted.length === 0 && observed.unproven.length === 0
    && observed.matching.some(entry => entry.pid === row.groupId));
  return observed;
}
function applicationOwnership(rows, descriptor, parent) {
  const first = applicationSnapshot(), proofs = [];
  const applications = rows.map(row => ({ row, observed: applicationClassification(row, first),
    roleRoot: join(ROOT, row.role), port: descriptor.ports[row.role === "backend" ? "api" : "frontend"], listeners: [] }));
  const commands = [], commandOutput = probe("/bin/ps", ["-ww", "-p", rows.map(row => row.groupId).join(","), "-o", "pid=,command="]);
  for (const line of split(commandOutput, /\r?\n/).filter(value => trim(value))) {
    const match = regexExec(/^\s*([1-9][0-9]*)\s+(.+)$/, line); need(match);
    const processId = pid(number(match[1])); unique(rows, "groupId", processId);
    need(!commands.some(value => value.pid === processId));
    commands.push({ pid: processId, command: trim(match[2]) });
  }
  need(commands.length === rows.length);
  for (const { row, roleRoot } of applications) {
    const command = unique(commands, "pid", row.groupId).command;
    const suffix = ` ${join(ROOT, "scripts/isolated-app-process.py")} _owned-supervise ${row.role} ${row.owner} ${row.nonce}`;
    need(endsWith(command, suffix) && endsWith(slice(command, 0, -suffix.length), " -B")
      && same(row.supervisorIdentity, { cwd: roleRoot, commandFingerprint: hash(command) }));
  }
  // Port selection stays global: selecting only known PIDs would hide a foreign
  // process that acquired either port. Bind each p/f/n record before using it.
  const listenerOutput = probe("/usr/sbin/lsof", ["-nP", `-iTCP:${descriptor.ports.api}`,
    `-iTCP:${descriptor.ports.frontend}`, "-sTCP:LISTEN", "-Fpfn"]);
  const listenerProcesses = [], listenerFiles = [];
  let listener = null, pendingFile = false, processHasFile = false;
  for (const line of split(listenerOutput, /\r?\n/).filter(Boolean)) {
    if (regexTest(/^p[1-9][0-9]*$/, line)) {
      need(!pendingFile && (listener === null || processHasFile));
      listener = pid(number(slice(line, 1))); need(!listenerProcesses.includes(listener));
      listenerProcesses.push(listener); processHasFile = false;
    } else if (regexTest(/^f[0-9]+$/, line)) {
      need(listener !== null && !pendingFile);
      const descriptorNumber = number(slice(line, 1));
      need(isInteger(descriptorNumber) && descriptorNumber >= 0 && string(descriptorNumber) === slice(line, 1));
      const key = `${listener}:${descriptorNumber}`; need(!listenerFiles.includes(key));
      listenerFiles.push(key); pendingFile = true;
    } else {
      const match = regexExec(/^n127\.0\.0\.1:([0-9]+)$/, line);
      need(match && listener !== null && pendingFile);
      const application = unique(applications, "port", number(match[1]));
      need(line === `n127.0.0.1:${application.port}` && application.observed.matching.some(entry => entry.pid === listener));
      if (!application.listeners.includes(listener)) application.listeners.push(listener);
      pendingFile = false; processHasFile = true;
    }
  }
  need(listener !== null && !pendingFile && processHasFile);
  const workingDirectories = [];
  for (const { row, roleRoot, listeners } of applications) {
    need(listeners.length > 0);
    for (const processId of [row.groupId, ...listeners]) {
      const prior = workingDirectories.filter(value => value.pid === processId);
      if (prior.length) need(prior.length === 1 && prior[0].expected === roleRoot);
      else workingDirectories.push({ pid: processId, expected: roleRoot });
    }
  }
  const cwdOutput = probe("/usr/sbin/lsof", ["-a", "-p",
    workingDirectories.map(value => value.pid).sort((a, b) => a - b).join(","), "-d", "cwd", "-Fpfn"]);
  const seenDirectories = [];
  let directoryPid = null, directoryFd = false, directoryName = false;
  for (const line of split(cwdOutput, /\r?\n/).filter(Boolean)) {
    if (regexTest(/^p[1-9][0-9]*$/, line)) {
      need(directoryPid === null || directoryName);
      directoryPid = pid(number(slice(line, 1))); unique(workingDirectories, "pid", directoryPid);
      need(!seenDirectories.includes(directoryPid)); seenDirectories.push(directoryPid);
      directoryFd = false; directoryName = false;
    } else if (line === "fcwd") {
      need(directoryPid !== null && !directoryFd && !directoryName); directoryFd = true;
    } else {
      need(directoryPid !== null && directoryFd && !directoryName
        && line === `n${unique(workingDirectories, "pid", directoryPid).expected}`);
      directoryName = true;
    }
  }
  need(directoryName && seenDirectories.length === workingDirectories.length);
  for (const { row, observed, listeners } of applications) {
    // Pin only the live supervisor/listener chain. A separately proved new
    // descendant may extend the owner ledger without replacing this authority.
    const chain = [];
    for (const listenerPid of listeners) {
      let at = listenerPid; const visited = [];
      while (true) {
        need(!visited.includes(at)); visited.push(at);
        const entry = unique(observed.matching, "pid", at);
        if (!chain.some(item => item.pid === at)) chain.push(entry);
        if (at === row.groupId) { need(entry.parentPidAtProof === parent.pid && entry.pgidAtProof === row.groupId); break; }
        at = entry.parentPidAtProof;
      }
    }
    proofs.push({ role: row.role, listeners: listeners.sort((a, b) => a - b), chain: chain.sort((a, b) => a.pid - b.pid) });
  }
  const final = applicationSnapshot();
  for (const row of rows) {
    const observed = applicationClassification(row, final), proof = unique(proofs, "role", row.role);
    for (const entry of proof.chain) need(same(unique(observed.matching, "pid", entry.pid), entry));
  }
  return proofs;
}
function sources(applications) {
  need(isArray(applications.sourceBinding) && applications.sourceBinding.length === APP_SOURCES.length);
  for (let index = 0; index < APP_SOURCES.length; index++) {
    const item = plain(applications.sourceBinding[index], ["path", "sha256"]);
    need(item.path === APP_SOURCES[index] && typeof item.sha256 === "string" && regexTest(HEX64, item.sha256)
      && hash(bytes(join(ROOT, APP_SOURCES[index]), null, 8 * 1024 * 1024, false)) === item.sha256);
  }
  return AUTH_SOURCES.map(relative => ({ path: relative, sha256: hash(bytes(join(ROOT, relative), null, 8 * 1024 * 1024, false)) }));
}

function core(id) {
  need(typeof id === "string" && regexTest(UUID, id) && isInteger(UID));
  const root = join(SCOPE_ROOT, id); ownedDirectory(root);
  const state = readJson(join(root, "resources.json"));
  need(state.version === 1 && state.scope === SCOPE && state.owner === SCOPE && state.runId === id && state.root === root);
  const rootIdentity = ownedDirectory(root, state.rootIdentity), parent = plain(state.parent,
    ["pid", "parentPid", "pgid", "lstart", "commandFingerprint"]);
  pid(parent.pid); need(isInteger(parent.parentPid) && parent.parentPid > 0 && isInteger(parent.pgid) && parent.pgid > 1
    && typeof parent.lstart === "string" && typeof parent.commandFingerprint === "string" && regexTest(HEX64, parent.commandFingerprint));
  need(same(processRow(parent.pid), parent));
  const lease = plain(state.lease);
  need(lease.status === "CREATED" && lease.scope === SCOPE && lease.runId === id && same(lease.owner, parent)
    && typeof lease.token === "string" && regexTest(UUID, lease.token));
  ownedDirectory(SCOPE_ROOT, lease.rootIdentity, false);
  const live = readJson(join(SCOPE_ROOT, "active-run.json"), lease.identity);
  need(same(live, { token: lease.token, runId: id, owner: parent, scope: SCOPE, journalIdentity: lease.journalIdentity }));
  const journal = split(bufferString(bytes(join(SCOPE_ROOT, "run-intents.ndjson"), lease.journalIdentity, 8 * 1024 * 1024), "utf8"), "\n")
    .filter(line => line.length > 0).map(line => plain(jsonParse(line)));
  const created = journal.filter(entry => entry.event === "created" && entry.runId === id);
  const leased = journal.filter(entry => entry.event === "lease-created" && entry.runId === id);
  need(created.length === 1 && created[0].scope === SCOPE && same(created[0].rootIdentity, state.rootIdentity)
    && leased.length === 1 && ["token", "runId", "owner", "scope", "identity", "rootIdentity", "journalIdentity"].every(key => same(leased[0][key], lease[key]))
    && !journal.some(entry => entry.token === lease.token && ["lease-release-intent", "lease-released"].includes(entry.event)));
  const applications = plain(state.ownedApplications);
  need(applications.version === 1 && applications.scope === SCOPE && applications.runId === id
    && typeof applications.backendFingerprint === "string" && regexTest(HEX64, applications.backendFingerprint));
  // The pure descriptor adapter is used only before the manifest/guard starts.
  // Later calls compare the complete plain-data descriptor to the pinned digest
  // and return the original frozen targets, never newly issued caller data.
  const descriptor = approvedTargets ? plain(applications.descriptor)
    : parseOwnedRuntimeDescriptor(applications.descriptor, { expectedTaskId: SCOPE, expectedRunId: id });
  const targets = approvedTargets ?? deriveOwnedRuntimeTargets(descriptor, { expectedTaskId: SCOPE, expectedRunId: id, workspaceRoot: ROOT });
  const directories = {};
  for (const name of ["private", "tmp", "build", "vite-cache"]) {
    const row = unique(state.resources, "relative", name); resource(row, "tree", id);
    directories[name] = ownedDirectory(join(root, name), row.identity);
  }
  const applicationRows = ["backend", "frontend"].map(role => {
    const row = unique(state.resources, "relative", `application-${role}`); resource(row, "process", id);
    need(row.role === role && row.launchIntent === true && typeof row.nonce === "string" && regexTest(HEX32, row.nonce)
      && typeof row.launchPayloadSha256 === "string" && regexTest(HEX64, row.launchPayloadSha256)
      && !hasOwn(row, "monitorError") && !hasOwn(row, "monitorReceiptError")); pid(row.groupId);
    plain(row.supervisorIdentity); return row;
  });
  const applicationProofs = applicationRows.map(row => ({ role: row.role, groupId: row.groupId, nonce: row.nonce,
    launchPayloadSha256: row.launchPayloadSha256, supervisorIdentity: row.supervisorIdentity }));
  const services = plain(state.ownedRuntimeServices);
  need(services.version === 1 && services.scope === SCOPE && services.runId === id && services.phase === "READY");
  const serviceDocker = plain(services.docker, ["endpoint", "daemonId"]);
  need(typeof serviceDocker.daemonId === "string"
    && regexTest(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/, serviceDocker.daemonId));
  plain(serviceDocker.endpoint, ["executable", "socket"]);
  plain(serviceDocker.endpoint.executable, ["device", "inode", "size", "sha256"]);
  plain(serviceDocker.endpoint.socket, ["device", "inode"]);
  const serviceProofs = [];
  for (const role of ["postgres", "redis"]) {
    const row = unique(state.resources, "role", role); resource(row, "container", id);
    need(row.pending === null && row.id === descriptor.containers[role] && row.port === descriptor.ports[role]
      && row.relative === `runtime-${role}` && row.name === `jdy-a22703-${id}-${role}`
      && row.imageReference === `docker.io/library/${role === "postgres" ? "postgres:16" : "redis:7"}`
      && typeof row.image === "string" && regexTest(/^sha256:[0-9a-f]{64}$/, row.image)
      && typeof row.startedAt === "string" && regexTest(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/, row.startedAt)
      && typeof row.environmentSha256 === "string" && regexTest(HEX64, row.environmentSha256));
    plain(row.createdSnapshot, ["id", "name", "created", "image", "config", "host", "mounts"]);
    need(row.createdSnapshot.id === row.id && row.createdSnapshot.name === `/${row.name}`
      && row.createdSnapshot.image === row.image
      && row.createdSnapshot.config?.environmentSha256 === row.environmentSha256);
    serviceProofs.push({ role, id: row.id, relative: row.relative, name: row.name, imageReference: row.imageReference,
      image: row.image, startedAt: row.startedAt, port: row.port, environmentSha256: row.environmentSha256,
      createdSnapshot: row.createdSnapshot });
  }
  const authSources = sources(applications);
  const applicationLiveProofs = applicationOwnership(applicationRows, descriptor, parent);
  need(same(readJson(join(SCOPE_ROOT, "active-run.json"), lease.identity), live) && same(processRow(parent.pid), parent));
  ownedDirectory(root, state.rootIdentity);
  const projection = { version: 1, scope: SCOPE, runId: id, rootDir: ROOT, rootIdentity, parent,
    lease: { token: lease.token, runId: id, scope: SCOPE, owner: parent, identity: lease.identity,
      rootIdentity: expectedIdentity(lease.rootIdentity), journalIdentity: expectedIdentity(lease.journalIdentity) },
    descriptor, directories, applications: applicationProofs, applicationLiveProofs, applicationSources: applications.sourceBinding,
    backendFingerprint: applications.backendFingerprint, authSources,
    services: { docker: serviceDocker, containers: serviceProofs } };
  return { state, targets, parent, projection, digest: hash(encode(projection)) };
}

function suite(current) {
  const lock = current.targets.paths.suiteLockDir, lockIdentity = ownedDirectory(lock);
  const owner = plain(readJson(join(lock, "owner.json")), OWNER_KEYS);
  need(owner.runId === current.targets.suiteRunId && owner.pid === current.parent.pid
    && typeof owner.parentProcessFingerprint === "string" && regexTest(HEX64, owner.parentProcessFingerprint)
    && owner.parentProcessFingerprint === fullFingerprint(current.parent.pid)
    && typeof owner.acquiredAt === "string" && owner.acquiredAt.length > 0
    && typeof owner.username === "string" && regexTest(/^r_[a-z0-9_]{1,58}_[0-9a-f]{12,32}$/, owner.username)
    && typeof owner.requestFenceControlDigest === "string" && regexTest(HEX64, owner.requestFenceControlDigest)
    && OWNER_STATES.includes(owner.state) && isInteger(owner.ownerRevision) && owner.ownerRevision >= 0
    && isInteger(owner.requestFenceGeneration) && owner.requestFenceGeneration >= -1
    && isInteger(owner.childPid) && owner.childPid >= 0 && isArray(owner.childProcessLedger) && owner.childProcessLedger.length <= 4096);
  for (const key of ["tier", "updatedAt", "secretDir", "userId", "childScript", "childProcessFingerprint", "childProcessGuardToken", "diagnosticError"]) need(typeof owner[key] === "string");
  need(owner.secretDir === "" || owner.secretDir === join(lock, "private"));
  const immutable = { directory: lockIdentity, owner: { runId: owner.runId, pid: owner.pid,
    parentProcessFingerprint: owner.parentProcessFingerprint, acquiredAt: owner.acquiredAt,
    tier: owner.tier, username: owner.username, requestFenceControlDigest: owner.requestFenceControlDigest } };
  return { owner, immutable, digest: hash(encode({ core: current.projection, suite: immutable })) };
}

function observedChild(current, suiteState) {
  const owner = suiteState.owner;
  need(owner.state === "running-child" && owner.childPid === PID && owner.childScript === A86
    && owner.secretDir === join(current.targets.paths.suiteLockDir, "private")
    && typeof owner.childProcessGuardToken === "string" && regexTest(HEX32, owner.childProcessGuardToken)
    && regexTest(HEX64, owner.childProcessFingerprint) && owner.childProcessFingerprint === fullFingerprint(PID));
  const expectedArgv = [execPath, ...["scripts/helpers/regression-child-bootstrap.mjs", A86,
    "scripts/helpers/regression-auth.mjs", "scripts/helpers/regression-child-process-guard.mjs",
    "scripts/helpers/regression-parent-watchdog.mjs", "scripts/helpers/regression-fixture-ledger.mjs"].map(value => join(ROOT, value))];
  need(same(argv, expectedArgv) && same(execArgv, ["--no-addons"]) && cwd() === ROOT);
  const observed = processRow(PID, true);
  need(observed.parentPid === current.parent.pid && observed.pgid === PID);
  const rootEntry = unique(owner.childProcessLedger, "pid", PID);
  need(rootEntry.parentPidAtProof === observed.parentPid && rootEntry.pgidAtProof === PID
    && rootEntry.lstart === observed.lstart && rootEntry.commandFingerprint === observed.commandFingerprint
    && (rootEntry.proof === undefined || rootEntry.proof === "root"));
  verifyCwd(PID); verifyCwd(current.parent.pid);
  const reference = plain(owner.childDetachedSpawnLedger, ["childScript", "device", "file", "guardToken", "inode", "runId", "signingPublicKey"]);
  need(reference.childScript === A86 && reference.runId === owner.runId && reference.guardToken === owner.childProcessGuardToken
    && typeof reference.device === "string" && regexTest(/^[0-9]+$/, reference.device)
    && typeof reference.inode === "string" && regexTest(/^[0-9]+$/, reference.inode)
    && typeof reference.file === "string" && regexTest(/^(?:00[1-9]|0[1-9][0-9]|[1-9][0-9]{2})\.detached-processes\.jsonl$/, reference.file));
  ownedDirectory(owner.secretDir);
  const fd4 = native.fstat(4); privateMetadata(fd4, true);
  need(string(fd4.dev) === reference.device && string(fd4.ino) === reference.inode);
  const ledgerPath = join(owner.secretDir, reference.file), ledgerPathInfo = native.lstat(ledgerPath); privateMetadata(ledgerPathInfo, true);
  need(same(identity(ledgerPathInfo), identity(fd4)) && ledgerPathInfo.size > 0 && ledgerPathInfo.size <= 1024 * 1024);
  // FD4 is inherited O_WRONLY|O_APPEND. Read its signed header through a separate
  // no-follow read descriptor, leaving FD4's offset, lifecycle and write authority alone.
  const readFd = native.open(ledgerPath, READ_FLAGS); let header;
  try {
    const before = native.fstat(readFd); privateMetadata(before, true); need(same(identity(before), identity(fd4)));
    const buffer = bufferAlloc(Math.min(before.size, 16384)); let length = 0, end = -1;
    while (length < buffer.length && end < 0) {
      const count = native.read(readFd, buffer, length, buffer.length - length, length); need(count > 0); length += count;
      end = bufferIndexOf(buffer, 10, 0);
    }
    need(end >= 0 && end < length);
    header = plain(jsonParse(bufferString(bufferSlice(buffer, 0, end), "utf8")),
      ["childScript", "guardToken", "runId", "signature", "signingPublicKey", "type", "version"]);
    const after = native.fstat(readFd), afterPath = native.lstat(ledgerPath); privateMetadata(after, true); privateMetadata(afterPath, true);
    need(same(identity(after), identity(fd4)) && same(identity(afterPath), identity(fd4))
      && after.size >= before.size && after.size <= 1024 * 1024 && same(identity(native.fstat(4)), identity(fd4)));
  } finally { native.close(readFd); }
  need(header.type === "header" && header.version === 1 && header.runId === reference.runId
    && header.childScript === A86 && header.guardToken === reference.guardToken && header.signingPublicKey === reference.signingPublicKey);
  const decode = value => { need(typeof value === "string" && regexTest(/^[A-Za-z0-9+/]+={0,2}$/, value));
    const decoded = bufferFrom(value, "base64"); need(decoded.length > 0 && bufferString(decoded, "base64") === value); return decoded; };
  const publicKey = native.publicKey({ key: decode(reference.signingPublicKey), format: "der", type: "spki" });
  const signature = decode(header.signature); need(publicKey.asymmetricKeyType === "ed25519" && signature.length === 64);
  // Same canonicalSignedPayload/recordHash byte format as regression-detached-spawn-ledger.
  const sorted = omitSignature => fromEntries(entries(header).filter(([key]) => !omitSignature || key !== "signature")
    .sort(([left], [right]) => compare(left, right)));
  need(native.verify(null, bufferFrom(encode(sorted(true))), publicKey, signature));
  return { pid: PID, ownerPid: current.parent.pid, fingerprint: owner.childProcessFingerprint,
    token: owner.childProcessGuardToken, reference, rootEntry, headerHash: hash(encode(sorted(false))) };
}

function assertParentMonitor(run) {
  // A failed save may leave the owner's latched failure only in memory. The
  // child failure propagation must be wired through the parent gate before
  // real dispatch is admitted.
  const rows = run.state.resources; need(isArray(rows));
  for (const role of ["backend", "frontend"]) {
    const matches = rows.filter(row => row?.relative === `application-${role}`);
    need(matches.length === 1 && !hasOwn(matches[0], "monitorError") && !hasOwn(matches[0], "monitorReceiptError"));
  }
}

function recheck(withSuite) {
  const row = parentTimingEnabled ? authTiming.recheck : null;
  const startedAt = row ? timingReading() : null;
  let failed = false;
  try {
    need(mode === "parent" || mode === "child");
    if (mode === "child") assertOwnedControlLifetime();
    if (mode === "parent") {
      assertParentRoot.call(parentRun); need(parentRun.scope === SCOPE && cwd() === ROOT); assertParentMonitor(parentRun);
    }
    const current = core(runtimeId); need(current.digest === coreBinding);
    if (mode === "parent") { need(current.parent.pid === PID && same(processRow(PID), current.parent)); verifyCwd(PID); }
    if (withSuite || mode === "child") {
      const suiteState = suite(current);
      if (suiteBinding !== null) need(suiteState.digest === suiteBinding);
      else suiteBinding = suiteState.digest;
      if (mode === "child") need(gateOpened && same(observedChild(current, suiteState), childBinding));
    }
    return current.targets;
  }
  catch (error) { failed = true; throw error; }
  finally { finishTiming(row, startedAt, failed); }
}

export async function initializeOwnedAuthParent(run) {
  need(arguments.length === 1 && mode === null && !bootstrapAttempted); mode = "initializing";
  parentTimingEnabled = true;
  try {
    const [{ RunResources }, { assertOwnedServiceCaller }, { verifyOwnedRuntime }] = await Promise.all([
      import("./layered-regression-resources.mjs"), import("./layered-regression-postgres.mjs"), import("./regression-owned-runtime.mjs")]);
    RunResources.prototype.assertRoot.call(run); need(run.scope === SCOPE);
    assertOwnedServiceCaller(run); await verifyOwnedRuntime(run); assertOwnedServiceCaller(run); assertParentMonitor(run);
    const current = core(run.state.runId); need(current.parent.pid === PID && cwd() === ROOT); verifyCwd(PID);
    need(mode === "initializing");
    runtimeId = run.state.runId; coreBinding = current.digest; parentRun = run; assertParentRoot = RunResources.prototype.assertRoot;
    approvedTargets = current.targets; mode = "parent"; return current.targets;
  } catch { mode = "failed"; fail(); }
}

export function createOwnedAuthChildBinding() {
  noArgs(arguments);
  try { need(mode === "parent"); recheck(true); return freeze({ runtimeRunId: runtimeId, bindingSha256: suiteBinding }); }
  catch { mode = "failed"; fail(); }
}

export async function prepareOwnedAuthBootstrap() {
  noArgs(arguments); need(mode === null && !bootstrapAttempted); bootstrapAttempted = true; mode = "preparing";
  try {
    const capability = await import("./regression-execution-integrity.mjs");
    need(mode === "preparing");
    if (capability.inspectRegressionOwnedExecutionCapabilitySync(8, ROOT) === null) { mode = null; return false; }
    mode = "prepared";
    try {
      installOwnedControlLifetime();
      const frame = capability.consumeRegressionOwnedExecutionBaselineCapabilitySync(8, ROOT);
      need(mode === "prepared"); assertOwnedControlLifetime(); pendingFrame = frame;
    }
    finally { native.close(8); }
    return true;
  } catch { revokeOwnedChild(); fail(); }
}

export async function waitForOwnedAuthStart() {
  try {
    noArgs(arguments); need(mode === "prepared" && !gateWaitAttempted); gateWaitAttempted = true;
    assertOwnedControlLifetime();
    if (!gateOpened) await new NativePromise((resolveGate, rejectGate) => { gateResolve = resolveGate; gateReject = rejectGate; });
    need(mode === "prepared" && gateOpened); assertOwnedControlLifetime();
  } catch { revokeOwnedChild(); fail(); }
}

// Every public guarded operation can consult this latch without re-reading the
// runtime's source tree, process inventory or owner files. It grants no targets.
export function assertOwnedAuthLifetime() {
  noArgs(arguments); if (mode === null) return null;
  try {
    need(mode === "child" && gateOpened); assertOwnedControlLifetime(); need(mode === "child" && gateOpened); return true;
  } catch { revokeOwnedChild(); fail(); }
}

export function authorizeOwnedAuthChild() {
  noArgs(arguments);
  try {
    need(mode === "prepared" && gateOpened && pendingFrame);
    assertOwnedControlLifetime();
    runtimeId = pendingFrame.owned.runtimeRunId;
    const current = core(runtimeId), suiteState = suite(current);
    need(suiteState.digest === pendingFrame.owned.bindingSha256);
    const observed = observedChild(current, suiteState);
    // FD8 also binds the exact auth/dispatch source files later consumed by the
    // existing execution guard; no caller-selected source path is read here.
    for (const source of current.projection.authSources) {
      const entry = unique(pendingFrame.baseline.entries, "path", source.path);
      const info = native.lstat(join(ROOT, source.path)); privateMetadata(info, false);
      need(entry.sha256 === source.sha256 && entry.device === string(info.dev) && entry.inode === string(info.ino)
        && entry.mode === (info.mode & 0o777) && entry.size === info.size);
    }
    coreBinding = current.digest; suiteBinding = suiteState.digest; childBinding = observed;
    baseline = pendingFrame.baseline; pendingFrame = null; approvedTargets = current.targets; mode = "child";
    return current.targets;
  } catch { revokeOwnedChild(); fail(); }
}

export function ownedAuthTargets() {
  noArgs(arguments); if (mode === null) return null;
  try { return recheck(false); } catch { revokeOwnedChild(); fail(); }
}

export function assertOwnedAuthBinding() {
  noArgs(arguments); if (mode === null) return null;
  try { return recheck(true); } catch { revokeOwnedChild(); fail(); }
}

export function takeExecutionBaselineForGuard() {
  noArgs(arguments); if (mode === null) return null;
  try {
    need(mode === "child" && !baselineTaken && baseline); recheck(true);
    baselineTaken = true; const result = baseline; baseline = null; return result;
  } catch { revokeOwnedChild(); fail(); }
}

// Inclusive diagnostic times, not an authorization proof or an additive stage
// breakdown: recheck includes its ps/lsof probes. A failed clock contributes no
// duration and cannot affect the original operation; this is not trusted timing.
export function readOwnedAuthTimingObservation() {
  noArgs(arguments);
  return { recheck: { ...authTiming.recheck }, ps: { ...authTiming.ps }, lsof: { ...authTiming.lsof } };
}
