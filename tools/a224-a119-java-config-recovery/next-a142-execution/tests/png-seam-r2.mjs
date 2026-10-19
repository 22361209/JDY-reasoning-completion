// Only the affected public PNG-header seam; never re-executes the first four cases.
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import contract from '../contract.json' with {type:'json'};
import {verifyPublicArtifacts} from '../bootstrap.mjs';
const run='3'.repeat(32),root='/private/tmp/a142-'+run+'/project',base=fileURLToPath(new URL('../../next-a142/finance-v3/',import.meta.url));
const sources=await Promise.all(contract.sourceModules.map(p=>fs.readFile(base+'candidate/'+p.relative)));
const proposal={inputs:{inputPins:contract.sourceModules.map(p=>({path:base+'candidate/'+p.relative,sha256:p.sha256}))}};
const screens=[`verification/a142-sales-return/${run}/screenshots/a142-sales-return-1366x768-${run}.png`,`verification/a142-sales-return/${run}/screenshots/a142-sales-return-list-1920x1080-${run}.png`];
function png(w,h){const b=Buffer.alloc(33);Buffer.from([137,80,78,71,13,10,26,10]).copy(b);b.writeUInt32BE(13,8);b.write('IHDR',12);b.writeUInt32BE(w,16);b.writeUInt32BE(h,20);b[24]=8;b[25]=6;return b;}
function fake(image){const map=new Map(contract.sourceModules.map((p,i)=>[root+'/'+p.relative,sources[i]]));map.set(root+'/'+screens[0],image);map.set(root+'/'+screens[1],png(1921,2500));let opened=0,closed=0;const st=f=>({dev:1,ino:1,mode:0o100600,uid:process.getuid(),nlink:1,size:map.get(f).length,mtimeMs:1,ctimeMs:1,isFile:()=>true,isSymbolicLink:()=>false});return {stats:()=>({opened,closed}),io:{async lstat(f){assert(map.has(f));return st(f);},async realpath(f){return f;},async open(f){opened++;return {async stat(){return st(f);},async readFile(){return Buffer.from(map.get(f));},async close(){closed++;}};}}};}
let checks=0;
try{
 const good=fake(png(1367,1800));const result=await verifyPublicArtifacts(run,proposal,{fsIO:good.io});assert.equal(result.length,8);assert.deepEqual(result.slice(6).map(p=>p.relative),screens);assert.deepEqual(good.stats(),{opened:8,closed:8});checks++;
 for(const mutate of [b=>b[0]=0,b=>b.writeUInt32BE(12,8),b=>b.write('IDAT',12),b=>b.writeUInt32BE(0,16),b=>b.writeUInt32BE(0,20),b=>b.writeUInt32BE(0x80000000,20)]){const bytes=png(1366,1800);mutate(bytes);const f=fake(bytes);await assert.rejects(()=>verifyPublicArtifacts(run,proposal,{fsIO:f.io}));assert.equal(f.stats().opened,f.stats().closed);checks++;}
 process.stdout.write(JSON.stringify({task:'A142',kind:'PNG_SEAM_R2_FIRST',status:'PASS',checks,fixedOriginalPaths:true,fullPageDimensionsUnconstrained:true,positiveIhdrRequired:true,oldFourCasesRerun:false,actualRuns:0,privateReads:0,nativeActions:0})+'\n');
}catch{process.stdout.write(JSON.stringify({task:'A142',kind:'PNG_SEAM_R2_FIRST',status:'FAIL',code:'A142_PNG_SEAM_SYNTHETIC_FAILED',checksCompleted:checks,oldFourCasesRerun:false,actualRuns:0,privateReads:0,nativeActions:0})+'\n');process.exitCode=1;}
