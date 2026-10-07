import {readFileSync,readdirSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {join,relative} from 'node:path';
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
const root=process.cwd(), dir=join(root,'docs/验收报告/assets/A220/full-03-checkpoint-10');
const {regressionArtifactPayloadContainsSecret}=await import(pathToFileURL(join(root,'scripts/helpers/regression-artifact-secret-detection.mjs')));
const digest=p=>createHash('sha256').update(readFileSync(p)).digest('hex');
const index=JSON.parse(readFileSync(join(dir,'index.json'))), closure=JSON.parse(readFileSync(join(dir,'full-03/closure-review.json')));
const assert=(v,m)=>{if(!v)throw Error(m)};
for(const f of index.files){assert(digest(join(root,f.path))===f.sha256,'copy hash: '+f.path);assert(digest(f.source)===f.sha256,'original hash: '+f.source)}
for(const f of index.references)assert(digest(join(root,f.path))===f.sha256,'reference: '+f.path);
assert(!closure.allPassed && closure.failedEntryBusinessClosureProven===null && closure.safeToContinue===false,'original failure changed');
assert(index.passed===100 && index.failed===1 && index.unexecuted===71 && index.fullRunsUsed===3 && !index.mainAcceptance,'counts');
const changed=execFileSync('git',['diff','--name-only'],{encoding:'utf8'}).trim().split('\n').filter(Boolean);assert(changed.every(p=>p.startsWith('docs/')),'non-doc change');
const delivery='config/feature-delivery-status.json', oldDelivery=execFileSync('git',['show','HEAD:'+delivery]);assert(oldDelivery.equals(readFileSync(join(root,delivery))),'delivery upgrade');
const walk=p=>readdirSync(p,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(join(p,e.name)):[join(p,e.name)]);
const all=[...walk(dir),...changed.map(p=>join(root,p)),join(root,'docs/验收报告/验收报告-A220-第三全量失败与A115静态合同检查点-20261007.md')];
let bytes=0;for(const p of all){const b=readFileSync(p);bytes+=b.length;assert(!regressionArtifactPayloadContainsSecret(b),'secret detected in '+relative(root,p))}
const out={ok:true,copiedPinsChecked:index.files.length,referencePinsChecked:index.references.length,archiveAndCurrentDocumentFilesScanned:all.length,bytesScanned:bytes,sourceUnchanged:true,deliveryStatusUnchanged:true,originalFullAndCloseFailurePreserved:true,scanBoundary:'Generic session/capability patterns; original parent exact-secret scan PASS retained; no private raw files copied',checkedAt:new Date().toISOString()};
writeFileSync('/tmp/a220-full03-checkpoint-archive-check.json',JSON.stringify(out,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify(out));
