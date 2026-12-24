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
const raw = Object.fromEntries(['openSync', 'closeSync', 'readFileSync', 'lstatSync', 'fstatSync', 'writeFileSync', 'writeSync', 'rmSync']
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

test('A220-R9 protected descriptor boundary on native filesystem', async t => {
  const javaHome = process.env.JAVA_HOME ?? (process.platform === 'darwin' ? '/opt/homebrew/opt/openjdk@21' : '');
  assert(javaHome && path.isAbsolute(javaHome), 'absolute JAVA_HOME required');
  for (const tool of ['java', 'javac']) {
    const executable = path.join(javaHome, 'bin', tool);
    assert(fs.statSync(executable).isFile(), 'JDK executable required');
    fs.accessSync(executable, fs.constants.X_OK);
  }
  const trustedJavaHome = realpath(javaHome);
  assert(!fs.existsSync(path.join(tmpdir(), 'jdy-erp-regression-suite.lock')), 'active suite');
  const temp = fs.mkdtempSync(path.join(tmpdir(), 'a220-r9-fd-test-'));
  const protectedDir = path.join(temp, 'protected'); fs.mkdirSync(protectedDir);
  const ordinaryDir = path.join(temp,'ordinary-directory'); fs.mkdirSync(ordinaryDir);
  const descriptors = new Map();
  const track = fd => { const m=raw.fstatSync(fd); descriptors.set(fd,{dev:m.dev,ino:m.ino}); return fd; };
  const cases = ['closeSync', 'writeSync', 'ftruncateSync', 'fchmodSync'];
  const fixtures = cases.map(name => {
    const file = path.join(protectedDir, name); fs.writeFileSync(file, 'protected sentinel\n', {mode: 0o600});
    const fd = raw.openSync(file, 'r+'); track(fd); return {name, file, fd};
  });
  t.after(() => {
    for (const [fd, proof] of descriptors) { try { const m=raw.fstatSync(fd); if(m.dev===proof.dev && m.ino===proof.ino) raw.closeSync(fd); } catch {} }
    raw.rmSync(temp, {recursive:true,force:true});
  });
  const inheritedOrdinaryFile = path.join(temp,'inherited-ordinary');
  fs.writeFileSync(inheritedOrdinaryFile,'ordinary');
  const inheritedOrdinaryFD = track(raw.openSync(inheritedOrdinaryFile,'r+'));
  const directoryFD = track(raw.openSync(protectedDir,'r'));
  const controlFile = path.join(temp,'control'); fs.writeFileSync(controlFile,'control',{mode:0o600});
  const controlFD = track(raw.openSync(controlFile,'r+'));
  const controlMeta = raw.fstatSync(controlFD);
  const proof = {device:String(controlMeta.dev),inode:String(controlMeta.ino)};
  const hardlink = path.join(temp,'hardlink'), symlink = path.join(temp,'symlink');
  fs.linkSync(fixtures[1].file,hardlink); fs.symlinkSync(hardlink,symlink);
  const alias = path.join(temp,'fd-alias'); fs.symlinkSync(`/dev/fd/${fixtures[0].fd}`,alias);
  let faultFD = -1;
  const context = {
    descriptorProof: {secret:proof,detachedLedger:proof},
    assertOwnedAuthLifetime, trustedFstatSync: (...args) => { if(args[0]===faultFD) throw Object.assign(new Error("injected fstat failure"),{code:"EIO"}); return raw.fstatSync(...args); }, trustedLstatSync: raw.lstatSync, trustedCloseSync: raw.closeSync,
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
    trustedBufferToString: Function.call.bind(Buffer.prototype.toString), trustedRealpathSync: realpath,
    trustedString: String, trustedStringStartsWith: Function.call.bind(String.prototype.startsWith),
    trustedNumberIsInteger: Number.isInteger.bind(Number), trustedIsProxy: types.isProxy.bind(types),
    trustedReflectApply: Reflect.apply.bind(Reflect), objectDefineProperty: Object.defineProperty.bind(Object),
    trustedJsonParse: JSON.parse.bind(JSON), trustedRegExpTest: Function.call.bind(RegExp.prototype.test),
    maximumDockerIntents: 1024, regressionProtectedSuiteLockDir: realpath(protectedDir),
    trustedNodeExecutable: realpath(process.execPath), trustedJavaHome
  };
  new vm.Script(`${failSource}\n${recordSnapshot}\n${resolver}\nconst expectedPlaywrightExecutable = resolveExpectedPlaywrightExecutable();\n${boundary}\ninstallSuiteLockFilesystemBoundary(descriptorProof);`)
    .runInNewContext(context, {timeout:10000});
  t.diagnostic(`production guard source sha256=${createHash('sha256').update(guardSource).digest('hex')}`);
  for (const {name,file,fd} of fixtures) await t.test(`preopened protected native ${name} rejects`, () => {
    const args = name === 'writeSync' ? [fd, Buffer.from('X'),0,1,0]
      : name === 'ftruncateSync' ? [fd,0] : name === 'fchmodSync' ? [fd,0o644] : [fd];
    assert.throws(() => fs[name](...args), rejected);
    assert.equal(raw.readFileSync(file,'utf8'),'protected sentinel\n');
    assert.equal(raw.fstatSync(fd).mode & 0o777,0o600);
  });
  const protectedFD = fixtures[0].fd;
  const invoke = (name, fd) => {
    const sync = name.endsWith('Sync');
    const base = name.replace(/Sync$/,'');
    const args = base === 'write' ? [fd,Buffer.from('X'),0,1,0]
      : base === 'writev' ? [fd,[Buffer.from('X')],0]
      : base === 'fchmod' ? [fd,0o644]
      : base === 'fchown' ? [fd,process.getuid(),process.getgid()]
      : base === 'ftruncate' ? [fd,0]
      : base === 'futimes' ? [fd,1,1] : [fd];
    if(sync) return Promise.resolve().then(()=>fs[name](...args));
    return new Promise((resolve,reject)=>{ try {fs[name](...args,(error,value)=>error?reject(error):resolve(value));} catch(error){reject(error);} });
  };
  const methods = ['close','write','writev','fchmod','fchown','ftruncate','futimes','fsync','fdatasync'];
  for(const base of methods) for(const name of [base,`${base}Sync`]) {
    await t.test(`protected ${name} rejects before native operation`,async()=>{
      await assert.rejects(invoke(name,protectedFD),rejected);
      assert.equal(raw.readFileSync(fixtures[0].file,'utf8'),'protected sentinel\n');
      assert.equal(raw.fstatSync(protectedFD).mode&0o777,0o600);
    });
  }
  await t.test('explicit control proof protects outside pathname; unknown inherited file/directory fail closed',()=>{
    for(const fd of [controlFD,inheritedOrdinaryFD,directoryFD]) {
      assert.throws(()=>fs.closeSync(fd),rejected);
      assert.throws(()=>fs.fchmodSync(fd,0o600),rejected);
      raw.fstatSync(fd);
    }
  });
  await t.test('descriptor aliases and hardlink through symlink cannot truncate before rejection',()=>{
    for(const file of [`/dev/fd/${protectedFD}`,alias,hardlink,symlink]) {
      assert.throws(()=>fs.openSync(file,'w'),rejected);
    }
    for(const {file} of fixtures) assert.equal(raw.readFileSync(file,'utf8'),'protected sentinel\n');
  });
  await t.test('ordinary sync/callback opens support descriptor mutations and close',async()=>{
    const file=path.join(temp,'ordinary-sync'); const fd=track(fs.openSync(file,'w+'));
    fs.writeSync(fd,'abc'); fs.writevSync(fd,[Buffer.from('d')]); fs.ftruncateSync(fd,3);
    fs.fchmodSync(fd,0o600); fs.fchownSync(fd,process.getuid(),process.getgid());
    fs.futimesSync(fd,1,1); fs.fsyncSync(fd); fs.fdatasyncSync(fd); fs.closeSync(fd);
    assert.equal(raw.readFileSync(file,'utf8'),'abc');
    const cb=track(await new Promise((resolve,reject)=>fs.open(file,'r+',(e,fd)=>e?reject(e):resolve(fd))));
    for(const name of methods.filter(name=>name!=='close')) await invoke(name,cb);
    await invoke('close',cb); assert.throws(()=>raw.fstatSync(cb),{code:'EBADF'});
  });
  await t.test('unknown fstat fault rejects; invalid/closed FDs retain native errors',()=>{
    const fd=track(fs.openSync(path.join(temp,'fault'),'w+'));faultFD=fd;
    try { assert.throws(()=>fs.closeSync(fd),rejected); raw.fstatSync(fd); }
    finally {faultFD=-1;fs.closeSync(fd);}
    assert.throws(()=>fs.closeSync(fd),{code:'EBADF'});
    for(const invalid of [-1,0.5,'3',{},new Proxy({},{})]) assert.throws(()=>fs.closeSync(invalid));
  });
  await t.test('same number new inode is not stale allow or deny authority',()=>{
    const file=path.join(temp,'reuse');const ordinary=track(fs.openSync(file,'w+'));
    const first=raw.fstatSync(ordinary);raw.closeSync(ordinary);
    const protectedReplacement=track(raw.openSync(fixtures[0].file,'r+'));
    assert.equal(protectedReplacement,ordinary,'native same-number reuse required');
    assert.notEqual(raw.fstatSync(protectedReplacement).ino,first.ino);
    assert.throws(()=>fs.writeSync(protectedReplacement,'X'),rejected);
    assert.throws(()=>fs.closeSync(protectedReplacement),rejected);
    raw.closeSync(protectedReplacement);
    const normalAgain=track(fs.openSync(file,'r+'));assert.equal(normalAgain,ordinary);
    fs.writeSync(normalAgain,'allowed');fs.closeSync(normalAgain);
    assert.equal(raw.readFileSync(file,'utf8'),'allowed');
  });
  await t.test('ordinary directory FD and unlinked ordinary FD remain owned and closable',()=>{
    const dir=track(fs.openSync(ordinaryDir,'r'));fs.fsyncSync(dir);fs.closeSync(dir);
    const file=path.join(temp,'unlinked');const fd=track(fs.openSync(file,'w+'));fs.unlinkSync(file);
    fs.writeSync(fd,'unlinked owned');fs.closeSync(fd);
  });
  await t.test('stream FD options reject protected identity/accessors and support ordinary null path',async()=>{
    for(const name of ['createWriteStream','createReadStream']) {
      assert.throws(()=>fs[name](null,{fd:protectedFD}),rejected);
      assert.throws(()=>fs[name](path.join(temp,'nominal'),{get fd(){return protectedFD;}}),rejected);
    }
    const file=path.join(temp,'stream');const fd=track(fs.openSync(file,'w'));
    const stream=fs.createWriteStream(null,{fd});
    await new Promise((resolve,reject)=>{stream.once('close',resolve);stream.once('error',reject);stream.end('stream data');});
    assert.equal(raw.readFileSync(file,'utf8'),'stream data');
  });
  await t.test('ordinary FileHandle writes, syncs, directories, streams and close remain supported',async()=>{
    const file=path.join(temp,'promise'); const h=await fsp.open(file,'w+');track(h.fd);
    await h.writeFile('abc');await h.write(Buffer.from('d'),0,1,3);await h.writev([Buffer.from('e')],4);
    await h.truncate(4);await h.chmod(0o600);await h.chown(process.getuid(),process.getgid());
    await h.utimes(1,1);await h.sync();await h.datasync();await h.close();await h.close();
    assert.equal(h.fd,-1);assert.equal(raw.readFileSync(file,'utf8'),'abcd');
    const directory=await fsp.open(ordinaryDir,'r');track(directory.fd);await directory.sync();await directory.close();
    const writer=await fsp.open(path.join(temp,'handle-stream'),'w');track(writer.fd);
    const stream=fs.createWriteStream(null,{fd:writer});await new Promise((resolve,reject)=>{
      stream.once('close',resolve);stream.once('error',reject);stream.end('handle stream');
    });
  });
  await t.test('FileHandle constructor, own fd and option-getter substitution cannot reach protected FD',async()=>{
    const h=await fsp.open(path.join(temp,'handle-attacks'),'w+');track(h.fd);
    const forged=new h.constructor({fd:protectedFD});
    for(const fn of [()=>forged.write('X'),()=>forged.truncate(0),()=>forged.createWriteStream()])
      await assert.rejects(Promise.resolve().then(fn),rejected);
    assert.throws(()=>Object.defineProperty(h,'fd',{value:protectedFD}),TypeError);
    let getterRan=false;
    await assert.rejects(h.write(Buffer.from('X'),{get offset(){getterRan=true;Object.defineProperty(h,'fd',{value:protectedFD});return 0;},length:1,position:0}),TypeError);
    assert.equal(getterRan,true);
    assert.equal(raw.readFileSync(fixtures[0].file,'utf8'),'protected sentinel\n');
    await h.close();
  });
  await t.test('FileHandle symbol slot drift across native reads/async chunks rejects',async()=>{
    const h=await fsp.open(path.join(temp,'symbol-attacks'),'w+');track(h.fd);
    const nativeFD=h.fd;
    const symbol=Object.getOwnPropertySymbols(h).find(key=>h[key]===nativeFD);
    assert(symbol,'actual Node descriptor slot must be exercised');
    const descriptor=Object.getOwnPropertyDescriptor(h,symbol);
    let reads=0;
    Object.defineProperty(h,symbol,{configurable:true,get(){return ++reads===1?nativeFD:protectedFD;}});
    try {await assert.rejects(h.write('X'),rejected);assert(reads>=2);}finally{Object.defineProperty(h,symbol,descriptor);}
    async function* chunks(){yield Buffer.from('ordinary');await Promise.resolve();h[symbol]=protectedFD;yield Buffer.from('X');}
    try {await assert.rejects(h.writeFile(chunks()),rejected);}finally{Object.defineProperty(h,symbol,descriptor);}
    assert.equal(raw.readFileSync(fixtures[0].file,'utf8'),'protected sentinel\n');await h.close();
  });
  await t.test('ESM wrappers remain immutable and do not expose raw registration authority',async()=>{
    const named=await import('node:fs');assert.equal(named.closeSync,fs.closeSync);
    assert.equal(Object.getOwnPropertyDescriptor(fs,'closeSync').configurable,false);
    fs.closeSync=raw.closeSync;assert.throws(()=>named.closeSync(protectedFD),rejected);
  });

});
