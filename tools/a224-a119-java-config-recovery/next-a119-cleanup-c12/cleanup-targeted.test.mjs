import assert from 'node:assert/strict';
import test from 'node:test';
import {createRuntime,exactNetworkNotFound,safeNativeCleanupCode} from './local-runtime.mjs';

test('network absence accepts only the observed exact identity and closed error category',()=>{
 const id='a'.repeat(64),error={status:1,signal:null,stderr:`Error response from daemon: network ${id} not found\n`};
 assert.equal(exactNetworkNotFound('network',id,error),true);
 for(const e of [{...error,status:0},{...error,status:125},{...error,signal:'SIGTERM'},{...error,killed:true},{...error,stderr:error.stderr.replace(id,'b'.repeat(64))},{...error,stderr:error.stderr+'connection lost'}])assert.equal(exactNetworkNotFound('network',id,e),false);
 assert.equal(exactNetworkNotFound('volume',id,error),false);
 assert.equal(safeNativeCleanupCode({code:'A119_ABSENCE_UNKNOWN',message:'private text'}),'A119_ABSENCE_UNKNOWN');
 assert.equal(safeNativeCleanupCode({get code(){throw Error('do not invoke');}}),'A119_NATIVE_CLEANUP_UNKNOWN');
 assert.equal(safeNativeCleanupCode({code:'unrecognized private text'}),'A119_NATIVE_CLEANUP_UNKNOWN');
});

function fixture({failure=false,persistFails=false}={}){
 const n='n'.repeat(64),c=['a','b'].map((x,i)=>({id:x.repeat(64),name:'owned-'+i,role:i?'redis':'pg',running:true,startedAt:'original-start',networkMode:n,networks:[{name:'owned-network',id:n}]}));
 const outcome={sqlUnknown:false,sqlPending:false,httpUnknown:false,httpPending:0,clientUnknown:false,receiptUnknown:false,retainRequired:false};
 const plan={task:'A119_UI',runId:'offline-only',approvedDriver:true,admission:{approved:true,source:'A119_UI',futureApprovalId:'offline',userCount:1,approvedUserLimit:1},docker:{socket:'unix:///offline',daemonId:'offline'},containers:[18001,18002].map(port=>({image:'sha256:'+'f'.repeat(64),ports:[{host:'127.0.0.1',port}]})),volumes:[{},{}],network:{name:'owned-network'},backend:{jdk21:'/offline',jarSha256:'f'.repeat(64),sourceIsolated:true,noFormalWrites:true,port:18003},ports:{pg:18001,redis:18002,backend:18003,frontend:18004},runDir:'/private/tmp/offline',outcome};
 const saved=[],commands=[],first=Object.assign(Error('unexported diagnostic'),{code:'A119_ABSENCE_UNKNOWN'});
 const io={persist:async row=>{if(persistFails)throw Error('secondary persistence failure');saved.push(structuredClone(row));},daemonIdentity:async()=> 'offline',command:async(_exe,args)=>{commands.push(args);return {code:0,closed:true,timedOut:false,out:''};},inspect:async(kind,id)=>kind==='container'?{...c.find(x=>x.id===id),running:false}:{id},exactContainer:()=>true,matchesAllocation:()=>true,backendPhaseEvidence:async()=>({pending:false,unknown:false,current:null}),fixedPortEmpty:async()=>true,assertExactResourceAbsent:async kind=>{if(failure&&kind==='network')throw first;return true;}};
 const runtime=createRuntime(plan,io);runtime.state.containers=c;runtime.state.volumes=[{id:'v1'},{id:'v2'}];runtime.state.network={id:n};runtime.state.clientsDrained=true;
 return {runtime,saved,commands,first,outcome};
}
test('cleanup success retains all original operations and exact absence/port gates',async()=>{
 const f=fixture();const receipt=await f.runtime.cleanup();
 assert.equal(receipt.closed,true);assert.equal(f.commands.length,7);
 assert.equal(f.runtime.state.cleanupComplete,true);assert.equal(f.saved.length,1);
 assert.deepEqual(f.saved[0].cleanupLastCompletedStep,{stage:'CLEANUP_RECEIPT_READY',ordinal:null});
});
test('first cleanup error and last successful step survive failure reporting',async()=>{
 const f=fixture({failure:true});await assert.rejects(f.runtime.cleanup(),error=>error===f.first);
 assert.equal(f.runtime.state.cleanupComplete,false);assert.equal(f.runtime.state.cleanupReceipt,null);
 assert.equal(f.saved[0].cleanupFailure.code,'A119_ABSENCE_UNKNOWN');
 assert.deepEqual(f.saved[0].cleanupFailure.lastCompletedStep,{stage:'VOLUME_ABSENT',ordinal:2});
 assert.equal(f.outcome.retainRequired,true);
});
test('secondary persistence failure cannot replace the initial cleanup error',async()=>{
 const f=fixture({failure:true,persistFails:true});await assert.rejects(f.runtime.cleanup(),error=>error===f.first);
 assert.equal(f.runtime.state.cleanupFailure.code,'A119_ABSENCE_UNKNOWN');
 assert.equal(f.runtime.state.cleanupFailureReceiptFailed,true);assert.equal(f.outcome.receiptUnknown,true);
});
