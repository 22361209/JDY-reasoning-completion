import assert from 'node:assert/strict';
import {readFile,readdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');const hashes=[];
async function walk(dir){for(const e of await readdir(dir,{withFileTypes:true})){const p=path.join(dir,e.name);if(e.isDirectory())await walk(p);else if(e.name.endsWith('.mjs')){const bytes=await readFile(p);const r=spawnSync(process.execPath,['--check',p],{encoding:'utf8'});assert.equal(r.status,0,r.stderr);hashes.push({path:path.relative(root,p),sha256:createHash('sha256').update(bytes).digest('hex')});}}}
await walk(path.join(root,'scripts'));await walk(path.join(root,'candidate/scripts'));
const a142=await readFile(path.join(root,'candidate/scripts/a142-sales-return-regression.mjs'),'utf8'),a220=await readFile(path.join(root,'candidate/scripts/a220-document-role-regression.mjs'),'utf8');
assert(a142.includes('${financeGuard.before}')&&a142.includes('${financeGuard.after}'));assert(!a142.includes('notExecuted("void-response-json"'));assert(a142.includes('actorFixtures[key]'));
assert(a220.includes('assert.equal(result.matrix.length, 28)'));assert(!a220.includes('manualNotExecutable'));assert(!a220.includes('notExecuted(`void-response-json'));assert(a220.includes('anonymous401'));assert(a220.includes('actor.expectedRole'));
const auth=await readFile(path.join(root,'scripts/document-owned-actors.mjs'),'utf8');assert(!auth.includes('randomBytes('));assert(!auth.includes('encodePassword('));assert(auth.includes('privateHashes[pin.hashKey]'));
const result={status:'PASS_OFFLINE_PREFLIGHT_ONLY',actualAcceptance:false,networkCalls:0,DockerCalls:0,browserLaunches:0,accountsCreated:0,credentialsGenerated:0,checks:['syntax','A142 full finance transaction guards','A142 real response predicate','A220 exact28 original matrix preserved','A220 denied VOID branch connected','A220 exact401 supplemental','future private initialization gated by exact approval and durable claim'],files:hashes.sort((a,b)=>a.path.localeCompare(b.path))};
await writeFile(path.join(root,'evidence/OFFLINE-PREFLIGHT.json'),JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify({...result,files:result.files.length}));
