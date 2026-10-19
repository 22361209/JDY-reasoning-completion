import test from 'node:test';
import assert from 'node:assert/strict';
import {A105_RUN,A105_OUTPUT,A105_ROOT,defineA105Proposal,admitA105Proposal,sha} from '../stage/scripts/a105-initializer.mjs';
import {assertA105OperatorConfig} from '../stage/scripts/helpers/agent-ui-login.mjs';

test('r2 original admission and UI identity guards accept exact new bindings and reject old attempt bindings',()=>{
 const authorization={path:A105_OUTPUT+'/CONTINUATION-AUTHORIZATION.json',realpath:A105_OUTPUT+'/CONTINUATION-AUTHORIZATION.json',sha256:'a'.repeat(64)};
 const p=defineA105Proposal({manifestSha256:'b'.repeat(64),externalInputsSha256:'c'.repeat(64),operatorAuthorization:authorization,inputPins:[authorization]});
 const a={status:'APPROVED',task:'A105',runId:A105_RUN,approvalId:'a105-codex-'+A105_RUN+'-one',scopeDigest:sha(JSON.stringify(p)),manifestSha256:p.manifestSha256,budget:p.budget,manualOriginalClauses:p.manualOriginalClauses,claimDirectory:p.claimDirectory,authenticationOperator:'codex',normalUiOnly:true,automaticPasswordLogin:true,passwordSubmissionByTool:true,oneRun:true,initialProvisioning:true,formalWrites:false,authorizationSource:authorization};
 const ready={status:'CODEX_OPERATOR_READY',operator:'codex',runId:A105_RUN,authenticationMethod:'normal-ui-password',userInstructionsSha256:authorization.sha256};
 assert.equal(admitA105Proposal(p,a,ready).approvedDriver,true);
 assert.deepEqual(p.ports,{pg:54274,redis:63274,backend:18274,frontend:15274});
 for(const patch of [{runId:'1faf049c385b40108a643647e7a562a1'},{claimDirectory:'/private/tmp/a224-a105-1faf049c385b40108a643647e7a562a1-approval'},{approvalId:'a105-codex-1faf049c385b40108a643647e7a562a1-one'}])assert.throws(()=>admitA105Proposal(p,{...a,...patch},ready));
 assert.throws(()=>defineA105Proposal({...p,operatorAuthorization:{...authorization,path:'/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-real-a105-20261019-0945/CONTINUATION-AUTHORIZATION.json'}}));
 const config={runId:A105_RUN,runDir:A105_ROOT,privateRoot:A105_ROOT+'-credentials',loginCredentialFile:A105_ROOT+'-credentials/login-credentials.json',frontendOrigin:'http://127.0.0.1:15274',apiOrigin:'http://127.0.0.1:18274',actor:{username:'r_a105_'+A105_RUN,userId:'00000000-0000-0000-0000-000000000002',roleCode:'ADMIN',accountSetId:'00000000-0000-0000-0000-000000000001',accountSetCode:'BLD-TEST'}};
 assert.equal(typeof assertA105OperatorConfig(config),'string');
 for(const patch of [{runId:'1faf049c385b40108a643647e7a562a1'},{frontendOrigin:'http://127.0.0.1:15275'},{apiOrigin:'http://127.0.0.1:18275'},{loginCredentialFile:'/private/tmp/a224-a105-1faf049c385b40108a643647e7a562a1-credentials/login-credentials.json'}])assert.throws(()=>assertA105OperatorConfig({...config,...patch}),{code:'A105_OPERATOR_SCOPE'});
});
