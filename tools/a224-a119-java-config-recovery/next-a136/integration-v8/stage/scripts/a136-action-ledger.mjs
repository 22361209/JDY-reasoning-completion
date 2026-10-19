import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';

const limits={LOGIN:10,FORM:4,LOGOUT:9,BOOTSTRAP:3};
const roles=new Set(['OWNER','ADMIN','WAREHOUSE','FINANCE','TENANT_ADMIN','TENANT_USER']);
const phases=new Set(['bootstrap','actor-write','restart-read']);
const code='A136_ACTION_UNKNOWN';
const fixed=()=>Object.assign(new Error(code),{code});

// Host closure only. No callback, password, response body or session token is data.
export function createA136ActionLedger({runId,persist=async()=>{}}){
  assert.match(runId,/^[a-f0-9]{32}$/);assert.equal(typeof persist,'function');
  const entries=new Map(),closed=new Set(),attempts={},completed={};let sequence=0,unknown=false;
  const emit=async value=>{try{await persist({kind:'A136_ACTION_LEDGER',runId,...value});}catch{unknown=true;throw fixed();}};
  const get=ticket=>{const row=entries.get(ticket?.id);assert(row&&row.ticket===ticket,'A136_ACTION_FOREIGN');return row;};
  const api={
    async begin(meta){
      assert(!unknown,'A136_ACTION_STICKY_UNKNOWN');
      const allowed=['kind','phaseId','actorKey','method','path','expectedStatus','purpose','sessionGeneration','slotRevision'];
      const descriptors=Object.getOwnPropertyDescriptors(meta??{});
      assert(Reflect.ownKeys(descriptors).every(k=>typeof k==='string'&&allowed.includes(k)&&'value'in descriptors[k]),'A136_ACTION_METADATA');
      assert(['LOGIN','FORM','LOGOUT','BOOTSTRAP','BUSINESS'].includes(meta.kind)&&phases.has(meta.phaseId)&&roles.has(meta.actorKey));
      assert(!closed.has(meta.phaseId),'A136_ACTION_PHASE_CLOSED');
      assert(['GET','POST','PUT','PATCH','DELETE','SQL'].includes(meta.method));
      assert(typeof meta.path==='string'&&meta.path.length<=256&&!/[\r\n]/.test(meta.path));
      assert(meta.expectedStatus===null||Number.isInteger(meta.expectedStatus)&&meta.expectedStatus>=100&&meta.expectedStatus<=599);
      assert(typeof meta.purpose==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(meta.purpose));
      for(const key of ['sessionGeneration','slotRevision'])assert(meta[key]===undefined||Number.isSafeInteger(meta[key])&&meta[key]>=0);
      const count=(attempts[meta.kind]??0)+1;
      assert(limits[meta.kind]===undefined||count<=limits[meta.kind],'A136_ACTION_BUDGET');attempts[meta.kind]=count;
      const id='a136-action-'+(++sequence),nonce=createHash('sha256').update(runId+':'+id).digest('hex').slice(0,24);
      const ticket=Object.freeze({id,nonce,phaseId:meta.phaseId,kind:meta.kind,actorKey:meta.actorKey,purpose:meta.purpose});
      const row={ticket,meta:Object.freeze({...meta}),state:'PENDING'};entries.set(id,row);
      try{await emit({state:'PENDING',id,nonce,...row.meta});}catch{row.state='UNKNOWN';throw fixed();}
      return ticket;
    },
    async complete(ticket,proof){
      const row=get(ticket);assert(!unknown&&row.state==='PENDING','A136_ACTION_NOT_PENDING');
      const allowed=['status','bodyFinished','sessionVerified','terminal','actorCount','tenantSqlVerified','generationVerified','credentialSlotCommitted'];
      const descriptors=Object.getOwnPropertyDescriptors(proof??{});
      assert(Reflect.ownKeys(descriptors).every(k=>typeof k==='string'&&allowed.includes(k)&&'value'in descriptors[k]),'A136_ACTION_PROOF');
      for(const[k,d]of Object.entries(descriptors))assert(k==='terminal'?d.value==='COMMIT':k==='status'||k==='actorCount'?Number.isSafeInteger(d.value):typeof d.value==='boolean','A136_ACTION_FINITE_PROOF');
      if(row.meta.method==='SQL')assert(proof.terminal==='COMMIT'&&[2,3].includes(proof.actorCount));
      else {assert(proof.bodyFinished===true);assert(Number.isInteger(proof.status)&&proof.status>=100&&proof.status<=599);if(row.meta.expectedStatus!==null)assert.equal(proof.status,row.meta.expectedStatus);}
      if(['LOGIN','LOGOUT'].includes(row.meta.kind))assert.equal(proof.sessionVerified,true);
      if(row.meta.purpose==='owned-tenant-post')assert.equal(proof.tenantSqlVerified,true);
      if(row.meta.purpose==='own-change-200-user-log-and-no-password-leak')assert(proof.generationVerified===true&&proof.credentialSlotCommitted===true);
      try{await emit({state:'COMPLETED',id:ticket.id,phaseId:ticket.phaseId,proof:{...proof}});}catch{row.state='UNKNOWN';throw fixed();}
      row.state='COMPLETED';completed[row.meta.kind]=(completed[row.meta.kind]??0)+1;
      return Object.freeze({id:ticket.id,nonce:ticket.nonce,bodyFinished:proof.bodyFinished===true,status:proof.status??null});
    },
    async markUnknown(ticket){
      unknown=true;if(ticket){const row=get(ticket);row.state='UNKNOWN';}
      try{await emit({state:'UNKNOWN',id:ticket?.id??null,code,retainResources:true});}catch{}
    },
    async run(meta,operation){
      let ticket;try{ticket=await api.begin(meta);const proof=await operation(ticket);await api.complete(ticket,proof);return proof;}
      catch{await api.markUnknown(ticket);throw fixed();}
    },
    assertKnown(){assert(!unknown,'A136_ACTION_STICKY_UNKNOWN');},
    closePhase(phaseId){
      assert(phases.has(phaseId)&&!unknown,'A136_ACTION_PHASE_UNKNOWN');
      assert([...entries.values()].every(row=>row.meta.phaseId!==phaseId||row.state==='COMPLETED'),'A136_ACTION_PHASE_PENDING');
      closed.add(phaseId);
    },
    assertFinished(){
      assert(!unknown&&[...entries.values()].every(row=>row.state==='COMPLETED'),'A136_ACTION_FINAL_UNKNOWN');
      for(const[k,v]of Object.entries(limits))assert.equal(completed[k],v,'A136_ACTION_FINAL_BUDGET_'+k);
      assert.deepEqual([...closed].sort(),[...phases].sort());return true;
    },
    state(){return {unknown,activeCount:[...entries.values()].filter(x=>x.state==='PENDING').length,pendingRequestIds:[...entries.values()].filter(x=>x.state==='PENDING').map(x=>x.ticket.id),uncertainRequestIds:[...entries.values()].filter(x=>x.state==='UNKNOWN').map(x=>x.ticket.id),attempts:{...attempts},completed:{...completed},closedPhases:[...closed]};}
  };
  return Object.freeze(api);
}
