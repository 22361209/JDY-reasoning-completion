import {createRuntime,createNativeRuntime,concreteNativeIO,createBackendContainerPhases,verifyInputPins,privateAtomicJournal} from './local-runtime.mjs';
import * as fs from 'node:fs/promises';
import {createHash} from 'node:crypto';
import net from 'node:net';
const check=(v,c)=>{if(!v)throw Object.assign(new Error(c),{code:c});};
export function createB4Bridge(plan,{mockExec,fsIO=fs,manualBrowserOwner}={}){
 const humanOnly=plan.admission.source==='A135_AGENT_COMPANION';
 check(plan.admission.futureApprovalId&&(humanOnly?(plan.admission.userCount===3&&plan.admission.approvedUserLimit===3&&plan.admission.backendCount===1&&plan.admission.humanLoginCount===0&&plan.admission.agentLoginCount===4&&plan.admission.operator==='codex'&&plan.admission.normalUiPassword===true&&plan.admission.screenshotCount===2):(plan.admission.source==='B4'&&plan.admission.userCount===55)),'B4_EXACT_APPROVAL_REQUIRED');check(humanOnly&&plan.pg.database==='jdy_erp'&&plan.task==='A135_AGENT_COMPANION','A135_SCOPE_REQUIRED');
 const persist=privateAtomicJournal(plan.journalDirectory,fsIO);const io=concreteNativeIO(plan,persist,mockExec,fsIO);const phases=createBackendContainerPhases(plan,io);io.backendContainersClosed=async()=>{const e=await io.backendPhaseEvidence();return !e.current&&!e.pending&&!e.unknown;};io.backendPhaseEvidence=async()=>{const e=phases.evidence();if(e.current)await phases.observeBackendContainer();return e;};const runtime=createRuntime(plan,io);let unknown=false;const pending=new Set();let dummy=null;let serial=0,closePromise=null,closed=false;
 async function action(kind,fn){check(!closed&&!closePromise,'B4_CLOSED');check(!unknown,'B4_STICKY_UNKNOWN');plan.a135Control.assertActive();check(plan.a135Control.mustRetain()===false,'A135_NATIVE_RETAIN');const id=++serial;pending.add(id);await persist({runId:plan.runId,id,kind,state:'BEFORE'});try{const value=await fn();await persist({runId:plan.runId,id,kind,state:'AFTER',commitState:'COMMITTED'});pending.delete(id);return value;}catch(e){unknown=true;plan.a135Control.markRetain('A135_NATIVE_OPERATION_UNKNOWN');const verificationFailure=runtime.state.verificationFailure??phases.evidence().verificationFailure;await persist({runId:plan.runId,id,kind,state:verificationFailure?'VERIFICATION_FAILED':'UNKNOWN',verificationFailure:verificationFailure??null,code:e.code??'OPERATION_FAILED'});throw e;}}
 const cid=role=>{const c=runtime.state.containers.find(c=>c.role===role);check(c,'OWNED_CONTAINER_REQUIRED');return c.id;};
 return {
 pauseMain(){return this.beginResetIsolation();},resumeMain(){return this.endResetIsolation();},abort(){unknown=true;plan.a135Control.markRetain('A135_NATIVE_ABORT');},
 async beginResetIsolation(){return action('PAUSE_MAIN',()=>phases.pauseExactBackendContainer());},
 async endResetIsolation(){return action('RESUME_MAIN',()=>phases.resumeExactBackendContainer());},
 mainPausedSync(){const e=phases.evidence();check(e.current&&!e.pending&&!e.unknown,'MAIN_PAUSE_UNKNOWN');io.assertContainersSync([e.current]);return e.current.paused===true;},
 accessNative(){return {io,runtime,phases,cid,persist};},
 async provision(){return action('PROVISION',async()=>{await verifyInputPins(plan.inputPins,fsIO);await runtime.provision();const n=runtime.state.network;check(n&&/^[a-f0-9]{64}$/.test(n.id)&&n.Id===n.id&&n.Name===plan.network.name&&n.Labels?.['a224.owner']===plan.owner&&(!plan.network.id||plan.network.id===n.id),'B4_NETWORK_IDENTITY_REQUIRED');plan.network.id=n.id;});},
 registerFrozenStatement:io.registerFrozenStatement,
 async sql(statement){return action('SQL',async()=>{await runtime.assertCurrentIdentity();return {text:io.sqlSync(cid('pg'),statement),receipt:{runId:plan.runId,commitState:'COMMITTED'}};});},
 async redis(args){return action('REDIS',async()=>{await runtime.assertCurrentIdentity();return io.redisSync(cid('redis'),args);});},
 async privateSnapshot(statement){return action('PRIVATE_SNAPSHOT',async()=>{await runtime.assertCurrentIdentity();const text=io.sqlSync(cid('pg'),statement);const rows=JSON.parse(text);check(Array.isArray(rows)&&rows.every(r=>typeof r.raw==='string'&&r.id),'RAW_SNAPSHOT_REQUIRED');return rows;});},
 async startBackend(phase){return action('BACKEND_START',()=>phases.startBackendContainerPhase(phase));},
 async stopBackend(){return action('BACKEND_STOP',()=>phases.stopExactBackendContainer());},
 async launchIsolation(spec){check(plan.isolationSpecs?.some(s=>JSON.stringify(s)===JSON.stringify(spec)),'ISOLATION_SPEC_UNPINNED');return action('ISOLATION_LAUNCH',async()=>{await verifyInputPins(plan.inputPins,fsIO);const child=await io.launch(plan.backend.jdk21,spec.args,{cwd:spec.cwd,env:{PATH:plan.toolPath,LANG:'C.UTF-8',...spec.env}});const identity=await io.captureHost(child,{port:spec.port,phase:spec.kind});return {...identity,name:spec.name,port:spec.port,baseUrl:`http://127.0.0.1:${spec.port}`,logPath:spec.cwd+'/backend.log',child,receipt:{runId:plan.runId,kind:'A135_ISOLATION',targetDatabaseOid:plan.pg.databaseOid,redisContainerId:cid('redis'),launchSpec:spec}};});},
 async dummyListener(){check(!humanOnly,'HUMAN_ONLY_DUMMY_REFUSED');return action('DUMMY_LISTENER',()=>new Promise((resolve,reject)=>{check(!dummy,'DUMMY_EXISTS');dummy=net.createServer(socket=>socket.destroy());dummy.once('error',reject);dummy.listen({host:'127.0.0.1',port:plan.dummyPort,exclusive:true},()=>resolve({host:'127.0.0.1',port:plan.dummyPort}));}));},
 async manualLogin(actor){check(manualBrowserOwner&&plan.manualActors.includes(actor)&&plan.manualActors.length===4,'FOUR_MANUAL_LOGINS_REQUIRED');return action('MANUAL_LOGIN',()=>manualBrowserOwner.open(actor));},
 closeNative({retainData=false}={}){
   if(closePromise)return closePromise;
   // Lock the promise before any close side effect. Each independent owner is
   // drained even when another close fails; retain is re-read before deletion.
   closePromise=Promise.resolve().then(async()=>{
    const errors=[];
    let retained=retainData||unknown||pending.size>0||plan.a135Control.mustRetain();
    if(dummy)try{await new Promise((resolve,reject)=>dummy.close(e=>e?reject(e):resolve()));dummy=null;}catch(e){errors.push(e);}
    if(phases.evidence().current)try{await phases.stopExactBackendContainer();}catch(e){errors.push(e);}
    try{await runtime.drainClients();}catch(e){errors.push(e);}
    const backend=phases.evidence();
    retained ||= unknown||pending.size>0||runtime.state.unknown||runtime.state.pending.length>0||backend.pending||backend.unknown||!!backend.current||errors.length>0||plan.a135Control.signal.aborted||plan.a135Control.mustRetain();
    if(retained)plan.a135Control.markRetain('A135_NATIVE_CLOSE_RETAIN');
    if(!retained)try{await runtime.cleanup();}catch(e){errors.push(e);retained=true;plan.a135Control.markRetain('A135_NATIVE_CLOSE_RETAIN');}
    retained ||= plan.a135Control.mustRetain();
    if(errors.length)throw new AggregateError(errors,'A135_CLOSE_INCOMPLETE_RETAIN');
    closed=true;return {clientsClosed:true,retainData:retained};
   });return closePromise;
  },
 evidence(){return {unknown,pending:[...pending],realRuns:0};}
 };
}
