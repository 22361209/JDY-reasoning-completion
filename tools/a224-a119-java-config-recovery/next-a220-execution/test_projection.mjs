import test from 'node:test';
import assert from 'node:assert/strict';
import {project} from './bootstrap.mjs';
const ID='a'.repeat(32),SECRET='SYNTHETIC_PRIVATE_SENTINEL';
function original(){
 const matrix=['sales','purchase','inventory','production'].flatMap(domain=>['R','RC','RA','RV','RD','EMPTY','ADMIN'].map(role=>({domain,role,ok:true,documentId:SECRET,body:SECRET})));
 return {ok:true,task:'A220',cleanup:{closed:true,formalWrites:0},privateInputsRemoved:true,
  token:SECRET,password:SECRET,rows:[SECRET],outcome:{ok:true,matrix,clientsClosed:true,unknownWrite:false,recoveryFailed:false,ownedRolesRemoved:true,cleanup:[{ok:true,privateRows:SECRET}]},
  evidence:{task:'A220',admitted:true,started:true,bodyEntered:true,closed:true,unknown:false,frontendListening:false,proxyClients:0,actorsRemaining:0,createdActors:8,
   manual:{normalUiLoginCount:26,humanLoginCount:0,apiPasswordSubmissions:0,operator:{normalUiLoginSubmissions:26,normalUiVoidSubmissions:3,failed:false}},
   native:{closed:true,runId:ID,containers:[SECRET,SECRET],volumes:[SECRET,SECRET],network:SECRET},result:{ok:true,matrix:28,cleanup:[{ok:true,rows:SECRET}]}}};
}
test('only complete original evidence projects exact8actors26logins3VOID28matrix and native closure',()=>{
 const value=project(original(),ID);assert.equal(value.status,'PASSED');assert.equal(value.ok,true);assert.equal(value.unknown,false);assert.equal(value.matrix.rows.length,28);
 assert.deepEqual(value.nativeCleanup,{closed:true,containerCount:2,volumeCount:2,networkRemoved:true});
 const text=JSON.stringify(value);assert(!text.includes(SECRET));for(const forbidden of ['password','token','documentId','body','privateRows'])assert(!text.includes('"'+forbidden+'":'));
});
test('missing native closure or unknown ledger never becomes PASS',()=>{
 for(const change of [r=>r.evidence.native.closed=false,r=>r.evidence.native.runId='b'.repeat(32),r=>r.evidence.unknown=true,r=>r.outcome.unknownWrite=true,r=>r.cleanup.closed=false,r=>r.cleanup.formalWrites=1,r=>r.privateInputsRemoved=false]){const raw=original();change(raw);const value=project(raw,ID);assert.equal(value.ok,false);assert.equal(value.unknown,true);}
});
test('duplicate incomplete or unknown matrix identities are finite and refused',()=>{
 for(const change of [r=>r.outcome.matrix.pop(),r=>r.outcome.matrix[27]=r.outcome.matrix[0],r=>r.outcome.matrix[0].domain=SECRET,r=>r.outcome.matrix.push({domain:SECRET,role:SECRET,ok:true})]){const raw=original();change(raw);const value=project(raw,ID);assert.equal(value.ok,false);assert(!JSON.stringify(value).includes(SECRET));}
});
test('actor authentication and VOID budget violations retain',()=>{
 for(const change of [r=>r.evidence.createdActors=9,r=>r.evidence.manual.normalUiLoginCount=27,r=>r.evidence.manual.operator.normalUiVoidSubmissions=4,r=>r.evidence.manual.apiPasswordSubmissions=1]){const raw=original();change(raw);assert.equal(project(raw,ID).ok,false);}
});
test('unknown errors arbitrary private fields and pre-native failures never escape',()=>{
 const raw=original();raw.ok=false;raw.error={code:SECRET,message:SECRET};let value=project(raw,ID);assert.equal(value.error,'DOCUMENT_TARGET_FAILED');assert(!JSON.stringify(value).includes(SECRET));
 value=project(null,ID);assert.equal(value.ok,false);assert.equal(value.unknown,true);assert.equal(value.started,false);
});
