// Explicit file-only current-source freeze. Never initializes secrets or native resources.
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {defineDocumentProposal,documentSha} from './document-proposal.mjs';
import {validateFixtureIds} from './a142-finance-producer.mjs';
import {requireA142FinancePreparation} from './a142-finance-baseline-contract.mjs';
requireA142FinancePreparation();
// A relocated candidate must name its read-only evidence and product roots.
const args=process.argv.slice(2);assert(args.length===10&&args[8]==='--mode'&&['short','full'].includes(args[9])&&args[6]==='--fixture-ids-file'&&args[0]==='--evidence-root'&&args[2]==='--project-root'&&args[4]==='--output-dir','Usage: --evidence-root <archive task root> --project-root <isolated repository> --output-dir <new revision directory> --fixture-ids-file <future frozen public UUID input>');
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),workspace=path.resolve(args[1]),formal=path.resolve(args[3]),prior=workspace+'/a224-runtime-bindings-completion-20261014-01/return_roles_archive';
assert(path.isAbsolute(args[1])&&path.isAbsolute(args[3])&&root===formal+'/tools/a224-a119-java-config-recovery/next-a142-simple-pilot-v1','DOCUMENT_ISOLATED_BUILDER_ROOT_REQUIRED');
// A fresh revision is required: never replace a frozen proposal or receipt.
const output=path.resolve(args[5]);assert(path.isAbsolute(args[5])&&path.dirname(output)===root+'/evidence'&&/^admin-reuse-[A-Za-z0-9_-]+$/.test(path.basename(output)),'DOCUMENT_NEW_REVISION_OUTPUT_REQUIRED');
await fs.mkdir(output,{recursive:false,mode:0o700});
const fixtureIdsPath=path.resolve(args[7]);assert(path.isAbsolute(args[7]));const ownedFixtureIds=validateFixtureIds(JSON.parse(await fs.readFile(fixtureIdsPath,'utf8')));
const pin=async f=>{const st=await fs.lstat(f);assert(st.isFile()&&!st.isSymbolicLink());return {path:f,realpath:await fs.realpath(f),sha256:documentSha(await fs.readFile(f))};};
const acceptedPath=workspace+'/a224-b4-human-only-offline-20261012-01/evidence/P03-ACCEPTED-ARTIFACTS.json',accepted=JSON.parse(await fs.readFile(acceptedPath));assert.equal(documentSha(await fs.readFile(acceptedPath)),'f532d8fae9983fbdb8f5f5085f6aa56b86ebfcbf4b1a952e84ab5d879db4dad8');
const basisPath=workspace+'/a224-runtime-bindings-completion-20261014-01/archive153/evidence/build-applicability.json',basis=JSON.parse(await fs.readFile(basisPath));assert.equal(basis.matchingProductionSourceFiles,447);assert.equal(basis.migrationDifferences.length,0);assert.equal(basis.formalMigrationEquivalence,false);
const productionFiles=[];for(const row of basis.productionFiles){const current=await pin(path.join(formal,row.relative));assert.equal(current.sha256,row.accepted.sha256,'DOCUMENT_CURRENT_PRODUCT_DRIFT');productionFiles.push({...current,relative:row.relative,acceptedPath:row.accepted.path});}
const migrationFiles=[];for(const row of basis.sanitizedMigrations){const p=await pin(row.path);assert.equal(p.sha256,row.sha256);migrationFiles.push(p);}
const browserSource=workspace+'/a224-real-a220-20261019-1628/evidence/browser-pin-diagnostic-A135-BROWSER-PINS.json',browserBytes=await fs.readFile(browserSource);assert.equal(documentSha(browserBytes),'157e1b597d24ea24c3395f62f09d0ba4cd4c0c2b9e7455db04e4c9f9a4a910f8','A142_APPROVED_BROWSER_MANIFEST_DRIFT');const browser=JSON.parse(browserBytes);assert.equal(browser.files.length,505);await fs.writeFile(output+'/BROWSER-PINS.json',JSON.stringify(browser,null,2)+'\n');
const acceptedJar=accepted.artifactPins[0],jdk21=accepted.artifactPins.find(p=>p.path.endsWith('/bin/java')),frontendDist=path.dirname(accepted.artifactPins[1].path);assert.equal(acceptedJar.sha256,basis.jar.sha256);const sourcePins=new Map();const add=async f=>sourcePins.set(f,await pin(f));
async function ownTree(dir){for(const e of await fs.readdir(dir,{withFileTypes:true})){assert(!e.isSymbolicLink());const f=path.join(dir,e.name);if(e.isDirectory())await ownTree(f);else await add(f);}}
await add(root+'/pilot-entry.mjs');await add(root+'/full-contract.json');await add(fixtureIdsPath);await add(browserSource);await ownTree(root+'/scripts');await ownTree(root+'/candidate');await ownTree(prior+'/control');await add(prior+'/assemble.py');await add(acceptedPath);await add(basisPath);await add(output+'/BROWSER-PINS.json');
for(const p of [...accepted.artifactPins,...browser.files,...productionFiles,...migrationFiles]){const now=await pin(p.path);assert.equal(now.sha256,p.sha256);sourcePins.set(now.path,now);}
for(const p of accepted.frontendTree){const f=path.join(frontendDist,p.relative),now=await pin(f);assert.equal(now.sha256,p.sha256);sourcePins.set(f,now);}
const sourceFiles=new Set(['AGENTS.md','CLAUDE.md','docs/09-交接清单.md','docs/12-当前批次验收清单.md','config/effective-feature-scope.json','config/feature-delivery-status.json','config/regression-manifest.json','scripts/a142-sales-return-regression.mjs']);for(const f of sourceFiles)await add(path.join(formal,f));
for(const task of ['A142']){const proposalPath=output+'/'+task+'-PROPOSAL.json',inputs={proposalPath,executionMode:args[9],ownedFixtureIds,fixtureIdsInput:await pin(fixtureIdsPath),formalProject:formal,acceptedManifest:await pin(acceptedPath),buildApplicability:await pin(basisPath),acceptedJar,jdk21,frontendDist,frontendFiles:accepted.frontendTree,productionFiles,migrationFiles,controlSource:await pin(prior+'/control/FenceControl.java'),controlClass:await pin(prior+'/control/FenceControl.class'),browser,images:accepted.images,docker:{socket:'unix:///Users/linzhenyue/.docker/run/docker.sock',daemonId:accepted.daemonObservation},toolPath:'/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin',inputPins:[...sourcePins.values()]};const proposal=defineDocumentProposal(task,inputs);await fs.writeFile(proposalPath,JSON.stringify(proposal,null,2)+'\n');
}
process.stdout.write(JSON.stringify({status:'PROPOSALS_FROZEN_NOT_APPROVED',tasks:['A142'],productionFiles:447,sanitizedMigrations:128,frontendAssets:375,inputPinCount:sourcePins.size,actualRuns:0,credentialsGenerated:0})+'\n');
