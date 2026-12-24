// Private readonly verification must not reenter the public mutation boundary.
// Production FS boundary is source-extracted verbatim and installed on real fs.
import assert from 'node:assert/strict';
import { assertOwnedAuthLifetime } from "../helpers/regression-owned-auth-context.mjs";
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createRequire, syncBuiltinESMExports } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { types } from 'node:util';
import vm from 'node:vm';

const project = path.resolve(import.meta.dirname, '../..');
const require = createRequire(path.join(project, 'package.json'));
const fs = require('node:fs'), fsp = require('node:fs/promises');
const raw = Object.fromEntries(['openSync', 'closeSync', 'readFileSync', 'lstatSync', 'fstatSync', 'rmSync']
  .map(name => [name, fs[name].bind(fs)]));
const realpath = (fs.realpathSync.native || fs.realpathSync).bind(null);
const guardSource = raw.readFileSync(path.join(project, 'scripts/helpers/regression-child-process-guard.mjs'), 'utf8');
function extract(start, end) {
  const a = guardSource.indexOf(start), b = guardSource.indexOf(end, a + start.length);
  assert(a >= 0 && b > a && guardSource.indexOf(start, a + 1) < 0, 'source extraction shape drift');
  return guardSource.slice(a, b);
}
const boundary = extract('function normalizedFilesystemPath(value) {', '\nfunction prepareRegressionDockerInvocation(');
const recordSnapshot = extract('function snapshotPlainRecord(value, label, maximumKeys = 64) {', '\nfunction snapshotSpawnOptions(');
const resolver = extract('function resolveExpectedPlaywrightExecutable(fullChromium = false) {', '\nconst expectedPlaywrightExecutable =');
const failSource = extract('function fail(message, admittedCount = null) {', '\nfunction childGuardTokenDigest(');
const rejected = error => error?.code === 'REGRESSION_CHILD_PROCESS_GUARD_REJECTED';

test('A220-R7 private readonly integrity with real production FS boundary', async t => {
  const javaHome = process.env.JAVA_HOME ?? (process.platform === 'darwin' ? '/opt/homebrew/opt/openjdk@21' : '');
  assert(javaHome && path.isAbsolute(javaHome), 'absolute JAVA_HOME required');
  for (const tool of ['java', 'javac']) {
    const executable = path.join(javaHome, 'bin', tool);
    assert(fs.statSync(executable).isFile(), 'JDK executable required');
    fs.accessSync(executable, fs.constants.X_OK);
  }
  const trustedJavaHome = realpath(javaHome);
  assert(!fs.existsSync(path.join(tmpdir(), 'jdy-erp-regression-suite.lock')), 'active suite: do not run component test');
  const temp = fs.mkdtempSync(path.join(tmpdir(), 'a220-r7-readonly-test-'));
  fs.chmodSync(temp, 0o700);
  const rootDir = path.join(temp, 'repo'), protectedDir = path.join(temp, 'protected');
  fs.mkdirSync(rootDir); fs.mkdirSync(protectedDir, { mode: 0o700 });
  const protectedFile = path.join(protectedDir, 'sentinel.txt');
  fs.writeFileSync(protectedFile, 'protected\n', { mode: 0o600 });
  let protectedFD = raw.openSync(protectedFile, fs.constants.O_RDONLY);
  const protectedIdentity = fs.fstatSync(protectedFD);
  const assertForeignDescriptorUnchanged = () => {
    const current = fs.fstatSync(protectedFD);
    assert.equal(current.dev, protectedIdentity.dev);
    assert.equal(current.ino, protectedIdentity.ino);
    assert.equal(raw.readFileSync(protectedFile, 'utf8'), 'protected\n');
  };
  const activeFDs = new Map();
  t.after(() => {
    for (const descriptor of activeFDs.keys()) { try { raw.closeSync(descriptor); } catch {} }
    if (protectedFD >= 0) raw.closeSync(protectedFD);
    raw.rmSync(temp, { recursive: true, force: true }); // test-owned fixture cleanup only
  });
  const tracked = ['a.txt', 'b.txt', 'c.txt'].map(name => path.join(rootDir, name));
  for (const file of tracked) fs.writeFileSync(file, 'alpha\n', { mode: 0o600 });
  const gitEnv = { PATH: '/usr/bin:/bin', HOME: '/var/empty', GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_COUNT: '0', GIT_OPTIONAL_LOCKS: '0' };
  const git = (...args) => execFileSync('/usr/bin/git', ['-c', 'core.hooksPath=/dev/null',
    '-c', 'commit.gpgsign=false', '-c', 'user.name=A220-R7', '-c', 'user.email=a220-r7@example.invalid', ...args],
  { cwd: rootDir, env: gitEnv, stdio: ['ignore', 'pipe', 'pipe'] });
  git('init', '--quiet'); git('add', '--', 'a.txt', 'b.txt', 'c.txt'); git('commit', '--quiet', '-m', 'private component fixture');

  // Install only observation wrappers before module evaluation. Private captures
  // must still open with the original flags and close each descriptor they own.
  let attempts = [];
  fs.openSync = (...args) => {
    const fd = raw.openSync(...args);
    if (tracked.includes(args[0])) { activeFDs.set(fd, args[0]); attempts.push({ fd, path: args[0], flags: args[1] }); }
    return fd;
  };
  fs.closeSync = fd => { const result = raw.closeSync(fd); activeFDs.delete(fd); return result; };
  syncBuiltinESMExports();
  const integrity = await import(pathToFileURL(path.join(project, 'scripts/helpers/regression-execution-integrity.mjs')).href);
  const baseline = integrity.captureRegressionExecutionBaselineSync({ rootDir, strictClean: true });
  assert.equal(baseline.entries.length, 3);
  assert.equal(activeFDs.size, 0);
  let boundaryRealpathCalls = 0;
  const context = {
    assertOwnedAuthLifetime, trustedFstatSync: raw.fstatSync, trustedLstatSync: raw.lstatSync, trustedCloseSync: raw.closeSync,
    trustedWeakMapGet: Function.call.bind(WeakMap.prototype.get), trustedWeakMapSet: Function.call.bind(WeakMap.prototype.set),
    trustedMapGet: Function.call.bind(Map.prototype.get), trustedMapSet: Function.call.bind(Map.prototype.set),
    trustedObjectGetPrototypeOf: Object.getPrototypeOf.bind(Object),
    trustedObjectGetOwnPropertyDescriptor: Object.getOwnPropertyDescriptor.bind(Object),
    trustedObjectHasOwn: Object.hasOwn.bind(Object),
    trustedArrayIsArray: Array.isArray.bind(Array), trustedObjectCreate: Object.create.bind(Object),
    trustedObjectGetOwnPropertyNames: Object.getOwnPropertyNames.bind(Object),
    trustedObjectGetOwnPropertySymbols: Object.getOwnPropertySymbols.bind(Object),
    process, fsModule: fs, fsPromisesModule: fsp, syncBuiltinESMExports, require, homedir,
    readFileSync: raw.readFileSync, lstatSync: raw.lstatSync, TrustedURL: URL, TrustedError: Error,
    trustedPathResolve: path.resolve.bind(path), trustedPathJoin: path.join.bind(path),
    trustedPathDirname: path.dirname.bind(path), trustedPathBasename: path.basename.bind(path),
    trustedPathIsAbsolute: path.isAbsolute.bind(path), trustedPathSeparator: path.sep,
    trustedFileURLToPath: fileURLToPath, trustedBufferIsBuffer: Buffer.isBuffer.bind(Buffer),
    trustedBufferToString: Function.call.bind(Buffer.prototype.toString),
    trustedRealpathSync: (...args) => { boundaryRealpathCalls += 1; return realpath(...args); },
    trustedString: String, trustedStringStartsWith: Function.call.bind(String.prototype.startsWith),
    trustedNumberIsInteger: Number.isInteger.bind(Number), trustedIsProxy: types.isProxy.bind(types),
    trustedReflectApply: Reflect.apply.bind(Reflect), objectDefineProperty: Object.defineProperty.bind(Object),
    trustedJsonParse: JSON.parse.bind(JSON), trustedRegExpTest: Function.call.bind(RegExp.prototype.test),
    maximumDockerIntents: 1024, regressionProtectedSuiteLockDir: realpath(protectedDir),
    trustedNodeExecutable: realpath(process.execPath), trustedJavaHome
  };
  new vm.Script(`${failSource}\n${recordSnapshot}\n${resolver}\nconst expectedPlaywrightExecutable = resolveExpectedPlaywrightExecutable();\n${boundary}\ninstallSuiteLockFilesystemBoundary();`)
    .runInNewContext(context, { timeout: 10000 });
  const fsNamed = await import('node:fs');
  assert.equal(fsNamed.openSync, fs.openSync); assert.equal(fsNamed.closeSync, fs.closeSync);
  assert.equal(fs.openSync.name, 'guardedFilesystemMutation');
  assert.equal(fs.closeSync.name, 'guardedFilesystemDescriptorMutation');
  t.diagnostic(`production guard source sha256=${createHash('sha256').update(guardSource).digest('hex')}`);
  const verify = () => integrity.assertRegressionExecutionBaselineSync({ rootDir, baseline });
  const stable = () => {
    assert.equal(verify(), baseline.rootDigest);
    assert.equal(activeFDs.size, 0);
    assertForeignDescriptorUnchanged();
  };

  await t.test('full before/after checks read every file readonly without reentering mutation boundary', () => {
    attempts = []; boundaryRealpathCalls = 0;
    stable(); stable();
    assert.equal(attempts.length, baseline.entries.length * 2, 'every tracked file must be read on both checks');
    assert(attempts.every(item => item.flags === (fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW)), 'readonly no-follow opens only');
    assert.equal(boundaryRealpathCalls, 0, 'private tracked reads must not invoke mutation-boundary realpath per file');
  });
  await t.test('same-inode equal-length content drift rejects and closes its opened descriptor', () => {
    stable(); fs.writeFileSync(tracked[0], 'omega\n'); attempts = [];
    try {
      assert.throws(verify, /tracked execution file drifted/);
      assert(attempts.length > 0, 'failure must occur after an actual tracked open');
      assert.equal(activeFDs.size, 0, 'failed SHA assertion leaked its readonly descriptor');
    } finally { fs.writeFileSync(tracked[0], 'alpha\n'); }
    stable();
  });
  for (const kind of ['symlink', 'hardlink', 'inode-replacement']) await t.test(`${kind} replacement rejects`, () => {
    stable(); const held = path.join(temp, `held-${kind}`); fs.renameSync(tracked[0], held);
    try {
      if (kind === 'symlink') fs.symlinkSync(held, tracked[0]);
      else if (kind === 'hardlink') fs.linkSync(held, tracked[0]);
      else fs.writeFileSync(tracked[0], 'alpha\n', { mode: 0o600 });
      assert.throws(verify, kind === 'inode-replacement' ? /tracked execution file drifted/ : /not one owned regular inode/);
      assert.equal(activeFDs.size, 0, 'rejected replacement leaked a descriptor');
    } finally { fs.unlinkSync(tracked[0]); fs.renameSync(held, tracked[0]); }
    stable();
  });
  await t.test('public mutation wrappers and protected write-open remain guarded', () => {
    assert.equal(fsNamed.openSync, fs.openSync);
    assert.equal(fsNamed.closeSync, fs.closeSync);
    assert.equal(fs.closeSync.name, 'guardedFilesystemDescriptorMutation');
    assert.equal(Object.getOwnPropertyDescriptor(fs, 'openSync').configurable, false);
    assert.equal(Object.getOwnPropertyDescriptor(fs, 'closeSync').configurable, false);
    let unexpectedFD = -1;
    try { assert.throws(() => { unexpectedFD = fs.openSync(protectedFile, 'w'); }, rejected); }
    finally { if (unexpectedFD >= 0) raw.closeSync(unexpectedFD); }
    assertForeignDescriptorUnchanged();
    // R9 restores the original strict negative; historical R7 evidence is unchanged.
    assert.throws(() => fs.closeSync(protectedFD), rejected);
    assertForeignDescriptorUnchanged();
  });
  await t.test('persist and capability write paths still cross the protected filesystem boundary', () => {
    const before = fs.readdirSync(protectedDir).sort();
    assert.throws(() => integrity.persistRegressionExecutionBaselineSync({ lockDir: protectedDir,
      baseline, rootDir, runId: 'a'.repeat(32) }), rejected);
    assert.throws(() => integrity.createRegressionExecutionBaselineCapability({ secretDir: protectedDir, baseline, rootDir }), rejected);
    assert.deepEqual(fs.readdirSync(protectedDir).sort(), before);
    stable();
  });
  await t.test('public exports do not expose raw filesystem capabilities', () => {
    assert.deepEqual(Object.keys(integrity).sort(), ['assertRegressionExecutionBaselineSync',
      'assertRegressionExecutionSourcesTrackedSync', 'captureRegressionExecutionBaselineSync',
      'consumeRegressionExecutionBaselineCapabilitySync', 'createRegressionExecutionBaselineCapability',
      'consumeRegressionOwnedExecutionBaselineCapabilitySync', 'createRegressionOwnedExecutionBaselineCapability',
      'inspectRegressionOwnedExecutionCapabilitySync', 'regressionExecutionLimits',
      'persistRegressionExecutionBaselineSync', 'readPersistedRegressionExecutionBaselineSync'].sort());
    stable();
  });
});
