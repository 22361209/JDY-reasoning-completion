import * as fs from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {realIO} from '../state/probe.mjs';
import {need,parse,exact,identity,stable,redisProjection,failureCode} from '../state/core.mjs';
import {buildRetainedDataProbe,validateRetainedDbEvidence,projectRetainedDbFailure,EXPECTED_SEED_COUNTS,RETAINED_CREDENTIAL_ROWS_KEY} from '../state/retained-db-contract.mjs';
import {verifySeedCredentials,projectSeedCredentialFailure} from '../state/seed-credential-verifier.mjs';

export const ID='b49bf012ec894ba58873eca7b040563b';
export const META_COUNTS=['contractVersion','foreignClients','preparedTransactions','publicSchemaCount','unexpectedSchemas','temporaryObjects','plpgsqlExtensionCount','extensionCount','unexpectedExtensions','cryptoExtensionCount','tableCount','missingTables','unexpectedTables','unsafeTables','sequenceCount','unexpectedSequences','functionCount','unexpectedFunctions','securityObjectMismatchCount','unexpectedTypes','otherObjects','applicationObjectCount'];
export const META_BOOLS=['databaseMatches','roleMatches','readOnly','flywayPresent'];
export const DATA_EXPECTED={contractVersion:1,flywayCount:129,flywayMismatchCount:0,flywayInvalidCount:0,seedUsers:3,accountSets:1,seedCredentialMismatchCount:0,seedCredentialFormatValidCount:3,seedCredentialVerifiedCount:3,fixtureUsers:0,activeSessionUsers:0,businessRows:0,businessTableCount:83,salesOrders:0,salesOrderLines:0,sessionScopes:0,documentLocks:0,accountBackups:0,sequenceMismatchCount:0};
export const SEED_TABLES=Object.keys(EXPECTED_SEED_COUNTS);
const EXTRA_CODES=['METADATA_SHAPE','METADATA_COUNT','METADATA_BOOLEAN','METADATA_CONTRACT','READ_ONLY_IDENTITY','PUBLIC_SCHEMA','PLPGSQL_EXTENSION','NOT_BOOTSTRAP_ONLY','PARTIAL_SCHEMA','EVIDENCE_SHAPE','EMPTY_WITH_DATA','DATA_SHAPE','CATALOG_DRIFT','DATA_COUNT','DATA_COUNTS','SEED_CREDENTIAL_COUNTS','SEED_SHAPE','SEED_MISMATCH','DATA_FINGERPRINT'];
export const CONTRACT_CODES=[...new Set([...EXTRA_CODES,...META_COUNTS.map(k=>k.toUpperCase()),...Object.keys(DATA_EXPECTED).map(k=>k.toUpperCase())])].map(code=>'RETAINED_DB_'+code);
export const SEED_CODES=['RETAINED_SEED_CAPABILITY','RETAINED_SEED_CREDENTIAL_DRIFT','RETAINED_SEED_FORMAT','RETAINED_SEED_IDENTITY','RETAINED_SEED_PASSWORD_MISMATCH','RETAINED_SEED_ROWS_SHAPE','RETAINED_SEED_ROW_SHAPE','RETAINED_SEED_SOURCE_FORMAT','RETAINED_SEED_SOURCE_IDENTITY','RETAINED_SEED_SOURCE_PIN','RETAINED_SEED_VERIFICATION_UNKNOWN'];
const IO_CODES=['STATE_UNKNOWN','STATE_SHAPE_REFUSED','STATE_DEADLINE','DATABASE_IDENTITY_REJECTED','DATABASE_BUDGET_REJECTED','BRIDGE_UNKNOWN','REDIS_REFUSED','CLOSE_UNKNOWN'];
const own=(x,key)=>{const d=x&&typeof x==='object'?Object.getOwnPropertyDescriptor(x,key):null;return d&&Object.hasOwn(d,'value')?d.value:undefined;};
const count=x=>Number.isSafeInteger(x)&&x>=0&&x<=Number.MAX_SAFE_INTEGER;
const projectCounts=(value,keys)=>Object.fromEntries(keys.map(k=>[k,count(own(value,k))?own(value,k):null]));
function metadataProjection(value){return {counts:projectCounts(value,META_COUNTS),booleans:Object.fromEntries(META_BOOLS.map(k=>[k,typeof own(value,k)==='boolean'?own(value,k):null])),unknownKeyCount:value&&typeof value==='object'?Object.keys(value).filter(k=>![...META_COUNTS,...META_BOOLS,'catalogFingerprint'].includes(k)).length:null};}
function contractFailure(error,out){const proof=projectRetainedDbFailure(error);if(!proof||!CONTRACT_CODES.includes(proof.code))return null;
 if(proof.metadata)out.metadata={counts:proof.metadata.counts,booleans:proof.metadata.booleans,unknownKeyCount:proof.metadata.unknownKeyCount};
 return {code:proof.code,stage:proof.stage};}

export async function diagnose(io,{verify=verifySeedCredentials}={}){
 const out={schemaVersion:1,diagnosticId:ID,status:'REFUSED',contractAccepted:false,contractRejection:null,
  metadata:null,dataCounts:null,dataMismatchKeys:[],dataUnknownKeyCount:null,seedMismatchCounts:null,seedMismatchTables:[],seedUnknownKeyCount:null,
  credentialVerificationComplete:false,credentialVerificationCode:null,verifiedSeedCredentialProofCount:0,
  databaseIdentityVerified:false,identityStable:false,metadataStable:false,connectionCount:0,transactionCount:0,
  redisRequests:0,redisCounts:null,closed:false,unknown:true,finiteReasons:[],cleanupAuthorized:false,wholeOrdinalAccepted:false};
 let bridge,first,metadata,complete=false,credentialUnknown=false,unexpectedBootstrap=false;
 const query=async kind=>{io.active();need(++out.transactionCount<=2,'DATABASE_BUDGET_REJECTED');const frame=await bridge.query(kind);io.active();exact(frame,['identity','data','transaction']);need(frame.transaction===out.transactionCount,'DATABASE_BUDGET_REJECTED');const id=identity(frame.identity);if(first)need(stable(id)===stable(first),'DATABASE_IDENTITY_REJECTED');else first=id;out.databaseIdentityVerified=true;out.identityStable=true;return frame.data;};
 try{
  io.active();out.connectionCount=1;bridge=await io.open();metadata=await query('METADATA');out.metadata=metadataProjection(metadata);
  let probe;
  try{probe=buildRetainedDataProbe(metadata);}catch(error){out.contractRejection=contractFailure(error,out);if(!out.contractRejection)throw error;}
  if(probe){
   const raw=await query('COMPLETE');out.metadataStable=stable(own(raw,'metadata'))===stable(metadata);
   const descriptors=Object.getOwnPropertyDescriptors(raw),credentialKeys=['seedCredentialMismatchCount','seedCredentialFormatValidCount','seedCredentialVerifiedCount'];
   need(Reflect.ownKeys(descriptors).every(k=>typeof k==='string'&&Object.hasOwn(descriptors[k],'value'))&&Object.hasOwn(descriptors,RETAINED_CREDENTIAL_ROWS_KEY)&&!credentialKeys.some(k=>Object.hasOwn(descriptors,k)),'STATE_SHAPE_REFUSED');
   let verified;
   try{verified=await verify(own(raw,RETAINED_CREDENTIAL_ROWS_KEY));io.active();exact(verified.counts,credentialKeys);need(verified.counts.seedCredentialMismatchCount===0&&verified.counts.seedCredentialFormatValidCount===3&&verified.counts.seedCredentialVerifiedCount===3,'STATE_SHAPE_REFUSED');out.credentialVerificationComplete=true;out.verifiedSeedCredentialProofCount=3;}
   catch(error){verified=undefined;const p=projectSeedCredentialFailure(error);out.credentialVerificationCode=p&&SEED_CODES.includes(p.code)?p.code:'RETAINED_SEED_VERIFICATION_UNKNOWN';credentialUnknown=out.credentialVerificationCode==='RETAINED_SEED_VERIFICATION_UNKNOWN';}
   // Private row/hash/fingerprint fields never enter the projection. The original
   // validator still sees its unchanged full evidence, only inside this process.
   const clean=Object.fromEntries(Object.keys(descriptors).filter(k=>k!==RETAINED_CREDENTIAL_ROWS_KEY).map(k=>[k,descriptors[k].value]));
   if(verified)Object.assign(clean,verified.counts);
   out.dataCounts=projectCounts(clean,Object.keys(DATA_EXPECTED));
   out.dataMismatchKeys=Object.keys(DATA_EXPECTED).filter(k=>out.dataCounts[k]!==DATA_EXPECTED[k]);
   out.dataUnknownKeyCount=Object.keys(clean).filter(k=>![...Object.keys(DATA_EXPECTED),'metadata','flywayFingerprint','seedMismatchCounts','seedFingerprint'].includes(k)).length;
   out.seedMismatchCounts=projectCounts(own(clean,'seedMismatchCounts'),SEED_TABLES);
   out.seedMismatchTables=SEED_TABLES.filter(k=>out.seedMismatchCounts[k]!==0);
   out.seedUnknownKeyCount=own(clean,'seedMismatchCounts')&&typeof own(clean,'seedMismatchCounts')==='object'?Object.keys(own(clean,'seedMismatchCounts')).filter(k=>!SEED_TABLES.includes(k)).length:null;
   try{validateRetainedDbEvidence({metadata,data:clean});out.contractAccepted=true;}
   catch(error){out.contractRejection=contractFailure(error,out);if(!out.contractRejection)throw error;}
   complete=true;
  }else if(!out.contractRejection){unexpectedBootstrap=true;}
  // Independent missing post-run observation. A rejected data contract does not
  // suppress the one INFO keyspace count after a proven fixed DB identity.
  if(out.databaseIdentityVerified){out.redisRequests=1;out.redisCounts=redisProjection(await io.redis());io.active();}
  out.unknown=credentialUnknown||unexpectedBootstrap;out.status=out.unknown?'REFUSED':'PROJECTED';
  if(credentialUnknown)out.finiteReasons=['SEED_CREDENTIAL_REJECTED'];else if(unexpectedBootstrap)out.finiteReasons=['DATABASE_CONTRACT_REJECTED'];
 }catch(error){const code=failureCode(error);if(code==='DATABASE_IDENTITY_REJECTED')out.identityStable=false;out.finiteReasons=[IO_CODES.includes(code)?code:'STATE_UNKNOWN'];}
 finally{
  try{out.closed=await io.close(bridge);}catch{out.closed=false;}
  if(!out.closed){out.status='REFUSED';out.unknown=true;if(!out.finiteReasons.includes('CLOSE_UNKNOWN'))out.finiteReasons.push('CLOSE_UNKNOWN');}
 }
 if(!complete&&out.contractAccepted){out.contractAccepted=false;out.unknown=true;out.status='REFUSED';}
 return out;
}

if(process.argv[1]===fileURLToPath(import.meta.url)){
 let bytes=Buffer.alloc(0);
 try{
  need(process.argv.length===2);for await(const chunk of process.stdin){need(bytes.length+chunk.length<=512);bytes=Buffer.concat([bytes,chunk]);}
  const request=parse(bytes.toString('utf8'),512);bytes.fill(0);exact(request,['password','budgetMs']);
  need(typeof request.password==='string'&&/^[A-Za-z0-9_-]{43}$/.test(request.password)&&Number.isInteger(request.budgetMs)&&request.budgetMs>=10000&&request.budgetMs<=90000);
  const binding=parse(await fs.readFile(new URL('../state/bindings.json',import.meta.url),'utf8'));
  const io=realIO(binding,request.password,request.budgetMs);request.password='';
  const result=await diagnose(io);process.stdout.write(JSON.stringify(result)+'\n');process.exitCode=result.unknown?1:0;
 }catch{bytes.fill(0);process.stdout.write(JSON.stringify({status:'REFUSED',diagnosticId:ID,code:'STATE_UNKNOWN'})+'\n');process.exitCode=1;}
}
