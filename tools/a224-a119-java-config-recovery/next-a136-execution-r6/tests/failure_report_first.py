"""One pure source-extracted Wr6 fixture group. No application module import."""
import ast
import copy
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import time

HERE=Path(__file__).resolve().parent.parent
OLD=HERE.parent/'next-a136-execution-r5'
PUBLIC=Path('/Users/linzhenyue/Documents/Codex/2026-10-05/task/a224-real-a136-r4-20261019-2325/evidence/A136-RESULT.json')
PUBLIC_SHA='df23fbd0c6959f1b46f2f09c5b1194082dcde24f1426546c4e9555f244fc2a3f'
NODE='/opt/homebrew/Cellar/node/26.5.1/bin/node'
checks=[]
class FixtureFailure(Exception):pass
class Refused(Exception):pass
def check(value,label):
    if not value:raise FixtureFailure(label)
    checks.append(label)
def require(value):
    if not value:raise Refused()
def put(file,value):
    fd=os.open(file,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
    try:
        b=(json.dumps(value,ensure_ascii=False,indent=2)+'\n').encode();os.write(fd,b);os.fsync(fd)
    finally:os.close(fd)
def pin(file):
    b=file.read_bytes();return {'path':str(file),'sha256':hashlib.sha256(b).hexdigest(),'bytes':len(b)}
def refused(function,label):
    try:function()
    except Refused:checks.append(label);return
    raise FixtureFailure(label)

def main():
    started=time.time_ns();contract=json.loads((HERE/'contract.json').read_text());failure=json.loads((HERE/'failure-report-contract.json').read_text())
    pins=[pin(HERE/name) for name in ['bootstrap.mjs','launch.py','contract.json','candidate-source-closure.json','failure-report-contract.json','tests/failure_report_first.py']]
    pins.extend(pin(OLD/name) for name in ['bootstrap.mjs','launch.py','contract.json','candidate-source-closure.json'])
    pins.append(pin(PUBLIC));put(HERE/'evidence/failure-report-SOURCE-PINS-FIRST.json',{'sourcePins':pins})
    try:
        check(pins[-1]['sha256']==PUBLIC_SHA and pins[-1]['bytes']==3862,'PUBLIC_FAILED_FIXTURE_EXACT_PIN')
        historic=json.loads(PUBLIC.read_text());check(sum(r['passed'] for r in historic['cases'])==7 and sum(r['observed'] for r in historic['clauses'])==6,'PUBLIC_FAILED_SEVEN_NINE_SIX_SEVEN')
        boot=(HERE/'bootstrap.mjs').read_text();oldboot=(OLD/'bootstrap.mjs').read_text();launch=(HERE/'launch.py').read_text();oldlaunch=(OLD/'launch.py').read_text()
        passed=lambda text:text[text.index(' const passed='):text.index('\n if(passed)',text.index(' const passed='))]
        check(passed(boot)==passed(oldboot),'ORIGINAL_PRODUCER_PASS_EXPRESSION_BYTE_IDENTICAL')
        orig_contract=json.loads((OLD/'contract.json').read_text());orig_contract['closurePlanPin']['path']=contract['closurePlanPin']['path']
        check(orig_contract==contract,'ORIGINAL_CONTRACT_ONLY_SELF_CLOSURE_PATH_CHANGED')
        check((HERE/'candidate-source-closure.json').read_bytes()==(OLD/'candidate-source-closure.json').read_bytes(),'P6_FROZEN_53_SOURCE_CLOSURE_BYTE_IDENTICAL')
        tree=ast.parse(launch);oldtree=ast.parse(oldlaunch)
        finite=next(n for n in tree.body if isinstance(n,ast.FunctionDef) and n.name=='finite_result')
        oldfinite=next(n for n in oldtree.body if isinstance(n,ast.FunctionDef) and n.name=='finite_result')
        passif=lambda fn:next(n for n in fn.body if isinstance(n,ast.If) and isinstance(n.test,ast.Subscript) and isinstance(n.test.slice,ast.Constant) and n.test.slice.value=='ok')
        check([ast.dump(n) for n in passif(finite).body[1:]]==[ast.dump(n) for n in passif(oldfinite).body] and ast.dump(passif(finite).orelse[0])==ast.dump(passif(oldfinite).orelse[0]),'ORIGINAL_RECEIVER_PASS_STATEMENTS_AST_IDENTICAL_AFTER_REPORT_INTEGRITY_GUARD')
        check(launch.index('result_pin=pin(file)',launch.index('candidate=json_read(file)'))<launch.index('result=finite_result(candidate',launch.index('candidate=json_read(file)')),'PUBLIC_RESULT_PIN_CAPTURE_PRECEDES_FINITE_PREDICATES')
        code=compile(ast.fix_missing_locations(ast.Module(body=[finite],type_ignores=[])),'source-extracted-finite','exec')
        env={'HERE':HERE,'json_read':lambda p:contract if p.name=='contract.json' else failure,'require':require,'ERRORS':set(contract['errorCodes'])};exec(code,env);receive=env['finite_result']
        js=r'''
const fs=require('node:fs');const x=JSON.parse(fs.readFileSync(0,'utf8'));
const src=x.bootstrap;
const a=src.slice(src.indexOf('const own='),src.indexOf('async function publicBytes'));
const b=src.slice(src.indexOf('const safeCode='),src.indexOf('async function writeResult')).replaceAll('export function ','function ');
const api=new Function('contract','failureContract',a+b+';return {project,projectFailure};')(x.contract,x.failure);
const rows=x.historic.cases.map(r=>({...r}));
const body={mode:'ACTUAL',ok:false,retainResources:true,caseMapId:x.contract.caseMapId,caseMapSha256:x.contract.caseMapSha256,
 caseReceipts:rows.filter(r=>r.passed).map(r=>({id:r.id,phaseId:r.phaseId,generation:2,status:'PASSED'})),
 originalClauseReceipts:x.historic.clauses.filter(r=>r.observed).map(r=>({id:r.id,status:'CONNECTED_OBSERVED'})),phases:[{id:'actor-write',closed:true}],
 failure:{phaseId:'restart-read',code:'ERR_ASSERTION',message:'SYNTHETIC_SECRET_AND_SQL_DO_NOT_EXPORT',sqlState:'23505',username:'SYNTHETIC_PRIVATE_USER'},
 fixtureCleanup:{retained:true},closeFailures:[{code:'A136_CLIENT_OR_LOGOUT_CLOSE_UNKNOWN',message:'SYNTHETIC_SECRET_AND_SQL_DO_NOT_EXPORT'},{code:'A136_FENCE_DRAIN_UNKNOWN'}],abort:{closed:false,code:'A136_ACTION_PHASE_UNKNOWN'},
 authenticationClosure:{unknown:true,activeCount:2,pendingRequestIds:['synthetic-a','synthetic-b'],uncertainRequestIds:['synthetic-c'],attempts:{LOGIN:10,FORM:4,LOGOUT:9,BOOTSTRAP:3,BUSINESS:64},completed:{LOGIN:10,FORM:4,LOGOUT:9,BOOTSTRAP:3,BUSINESS:61},closedPhases:['bootstrap','actor-write'],operator:{operator:'codex',failed:false,humanReadinessClaim:false,normalUiLoginSubmissions:10,normalUiLocalPasswordFormSubmissions:4,apiPasswordSubmissions:0},auditWindowStarted:true,ownChangePending:false}};
const raw={task:'A136',runId:x.historic.runId,originalWholeAccepted:false,rootAcceptanceReceiptRequired:true,body,error:{code:'ASSEMBLY_EXECUTION_FAILED'}};
const projected=api.project(raw,x.historic.runId,{verified:true,count:53});
const empty=api.projectFailure(undefined,rows,false);
const absent=api.project({...raw,body:{...body,authenticationClosure:{...body.authenticationClosure,attempts:{LOGIN:1}}}},x.historic.runId,{verified:true,count:53});
const unknown=api.projectFailure({body:{failure:{phaseId:'unfrozen-stage',code:'SYNTHETIC_SECRET_AND_SQL_DO_NOT_EXPORT'}}},rows,true);
const safe=!JSON.stringify({projected,unknown}).includes('SYNTHETIC_');
process.stdout.write(JSON.stringify({projected,empty,absent,unknown,safe}));
'''
        proc=subprocess.run([NODE,'-e',js],input=json.dumps({'bootstrap':boot,'contract':contract,'failure':failure,'historic':historic}).encode(),stdout=subprocess.PIPE,stderr=subprocess.PIPE,env={'PATH':'/usr/bin:/bin'},timeout=10)
        check(proc.returncode==0 and not proc.stderr,'PURE_NODE_SOURCE_EXTRACTED_PRODUCER_CLOSED')
        generated=json.loads(proc.stdout)
        historical=copy.deepcopy(historic);historical.update(generated['empty']);historical['actionObservationBounds']={'status':'OBSERVED_BUSINESS_ATTEMPTS','maximum':26+historic['businessAttempts']}
        check(receive(historical,historic['runId'])==historical,'CURRENT_PUBLIC_FAILED_ENVELOPE_SCHEMA_ADAPTATION_ACCEPTED_NOT_CAUSE_RECOVERY')
        projected=generated['projected'];check(receive(projected,historic['runId'])==projected,'FAILED_NONZERO_ACTIVE_PENDING_UNCERTAIN_ACCEPTED_WITH_OBSERVED_BOUND')
        check([projected[k] for k in ['activeActions','pendingActions','uncertainActions']]==[2,2,1] and projected['actionObservationBounds']=={'status':'OBSERVED_BUSINESS_ATTEMPTS','maximum':90},'FAILED_OBSERVATIONS_PRESERVED_WITH_REPORT_OWN_BUSINESS_64')
        check(projected['firstFailure']['sourceCode']=='A136_ASSERTION_FAILED' and projected['firstFailure']['stage']=='CASE_LOWER_BOUND' and projected['firstFailure']['caseLowerBound']==contract['cases'][7]['id'],'PRIMARY_ASSERTION_AND_CASE_LOWER_BOUND_PRESERVED')
        check(len(projected['restorationErrors'])==1 and projected['restorationErrors'][0]['disposition']=='RETAINED_UNPROVEN' and len(projected['cleanupErrors'])==3 and projected['phaseAbort']['closed'] is False,'PRIMARY_RETAINED_FIXTURE_AND_THREE_SECONDARY_CLEANUP_ERRORS_SEPARATE')
        check(generated['safe'] and all(r['sqlState'] is None for r in [projected['firstFailure']]+projected['restorationErrors']+projected['cleanupErrors']),'FIXED_ENUM_ONLY_NO_RAW_TEXT_AND_NO_GUESSED_SQLSTATE')
        check(generated['unknown']['firstFailure']['phase']=='UNCLASSIFIED' and generated['unknown']['firstFailure']['sourceCode']=='UNCLASSIFIED' and generated['unknown']['firstFailure']['caseLowerBound'] is None,'UNFROZEN_ERROR_AND_PHASE_REDACTED_WITHOUT_GUESSED_SITE')
        absent=generated['absent'];check(receive(absent,historic['runId'])==absent and absent['businessAttempts'] is None and absent['actionObservationBounds']=={'status':'UNKNOWN_BUSINESS_ATTEMPTS','maximum':None} and absent['activeActions']==2,'NULL_BUSINESS_NOT_ZERO_UNKNOWN_BOUND_PRESERVES_OBSERVATIONS')
        changed=copy.deepcopy(projected);changed['businessAttempts']=100;changed['actionObservationBounds']={'status':'OBSERVED_BUSINESS_ATTEMPTS','maximum':126};changed['activeActions']=100
        check(receive(changed,historic['runId'])['activeActions']==100,'FAILED_BOUND_USES_CURRENT_REPORT_NOT_FIXED_HISTORICAL_64')
        overflow=copy.deepcopy(changed);overflow['pendingActions']=127;refused(lambda:receive(overflow,historic['runId']),'FAILED_OBSERVED_ACTION_BOUND_OVERFLOW_REJECTED')
        invalid=copy.deepcopy(absent);invalid['activeActions']=100001;refused(lambda:receive(invalid,historic['runId']),'UNKNOWN_BUDGET_COUNT_REPRESENTATION_OVERFLOW_REJECTED')
        success=copy.deepcopy(historical);success.update({'ok':True,'status':'CURRENT_NINE_PLUS_SEVEN_PASSED','error':None})
        for key in contract['passTrue']:success[key]=True
        for key in contract['passFalse']:success[key]=False
        success.update(contract['passCounts']);success.update({'businessAttempts':64,'businessCompletions':64,'checkedAuditRows':9})
        success['cases']=[{**r,'passed':True} for r in success['cases']];success['clauses']=[{**r,'observed':True} for r in success['clauses']]
        check(receive(success,historic['runId'])==success,'UNCHANGED_ALL_PASS_CRITERIA_CONTROL_FIXTURE_ACCEPTED')
        for key in ['activeActions','pendingActions','uncertainActions']:
            nonzero=copy.deepcopy(success);nonzero[key]=1;refused(lambda:receive(nonzero,historic['runId']),'PASS_'+key.upper()+'_NONZERO_REJECTED')
        unknownpass=copy.deepcopy(success);unknownpass['unknown']=True;refused(lambda:receive(unknownpass,historic['runId']),'UNKNOWN_NEVER_PASS')
        retainedpass=copy.deepcopy(success);retainedpass['cleanupErrors']=projected['cleanupErrors'];refused(lambda:receive(retainedpass,historic['runId']),'REPORTED_CLEANUP_ERROR_NEVER_PASS')
        check('result.firstFailure??=' in boot,'EXECUTION_CATCH_PRESERVES_EXISTING_PRIMARY')
        result={'schemaVersion':1,'kind':'A136_WR6_PURE_FAILURE_REPORT_FIRST','status':'PASS','checks':checks,'checkCount':len(checks),'attempts':1,'automaticRetries':0,'startedNs':started,'endedNs':time.time_ns(),'publicFailedFixturePin':pins[-1],'historicalSchemaAdaptationOnly':True,'actualRuns':0,'applicationImports':0,'nativeOperations':0,'databaseOperations':0,'browserOperations':0,'privateContentReads':0,'oldSuiteRuns':0,'originalNinePlusSevenRuns':0}
        put(HERE/'evidence/failure-report-FIRST.json',result);print(json.dumps({'status':'PASS','checkCount':len(checks),'attempts':1,'actualRuns':0}));return 0
    except BaseException as error:
        label=str(error) if isinstance(error,FixtureFailure) else 'PURE_FIXTURE_UNEXPECTED_FAILURE'
        put(HERE/'evidence/failure-report-FIRST.json',{'schemaVersion':1,'kind':'A136_WR6_PURE_FAILURE_REPORT_FIRST','status':'FAIL','completedChecks':checks,'firstFailureCode':label,'attempts':1,'automaticRetries':0,'actualRuns':0,'endedNs':time.time_ns()});print(json.dumps({'status':'FAIL','firstFailureCode':label,'attempts':1}));return 1
if __name__=='__main__':sys.exit(main())
