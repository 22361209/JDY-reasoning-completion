import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const root = path.join(repository, 'tools/a224-document-adapters');
const tasks = { a126: 'a126-sales-daily-usability-regression.mjs', a142: 'a142-sales-return-regression.mjs', a220: 'a220-document-role-regression.mjs' };
const digest = value => createHash('sha256').update(value).digest('hex');

async function sourcePlan(task, leaf) {
  const sourceRoot = path.join(root, task, 'candidate');
  const leafPins = [];
  async function walk(directory) {
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      assert(!entry.isSymbolicLink());
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) await walk(file);
      else leafPins.push({ path: file, realpath: await fs.realpath(file), sha256: digest(await fs.readFile(file)) });
    }
  }
  await walk(path.join(sourceRoot, 'scripts'));
  return { task: task.toUpperCase(), sourceRoot, leafPath: path.join(sourceRoot, 'scripts', leaf), leafPins,
    runId: 'offline-link-only', apiOrigin: 'http://127.0.0.1:18001', frontendOrigin: 'http://127.0.0.1:18002', pg: { user: 'offline', database: 'offline' } };
}

test('all approved/native entries reject missing VM before reading approval or creating anything', () => {
  const code = `import assert from 'node:assert/strict';
    for(const task of ${JSON.stringify(Object.keys(tasks))}){
      const base=${JSON.stringify(pathToFileURL(root + '/').href)}+task+'/scripts/';
      const approved=await import(base+'run-approved-document.mjs');
      const native=await import(base+'run-document-native.mjs');
      const forbidden=new Proxy({}, {get(){throw Error('APPROVAL_OR_PLAN_READ_BEFORE_VM_CHECK');}});
      await assert.rejects(approved.runApprovedDocument({proposal:forbidden,approval:forbidden}),/DOCUMENT_VM_MODULE_FLAG_REQUIRED/);
      await assert.rejects(native.runDocumentPlan(forbidden),/DOCUMENT_VM_MODULE_FLAG_REQUIRED/);
    }
    process.stdout.write('3 approved and 3 native entries refused before effects');`;
  const result = execFileSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8', timeout: 10000, env: { ...process.env, NODE_OPTIONS: '' } });
  assert.equal(result, '3 approved and 3 native entries refused before effects');
});

for (const [task, leaf] of Object.entries(tasks)) {
  test(`${task} actual native linker resolves frozen business leaf without evaluation`, async () => {
    const plan = await sourcePlan(task, leaf);
    const { createDocumentNativeDriver } = await import(pathToFileURL(path.join(root, task, 'scripts/document-native-driver.mjs')));
    const driver = createDocumentNativeDriver(plan);
    const result = await driver.linkOnly();
    assert.equal(result.status, 'linked');
    assert(result.modules.includes(plan.leafPath));
    assert(result.modules.includes('document-auth'));
    assert.equal(driver.evidence().admitted, false);
    assert.equal(driver.evidence().started, false);
    assert.equal(driver.evidence().bodyEntered, false);
    assert.equal(driver.evidence().actualAcceptance, false);
  });
  test(`${task} changed business source digest refuses linkage`, async () => {
    const plan = await sourcePlan(task, leaf);
    plan.leafPins.find(pin => pin.path === plan.leafPath).sha256 = '0'.repeat(64);
    const { createDocumentNativeDriver } = await import(pathToFileURL(path.join(root, task, 'scripts/document-native-driver.mjs')));
    await assert.rejects(createDocumentNativeDriver(plan).linkOnly(), /INPUT_SHA_CHANGED/);
  });
  for (const failure of ['none', 'run', 'cleanup', 'both']) {
    test(`${task} real native entry preserves ${failure} outcome and performs one cleanup`, async () => {
      const source = await fs.readFile(path.join(root, task, 'scripts/run-document-native.mjs'), 'utf8');
      const events = [];
      const context = vm.createContext({ process: { argv: [] } });
      const synthetic = values => new vm.SyntheticModule(Object.keys(values), function () {
        for (const [key, value] of Object.entries(values)) this.setExport(key, value);
      }, { context });
      const forbidden = () => { throw Error('OFFLINE_EXTERNAL_EFFECT_REFUSED'); };
      const driver = {
        run: async () => { events.push('run'); if (['run', 'both'].includes(failure)) throw Error('RUN_FAILED'); return { ok: true }; },
        cleanup: async () => { events.push('cleanup'); if (['cleanup', 'both'].includes(failure)) throw Error('CLEANUP_FAILED'); return { closed: true }; },
        evidence: () => ({ modeled: true })
      };
      const m = new vm.SourceTextModule(source, { context });
      await m.link(async spec => {
        if (spec === './document-native-driver.mjs') return synthetic({ validateDocumentPlan: () => events.push('validate'), createDocumentNativeDriver: () => driver });
        if (spec === 'node:fs/promises') return synthetic({ readFile: forbidden, lstat: forbidden });
        assert(['node:assert/strict', 'node:url', 'node:vm'].includes(spec));
        return synthetic(await import(spec));
      });
      await m.evaluate();
      const result = await m.namespace.runDocumentPlan({ task: task.toUpperCase() });
      assert.deepEqual(events, ['validate', 'run', 'cleanup']);
      assert.equal(result.ok, failure === 'none');
      if (failure !== 'none') assert.equal(result.error.code, failure === 'cleanup' ? 'CLEANUP_FAILED' : 'RUN_FAILED');
      assert.equal(result.evidence.modeled, true);
    });
  }
}
