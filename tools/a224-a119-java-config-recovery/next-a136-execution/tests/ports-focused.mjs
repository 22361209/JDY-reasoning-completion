import test from 'node:test';
import assert from 'node:assert/strict';
import {defineAssemblyProposal} from '../../next-a136/integration-v3/stage/scripts/future-initializer.mjs';
test('A136 v3 changes only its literal proposal ports without running initialization',()=>{
 const input={runId:'d'.repeat(32),assemblyManifestSha256:'e'.repeat(64),externalInputsSha256:'f'.repeat(64)};
 assert.deepEqual(defineAssemblyProposal({...input,task:'A136'}).ports,{pg:54436,redis:63436,backend:18436,frontend:15436});
 assert.deepEqual(defineAssemblyProposal({...input,task:'A105'}).ports,{pg:54275,redis:63275,backend:18275,frontend:15275});
 assert.deepEqual(defineAssemblyProposal({...input,task:'A119_UI'}).ports,{pg:54276,redis:63276,backend:18276,frontend:15276});
});
