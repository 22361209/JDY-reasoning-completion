import {A105_MODE,A105_RUN,A105_OUTPUT} from './stage/scripts/a105-mode.mjs';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createA105Control} from './stage/scripts/a105-control.mjs';
import {runA105NativePlan} from './stage/scripts/a105-initializer.mjs';

const root=path.dirname(fileURLToPath(import.meta.url));
const evidence=A105_OUTPUT+'/evidence';
const digest=b=>createHash('sha256').update(b).digest('hex');

// One fixed package entry. Import alone does not read credentials or create IO.
export async function runA105Entry(argv=process.argv.slice(2)) {
  assert(argv.length===2&&argv[0]==='--mode'&&argv[1]===A105_MODE,'A105_MODE_ARGUMENTS');
  const externalBytes=await fs.readFile(root+'/EXTERNAL-INPUTS.json');
  assert.equal(digest(externalBytes),'5838f9f8c198f79e5a5d6e16c6f51deb93ad5985d1f4ce3fcd66c12465f599d5','A105_FIXED_EXTERNAL_INPUTS');
  const external=JSON.parse(externalBytes);
  const playwrightPin=external.runtimeFiles.find(p=>p.path===external.playwrightModule);
  assert(playwrightPin,'A105_PLAYWRIGHT_MODULE_PIN_REQUIRED');
  const st=await fs.lstat(playwrightPin.path);
  assert(st.isFile()&&!st.isSymbolicLink()&&await fs.realpath(playwrightPin.path)===playwrightPin.realpath,'A105_PLAYWRIGHT_FILE_IDENTITY');
  assert.equal(digest(await fs.readFile(playwrightPin.path)),playwrightPin.sha256,'A105_PLAYWRIGHT_FILE_CHANGED');
  const after=await fs.lstat(playwrightPin.path);
  for(const key of ['dev','ino','size','mtimeMs','ctimeMs'])assert.equal(st[key],after[key],'A105_PLAYWRIGHT_FILE_RACE');
  const {chromium}=await import(pathToFileURL(playwrightPin.path));
  const controller=new AbortController();
  const control=createA105Control({signal:controller.signal,deadlineAt:Date.now()+1800000});
  const stop=()=>{control.markRetain('A105_OUTER_SIGNAL');controller.abort();};
  const signals=['SIGHUP','SIGINT','SIGTERM'];
  for(const signal of signals)process.on(signal,stop);
  const timer=setTimeout(()=>{control.markRetain('A105_ATTEMPT_DEADLINE');controller.abort();},1800000);
  try {
    const result=await runA105NativePlan({planFile:evidence+'/A105-PLAN.json',approvalFile:evidence+'/A105-APPROVAL.json',readyFile:evidence+'/A105-READY.json',finalReviewFile:evidence+'/FINAL-PREFLIGHT-REVIEW.json',control,chromium});
    assert(result&&result.runId===A105_RUN&&result.mode===A105_MODE&&result.outerClosedExitRequired===true,'A105_ENTRY_RESULT_ENVELOPE');
    if(result.status!=='A105_PASS'||result.retainData!==false||control.mustRetain())process.exitCode=1;
    return result;
  } finally {
    clearTimeout(timer);
    for(const signal of signals)process.off(signal,stop);
  }
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  runA105Entry().catch(error=>{
    const code=typeof error?.code==='string'&&/^A105_[A-Z0-9_]{1,80}$/.test(error.code)?error.code:'A105_ENTRY_FAILED';
    process.stderr.write(JSON.stringify({status:'A105_ENTRY_FAILED',code})+'\n');
    process.exitCode=1;
  });
}
