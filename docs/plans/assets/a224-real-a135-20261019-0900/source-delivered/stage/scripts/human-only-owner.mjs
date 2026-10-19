import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {constants} from 'node:fs';

// A narrow client facade: no reset writes, SQL, Redis, host JVM or pause API.
export function createHumanOnlyOwner(plan,bridge,provider){
 assert.equal(plan.task,'A135_AGENT_COMPANION');assert.equal(plan.approvedDriver,true);
 assert.equal(plan.admission?.source,'A135_AGENT_COMPANION');assert.equal(plan.admission.approved,true);
 assert.equal(plan.admission.userCount,3);assert.equal(plan.admission.backendCount,1);
 assert.equal(plan.operator,'codex');assert.equal(plan.admission.humanLoginCount,0);assert.equal(plan.admission.agentLoginCount,4);assert(Object.isFrozen(plan.a135Control));assert.equal(plan.admission.screenshotCount,2);
 assert(plan.admission.futureApprovalId);assert.equal(plan.ports&&Object.keys(plan.ports).length,4);
 const access=bridge.accessNative();const {io,runtime,phases,cid,persist}=access;
 const controller=new AbortController();const pending=new Set();let stopped=false,closing=false,closePromise,preCloseEvidence;
 const identity=()=>{
  assert(!runtime.state.unknown&&runtime.state.pending.length===0,'HUMAN_ONLY_NATIVE_OUTCOME_UNCERTAIN');
  io.assertContainersSync(runtime.state.containers);
  const current=phases.evidence();assert(current.current&&!current.pending&&!current.unknown,'HUMAN_ONLY_MAIN_UNCERTAIN');
  io.assertContainersSync([current.current]);
 };
 const active=()=>{plan.a135Control.assertActive();identity();assert(!stopped&&!closing,'HUMAN_ONLY_CLIENT_STOPPED');};
 const track=promise=>{pending.add(promise);promise.catch(()=>plan.a135Control.markRetain('A135_OWNED_REQUEST_FAILED')).finally(()=>pending.delete(promise)).catch(()=>{});return promise;};
 const target=Object.freeze({apiOrigin:plan.apiOrigin,frontendOrigin:plan.frontendOrigin,
  postgres:Object.freeze({...plan.pg,containerId:cid('pg')}),redis:Object.freeze({...plan.redis,containerId:cid('redis')})});
 const owner={rootDir:plan.sourceRoot,runId:plan.runId,target,manual:provider.manual,actors:plan.actors,
  async verifyEvidenceRoot(){
   assert.equal(owner.rootDir,plan.sourceRoot,'HUMAN_ONLY_EVIDENCE_ROOT_CHANGED');
   const directories=plan.evidenceRootIdentity?.directories;
   assert(Array.isArray(directories)&&directories.length===2,'HUMAN_ONLY_EVIDENCE_ROOT_IDENTITY_REQUIRED');
   assert.equal(directories[1].path,plan.sourceRoot);assert.equal(directories[0].path,plan.sourceRoot.slice(0,-'/project'.length));
   for(const pin of directories){
    const stat=await io.fsIO.lstat(pin.path);
    assert(stat.isDirectory()&&!stat.isSymbolicLink()&&(stat.mode&0o777)===0o700&&stat.uid===process.getuid(),'HUMAN_ONLY_EVIDENCE_ROOT_REFUSED');
    assert.equal(await io.fsIO.realpath(pin.path),pin.path);assert.equal(pin.realpath,pin.path);
    assert.equal(stat.dev,pin.dev);assert.equal(stat.ino,pin.ino);
   }
   return true;
  },
  get aborted(){return stopped;},
  abort(reason){stopped=true;plan.a135Control.markRetain('A135_ABORTED');controller.abort(reason);provider.abort(reason);},
  markRetain(code){plan.a135Control.markRetain(code);},
  async acceptPreCloseEvidence(proof){
   try {
    assert(!preCloseEvidence&&!closing);await owner.verifyEvidenceRoot();
    const expected=plan.sourceRoot+'/verification/a135-agent-preclose-'+plan.runId+'.json';
    assert(proof.path===expected&&/^[a-f0-9]{64}$/.test(proof.sha256)&&Number.isInteger(proof.bytes)&&proof.bytes>0&&proof.bytes<=2*1024*1024);
    const h=await io.fsIO.open(expected,constants.O_RDONLY|constants.O_NOFOLLOW);let data;
    try{const before=await h.stat();assert(before.isFile()&&before.nlink===1&&before.uid===process.getuid()&&(before.mode&0o777)===0o600&&before.size===proof.bytes);const bytes=await h.readFile();const after=await h.stat();assert(['dev','ino','size','mtimeMs','ctimeMs'].every(k=>before[k]===after[k]));assert.equal(createHash('sha256').update(bytes).digest('hex'),proof.sha256);data=JSON.parse(String(bytes));}finally{await h.close();}
    assert(data.kind==='A135_PRE_CLOSE_EVIDENCE'&&data.runId===plan.runId&&typeof data.businessCandidatePassed==='boolean');
    const passed=[...new Set(data.result.assertionReceipts.filter(x=>x.status==='PASS').map(x=>x.sourceLine))].sort((a,b)=>a-b);
    const required=[213,216,222,254,259,262,263,266,284,293,294,296,298,1335,1344,1345,1383,1404,1405,1406,1422,1423];
    if(data.businessCandidatePassed){assert.deepEqual(passed,required);assert.equal(data.result.manual.confirmedLogins.length,4);assert(data.result.manual.confirmedLogins.every(x=>x.kind==='AGENT_UI_LOGIN'&&x.operator==='codex'&&x.status===200&&x.bodyFinished===true));assert.equal(data.result.browser.screenshotReceipts.length,2);assert.equal(data.result.cleanup.errors.length,0);assert.equal(data.result.cleanup.browserSession,200);assert.equal(Object.keys(data.result.cleanup.apiSessions).length,3);assert(Object.values(data.result.cleanup.apiSessions).every(x=>x===200));}else plan.a135Control.markRetain('A135_PRE_CLOSE_BUSINESS_FAILED');
    await persist({kind:'A135_PRE_CLOSE_EVIDENCE',runId:plan.runId,...proof,businessCandidatePassed:data.businessCandidatePassed});preCloseEvidence=Object.freeze({...proof});
   }catch(error){plan.a135Control.markRetain('A135_PRE_CLOSE_EVIDENCE_FAILED');throw error;}
  },
  persistFailure(record){
   plan.a135Control.markRetain('A135_FAILURE_RECEIPT');
   const phase=typeof record?.phase==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(record.phase)?record.phase:'human-only';
   const code=typeof record?.code==='string'&&/^[A-Z0-9_]{1,80}$/.test(record.code)?record.code:'HUMAN_ONLY_CLIENT_FAILED';
   return persist({kind:'HUMAN_ONLY_CLIENT_FAILURE',runId:plan.runId,phase,code});
  },
  anonymousRequest(base,pathname,options={}){
   active();assert.equal(base,plan.apiOrigin);
   const url=new URL(pathname,base);assert.equal(url.origin,base);assert.equal(url.search,'');
   assert(['/api/system/session','/api/system/account-sets','/api/system/account-sets/manage'].includes(url.pathname));
   assert.equal(pathname,url.pathname);const descriptors=Object.getOwnPropertyDescriptors(options);
   assert(Object.entries(descriptors).every(([k,d])=>['method','timeoutMs'].includes(k)&&!d.get&&!d.set),'HUMAN_ONLY_REQUEST_OPTIONS_REFUSED');
   assert.equal(options.method??'GET','GET');assert(Number.isInteger(options.timeoutMs)&&options.timeoutMs>0&&options.timeoutMs<=10000);
   const promise=(async()=>{
    active();const response=await fetch(url,{method:'GET',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(options.timeoutMs)])});
    const text=await response.text();assert(Buffer.byteLength(text)<=1024*1024,'HUMAN_ONLY_PUBLIC_OUTPUT_LIMIT');
    return Object.freeze({status:response.status,ok:response.ok,text,bodyFinished:true});
   })();return track(promise);
  },
  openUi(options){active();return track(Promise.resolve().then(()=>{active();return provider.openUi(options);}));},
  async logoutUiPreservingPage(page){
   active();const receipt=await provider.logoutUiPreservingPage(page);
   assert.equal(receipt?.status,200);assert.equal(receipt?.authenticated,false);assert.equal(receipt?.sessionStatus,200);
   assert.equal(receipt?.pagePreserved,true);assert.equal(receipt?.bodyFinished,true);assert.equal(page.isClosed(),false);
   return receipt;
  },
  closeNative({retainData=false}={}){
   if(retainData)plan.a135Control.markRetain('A135_CALLER_RETAIN');if(!preCloseEvidence)plan.a135Control.markRetain('A135_PRE_CLOSE_EVIDENCE_MISSING');if(pending.size>0)plan.a135Control.markRetain('A135_PENDING_AT_CLOSE');
   closePromise??=(async()=>{
    closing=true;controller.abort('HUMAN_ONLY_CLIENT_CLOSE');await Promise.allSettled([...pending]);
    const failures=[];try{await provider.drain();}catch(e){failures.push(e);}
    const evidence=phases.evidence();const bridgeState=bridge.evidence();
    const retained=plan.a135Control.mustRetain()||retainData||runtime.state.unknown||runtime.state.pending.length>0||evidence.pending||evidence.unknown||bridgeState.unknown||bridgeState.pending.length>0||failures.length>0;
    let receipt;try{receipt=await bridge.closeNative({retainData:retained});}catch(e){failures.push(e);}
    if(failures.length){plan.a135Control.markRetain('A135_NATIVE_CLOSE_FAILED');throw new AggregateError(failures,'HUMAN_ONLY_NATIVE_CLOSE_RETAIN');}
    if(receipt.retainData===false)assert(runtime.state.cleanupComplete&&runtime.state.cleanupReceipt?.closed,'HUMAN_ONLY_SUBSTRATE_CLOSE_UNPROVEN');
    return Object.freeze({...receipt,resourceCleanupReceipt:runtime.state.cleanupReceipt??null});
   })();return closePromise;
  }
 };
 return Object.freeze(owner);
}
