import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {makePin,loadSourceFreeze,verifyBuildApplicability} from './a153-source-freeze.mjs';
import {A153_BUDGET,a153ProposalDigest} from './a153-native-owner.mjs';
import {a153EvidencePaths} from './a153-evidence-delivery.mjs';
const lane=path.resolve(import.meta.dirname,'../..');
/** Offline proposal generation has no execution approval and creates no runtime resource. */
export function buildA153Proposal(sourceFreezePath,runId){
 const sourceFreeze=makePin(sourceFreezePath);loadSourceFreeze(sourceFreeze,{requirePriorExecutions:false});
 const buildApplicability=makePin(lane+'/evidence/build-applicability.json'),proof=JSON.parse(readFileSync(buildApplicability.path));
 const jar={...makePin(proof.jar.path),realpath:proof.jar.path};verifyBuildApplicability(buildApplicability,jar);
 const jdk='/opt/homebrew/Cellar/openjdk@21/21.0.11/libexec/openjdk.jdk/Contents/Home/bin/java';
 const input={schema:'A153_FUTURE_EXECUTION_PROPOSAL_V1',runId,...a153EvidencePaths(runId),sourceFreeze,buildApplicability,
  artifacts:{jar,jdk21:{...makePin(jdk),realpath:jdk},dockerSocket:'unix:///Users/linzhenyue/.docker/run/docker.sock',daemonId:'1bce7378-0b88-44f3-b830-75868814963a',images:{pg:'sha256:081f1bc7bd5e143dbb6e487b710bbc27712cdcfaced4c071b8e47349aa1b4171',redis:'sha256:33d7c9a245edd95e6703a0addbeaa48fe40c3b3b4783627a72085155462ebfdb',jre:'sha256:cff19e6215689161eb6162c11b86b0c60ddf802164f2eaf48d570f8fb79a36c5'}},
  browser:JSON.parse(readFileSync(lane+'/evidence/BROWSER-PINS.json')),toolPath:'/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin'};
 input.planSha256=a153ProposalDigest(input);
 input.approval={scope:'A153-current-only',id:null,ready:false,manualLogin:false,newResources:false,newActorInitialization:false,initializeSeedAdmin:false,runId,planSha256:input.planSha256,sourceFreezeSha256:sourceFreeze.sha256,buildApplicabilitySha256:buildApplicability.sha256,budget:A153_BUDGET};
 return input;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
 assert(process.argv.length===5,'usage: node a153-proposal.mjs SOURCE_FREEZE.json RUN_ID_32HEX OUTPUT.json');
 writeFileSync(process.argv[4],JSON.stringify(buildA153Proposal(process.argv[2],process.argv[3]),null,2)+'\n',{flag:'wx',mode:0o600});
}
