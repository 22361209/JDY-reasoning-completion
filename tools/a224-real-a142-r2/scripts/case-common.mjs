import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
export const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
export const same=(a,b)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
export const digest=x=>createHash('sha256').update(typeof x==='string'?x:JSON.stringify(canonical(x))).digest('hex');
export const sqlLiteral=x=>`'${String(x).replaceAll("'","''")}'`;
export function quoteIdentifier(x){assert(/^[a-z][a-z0-9_]{0,62}$/.test(x),'unsafe SQL identifier');return `"${x}"`;}
export function caseIdentity(task,runId){
 assert(['A142','A143'].includes(task)&&/^[a-f0-9]{12}$/.test(runId),'exact task/runId required');
 const id=label=>{const h=digest(`${task}:${runId}:${label}`).split('');h[12]='4';h[16]=((parseInt(h[16],16)&3)|8).toString(16);const v=h.join('').slice(0,32);return `${v.slice(0,8)}-${v.slice(8,12)}-${v.slice(12,16)}-${v.slice(16,20)}-${v.slice(20)}`;};
 return Object.freeze({task,runId,token:runId,upperToken:runId.toUpperCase(),id,database:`jdy_${task.toLowerCase()}_current_${runId}`,tenantId:id('tenantA'),tenantCode:`${task}-MIG-${runId.toUpperCase()}`,tenantSchema:`tenant_${task.toLowerCase()}_mig_${runId}`,otherTenantId:id('tenantB'),otherTenantCode:`${task}-OTHER-${runId.toUpperCase()}`,otherTenantSchema:`tenant_${task.toLowerCase()}_other_${runId}`});
}
// Verify every pre-restore column. Only the actual service's documented expiry
// columns may differ; COMMITTED/already EXPIRED remain byte-for-byte JSON facts.
export function assertImportDelta(before,after,expiredIds){
 assert.equal(after.length,before.length,'same complete import row count');
 const allowed=new Set(['status','committed_rows','committed_at','rows_payload','payload_cleared_at','updated_at','version']);
 for(const row of before){
  const restored=after.find(x=>x.id===row.id);assert(restored,'restored exact batch ID');
  assert.deepEqual(Object.keys(restored).sort(),Object.keys(row).sort(),'complete row column set');
  if(!expiredIds.includes(row.id)){assert(same(row,restored),'COMMITTED / already EXPIRED full row must be unchanged');continue;}
  assert.equal(restored.status,'EXPIRED');assert.equal(restored.committed_rows,0);assert.equal(restored.committed_at,null);assert(same(restored.rows_payload,[]),'expired payload is empty JSON array');assert.equal(Number(restored.version),Number(row.version)+1);
  assert(Number.isFinite(Date.parse(restored.payload_cleared_at))&&Date.parse(restored.payload_cleared_at)>=Date.parse(row.created_at),'expiry payload timestamp');
  assert.equal(restored.updated_at,restored.payload_cleared_at,'service expiry timestamps agree');
  for(const key of Object.keys(row))if(!allowed.has(key))assert(same(row[key],restored[key]),`expiry must preserve column ${key}`);
 }
}
export function manualScope(task,runId){const s=caseIdentity(task,runId);return {task,tenantCode:s.tenantCode,tenantId:s.tenantId,backupName:null,requestAllowlist:[{method:'GET',path:'/api/system/session'},{method:'POST',path:'/api/system/account-sets/current/backups'},...(task==='A143'?[{method:'POST',path:'/api/system/account-sets/current/initialize'}]:[])]};}
