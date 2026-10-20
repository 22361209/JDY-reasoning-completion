// Only the new reason branches/projection; memory streams, no listeners/browser.
import assert from 'node:assert/strict';
import {PassThrough} from 'node:stream';
import {readFile} from 'node:fs/promises';
import {fixedProtocol,forwardDecision,classifyGuardRejection,classifyApiRejection,makeForwardHandler,countGuardRejection,countApiRejection,GUARD_REJECTION_REASONS,API_REJECTION_REASONS} from '../two-arm-candidate.mjs';
import {projectCell} from '../../next-a119-ui-minimal-execution-r3/bootstrap.mjs';
const protocol=fixedProtocol({frontendOrigin:'http://127.0.0.1:51947',apiOrigin:'http://127.0.0.1:51948',guardOrigin:'http://127.0.0.1:51949',nonce:'ab'.repeat(24)});
const counts=()=>({accepted:0,rejected:0,invalidUpstream:0,errors:0,apiAccepted:0,apiRejected:0});
const reasons=names=>Object.fromEntries(names.map(k=>[k,0]));
const total=value=>Object.values(value).reduce((a,b)=>a+b,0);
let checks=0;
const eq=(a,b)=>{assert.deepEqual(a,b);checks++;};
const valid={method:'GET',url:protocol.boundUrl,host:new URL(protocol.frontendOrigin).host,hasBody:false,hasPrivateHeaders:false};
const cases=[
 ['METHOD',{...valid,method:'POST',hasBody:true,hasPrivateHeaders:true,host:'invalid',url:'invalid'}],
 ['BODY',{...valid,hasBody:true,hasPrivateHeaders:true,host:'invalid',url:'invalid'}],
 ['PRIVATE_HEADERS',{...valid,hasPrivateHeaders:true,host:'invalid',url:'invalid'}],
 ['HOST',{...valid,host:'invalid',url:'invalid'}],
 ['ABSOLUTE_ORIGIN',{...valid,url:protocol.apiOrigin+protocol.boundPath}],
 ['PHASE_PATH_QUERY',{...valid,url:protocol.frontendOrigin+protocol.listPath}]
];
for(const [expected,input]of cases){
 eq(classifyGuardRejection(protocol,input,'OLD'),expected);eq(forwardDecision(protocol,input,'OLD'),false);
 const c=counts(),r=reasons(GUARD_REJECTION_REASONS);let upstream=0,status,end=0;
 const handler=makeForwardHandler(protocol,{phase:()=> 'OLD',counts:c,rejectionReasons:r,request:()=>{upstream++;throw Error('UNEXPECTED_MEMORY_UPSTREAM');}});
 const req=new PassThrough();Object.assign(req,{method:input.method,url:input.url,headers:{host:input.host,...(input.hasBody?{'content-length':'1'}:{}),...(input.hasPrivateHeaders?{cookie:'SYNTHETIC_NONSECRET'}:{})}});
 handler(req,{writeHead:s=>{status=s;},end:()=>{end++;}});req.destroy();
 eq([c.rejected,upstream,status,end],[1,0,403,1]);eq(total(r),c.rejected);eq(r[expected],1);
}
{
 const c=counts(),r=reasons(GUARD_REJECTION_REASONS);c.accepted=64;let status,upstream=0;
 const handler=makeForwardHandler(protocol,{phase:()=> 'OLD',counts:c,rejectionReasons:r,request:()=>{upstream++;}});
 const req=new PassThrough();Object.assign(req,{method:'GET',url:valid.url,headers:{host:valid.host}});
 handler(req,{writeHead:s=>{status=s;},end:()=>{}});req.destroy();eq([c.rejected,c.accepted,status,upstream,r.BUDGET],[1,64,403,0,1]);eq(total(r),c.rejected);
}
for(const [url,phase]of [[protocol.frontendOrigin+'/','OLD'],[protocol.frontendOrigin+protocol.sessionPath,'OLD'],[protocol.boundUrl,'OLD'],[protocol.frontendOrigin+protocol.listPath,'TARGET']]){
 const input={...valid,url};eq(classifyGuardRejection(protocol,input,phase),null);eq(forwardDecision(protocol,input,phase),true);
 const c=counts(),r=reasons(GUARD_REJECTION_REASONS);let upstream=0;const up=new PassThrough();
 const handler=makeForwardHandler(protocol,{phase:()=>phase,counts:c,rejectionReasons:r,request:()=>{upstream++;return up;}});
 const req=new PassThrough();Object.assign(req,{method:'GET',url,headers:{host:valid.host}});handler(req,new PassThrough());req.end();up.destroy();eq([c.accepted,c.rejected,upstream,total(r)],[1,0,1,0]);
}
{
 const c=counts(),r=reasons(GUARD_REJECTION_REASONS);
 for(const reason of ['CONNECT','UPGRADE','CHECK_CONTINUE'])countGuardRejection(c,r,reason);
 eq([c.rejected,total(r),r.CONNECT,r.UPGRADE,r.CHECK_CONTINUE],[3,3,1,1,1]);
 assert.throws(()=>countGuardRejection(c,r,'UNKNOWN'),/A119_MINIMAL_CONTRACT/);checks++;eq(c.rejected,3);
}
{
 const c=counts(),r=reasons(API_REJECTION_REASONS),host=new URL(protocol.apiOrigin).host;
 for(const [expected,input]of [['METHOD',{method:'POST',host:'invalid',url:'invalid'}],['HOST',{method:'GET',host:'invalid',url:'invalid'}],['PATH',{method:'GET',host,url:'/invalid'}]]){
  const reason=classifyApiRejection(protocol,input);eq(reason,expected);countApiRejection(c,r,reason);
 }
 eq([c.apiRejected,total(r)],[3,3]);eq(classifyApiRejection(protocol,{method:'GET',host,url:protocol.sessionPath}),null);
}
{
 const guard=reasons(GUARD_REJECTION_REASONS),api=reasons(API_REJECTION_REASONS);guard.CONNECT=11;
 const raw={arm:'NATIVE_NO_FETCH',deadlineMs:15000,guardRejectionReasons:{...guard,RAW_URL_MUST_NOT_EXPORT:'SYNTHETIC'},apiRejectionReasons:api,guardRejectionSumMatches:true,apiRejectionSumMatches:true};
 const projected=projectCell(raw,raw.arm);eq(projected.guardRejectionReasons,guard);eq(projected.apiRejectionReasons,api);eq([projected.guardRejectionSumMatches,projected.apiRejectionSumMatches],[true,true]);eq(JSON.stringify(projected).includes('RAW_URL_MUST_NOT_EXPORT'),false);
 delete raw.guardRejectionReasons.CONNECT;eq(projectCell(raw,raw.arm).guardRejectionReasons.CONNECT,null);
}
{
 const before=await readFile(new URL('../../next-a119-ui-minimal-r2/two-arm-candidate.mjs',import.meta.url),'utf8'),after=await readFile(new URL('../two-arm-candidate.mjs',import.meta.url),'utf8');
 const decision=text=>text.slice(text.indexOf('export function forwardDecision('),text.indexOf('\n}',text.indexOf('export function forwardDecision('))+2);
 eq(decision(after),decision(before));
 for(const phase of ['old','target'])eq(after.includes(`page.locator('#phase[data-phase="${phase}"]').waitFor({state:'attached'})`),true);
 const network="Object.entries(service.counts).every(([k,v])=>!['rejected','apiRejected','errors','invalidUpstream'].includes(k)||v===0)";
 eq(after.includes(network)&&before.includes(network),true);eq(after.includes('export const OPERATION_MS=15000;'),true);
 const launch=await readFile(new URL('../../next-a119-ui-minimal-execution-r3/launch.py',import.meta.url),'utf8');
 for(const field of ['guardRejectionReasons','apiRejectionReasons','guardRejectionSumMatches','apiRejectionSumMatches'])eq(launch.includes(field),true);
}
console.log(JSON.stringify({kind:'A119_R3_REJECTION_REASON_NEW_BRANCH_SEAM',status:'PASS',checks,mutuallyExclusive:true,reasonSumsMatchOriginalCounters:true,originalAcceptRejectPredicateRetained:true,zeroRejectionValidityGateRetained:true,unknownReasonDiscounted:false,oldTestsRun:0,browserStarts:0,serverListens:0,httpRequests:0}));
