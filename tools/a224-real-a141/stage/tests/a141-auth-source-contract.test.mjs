import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {originalAssertionMap} from '../scripts/a141-prepared.mjs';
import {createA141ManualProvider} from '../scripts/a141-manual-provider.mjs';
test('original assertion source map has every original assertion site and literal',async()=>{
 const original=await readFile(new URL('../../../a224-remaining-tool-precheck-offline-20261011-01/stage/scripts/a141-settlement-migration-regression.mjs',import.meta.url),'utf8');
 const positions=[...original.matchAll(/(?<![\w])assert\(/g)].map(m=>original.slice(0,m.index).split('\n').length);
 assert.deepEqual(originalAssertionMap.map(row=>row.originalLine),positions);
 for(const row of originalAssertionMap)assert.ok(original.includes(row.originalSource));
 assert.ok(originalAssertionMap.filter(row=>row.classification==='AUTH_RESTORE').length>=7);
});
test('data-only and missing READY never create a manual resource',async()=>{
 for(const plan of [{mode:'data_only'},{mode:'full_manual',authorization:{manualLogin:true,ready:false}}]){
 let starts=0;const provider=createA141ManualProvider({plan,startFrontend:async()=>{starts++;},stopFrontend:async()=>{}});
 await assert.rejects(provider.acquire({backend:{baseUrl:'http://127.0.0.1:18280'},tenantCode:'A141-MIG-123456ABCDEF',tenantId:'id',backupName:'BK-A141-MIG-123456ABCDEF-123456ABCDEF'}),/A141_NEW_MANUAL_READY_REQUIRED/);
 assert.equal(starts,0);await provider.close();
 }
});
test('projection contains no password login and preserves original financial assertion literals',async()=>{
 const source=await readFile(new URL('../scripts/a141-settlement-migration-regression.mjs',import.meta.url),'utf8');
 const code=source.slice(0,source.indexOf('export const originalAssertionMap'));
 assert.ok(!code.includes('loginApi'));assert.ok(!code.includes('admin123'));
 for(const row of originalAssertionMap.filter(r=>r.classification==='DATA'||r.classification==='AUTH_RESTORE')){
 if(row.originalLine>=234&&row.originalLine<=236)continue;
 assert.ok(code.includes(row.originalSource.replace('assert(',`originalAssert(${row.originalLine}, `)),`missing original assertion ${row.originalLine}`);
 }
 assert.ok(code.indexOf('await createDatabase(freshDatabase)')<code.indexOf('manualProvider.acquire'));
 assert.ok(code.indexOf('manualProvider.acquire')<code.indexOf('INSERT INTO ${quoteIdentifier(backupSchema)}.md_import_batch'));
});
