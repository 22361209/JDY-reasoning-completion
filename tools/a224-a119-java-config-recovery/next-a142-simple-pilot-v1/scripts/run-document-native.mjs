import assert from 'node:assert/strict';
import {safeFailure} from './pilot-contract.mjs';
import vm from 'node:vm';
import {readFile,lstat} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {createDocumentNativeDriver,validateDocumentPlan} from './document-native-driver.mjs';
// Reject a missing VM capability before claims, secrets, browsers or resources.
export function assertDocumentRuntime(){assert.equal(typeof vm.SourceTextModule,'function','DOCUMENT_VM_MODULE_FLAG_REQUIRED');assert.equal(typeof vm.SyntheticModule,'function','DOCUMENT_VM_MODULE_FLAG_REQUIRED');}
// This is an explicit native entry. Importing it never starts the driver.
export async function runDocumentPlan(plan,{chromium,signal}={}){assertDocumentRuntime();validateDocumentPlan(plan);const driver=createDocumentNativeDriver(plan,{chromium,signal});let error,outcome=null,cleanup;const cleanupErrors=[];try{outcome=await driver.run();}catch(e){error=e;driver.captureFailure(e);}finally{try{cleanup=await driver.cleanup();}catch(e){cleanupErrors.push(safeFailure(e,'NATIVE_CLEANUP'));error??=e;}outcome??=driver.leafResult;}return {ok:!error&&outcome?.ok===true,kind:'ACTUAL_TARGETED_RESULT',task:plan.task,outcome,cleanup,evidence:driver.evidence(),cleanupErrors,...(error?{error:driver.evidence().firstFailure??cleanupErrors[0]??safeFailure(error,'NATIVE_ENTRY')}:{})};}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const [mode,publicPlan,privateInput]=process.argv.slice(2);assert.equal(mode,'--execute','Only --execute <approved plan.json> <private native input.json> is supported. Use offline-preflight.mjs for no-side-effect checks.');assert(publicPlan&&privateInput);assertDocumentRuntime();
 const p=JSON.parse(await readFile(publicPlan,'utf8'));const st=await lstat(privateInput);assert(st.isFile()&&!st.isSymbolicLink()&&(st.mode&0o077)===0&&st.uid===process.getuid());const bytes=await readFile(privateInput);const privateData=JSON.parse(bytes);bytes.fill(0);assert.deepEqual(Object.keys(privateData).sort(),['privateFenceCapability','privateInitialEnv','privateOwnerCapability','privateSeedAdminHash']);const plan={...p,...privateData};const {chromium}=await import(pathToFileURL(plan.browser.modulePath).href);const result=await runDocumentPlan(plan,{chromium});process.stdout.write(JSON.stringify(result)+'\n');if(!result.ok)process.exitCode=1;
}
