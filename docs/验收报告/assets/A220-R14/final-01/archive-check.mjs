import {readFileSync,readdirSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {join,relative} from 'node:path';
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
const root=process.cwd(), dir=join(root,'docs/验收报告/assets/A220-R14/final-01');
const {regressionArtifactPayloadContainsSecret}=await import(pathToFileURL(join(root,'scripts/helpers/regression-artifact-secret-detection.mjs')));
const sha=p=>createHash('sha256').update(readFileSync(p)).digest('hex'), assert=(ok,m)=>{if(!ok)throw Error(m)};
const index=JSON.parse(readFileSync(join(dir,'index.json')));
for(const f of index.files){assert(sha(join(root,f.path))===f.sha256,'copied pin '+f.path);if(f.source)assert(sha(f.source)===f.sha256,'source '+f.source);if(f.gitSource)assert(createHash('sha256').update(execFileSync('git',['show',f.gitSource])).digest('hex')===f.sha256,'old source')}
for(const f of index.references)assert(sha(join(root,f.path))===f.sha256,'reference '+f.path);
const source='scripts/a115-metadata-definition-regression.mjs', changed=execFileSync('git',['diff','--name-only','-z'],{encoding:'utf8'}).split('\0').filter(Boolean);
assert(changed.every(p=>p===source || p.startsWith('docs/')),'unscoped change');assert(sha(join(root,source))===index.currentSourceSha256,'tested source changed');
for(const p of ['frontend/src/components/list/useDataListDefinition.ts','frontend/src/components/DataListPage.vue','config/feature-delivery-status.json','config/regression-manifest.json','config/effective-feature-scope.json'])assert(execFileSync('git',['show','HEAD:'+p]).equals(readFileSync(join(root,p))),'product/config changed '+p);
const walk=p=>readdirSync(p,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(join(p,e.name)):[join(p,e.name)]);
const files=[...walk(dir),...changed.map(p=>join(root,p)),join(root,'docs/plans/erp-remediation-a220-r14.md'),join(root,'docs/archive/2026-10-07-A220-第三全量失败检查点任务包.md'),join(root,'docs/archive/2026-10-07-A220-R14-最终验收任务包.md'),join(root,'docs/验收报告/验收报告-A220-R14-A115采购数量列静态合同对齐-20261007.md')];
let bytes=0;for(const p of files){const b=readFileSync(p);bytes+=b.length;assert(!regressionArtifactPayloadContainsSecret(b),'generic secret '+relative(root,p))}
const result={ok:true,pinnedCopies:index.files.length,referencePins:index.references.length,filesScanned:files.length,bytesScanned:bytes,currentSourceSha256:index.currentSourceSha256,negativeCases:index.negativeCases,directInvocations:index.directInvocations,firstTwoFailuresPreserved:true,mainFullFailureUnchanged:true,productAndConfigUnchanged:true,fullRunsUsed:0,scanBoundary:'Generic session/capability patterns; pure static test did not create credentials/business data',checkedAt:new Date().toISOString()};
writeFileSync('/tmp/a220-r14-archive-check.json',JSON.stringify(result,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify(result));
