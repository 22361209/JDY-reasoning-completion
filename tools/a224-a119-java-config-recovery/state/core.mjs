import {buildRetainedDataProbe,validateRetainedDbEvidence,RETAINED_CREDENTIAL_ROWS_KEY} from './retained-db-contract.mjs';
import {verifySeedCredentials,assertSameSeedCredentials} from './seed-credential-verifier.mjs';

export const RUN='f3a5836281174bf3a3a56bf54c65ddea';
export const OWNER='1e70b110ef0647d08584a0a24a46facd';
export const IDENTITY=Object.freeze({systemIdentifier:'7698241349532549158',databaseOid:'16384',database:'a119_owned',currentUser:'isolatedrole'});
const failures=new WeakMap();
export function refuse(code){const e=new Error('STATE_REFUSED');failures.set(e,code);throw e;}
export const failureCode=e=>failures.get(e)||'STATE_UNKNOWN';
export function need(ok,code='STATE_SHAPE_REFUSED'){if(!ok)refuse(code);}
export const stable=v=>JSON.stringify(v,(_k,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.entries(x).sort(([a],[b])=>a.localeCompare(b))):x);
export function exact(x,keys){need(x!==null&&Object.getPrototypeOf(x)===Object.prototype&&stable(Reflect.ownKeys(x).sort())===stable([...keys].sort())&&keys.every(k=>Object.hasOwn(Object.getOwnPropertyDescriptor(x,k),'value')));}
// Bounded JSON parser rejects duplicate keys before JSON.parse can discard them.
export function parse(text,max=65536){
 need(typeof text==='string'&&Buffer.byteLength(text)<=max);let i=0,nodes=0;
 const ws=()=>{while(/\s/.test(text[i]||'')&&i<text.length)i++;};
 function string(){const a=i++;while(i<text.length){if(text[i]==='\\'){i+=2;continue;}if(text[i++]==='"')return JSON.parse(text.slice(a,i));}refuse('STATE_SHAPE_REFUSED');}
 function value(depth=0){need(depth<20&&++nodes<12000);ws();let c=text[i];
  if(c==='"')return string();
  if(c==='{'||c==='['){i++;const arr=c==='[',out=arr?[]:{},keys=new Set();ws();if(text[i]===(arr?']':'}')){i++;return out;}
   while(true){ws();let k;if(!arr){need(text[i]==='"');k=string();need(!keys.has(k));keys.add(k);ws();need(text[i++]===':');}const v=value(depth+1);if(arr)out.push(v);else Object.defineProperty(out,k,{value:v,enumerable:true,writable:true,configurable:true});ws();if(text[i]===(arr?']':'}')){i++;return out;}need(text[i++ ]===',');}
  }
  const m=/^(?:true|false|null|-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?)/.exec(text.slice(i));need(m);i+=m[0].length;const v=JSON.parse(m[0]);need(typeof v!=='number'||Number.isFinite(v));return v;
 }
 const out=value();ws();need(i===text.length);return out;
}
export function identity(x){exact(x,[...Object.keys(IDENTITY),'serverVersion','readOnly']);for(const k of Object.keys(IDENTITY))need(x[k]===IDENTITY[k],'DATABASE_IDENTITY_REJECTED');need(typeof x.serverVersion==='string'&&/^16[0-9]{4}$/.test(x.serverVersion)&&x.readOnly===true,'DATABASE_IDENTITY_REJECTED');return structuredClone(x);}
export function redisProjection(text){
 need(typeof text==='string'&&Buffer.byteLength(text)<=8192,'REDIS_REFUSED');const lines=text.replace(/\r\n/g,'\n').split('\n');need(lines.shift()==='# Keyspace','REDIS_REFUSED');const seen=new Set();let keys=0,expires=0;
 for(const line of lines){if(line==='')continue;const m=/^db([0-9]|1[0-5]):keys=([0-9]+),expires=([0-9]+),avg_ttl=([0-9]+)$/.exec(line);need(m&&!seen.has(m[1]),'REDIS_REFUSED');seen.add(m[1]);const n=m.slice(2).map(Number);need(n.every(Number.isSafeInteger)&&n.every(v=>v>=0)&&n[1]<=n[0],'REDIS_REFUSED');keys+=n[0];expires+=n[1];need(Number.isSafeInteger(keys)&&Number.isSafeInteger(expires),'REDIS_REFUSED');}
 return {databases:seen.size,keys,expires,empty:keys===0};
}
export async function evaluateDatabase(bridge,{active=()=>{},verify=verifySeedCredentials,compare=assertSameSeedCredentials}={}){
 let first=null,priorCap=null,last=null,count=0;
 const query=async kind=>{active();need(++count<=3,'DATABASE_BUDGET_REJECTED');const e=await bridge.query(kind);active();exact(e,['identity','data','transaction']);need(e.transaction===count,'DATABASE_BUDGET_REJECTED');const id=identity(e.identity);if(first)need(stable(id)===stable(first),'DATABASE_IDENTITY_REJECTED');else first=id;return e.data;};
 const checked=async data=>{
  need(data&&typeof data==='object');const descriptors=Object.getOwnPropertyDescriptors(data),keys=Reflect.ownKeys(descriptors);
  need(keys.every(k=>typeof k==='string'&&Object.hasOwn(descriptors[k],'value'))&&Object.hasOwn(descriptors,RETAINED_CREDENTIAL_ROWS_KEY)&&!['seedCredentialMismatchCount','seedCredentialFormatValidCount','seedCredentialVerifiedCount'].some(k=>Object.hasOwn(descriptors,k)),'SEED_CREDENTIAL_REJECTED');
  let verified;try{verified=await verify(descriptors[RETAINED_CREDENTIAL_ROWS_KEY].value);active();if(priorCap)compare(priorCap,verified.capability);priorCap=verified.capability;}catch{refuse('SEED_CREDENTIAL_REJECTED');}
  const clean=Object.fromEntries(keys.filter(k=>k!==RETAINED_CREDENTIAL_ROWS_KEY).map(k=>[k,descriptors[k].value]));Object.assign(clean,verified.counts);return clean;
 };
 try{
  const metadata=await query('METADATA');const probe=buildRetainedDataProbe(metadata);
  if(!probe){const proof=validateRetainedDbEvidence({metadata,data:null});const after=await query('METADATA');need(stable(after)===stable(metadata),'DATABASE_DRIFT');validateRetainedDbEvidence({metadata:after,data:null});last=proof;}
  else {
   const a=await checked(await query('COMPLETE'));last=validateRetainedDbEvidence({metadata,data:a});
   const b=await checked(await query('COMPLETE'));validateRetainedDbEvidence({metadata,data:b});need(stable(a)===stable(b),'DATABASE_DRIFT');
  }
 }catch(e){if(failures.has(e))throw e;refuse('DATABASE_CONTRACT_REJECTED');}
 return {classification:last.state,databaseIdentity:first,transactionCount:count,counts:{flyway:last.flywayCount,seedUsers:last.seedUsers,accountSets:last.accountSets,businessTables:last.state==='COMPLETE_SEED_ONLY'?83:0,businessRows:last.businessRows,seedCredentialVerified:last.seedCredentialVerifiedCount}};
}
