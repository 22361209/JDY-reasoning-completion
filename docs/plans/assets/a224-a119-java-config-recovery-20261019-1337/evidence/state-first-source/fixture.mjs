import {IDENTITY,need,stable} from './core.mjs';
import {EXPECTED_SEED_COUNTS} from './retained-db-contract.mjs';
export const id=()=>({...IDENTITY,serverVersion:'160014',readOnly:true});
export function metadata(full=false){
 return {contractVersion:1,foreignClients:0,preparedTransactions:0,publicSchemaCount:1,unexpectedSchemas:0,temporaryObjects:0,plpgsqlExtensionCount:1,extensionCount:2,unexpectedExtensions:0,cryptoExtensionCount:1,tableCount:full?105:0,missingTables:full?0:105,unexpectedTables:0,unsafeTables:0,sequenceCount:full?7:0,unexpectedSequences:0,functionCount:full?4:0,unexpectedFunctions:0,securityObjectMismatchCount:0,unexpectedTypes:0,otherObjects:0,applicationObjectCount:full?400:0,databaseMatches:true,roleMatches:true,readOnly:true,flywayPresent:full,catalogFingerprint:'a'.repeat(32)};
}
export function data(){
 return {contractVersion:1,metadata:metadata(true),flywayCount:129,flywayMismatchCount:0,flywayInvalidCount:0,seedUsers:3,accountSets:1,fixtureUsers:0,activeSessionUsers:0,businessRows:0,businessTableCount:83,salesOrders:0,salesOrderLines:0,sessionScopes:0,documentLocks:0,accountBackups:0,sequenceMismatchCount:0,flywayFingerprint:'b'.repeat(32),seedFingerprint:'c'.repeat(32),seedMismatchCounts:Object.fromEntries(Object.keys(EXPECTED_SEED_COUNTS).map(k=>[k,0])),credentialRows:['admin','finance','warehouse'].map((username,i)=>({id:`00000000-0000-0000-0000-00000000000${i+1}`,username,passwordHash:'synthetic-only-'+username}))};
}
export function verifier(){const caps=new WeakMap();return {
 verify:async rows=>{need(Array.isArray(rows)&&rows.length===3,'SEED_CREDENTIAL_REJECTED');const capability=Object.freeze({});caps.set(capability,stable(rows));return {capability,counts:{seedCredentialMismatchCount:0,seedCredentialFormatValidCount:3,seedCredentialVerifiedCount:3}};},
 compare:(a,b)=>need(caps.get(a)===caps.get(b),'SEED_CREDENTIAL_REJECTED')
};}
export function bridge(full=false,mutate=()=>{}){let ordinal=0;const kinds=[];return {kinds,query:async kind=>{kinds.push(kind);const e={identity:id(),data:kind==='METADATA'?metadata(full):data(),transaction:++ordinal};mutate(e,ordinal);return e;}};}
