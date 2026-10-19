import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import {createHash} from 'node:crypto';
import contract from '../contract.json' with {type:'json'};
import {project,verifySourceClosure} from '../bootstrap.mjs';
const RUN='a'.repeat(32),SECRET='SYNTHETIC_RAW_ROW_OR_CREDENTIAL_MUST_NOT_EXPORT';
const proof={verified:true,count:53};
function raw(){
 const clauses=contract.clauses.map(id=>({id,status:'CONNECTED_OBSERVED',evidence:{privateRow:SECRET}}));
 Object.assign(clauses[0].evidence,{response:{status:401,bodyFinished:true},secretScanPending:false});
 Object.assign(clauses[1].evidence,{response:{status:400,bodyFinished:true},unchanged:{passwordHash:true,version:true,failedLoginCount:true}});
 Object.assign(clauses[2].evidence,{oldSnapshotImmutable:true,logIds:[SECRET,SECRET]});
 Object.assign(clauses[3].evidence,{response:{status:200,bodyFinished:true},secretScanPending:false});
 Object.assign(clauses[4].evidence,{response:{status:403,bodyFinished:true},secretScanPending:false});
 Object.assign(clauses[5].evidence,{passwordCount:3,checkedRows:19,passwordValuesAbsent:[true,true,true],fixedMarkersAbsent:[true,true,true]});
 Object.assign(clauses[6].evidence,{fields:18,userRowCount:4});
 return {task:'A136',runId:RUN,originalWholeAccepted:false,rootAcceptanceReceiptRequired:true,body:{mode:'ACTUAL',ok:true,currentCasesPassed:true,originalTechnicalClausesComplete:true,originalScriptPass:false,fullPass:false,originalCoverageComplete:false,caseMapId:contract.caseMapId,caseMapSha256:contract.caseMapSha256,caseReceipts:contract.cases.map(c=>({...c,status:'PASSED',generation:c.phaseId==='actor-write'?1:2,evidence:{row:SECRET}})),originalClauseReceipts:clauses,pendingOriginalClauses:[],phases:[{id:'actor-write',closed:true},{id:'restart-read',closed:true}],fixtureCleanup:{ok:true,precise:true,fullRowCas:true,backupContentCas:true},authenticationClosure:{unknown:false,activeCount:0,pendingRequestIds:[],uncertainRequestIds:[],attempts:{LOGIN:10,FORM:4,LOGOUT:9,BOOTSTRAP:3,BUSINESS:80},completed:{LOGIN:10,FORM:4,LOGOUT:9,BOOTSTRAP:3,BUSINESS:80},closedPhases:['bootstrap','actor-write','restart-read'],ownChangePending:false,auditWindowStarted:true,operator:{operator:'codex',normalUiLoginSubmissions:10,normalUiLocalPasswordFormSubmissions:4,humanReadinessClaim:false,apiPasswordSubmissions:0,failed:false}},resourceCleanup:{closed:true,runId:RUN,containers:['c1','c2'],volumes:['v1','v2'],network:'n1'}}};
}
test('A136 finite projection accepts its actual9+7 shape while preserving original false statuses',()=>{
 const result=project(raw(),RUN,proof);assert.equal(result.ok,true);assert.equal(result.status,'CURRENT_NINE_PLUS_SEVEN_PASSED');assert.equal(result.originalCoverageComplete,false);assert.equal(result.originalWholeAccepted,false);assert.equal(result.rootAcceptanceReceiptRequired,true);assert.equal(result.normalLogoutCompletions,9);assert.equal(result.passwordCount,3);assert.equal(result.fixtureFullRowCas,true);assert(!JSON.stringify(result).includes(SECRET));
});
test('A136 finite projection retains on authentication scan CAS or original coverage drift',()=>{
 const changes=[r=>r.body.authenticationClosure.unknown=true,r=>r.body.authenticationClosure.ownChangePending=true,r=>r.body.authenticationClosure.completed.LOGOUT=8,r=>r.body.authenticationClosure.pendingRequestIds.push(SECRET),r=>r.body.fixtureCleanup.backupContentCas=false,r=>r.body.originalClauseReceipts[5].evidence.passwordValuesAbsent[1]=false,r=>r.body.originalClauseReceipts[3].evidence.secretScanPending=true,r=>r.body.originalCoverageComplete=true,r=>r.body.caseReceipts.pop()];
 for(const change of changes){const r=raw();change(r);const result=project(r,RUN,proof);assert.equal(result.ok,false);assert.equal(result.unknown,true);assert(!JSON.stringify(result).includes(SECRET));}
 assert.equal(project(raw(),RUN).ok,false);
});
test('A136 malformed legacy result is fixed finite failure without raw exceptions',()=>{
 const r=raw();r.body.originalClauseReceipts={message:SECRET};r.error={message:SECRET,code:SECRET};const result=project(r,RUN,proof);assert.equal(result.ok,false);assert.equal(result.error,'A136_EXECUTION_FAILED_RETAIN');assert(!JSON.stringify(result).includes(SECRET));assert.equal(project(undefined,RUN).unknown,true);
});
test('A136 public closure rejects incomplete manifest and independently closes metadata handles',async()=>{
 const closure=await fs.readFile(contract.closurePlanPin.path);const manifest=Buffer.from(JSON.stringify({files:JSON.parse(closure).frozenStagePins.slice(0,52).map(p=>({path:p.path,realpath:p.path,sha256:p.sha256}))}));let closes=0;
 const stats=b=>({dev:1,ino:2,mode:0o100600,uid:1,nlink:1,size:b.length,mtimeMs:1,ctimeMs:1,isFile:()=>true,isSymbolicLink:()=>false});
 const content=p=>p===contract.closurePlanPin.path?closure:manifest;
 const fsIO={lstat:async p=>stats(content(p)),realpath:async p=>p,open:async p=>({stat:async()=>stats(content(p)),readFile:async()=>content(p),close:async()=>{closes++;}})};
 await assert.rejects(()=>verifySourceClosure({assemblyManifestSha256:createHash('sha256').update(manifest).digest('hex')},{fsIO,uid:1}),/A136_EXECUTION_FAILED_RETAIN/);assert.equal(closes,2);
});
