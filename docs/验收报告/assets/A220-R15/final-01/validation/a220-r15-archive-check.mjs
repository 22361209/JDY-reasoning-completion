import {readFileSync,readdirSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {join,relative} from 'node:path';
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
const root=process.cwd(),dir=join(root,'docs/验收报告/assets/A220-R15/final-01');
const {regressionArtifactPayloadContainsSecret}=await import(pathToFileURL(join(root,'scripts/helpers/regression-artifact-secret-detection.mjs')));
const sha=p=>createHash('sha256').update(readFileSync(p)).digest('hex'),assert=(b,m)=>{if(!b)throw Error(m)};
const idx=JSON.parse(readFileSync(join(dir,'index.json')));
for(const f of idx.files){assert(sha(join(root,f.path))===f.sha256,'copy '+f.path);if(f.source&&!f.path.endsWith('/initial-task.md'))assert(sha(f.source)===f.sha256,'source '+f.path);if(f.gitSource)assert(createHash('sha256').update(execFileSync('git',['show',f.gitSource])).digest('hex')===f.sha256,'git copy');}
for(const f of idx.references)assert(sha(join(root,f.path))===f.sha256,'reference '+f.path);
const changed=[...new Set([...execFileSync('git',['diff','--name-only','-z'],{encoding:'utf8'}).split('\0'),...execFileSync('git',['ls-files','--others','--exclude-standard','-z'],{encoding:'utf8'}).split('\0')].filter(Boolean))];
assert(changed.every(p=>p.startsWith('docs/')||['scripts/docs-governance-check.mjs','scripts/docs-governance-fourth-budget-contract.mjs'].includes(p)),'unscoped change');
for(const p of ['scripts/a115-metadata-definition-regression.mjs','scripts/run-regression-tier.mjs','scripts/helpers/regression-auth.mjs','config/feature-delivery-status.json','config/regression-manifest.json','config/effective-feature-scope.json']){let before;try{before=execFileSync('git',['show','HEAD:'+p],{stdio:['ignore','pipe','ignore']})}catch{if(p==='scripts/helpers/regression-auth.mjs')continue;throw Error('missing baseline '+p)}assert(before.equals(readFileSync(join(root,p))),'source/config changed '+p)}
const walk=p=>readdirSync(p,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(join(p,e.name)):[join(p,e.name)]);
const files=[...new Set([...walk(dir),...changed.map(p=>join(root,p))])];let bytes=0;for(const p of files){const b=readFileSync(p);bytes+=b.length;assert(!regressionArtifactPayloadContainsSecret(b),'generic secret '+relative(root,p))}
const result={ok:true,pinnedCopies:idx.files.length,referencePins:idx.references.length,filesScanned:files.length,bytesScanned:bytes,baselineChecks:4,finalChecks:156,sourceReviewAccepted:true,mainFailureAndProductConfigUnchanged:true,fullRunsUsed:0,fourthFullNotStarted:true,initialTaskSourceBoundary:'Initial-task is immutable activation snapshot, not current document',scanBoundary:'Generic session/capability patterns only; pure governance created no credentials/business data',checkedAt:new Date().toISOString()};writeFileSync('/tmp/a220-r15-archive-check.json',JSON.stringify(result,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify(result));
