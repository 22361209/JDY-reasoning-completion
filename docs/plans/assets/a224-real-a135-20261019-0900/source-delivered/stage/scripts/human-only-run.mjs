import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {constants} from 'node:fs';
import {executeHumanOnly,safeHumanOnlyError} from './human-only-driver.mjs';
import {runPreparedHumanOnly} from './human-only-prepared.mjs';

// The CLI has no default plan, approval, readiness, credentials, or automatic run.
export async function runHumanOnlyCli(argv=process.argv.slice(2)) {
 assert.equal(argv.length,6,'Usage: node human-only-run.mjs --plan PATH --approval PATH --ready PATH');
 const paths={};for(let i=0;i<argv.length;i+=2){assert(['--plan','--approval','--ready'].includes(argv[i])&&!paths[argv[i]],'Explicit distinct --plan, --approval and --ready are required');assert(path.isAbsolute(argv[i+1]),'Use absolute input paths');paths[argv[i]]=argv[i+1];}
 const evidence='/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-real-a135-20261019-0900/evidence';
 assert.deepEqual(paths,{'--plan':evidence+'/A135-PLAN.json','--approval':evidence+'/A135-APPROVAL.json','--ready':evidence+'/A135-READY.json'});
 const [plan,approval,ready]=await Promise.all(['--plan','--approval','--ready'].map(async key=>JSON.parse(String(await fs.readFile(paths[key])))));
 // Gating occurs again inside executeHumanOnly before any native operation or secret generation.
 const {admitHumanOnlyPlan}=await import('./human-only-driver.mjs');admitHumanOnlyPlan(plan,approval,ready);
 const manifestBytes=await fs.readFile(plan.acceptedArtifacts.path);
 assert.equal(createHash('sha256').update(manifestBytes).digest('hex'),'f532d8fae9983fbdb8f5f5085f6aa56b86ebfcbf4b1a952e84ab5d879db4dad8','Accepted P03 artifact manifest required before module loading');
 const manifest=JSON.parse(String(manifestBytes));const packagePin=manifest.artifactPins.find(pin=>pin.path.endsWith('/playwright/package.json'));
 assert(packagePin&&plan.playwrightModule===path.join(path.dirname(packagePin.path),'index.mjs'),'Only the previously accepted local Playwright module can be loaded');
 const playwrightPin=plan.inputPins.find(pin=>pin.path===plan.playwrightModule);
 assert(playwrightPin,'The existing local Playwright module must be pinned; downloads are forbidden');
 const {verifyInputPins}=await import('./local-runtime.mjs');await verifyInputPins([playwrightPin],fs);
 const {chromium}=await import(pathToFileURL(playwrightPin.path));
 const emit=async record=>{process.stdout.write(JSON.stringify(record)+'\n');};
 const result=await executeHumanOnly({plan,approval,ready,chromium,runBody:runPreparedHumanOnly,onHumanReady:emit,onPublicRecord:emit});
 const file=await fs.open(evidence+'/A135-EXECUTION-RESULT.json',constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);
 try{await file.writeFile(JSON.stringify(result,null,2)+'\n');await file.sync();}finally{await file.close();}
 const dir=await fs.open(evidence,constants.O_RDONLY|constants.O_NOFOLLOW);try{await dir.sync();}finally{await dir.close();}
 if(result.status!=='HUMAN_ONLY_PASS')process.exitCode=1;return result;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
 runHumanOnlyCli().catch(error=>{process.stderr.write(JSON.stringify({status:'HUMAN_ONLY_ENTRY_FAILED',error:safeHumanOnlyError(error)})+'\n');process.exitCode=1;});
}
