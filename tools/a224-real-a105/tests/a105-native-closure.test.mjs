import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
import {createA105NativeDriver} from '../stage/scripts/a105-native-driver.mjs';
import {createA105Control} from '../stage/scripts/a105-control.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
test('A105 actual VM links and evaluates exact copied leaf plus 17 static sources without invoking body or resources',async()=>{
 const packageRoot=path.resolve(import.meta.dirname,'..'),history='/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-unattended-contract-closure-20261014-01/entry/stage/project';
 const work=await fs.mkdtemp(path.join(os.tmpdir(),'a105-native-closure-fake-')),leafPins=[],seen=new Set(),synthetic=new Set(['scripts/helpers/regression-target-binding.mjs','scripts/helpers/regression-manual-continuation.mjs']);
 try{async function copy(relative){if(seen.has(relative)||synthetic.has(relative))return;seen.add(relative);const from=['scripts/a105-bill-lifecycle-regression.mjs','scripts/helpers/a105-owned-restore.mjs'].includes(relative)?packageRoot+'/stage/project/'+relative:history+'/'+relative;const bytes=await fs.readFile(from),to=work+'/'+relative;await fs.mkdir(path.dirname(to),{recursive:true,mode:0o700});await fs.writeFile(to,bytes,{flag:'wx',mode:0o600});leafPins.push({path:to,realpath:await fs.realpath(to),sha256:sha(bytes)});if(relative.endsWith('.mjs'))for(const m of bytes.toString().matchAll(/(?:from\s*|import\s*\()(["'])([^"']+)\1/g)){const spec=m[2];if(spec.startsWith('node:'))continue;assert(spec.startsWith('.'));await copy(path.posix.normalize(path.posix.join(path.posix.dirname(relative),spec)));}}
 await copy('scripts/a105-bill-lifecycle-regression.mjs');const leaf=await fs.readFile(work+'/scripts/a105-bill-lifecycle-regression.mjs','utf8'),staticReads=[...leaf.matchAll(/readFile\(path\.join\(rootDir,\s*"([^"]+)"\)/g)].map(x=>x[1]);assert.equal(staticReads.length,17);for(const p of staticReads)await copy(p);
 const controller=new AbortController(),control=createA105Control({signal:controller.signal}),plan={task:'A105',runId:'1faf049c385b40108a643647e7a562a1',leafRoot:work,leafPath:work+'/scripts/a105-bill-lifecycle-regression.mjs',leafPins,formalProject:'/Users/linzhenyue/Projects/JDY 推理补完',a105Control:control,scope:{apiOrigin:'http://127.0.0.1:18275',frontendOrigin:'http://127.0.0.1:15275'}};
 const driver=createA105NativeDriver(plan,{control,signal:controller.signal,chromium:{launch(){assert.fail('must never launch browser');}}});const result=await driver.inspectLeafClosure();assert.equal(result.linked,true);assert.equal(result.executed,false);assert.equal(driver.evidence().started,false);assert.equal(driver.evidence().bodyEntered,false);assert.equal(driver.evidence().admitted,false);assert.equal(leafPins.length,21);assert(!control.mustRetain());
 }finally{await fs.rm(work,{recursive:true,force:false});}
});
